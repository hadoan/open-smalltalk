import { Inject, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { SpanStatusCode } from "@opentelemetry/api";
import { EnvService } from "@corely/config";
import { createOpenAI } from "@ai-sdk/openai";
import { NoTranscriptGeneratedError, experimental_transcribe as transcribe } from "ai";
import { type ObservabilityPort } from "@corely/kernel";
import type {
  AudioTranscriptionPort,
  AudioTranscriptionResult,
} from "../../application/ports/audio-transcription.port";

@Injectable()
export class AiSdkAudioTranscriptionAdapter implements AudioTranscriptionPort {
  private readonly logger = new Logger(AiSdkAudioTranscriptionAdapter.name);
  private readonly openai: ReturnType<typeof createOpenAI>;

  constructor(
    private readonly env: EnvService,
    @Inject("OBSERVABILITY_PORT")
    private readonly observability: ObservabilityPort
  ) {
    this.openai = createOpenAI({ apiKey: this.env.OPENAI_API_KEY || "" });
  }

  async transcribe(params: {
    bytes: Uint8Array;
    inputLang?: string;
    contentType?: string;
  }): Promise<AudioTranscriptionResult> {
    if (!this.env.OPENAI_API_KEY) {
      throw new ServiceUnavailableException("OPENAI_API_KEY is not configured");
    }
    const span = this.observability.startSpan("copilot.speaking.transcribe", {
      "ai.operation": "transcription",
      "copilot.entrypoint": "api.copilot.transcribe",
      "transcription.bytes": params.bytes.length,
      "transcription.content_type": params.contentType ?? "unknown",
      "transcription.input_lang": params.inputLang ?? "auto",
    });
    let spanStatus: { code?: number; message?: string } | undefined;

    try {
      const providerOptions =
        params.inputLang && params.inputLang !== "auto"
          ? ({
              openai: {
                language: params.inputLang,
              },
            } as const)
          : undefined;

      // Tiny payloads are usually accidental taps or silence and frequently fail
      // with AI_NoTranscriptGeneratedError in the SDK.
      if (!params.bytes?.length || params.bytes.length < 1024) {
        this.observability.setAttributes(span, {
          "transcription.skip_reason": "tiny_payload",
          "transcription.output_chars": 0,
        });
        return {
          text: "",
          language: params.inputLang && params.inputLang !== "auto" ? params.inputLang : undefined,
        };
      }

      const runTranscription = async (modelId: "gpt-4o-mini-transcribe" | "whisper-1") => {
        const startedAt = Date.now();
        const result = await transcribe({
          model: this.openai.transcription(modelId),
          audio: params.bytes,
          providerOptions,
          maxRetries: 0,
        });
        this.observability.setAttributes(span, {
          "ai.model": modelId,
          "transcription.duration_ms": Date.now() - startedAt,
          "transcription.output_chars": result.text.length,
          "transcription.detected_lang": result.language ?? "unknown",
        });

        return {
          text: result.text,
          language: result.language,
          durationInSeconds: result.durationInSeconds,
        };
      };

      try {
        return await runTranscription("gpt-4o-mini-transcribe");
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.toLowerCase().includes("does not support the format")
        ) {
          this.logger.warn("Primary transcription model rejected audio format; retrying with whisper-1");
          this.observability.setAttributes(span, {
            "transcription.fallback_model": "whisper-1",
          });
          try {
            return await runTranscription("whisper-1");
          } catch (fallbackError) {
            if (
              NoTranscriptGeneratedError.isInstance(fallbackError) ||
              (fallbackError instanceof Error &&
                fallbackError.name === "AI_NoTranscriptGeneratedError")
            ) {
              this.logger.warn("Transcription produced no text; returning empty transcript");
              this.observability.setAttributes(span, {
                "transcription.output_chars": 0,
                "transcription.no_transcript": true,
              });
              return {
                text: "",
                language:
                  params.inputLang && params.inputLang !== "auto" ? params.inputLang : undefined,
              };
            }
            throw fallbackError;
          }
        }

        if (
          NoTranscriptGeneratedError.isInstance(error) ||
          (error instanceof Error && error.name === "AI_NoTranscriptGeneratedError")
        ) {
          this.logger.warn("Transcription produced no text; returning empty transcript");
          this.observability.setAttributes(span, {
            "transcription.output_chars": 0,
            "transcription.no_transcript": true,
          });
          return {
            text: "",
            language: params.inputLang && params.inputLang !== "auto" ? params.inputLang : undefined,
          };
        }
        throw error;
      }
    } catch (error) {
      spanStatus = { code: SpanStatusCode.ERROR, message: "transcription_failed" };
      this.observability.recordError(
        span,
        error instanceof Error ? error : new Error(String(error)),
        { "copilot.entrypoint": "api.copilot.transcribe" }
      );
      throw error;
    } finally {
      this.observability.endSpan(span, spanStatus);
    }
  }
}

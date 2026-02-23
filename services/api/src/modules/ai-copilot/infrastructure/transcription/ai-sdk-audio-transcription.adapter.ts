import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { createOpenAI } from "@ai-sdk/openai";
import { experimental_transcribe as transcribe } from "ai";
import type {
  AudioTranscriptionPort,
  AudioTranscriptionResult,
} from "../../application/ports/audio-transcription.port";

@Injectable()
export class AiSdkAudioTranscriptionAdapter implements AudioTranscriptionPort {
  private readonly openai: ReturnType<typeof createOpenAI>;

  constructor(private readonly env: EnvService) {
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

    const providerOptions =
      params.inputLang && params.inputLang !== "auto"
        ? ({
            openai: {
              language: params.inputLang,
            },
          } as const)
        : undefined;

    const result = await transcribe({
      model: this.openai.transcription("gpt-4o-mini-transcribe"),
      audio: params.bytes,
      providerOptions,
    });

    return {
      text: result.text,
      language: result.language,
      durationInSeconds: result.durationInSeconds,
    };
  }
}

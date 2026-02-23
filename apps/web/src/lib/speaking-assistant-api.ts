import {
  SpeakingAssistantConfigSchema,
  type LanguageCode,
  type SpeakingAssistantConfig,
} from "@corely/contracts";
import { subscribeSse } from "@corely/api-client";
import { z } from "zod";
import { apiClient } from "./api-client";

interface TranscribeAudioInput {
  audio: Blob;
  partnerLang: LanguageCode;
}

interface RealtimeTranscriptionChunkInput {
  sessionId: string;
  audio: Blob;
  partnerLang: LanguageCode;
  sequence: number;
}

export const SPEAKING_ASSISTANT_MODE_STORAGE_KEY = "assistant:speaking-mode";
export const SPEAKING_ASSISTANT_CONFIG_STORAGE_KEY = "assistant:speaking-config";

const TranscribeAudioResponseSchema = z.object({
  text: z.string().default(""),
  language: z.string().optional(),
  durationInSeconds: z.number().optional(),
});

export type TranscribeAudioResponse = z.infer<typeof TranscribeAudioResponseSchema>;

const RealtimeTranscriptionSessionSchema = z.object({
  sessionId: z.string(),
  status: z.enum(["idle", "active", "closed", "error"]),
  text: z.string().default(""),
  language: z.string().optional(),
  lastSequence: z.number().int().nonnegative().default(0),
  updatedAt: z.string(),
  error: z.string().optional(),
});

export type RealtimeTranscriptionSession = z.infer<typeof RealtimeTranscriptionSessionSchema>;

export const transcribePartnerAudio = async (
  input: TranscribeAudioInput
): Promise<TranscribeAudioResponse> => {
  const formData = new FormData();
  formData.append("audio", input.audio, "partner-audio.webm");
  formData.append("partnerLang", input.partnerLang);

  const response = await apiClient.post<TranscribeAudioResponse>("/copilot/transcribe", formData);
  return TranscribeAudioResponseSchema.parse(response);
};

export const startRealtimeTranscriptionSession = async (): Promise<RealtimeTranscriptionSession> => {
  const response = await apiClient.post<RealtimeTranscriptionSession>("/copilot/transcribe/sessions", {});
  return RealtimeTranscriptionSessionSchema.parse(response);
};

export const uploadRealtimeTranscriptionChunk = async (
  input: RealtimeTranscriptionChunkInput
): Promise<RealtimeTranscriptionSession> => {
  const formData = new FormData();
  formData.append("audio", input.audio, "partner-chunk.webm");
  formData.append("partnerLang", input.partnerLang);
  formData.append("sequence", String(input.sequence));
  const response = await apiClient.post<RealtimeTranscriptionSession>(
    `/copilot/transcribe/sessions/${input.sessionId}/chunks`,
    formData
  );
  return RealtimeTranscriptionSessionSchema.parse(response);
};

export const closeRealtimeTranscriptionSession = async (
  sessionId: string
): Promise<RealtimeTranscriptionSession> => {
  const response = await apiClient.post<RealtimeTranscriptionSession>(
    `/copilot/transcribe/sessions/${sessionId}/close`,
    {}
  );
  return RealtimeTranscriptionSessionSchema.parse(response);
};

export const subscribeRealtimeTranscriptionSession = (params: {
  apiBase: string;
  sessionId: string;
  accessToken: string;
  workspaceId: string;
  onUpdate: (snapshot: RealtimeTranscriptionSession) => void;
  onError?: (error: unknown) => void;
}) =>
  subscribeSse<RealtimeTranscriptionSession>(
    `${params.apiBase}/copilot/transcribe/sessions/${params.sessionId}/stream`,
    {
      headers: {
        Authorization: params.accessToken ? `Bearer ${params.accessToken}` : "",
        "X-Workspace-Id": params.workspaceId,
      },
      onEvent: (event) => {
        if (event.event !== "transcription.update" || !event.data) {
          return;
        }
        const parsed = RealtimeTranscriptionSessionSchema.safeParse(event.data);
        if (parsed.success) {
          params.onUpdate(parsed.data);
        }
      },
      onError: params.onError,
    }
  );

const normalizeLocaleLanguage = (value: string | undefined): string | undefined => {
  if (!value) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase().split("-")[0];
  return normalized || undefined;
};

export const parseSpeakingAssistantConfig = (
  value: unknown,
  options?: { defaultUserLang?: string }
): SpeakingAssistantConfig => {
  const raw: Record<string, unknown> =
    value && typeof value === "object" ? { ...(value as Record<string, unknown>) } : {};
  const hasUserLang =
    raw.userLang !== undefined || raw.replyLang !== undefined;

  if (!hasUserLang) {
    const fallbackUserLang = normalizeLocaleLanguage(options?.defaultUserLang);
    if (fallbackUserLang && fallbackUserLang !== "auto") {
      raw.userLang = fallbackUserLang;
    }
  }

  return SpeakingAssistantConfigSchema.parse(raw);
};

export const defaultSpeakingAssistantConfig = (defaultUserLang?: string) =>
  parseSpeakingAssistantConfig({}, { defaultUserLang });

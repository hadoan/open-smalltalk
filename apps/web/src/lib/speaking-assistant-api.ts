import { SpeakingAssistantConfigSchema, type LanguageCode } from "@corely/contracts";
import { z } from "zod";
import { apiClient } from "./api-client";

interface TranscribeAudioInput {
  audio: Blob;
  inputLang: LanguageCode;
}

export const SPEAKING_ASSISTANT_MODE_STORAGE_KEY = "assistant:speaking-mode";
export const SPEAKING_ASSISTANT_CONFIG_STORAGE_KEY = "assistant:speaking-config";

const TranscribeAudioResponseSchema = z.object({
  text: z.string().default(""),
  language: z.string().optional(),
  durationInSeconds: z.number().optional(),
});

export type TranscribeAudioResponse = z.infer<typeof TranscribeAudioResponseSchema>;

export const transcribePartnerAudio = async (
  input: TranscribeAudioInput
): Promise<TranscribeAudioResponse> => {
  const formData = new FormData();
  formData.append("audio", input.audio, "partner-audio.webm");
  formData.append("inputLang", input.inputLang);

  const response = await apiClient.post<TranscribeAudioResponse>("/copilot/transcribe", formData);
  return TranscribeAudioResponseSchema.parse(response);
};

export const parseSpeakingAssistantConfig = (value: unknown) =>
  SpeakingAssistantConfigSchema.parse(value ?? {});

export const defaultSpeakingAssistantConfig = () => SpeakingAssistantConfigSchema.parse({});

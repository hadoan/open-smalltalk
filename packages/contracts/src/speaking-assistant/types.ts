import type { z } from "zod";
import type {
  LanguageCodeSchema,
  SpeakingAssistantConfigSchema,
  SpeakingAssistantTurnSchema,
  SpeakingAssistantSuggestionSchema,
  SpeakingAssistantAssistResultSchema,
  SpeakingAssistantDataPartSchema,
  SpeakingAssistantTranscriptionStatusDataSchema,
} from "./schemas";

export type LanguageCode = z.output<typeof LanguageCodeSchema>;
export type SpeakingAssistantConfig = z.output<typeof SpeakingAssistantConfigSchema>;
export type SpeakingAssistantTurn = z.infer<typeof SpeakingAssistantTurnSchema>;
export type SpeakingAssistantSuggestion = z.infer<typeof SpeakingAssistantSuggestionSchema>;
export type SpeakingAssistantAssistResult = z.infer<typeof SpeakingAssistantAssistResultSchema>;
export type SpeakingAssistantDataPart = z.infer<typeof SpeakingAssistantDataPartSchema>;
export type SpeakingAssistantTranscriptionStatusDataPart = z.infer<
  typeof SpeakingAssistantTranscriptionStatusDataSchema
>;

// Backward-compatible alias used by in-flight implementation references.
export type SpeakingAssistantUiConfig = SpeakingAssistantConfig;

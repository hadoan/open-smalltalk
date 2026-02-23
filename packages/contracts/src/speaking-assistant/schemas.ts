import { z } from "zod";

const KnownLanguageCodeSchema = z.enum([
  "auto",
  "en",
  "de",
  "fr",
  "es",
  "it",
  "pt",
  "nl",
  "sv",
  "no",
  "da",
  "fi",
  "pl",
  "cs",
  "tr",
  "ar",
  "he",
  "hi",
  "ja",
  "ko",
  "zh",
]);

const KnownUserLanguageCodeSchema = KnownLanguageCodeSchema.exclude(["auto"]);

export const LanguageCodeSchema = z
  .union([KnownLanguageCodeSchema, z.string().trim().min(1)])
  .transform((value) => value.trim());

export const UserLanguageCodeSchema = z
  .union([KnownUserLanguageCodeSchema, z.string().trim().min(1)])
  .transform((value) => value.trim())
  .refine((value) => value !== "auto", {
    message: "userLang cannot be auto",
  });

const PartnerLanguageCodeSchema = LanguageCodeSchema;

const migrateSpeakingAssistantConfigInput = (value: unknown): unknown => {
  if (!value || typeof value !== "object") {
    return value;
  }
  const raw = value as Record<string, unknown>;
  const partnerLang = raw.partnerLang ?? raw.listeningLang ?? raw.inputLang;
  const userLang = raw.userLang ?? raw.replyLang;

  return {
    ...raw,
    ...(partnerLang !== undefined ? { partnerLang } : {}),
    ...(userLang !== undefined ? { userLang } : {}),
  };
};

const SpeakingAssistantConfigInputSchema = z.object({
  partnerLang: PartnerLanguageCodeSchema.default("auto"),
  userLang: UserLanguageCodeSchema.default("en"),
  showTranslation: z.boolean().optional(),
  tone: z.enum(["casual", "polite", "formal"]).default("polite"),
  suggestionsCount: z.number().int().min(1).max(8).default(4),
  privacyMode: z.boolean().default(true),
});

export const SpeakingAssistantConfigSchema = z
  .preprocess(migrateSpeakingAssistantConfigInput, SpeakingAssistantConfigInputSchema)
  .transform((value) => ({
    ...value,
    showTranslation: value.showTranslation ?? value.partnerLang !== value.userLang,
  }));

const IsoDateTimeStringSchema = z.string().datetime({ offset: true });

export const SpeakingAssistantSuggestionSchema = z.object({
  text: z.string().min(1).describe("Reply suggestion text in partnerLang."),
  gloss: z.string().optional().describe("Optional gloss/explanation in userLang."),
  style: z.enum(["short", "neutral", "detailed"]).optional(),
});

export const SpeakingAssistantTurnSchema = z.object({
  id: z.string().min(1),
  transcript: z.string(),
  transcriptLang: z.string().optional(),
  translation: z.string().optional(),
  createdAt: IsoDateTimeStringSchema,
});

export const SpeakingAssistantAssistResultSchema = z
  .object({
    translation: z
      .string()
      .optional()
      .describe("Translation into userLang, or paraphrase/clarification when partnerLang=userLang."),
    suggestions: z.array(SpeakingAssistantSuggestionSchema).min(1).max(8),
    summary_update: z.string().optional(),
    key_facts_update: z.array(z.string()).optional(),
  })
  .strict();

export const SpeakingAssistantDataPartSchema = z.object({
  type: z.literal("data-speaking-assist"),
  id: z.string().optional(),
  data: SpeakingAssistantAssistResultSchema,
  transient: z.boolean().optional(),
});

export const SpeakingAssistantTranscriptionStatusDataSchema = z.object({
  type: z.literal("data-transcription-status"),
  id: z.string().optional(),
  data: z.object({
    status: z.enum(["idle", "recording", "uploading", "transcribed", "error"]),
    text: z.string().optional(),
    language: z.string().optional(),
    message: z.string().optional(),
  }),
  transient: z.boolean().optional(),
});

export const parseSpeakingAssistantAssistResult = (
  value: unknown
) => SpeakingAssistantAssistResultSchema.parse(value);

export const safeParseSpeakingAssistantAssistResult = (value: unknown) =>
  SpeakingAssistantAssistResultSchema.safeParse(value);

export const safeParseSpeakingAssistantAssistResultJson = (
  raw: string
):
  | {
      success: true;
      data: z.output<typeof SpeakingAssistantAssistResultSchema>;
    }
  | {
      success: false;
      error: Error;
    } => {
  try {
    const parsed = JSON.parse(raw);
    const validated = SpeakingAssistantAssistResultSchema.safeParse(parsed);
    if (!validated.success) {
      return {
        success: false,
        error: new Error(validated.error.message),
      };
    }
    return {
      success: true,
      data: validated.data,
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error : new Error("Failed to parse JSON"),
    };
  }
};

export const parseSpeakingAssistantAssistResultJson = (raw: string) => {
  const parsed = safeParseSpeakingAssistantAssistResultJson(raw);
  if (parsed.success === false) {
    throw parsed.error;
  }
  return parsed.data;
};

// Backward-compatible alias used by in-flight implementation references.
export const SpeakingAssistantUiConfigSchema = SpeakingAssistantConfigSchema;

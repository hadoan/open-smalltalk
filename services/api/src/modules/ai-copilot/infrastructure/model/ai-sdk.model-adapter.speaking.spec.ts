import { describe, expect, it } from "vitest";
import { type SpeakingAssistantConfig, type SpeakingAssistantAssistResult } from "@corely/contracts";
import {
  buildSpeakingAssistantSystemPrompt,
  normalizeSpeakingAssistToolOutput,
} from "./ai-sdk.model-adapter";

const buildConfig = (overrides?: Partial<SpeakingAssistantConfig>): SpeakingAssistantConfig => ({
  partnerLang: "de",
  userLang: "en",
  showTranslation: true,
  tone: "polite",
  suggestionsCount: 3,
  privacyMode: true,
  ...overrides,
});

describe("speaking assistant prompt contract", () => {
  it("pins suggestion language to partnerLang and translation/gloss to userLang", () => {
    const prompt = buildSpeakingAssistantSystemPrompt(
      buildConfig({ partnerLang: "de", userLang: "en", showTranslation: true })
    );

    expect(prompt).toContain("SPEAKING_SUGGESTION_REQUEST");
    expect(prompt).toContain("PARTNER_RECENT: partner utterances.");
    expect(prompt).toContain("USER_RECENT and USER_DRAFT_TO_IMPROVE: user-side replies/draft.");
    expect(prompt).toContain("Partner language (listening + reply target): de.");
    expect(prompt).toContain("User language (translation + gloss target): en.");
    expect(prompt).toContain("Suggestions.text MUST be in de.");
    expect(prompt).toContain('For each suggestion, set "gloss" in en.');
    expect(prompt).toContain('Set "translation" to the partner utterance translated into en.');
  });
});

describe("normalizeSpeakingAssistToolOutput", () => {
  it("keeps translation and gloss in interpreter mode", () => {
    const input: SpeakingAssistantAssistResult = {
      translation: "How are you?",
      suggestions: [{ text: "Wie geht es dir?", gloss: "How are you?" }],
    };

    const normalized = normalizeSpeakingAssistToolOutput(
      input,
      buildConfig({ partnerLang: "de", userLang: "en", showTranslation: true, suggestionsCount: 1 })
    );

    expect(normalized.translation).toBe("How are you?");
    expect(normalized.suggestions[0]?.text).toBe("Wie geht es dir?");
    expect(normalized.suggestions[0]?.gloss).toBe("How are you?");
  });

  it("omits translation and gloss in coach mode when translation is off", () => {
    const input: SpeakingAssistantAssistResult = {
      translation: "Could you clarify your schedule?",
      suggestions: [
        { text: "Can we move this to tomorrow?", gloss: "same language gloss should be hidden" },
        { text: "Tomorrow works better for me." },
      ],
    };

    const normalized = normalizeSpeakingAssistToolOutput(
      input,
      buildConfig({
        partnerLang: "en",
        userLang: "en",
        showTranslation: false,
        suggestionsCount: 2,
      })
    );

    expect(normalized.translation).toBeUndefined();
    expect(normalized.suggestions).toHaveLength(2);
    expect(normalized.suggestions[0]?.gloss).toBeUndefined();
    expect(normalized.suggestions[1]?.gloss).toBeUndefined();
  });
});

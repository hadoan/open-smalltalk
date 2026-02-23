import { describe, expect, it } from "vitest";
import {
  SpeakingAssistantConfigSchema,
  parseSpeakingAssistantAssistResultJson,
  safeParseSpeakingAssistantAssistResultJson,
} from "../schemas";

describe("SpeakingAssistantConfigSchema", () => {
  it("defaults showTranslation to true when input/reply language differ", () => {
    const parsed = SpeakingAssistantConfigSchema.parse({
      inputLang: "de",
      replyLang: "en",
    });
    expect(parsed.showTranslation).toBe(true);
  });

  it("defaults showTranslation to false when input/reply language are same", () => {
    const parsed = SpeakingAssistantConfigSchema.parse({
      inputLang: "en",
      replyLang: "en",
    });
    expect(parsed.showTranslation).toBe(false);
  });
});

describe("parseSpeakingAssistantAssistResultJson", () => {
  it("parses valid JSON payload", () => {
    const parsed = parseSpeakingAssistantAssistResultJson(
      '{"suggestions":[{"text":"Sure, that works for me."}]}'
    );
    expect(parsed.suggestions).toHaveLength(1);
  });

  it("returns safe error for invalid payload", () => {
    const parsed = safeParseSpeakingAssistantAssistResultJson(
      '{"suggestions":[{"missing":"text"}]}'
    );
    expect(parsed.success).toBe(false);
  });
});


import { describe, expect, it } from "vitest";
import {
  SpeakingAssistantConfigSchema,
  parseSpeakingAssistantAssistResultJson,
  safeParseSpeakingAssistantAssistResultJson,
} from "../schemas";

describe("SpeakingAssistantConfigSchema", () => {
  it("defaults showTranslation to true when partner/user language differ", () => {
    const parsed = SpeakingAssistantConfigSchema.parse({
      partnerLang: "de",
      userLang: "en",
    });
    expect(parsed.showTranslation).toBe(true);
  });

  it("defaults showTranslation to false when partner/user language are same", () => {
    const parsed = SpeakingAssistantConfigSchema.parse({
      partnerLang: "en",
      userLang: "en",
    });
    expect(parsed.showTranslation).toBe(false);
  });

  it("migrates legacy listeningLang/replyLang to partnerLang/userLang", () => {
    const parsed = SpeakingAssistantConfigSchema.parse({
      listeningLang: "de",
      replyLang: "en",
    });
    expect(parsed.partnerLang).toBe("de");
    expect(parsed.userLang).toBe("en");
  });

  it("migrates legacy inputLang/replyLang to partnerLang/userLang", () => {
    const parsed = SpeakingAssistantConfigSchema.parse({
      inputLang: "de",
      replyLang: "en",
    });
    expect(parsed.partnerLang).toBe("de");
    expect(parsed.userLang).toBe("en");
  });

  it("migrates legacy listeningLang only and defaults userLang to en", () => {
    const parsed = SpeakingAssistantConfigSchema.parse({
      listeningLang: "de",
    });
    expect(parsed.partnerLang).toBe("de");
    expect(parsed.userLang).toBe("en");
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

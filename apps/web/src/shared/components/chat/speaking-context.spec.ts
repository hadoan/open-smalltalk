import { describe, expect, it } from "vitest";
import {
  buildSpeakingSuggestionRequestText,
  SPEAKING_SUGGESTION_MAX_LINE_CHARS,
} from "./speaking-context";

describe("buildSpeakingSuggestionRequestText", () => {
  it("includes labeled partner and user sections", () => {
    const text = buildSpeakingSuggestionRequestText({
      messages: [
        {
          role: "user",
          parts: [{ type: "text", text: "Partner asked about favorite authors." }],
          metadata: { speaker: "partner" },
        },
        {
          role: "user",
          parts: [{ type: "text", text: "I like thriller books." }],
          metadata: { speaker: "user" },
        },
      ],
      userDraft: "Maybe mention Harlan Coben.",
    });

    expect(text).toContain("SPEAKING_SUGGESTION_REQUEST");
    expect(text).toContain("PARTNER_RECENT:");
    expect(text).toContain("USER_RECENT:");
    expect(text).toContain("USER_DRAFT_TO_IMPROVE:");
    expect(text).toContain("Partner asked about favorite authors.");
    expect(text).toContain("I like thriller books.");
    expect(text).toContain("Maybe mention Harlan Coben.");
  });

  it("trims long lines and ignores prior suggestion-request payloads", () => {
    const veryLong =
      "START_MARKER " +
      "x".repeat(SPEAKING_SUGGESTION_MAX_LINE_CHARS + 80) +
      " END_MARKER";
    const text = buildSpeakingSuggestionRequestText({
      messages: [
        {
          role: "user",
          parts: [{ type: "text", text: "SHOULD_NOT_APPEAR" }],
          metadata: { speaker: "user", speakingRequest: "suggest" },
        },
        {
          role: "user",
          parts: [{ type: "text", text: veryLong }],
          metadata: { speaker: "partner" },
        },
      ],
      userDraft: "",
    });

    expect(text).not.toContain("SHOULD_NOT_APPEAR");
    expect(text).toContain("PARTNER_RECENT:");
    expect(text).toContain("…");
    expect(text).not.toContain("START_MARKER");
    expect(text).toContain("END_MARKER");
  });
});

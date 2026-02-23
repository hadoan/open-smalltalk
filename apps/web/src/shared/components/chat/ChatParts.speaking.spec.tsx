import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type SpeakingAssistantAssistResult,
  type SpeakingAssistantConfig,
} from "@corely/contracts";

const buildConfig = (overrides?: Partial<SpeakingAssistantConfig>): SpeakingAssistantConfig => ({
  partnerLang: "de",
  userLang: "en",
  showTranslation: true,
  tone: "polite",
  suggestionsCount: 3,
  privacyMode: true,
  ...overrides,
});

const renderSpeakingAssistPart = (
  renderPart: (
    part: unknown,
    helpers: {
      submittingToolIds: Set<string>;
      markSubmitting: (id: string, value: boolean) => void;
      onSuggestionSelect?: (suggestion: string) => void;
      speakingConfig?: SpeakingAssistantConfig;
    }
  ) => React.ReactNode,
  output: SpeakingAssistantAssistResult,
  config: SpeakingAssistantConfig
) => {
  const onSuggestionSelect = vi.fn();
  const node = renderPart(
    {
      type: "tool-speaking_assist",
      toolName: "speaking_assist",
      toolCallId: "tool-1",
      state: "output-available",
      output,
    },
    {
      submittingToolIds: new Set(),
      markSubmitting: vi.fn(),
      onSuggestionSelect,
      speakingConfig: config,
    }
  );

  return { onSuggestionSelect, markup: renderToStaticMarkup(<div>{node}</div>) };
};

describe("ChatParts speaking assist rendering", () => {
  it("shows translation and gloss in interpreter mode", async () => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => "en"),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
      key: vi.fn(),
      length: 0,
    });
    const { renderPart } = await import("./ChatParts");
    const { markup } = renderSpeakingAssistPart(
      renderPart,
      {
        translation: "How are you?",
        suggestions: [{ text: "Wie geht es dir?", gloss: "How are you?" }],
      },
      buildConfig({ partnerLang: "de", userLang: "en", showTranslation: true })
    );

    expect(markup).toContain("Translation");
    expect(markup).toContain("Wie geht es dir?");
    expect(markup).toContain("How are you?");
  });

  it("hides translation panel and gloss in coach mode", async () => {
    vi.stubGlobal("localStorage", {
      getItem: vi.fn(() => "en"),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
      key: vi.fn(),
      length: 0,
    });
    const { renderPart } = await import("./ChatParts");
    const { markup } = renderSpeakingAssistPart(
      renderPart,
      {
        suggestions: [
          {
            text: "Can we move this to tomorrow?",
            gloss: "This gloss should be hidden in same-language mode",
          },
        ],
      },
      buildConfig({
        partnerLang: "en",
        userLang: "en",
        showTranslation: false,
      })
    );

    expect(markup).not.toContain("Paraphrase / Clarification");
    expect(markup).toContain("Can we move this to tomorrow?");
    expect(markup).not.toContain("This gloss should be hidden in same-language mode");
  });
});

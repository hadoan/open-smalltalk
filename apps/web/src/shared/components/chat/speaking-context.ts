type SpeakingMessage = {
  role?: string;
  content?: unknown;
  parts?: Array<{ type?: string; text?: string }>;
  metadata?: {
    speaker?: string;
    speakingRequest?: string;
  };
};

export const SPEAKING_SUGGESTION_MAX_PARTNER_LINES = 6;
export const SPEAKING_SUGGESTION_MAX_USER_LINES = 6;
export const SPEAKING_SUGGESTION_MAX_SIDE_CHARS = 900;
export const SPEAKING_SUGGESTION_MAX_LINE_CHARS = 220;

const normalizeLine = (value: string): string =>
  value.replace(/\s+/g, " ").trim();

const truncateLine = (value: string, maxChars: number): string => {
  if (value.length <= maxChars) {
    return value;
  }
  return `…${value.slice(-(maxChars - 1)).trimStart()}`;
};

const extractText = (message: SpeakingMessage): string => {
  if (Array.isArray(message.parts) && message.parts.length > 0) {
    const text = message.parts
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text as string)
      .join(" ")
      .trim();
    if (text) {
      return text;
    }
  }
  if (typeof message.content === "string") {
    return message.content.trim();
  }
  return "";
};

const collectRecentLines = (params: {
  messages: SpeakingMessage[];
  speaker: "partner" | "user";
  maxLines: number;
  maxChars: number;
}): string[] => {
  const lines: string[] = [];
  let usedChars = 0;

  for (let i = params.messages.length - 1; i >= 0; i -= 1) {
    const message = params.messages[i];
    if (message.role !== "user") {
      continue;
    }
    if (message.metadata?.speakingRequest === "suggest") {
      continue;
    }

    const isPartner = message.metadata?.speaker === "partner";
    const isUser = !isPartner;
    if (params.speaker === "partner" && !isPartner) {
      continue;
    }
    if (params.speaker === "user" && !isUser) {
      continue;
    }

    const raw = normalizeLine(extractText(message));
    if (!raw) {
      continue;
    }
    const line = truncateLine(raw, SPEAKING_SUGGESTION_MAX_LINE_CHARS);

    if (usedChars + line.length > params.maxChars && lines.length > 0) {
      break;
    }

    lines.push(line);
    usedChars += line.length;

    if (lines.length >= params.maxLines || usedChars >= params.maxChars) {
      break;
    }
  }

  return lines.reverse();
};

export const buildSpeakingSuggestionRequestText = (params: {
  messages: SpeakingMessage[];
  userDraft: string;
}): string | null => {
  const partnerLines = collectRecentLines({
    messages: params.messages,
    speaker: "partner",
    maxLines: SPEAKING_SUGGESTION_MAX_PARTNER_LINES,
    maxChars: SPEAKING_SUGGESTION_MAX_SIDE_CHARS,
  });
  const userLines = collectRecentLines({
    messages: params.messages,
    speaker: "user",
    maxLines: SPEAKING_SUGGESTION_MAX_USER_LINES,
    maxChars: SPEAKING_SUGGESTION_MAX_SIDE_CHARS,
  });

  const trimmedDraft = truncateLine(
    normalizeLine(params.userDraft),
    SPEAKING_SUGGESTION_MAX_LINE_CHARS
  );

  if (!partnerLines.length && !userLines.length && !trimmedDraft) {
    return null;
  }

  const block = (label: string, lines: string[]) => {
    if (!lines.length) {
      return `${label}\n- (none)`;
    }
    return `${label}\n${lines.map((line) => `- ${line}`).join("\n")}`;
  };

  return [
    "SPEAKING_SUGGESTION_REQUEST",
    "Use this structured context. Keep PARTNER and USER roles exactly as labeled.",
    block("PARTNER_RECENT:", partnerLines),
    block("USER_RECENT:", userLines),
    "USER_DRAFT_TO_IMPROVE:",
    trimmedDraft || "(none)",
    "END_SPEAKING_SUGGESTION_REQUEST",
  ].join("\n\n");
};

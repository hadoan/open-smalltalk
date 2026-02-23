import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { Badge } from "@corely/ui";
import { Card, CardContent } from "@corely/ui";
import { Input } from "@corely/ui";
import { Button } from "@corely/ui";
import { fetchCopilotHistory, useCopilotChatOptions } from "@/lib/copilot-api";
import { authClient } from "@/lib/auth-client";
import {
  closeRealtimeTranscriptionSession,
  startRealtimeTranscriptionSession,
  subscribeRealtimeTranscriptionSession,
  uploadRealtimeTranscriptionChunk,
} from "@/lib/speaking-assistant-api";
import { QuestionForm } from "@/shared/components/QuestionForm";
import { Markdown } from "@/shared/components/Markdown";
import { useRotatingStatusText } from "@/shared/components/chat/useRotatingStatusText";
import { type StatusPhase } from "@/shared/components/chat/statusTexts";
import { buildSpeakingSuggestionRequestText } from "@/shared/components/chat/speaking-context";
import {
  type CollectInputsToolInput,
  type CollectInputsToolOutput,
  type SpeakingAssistantConfig,
} from "@corely/contracts";
import { cn } from "@/shared/lib/utils";
import i18n from "@/shared/i18n";
import { useTranslation } from "react-i18next";

import {
  type ToolInvocationPart,
  type MessagePart,
  isToolPart,
  hasVisiblePart,
  hasVisibleText,
  renderPart,
} from "./chat/ChatParts";

export interface Suggestion {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}

export interface ChatProps {
  activeModule: string;
  locale?: string;
  placeholder?: string;
  suggestions?: Suggestion[];
  emptyStateTitle?: string;
  emptyStateDescription?: string;
  runId?: string;
  runIdMode?: "persisted" | "controlled";
  onRunIdResolved?: (runId: string) => void;
  onConversationUpdated?: () => void;
  focusMessageId?: string | null;
  requestData?: Record<string, unknown>;
  speakingConfig?: SpeakingAssistantConfig;
}

type SpeakerRole = "partner" | "user";
const TRANSCRIPTION_TIMESLICE_MS = 6_000;
const MIN_TRANSCRIPT_CHARS_FOR_SUGGEST = 12;

const createLocalMessageId = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
};

const normalizeTranscriptSentence = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

const formatLiveTranscriptForDisplay = (value: string, activeSpeaker: SpeakerRole): string => {
  const compact = value.replace(/\s+/g, " ").trim();
  const pieces = compact
    ? compact
        .split(/(?<=[.!?])\s+/)
        .map((part) => part.trim())
        .filter(Boolean)
    : [];

  const unique: string[] = [];
  const seen = new Set<string>();

  for (const piece of pieces) {
    const normalized = normalizeTranscriptSentence(piece);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    unique.push(piece);
  }

  const speakerLabel = activeSpeaker === "partner" ? "Partner" : "You";
  const lines = unique.slice(-6).map((line) => `${speakerLabel}: ${line}`);
  return lines.join("\n");
};

const shouldHideSpeakingBoilerplate = (part: MessagePart, speakingModeEnabled: boolean): boolean => {
  if (!speakingModeEnabled || part.type !== "text") {
    return false;
  }
  const text = part.text.toLowerCase();
  return text.includes("here are a couple of suggestions for your response");
};

export function Chat({
  activeModule,
  locale = "en",
  placeholder = "Type your message",
  suggestions = [],
  emptyStateTitle,
  emptyStateDescription,
  runId: controlledRunId,
  runIdMode = "persisted",
  onRunIdResolved,
  onConversationUpdated,
  focusMessageId,
  requestData,
  speakingConfig,
}: ChatProps) {
  const { t } = useTranslation();
  const [streamEventStarted, setStreamEventStarted] = useState(false);
  const [toolRequestPending, setToolRequestPending] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [isRecordingPartner, setIsRecordingPartner] = useState(false);
  const [isTranscribingPartner, setIsTranscribingPartner] = useState(false);
  const [livePartnerTranscript, setLivePartnerTranscript] = useState("");
  const [activeSpeaker, setActiveSpeaker] = useState<SpeakerRole>("partner");
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const previousStatusRef = useRef<string | undefined>(undefined);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const realtimeSessionIdRef = useRef<string | null>(null);
  const realtimeSseCloseRef = useRef<(() => void) | null>(null);
  const pendingChunkUploadsRef = useRef<Set<Promise<unknown>>>(new Set());
  const chunkSequenceRef = useRef(0);
  const fullTranscriptRef = useRef("");
  const consumedTranscriptLengthRef = useRef(0);
  const speakingModeEnabled = Boolean(speakingConfig);

  const handleStreamData = useCallback(
    (data: unknown) => {
      if (!data || typeof data !== "object") {
        return;
      }
      const payload = data as { type?: string; data?: { runId?: string } };
      const type = payload.type;
      if (type === "text-start" || type === "text-delta") {
        setStreamEventStarted(true);
      }
      if (type === "data-run" && payload.data?.runId) {
        onRunIdResolved?.(payload.data.runId);
      }
    },
    [onRunIdResolved]
  );

  const {
    options: chatOptions,
    runId,
    apiBase,
    workspaceId,
    accessToken,
  } = useCopilotChatOptions({
    activeModule,
    locale,
    runId: controlledRunId,
    runIdMode,
    onData: handleStreamData,
    requestData,
  });

  const chat = useChat(chatOptions);
  const [submittingToolIds, setSubmittingToolIds] = useState<Set<string>>(new Set());
  const [hydratedRunId, setHydratedRunId] = useState<string | null>(null);
  const [input, setInput] = useState("");

  // AI SDK v3 API - manage input state ourselves
  const messages = useMemo(() => chat.messages ?? [], [chat.messages]);
  const sendMessage = (chat as any).sendMessage;
  const addToolResult = (chat as any).addToolResult;
  const addToolApprovalResponse = (chat as any).addToolApprovalResponse;
  const setMessages = chat.setMessages;
  const status = (chat as any).status;
  const isLoading = status === "streaming" || status === "submitted";
  const roleConfig = {
    user: {
      label: i18n.t("assistant.userRole"),
      align: "items-end",
      badge: "accent" as const,
      bubble:
        "bg-accent text-accent-foreground border border-accent/30 shadow-[0_12px_30px_-20px_rgba(0,0,0,0.5)]",
      tail: "rounded-br-md",
    },
    assistant: {
      label: i18n.t("assistant.assistantRole"),
      align: "items-start",
      badge: "muted" as const,
      bubble:
        "bg-panel/80 text-foreground border border-border/70 shadow-[0_12px_30px_-22px_rgba(0,0,0,0.45)]",
      tail: "rounded-bl-md",
    },
    system: {
      label: i18n.t("assistant.systemRole"),
      align: "items-center",
      badge: "warning" as const,
      bubble:
        "bg-warning-muted text-warning border border-warning/30 shadow-[0_12px_30px_-24px_rgba(0,0,0,0.4)]",
      tail: "",
    },
  };

  const getRoleStyle = (role: string) =>
    roleConfig[role as keyof typeof roleConfig] ?? roleConfig.assistant;

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInput(e.target.value);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || !sendMessage) {
      return;
    }

    setStreamEventStarted(false);
    setToolRequestPending(false);
    sendMessage({
      role: "user",
      parts: [{ type: "text" as const, text: input }],
      metadata: speakingModeEnabled ? { speaker: "user" } : undefined,
    });
    setInput("");
    onConversationUpdated?.();
  };

  const buildSuggestionRequestText = useCallback(
    (
      contextMessages: Array<{
        role?: string;
        content?: unknown;
        parts?: Array<{ type?: string; text?: string }>;
        metadata?: { speaker?: string; speakingRequest?: string };
      }>
    ) =>
      buildSpeakingSuggestionRequestText({
        messages: contextMessages,
        userDraft: input,
      }),
    [input]
  );

  const appendTranscriptToChat = useCallback(
    (speaker: SpeakerRole, transcriptText: string) => {
      const text = transcriptText.trim();
      if (!text) {
        return null;
      }
      const message = {
        id: createLocalMessageId(),
        role: "user" as const,
        parts: [{ type: "text" as const, text }],
        metadata: { speaker },
      };
      setMessages((prev) => [...prev, message] as any);
      onConversationUpdated?.();
      return message;
    },
    [onConversationUpdated, setMessages]
  );

  const maybeSuggestFromContext = useCallback(
    (
      contextMessages: Array<{
        role?: string;
        content?: unknown;
        parts?: Array<{ type?: string; text?: string }>;
        metadata?: { speaker?: string; speakingRequest?: string };
      }>
    ) => {
      if (!speakingModeEnabled || !sendMessage) {
        return;
      }
      const requestText = buildSuggestionRequestText(contextMessages);
      if (!requestText) {
        return;
      }
      setStreamEventStarted(false);
      setToolRequestPending(false);
      sendMessage({
        role: "user",
        parts: [{ type: "text", text: requestText }],
        metadata: {
          speaker: "user",
          speakingRequest: "suggest",
        },
      });
      onConversationUpdated?.();
    },
    [buildSuggestionRequestText, onConversationUpdated, sendMessage, speakingModeEnabled]
  );

  const finalizeCurrentSpeakerTurn = useCallback(
    (speaker: SpeakerRole): string => {
      const fullTranscript = fullTranscriptRef.current;
      consumedTranscriptLengthRef.current = fullTranscript.length;
      const transcriptText = livePartnerTranscript.trim();
      if (!transcriptText) {
        setLivePartnerTranscript("");
        return "";
      }
      appendTranscriptToChat(speaker, transcriptText);
      setLivePartnerTranscript("");
      return transcriptText;
    },
    [appendTranscriptToChat, livePartnerTranscript]
  );

  const toggleSpeakingTurn = useCallback(() => {
    if (!speakingModeEnabled || isTranscribingPartner) {
      return;
    }
    const currentSpeaker = activeSpeaker;
    const nextSpeaker: SpeakerRole = currentSpeaker === "partner" ? "user" : "partner";
    const finalizedText = finalizeCurrentSpeakerTurn(currentSpeaker);

    if (
      currentSpeaker === "partner" &&
      nextSpeaker === "user" &&
      finalizedText.length >= MIN_TRANSCRIPT_CHARS_FOR_SUGGEST
    ) {
      const contextMessages = [
        ...(messages as unknown as Array<{
          role?: string;
          content?: unknown;
          parts?: Array<{ type?: string; text?: string }>;
          metadata?: { speaker?: string; speakingRequest?: string };
        }>),
        {
          role: "user",
          parts: [{ type: "text", text: finalizedText }],
          metadata: { speaker: "partner" },
        },
      ];
      maybeSuggestFromContext(contextMessages);
    }

    setActiveSpeaker(nextSpeaker);
  }, [
    activeSpeaker,
    finalizeCurrentSpeakerTurn,
    isTranscribingPartner,
    maybeSuggestFromContext,
    messages,
    speakingModeEnabled,
  ]);

  const liveTranscriptDisplay = useMemo(
    () => formatLiveTranscriptForDisplay(livePartnerTranscript, activeSpeaker),
    [activeSpeaker, livePartnerTranscript]
  );

  const openRealtimeTranscriptionStream = useCallback(
    (sessionId: string) => {
      const freshAccessToken = authClient.getAccessToken() ?? accessToken;
      realtimeSseCloseRef.current?.();
      realtimeSseCloseRef.current = subscribeRealtimeTranscriptionSession({
        apiBase,
        sessionId,
        accessToken: freshAccessToken,
        workspaceId,
        onUpdate: (snapshot) => {
          const fullTranscript = snapshot.text ?? "";
          fullTranscriptRef.current = fullTranscript;
          const consumed = Math.min(consumedTranscriptLengthRef.current, fullTranscript.length);
          const turnTranscript = fullTranscript.slice(consumed).trim();
          setLivePartnerTranscript(turnTranscript);
          if (snapshot.status === "error" && snapshot.error) {
            setRecordingError(snapshot.error);
          }
        },
        onError: (error) => {
          setRecordingError(
            error instanceof Error ? error.message : "Realtime transcription stream failed."
          );
        },
      });
    },
    [accessToken, apiBase, workspaceId]
  );

  const closeRealtimeTranscriptionStream = useCallback(() => {
    const close = realtimeSseCloseRef.current;
    if (close) {
      close();
      realtimeSseCloseRef.current = null;
    }
  }, []);

  const trackChunkUpload = useCallback((task: Promise<unknown>) => {
    pendingChunkUploadsRef.current.add(task);
    void task.finally(() => {
      pendingChunkUploadsRef.current.delete(task);
    });
  }, []);

  const markSubmitting = (id: string, value: boolean) => {
    setSubmittingToolIds((prev) => {
      const next = new Set(prev);
      if (value) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });
  };

  useEffect(() => {
    if (status === "submitted") {
      setStreamEventStarted(false);
    }
  }, [status]);

  useEffect(() => {
    if (!isLoading) {
      setStreamEventStarted(false);
      setToolRequestPending(false);
    }
  }, [isLoading]);

  useEffect(() => {
    const previousStatus = previousStatusRef.current;
    const wasLoading = previousStatus === "streaming" || previousStatus === "submitted";
    if (wasLoading && !isLoading) {
      onConversationUpdated?.();
    }
    previousStatusRef.current = status;
  }, [isLoading, onConversationUpdated, status]);

  useEffect(() => {
    // Reset messages immediately when runId changes
    if (hydratedRunId && hydratedRunId !== runId) {
      setMessages([]);
      setHydratedRunId(null);
    }

    let cancelled = false;
    void fetchCopilotHistory({ runId, apiBase, workspaceId, accessToken })
      .then((history) => {
        if (cancelled) {
          return;
        }
        if (!hydratedRunId || hydratedRunId !== runId) {
          setMessages(history as any);
          setHydratedRunId(runId);
        }
      })
      .catch((error) => {
        console.error("Failed to fetch copilot history:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, apiBase, hydratedRunId, runId, setMessages, workspaceId]);

  const lastUserIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user") {
        return i;
      }
    }
    return -1;
  }, [messages]);

  const assistantHasOutputAfterLastUser = useMemo(() => {
    if (lastUserIndex < 0) {
      return false;
    }
    return messages.slice(lastUserIndex + 1).some((message) => {
      if (message.role !== "assistant") {
        return false;
      }
      if (Array.isArray(message.parts) && message.parts.length > 0) {
        return (message.parts as MessagePart[]).some((part) => hasVisiblePart(part));
      }
      if (typeof message.content === "string") {
        return hasVisibleText(message.content);
      }
      return false;
    });
  }, [lastUserIndex, messages]);

  const responseStarted = streamEventStarted || assistantHasOutputAfterLastUser;
  const showWaitingStatus =
    (isLoading && !responseStarted) || (toolRequestPending && !streamEventStarted);
  const toolPhase: StatusPhase | undefined =
    showWaitingStatus && (toolRequestPending || submittingToolIds.size > 0) ? "tool" : undefined;

  const { text: statusText } = useRotatingStatusText({
    enabled: showWaitingStatus,
    phase: toolPhase,
    tone: "calm",
  });

  useEffect(() => {
    if (responseStarted) {
      setToolRequestPending(false);
    }
  }, [responseStarted]);

  useEffect(() => {
    if (!focusMessageId || !messages.some((message) => message.id === focusMessageId)) {
      return;
    }
    const element = document.querySelector(`[data-message-id="${focusMessageId}"]`);
    if (!element) {
      return;
    }
    element.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMessageId(focusMessageId);
    const timeoutId = window.setTimeout(() => {
      setHighlightedMessageId((current) => (current === focusMessageId ? null : current));
    }, 1600);
    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [focusMessageId, messages]);

  const addToolResultWithTracking = useCallback(
    async (params: { toolCallId: string; output: unknown; tool: string }) => {
      if (!addToolResult) {
        return;
      }
      setStreamEventStarted(false);
      setToolRequestPending(true);
      await Promise.resolve(addToolResult(params));
      onConversationUpdated?.();
    },
    [addToolResult, onConversationUpdated]
  );

  const addToolApprovalResponseWithTracking = useCallback(
    async (params: { id: string; approved: boolean; reason?: string }) => {
      if (!addToolApprovalResponse) {
        return;
      }
      setStreamEventStarted(false);
      setToolRequestPending(true);
      await Promise.resolve(addToolApprovalResponse(params));
      onConversationUpdated?.();
    },
    [addToolApprovalResponse, onConversationUpdated]
  );

  const stopPartnerRecorder = useCallback(
    async (opts?: { flushPartnerMessage?: boolean }) => {
      setIsTranscribingPartner(true);
      setIsRecordingPartner(false);
      const recorder = mediaRecorderRef.current;
      mediaRecorderRef.current = null;

      const stream = mediaStreamRef.current;
      mediaStreamRef.current = null;

      try {
        if (recorder && recorder.state !== "inactive") {
          await new Promise<void>((resolve) => {
            const onStop = () => resolve();
            recorder.addEventListener("stop", onStop, { once: true });
            try {
              recorder.requestData();
            } catch {
              // no-op
            }
            recorder.stop();
          });
        }

        while (pendingChunkUploadsRef.current.size > 0) {
          await Promise.allSettled(Array.from(pendingChunkUploadsRef.current));
        }

        const sessionId = realtimeSessionIdRef.current;
        realtimeSessionIdRef.current = null;
        if (sessionId) {
          try {
            const closed = await closeRealtimeTranscriptionSession(sessionId);
            fullTranscriptRef.current = closed.text ?? fullTranscriptRef.current;
          } catch {
            // best effort
          }
        }
      } finally {
        if (stream) {
          stream.getTracks().forEach((track) => track.stop());
        }
        closeRealtimeTranscriptionStream();
        setIsTranscribingPartner(false);
      }

      if (opts?.flushPartnerMessage) {
        finalizeCurrentSpeakerTurn(activeSpeaker);
      }
    },
    [activeSpeaker, closeRealtimeTranscriptionStream, finalizeCurrentSpeakerTurn]
  );

  const uploadChunk = useCallback(
    async (chunk: Blob) => {
      const sessionId = realtimeSessionIdRef.current;
      if (!sessionId) {
        return;
      }
      if (pendingChunkUploadsRef.current.size > 0) {
        return;
      }
      const sequence = chunkSequenceRef.current + 1;
      chunkSequenceRef.current = sequence;
      const task = uploadRealtimeTranscriptionChunk({
          sessionId,
          audio: chunk,
          partnerLang: speakingConfig?.partnerLang ?? "auto",
          sequence,
        });
      try {
        await task;
      } catch (error) {
        setRecordingError(
          error instanceof Error ? error.message : "Failed to upload audio chunk."
        );
      }
    },
    [speakingConfig?.partnerLang]
  );

  const togglePartnerRecording = useCallback(async () => {
    if (!speakingModeEnabled) {
      return;
    }

    if (isRecordingPartner) {
      await stopPartnerRecorder({ flushPartnerMessage: true });
      return;
    }

    try {
      setRecordingError(null);
      setIsTranscribingPartner(true);
      setLivePartnerTranscript("");
      fullTranscriptRef.current = "";
      consumedTranscriptLengthRef.current = 0;
      chunkSequenceRef.current = 0;

      const session = await startRealtimeTranscriptionSession();
      realtimeSessionIdRef.current = session.sessionId;
      setLivePartnerTranscript(session.text ?? "");
      openRealtimeTranscriptionStream(session.sessionId);

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const preferredMimeType = [
        "audio/webm;codecs=opus",
        "audio/webm",
      ].find((value) => MediaRecorder.isTypeSupported(value));

      const recorder = preferredMimeType
        ? new MediaRecorder(stream, { mimeType: preferredMimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          const task = uploadChunk(event.data);
          trackChunkUpload(task);
        }
      };
      recorder.start(TRANSCRIPTION_TIMESLICE_MS);
      setIsRecordingPartner(true);
    } catch (error) {
      setRecordingError(error instanceof Error ? error.message : "Could not access microphone.");
      setIsRecordingPartner(false);
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;
      const sessionId = realtimeSessionIdRef.current;
      realtimeSessionIdRef.current = null;
      if (sessionId) {
        try {
          await closeRealtimeTranscriptionSession(sessionId);
        } catch {
          // best effort
        }
      }
      closeRealtimeTranscriptionStream();
    } finally {
      setIsTranscribingPartner(false);
    }
  }, [
    closeRealtimeTranscriptionStream,
    isRecordingPartner,
    openRealtimeTranscriptionStream,
    speakingModeEnabled,
    stopPartnerRecorder,
    trackChunkUpload,
    uploadChunk,
  ]);

  const handleSuggestionSelect = useCallback((suggestion: string) => {
    setInput(suggestion);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(suggestion).catch(() => undefined);
    }
  }, []);

  useEffect(
    () => () => {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        recorder.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      closeRealtimeTranscriptionStream();
      const sessionId = realtimeSessionIdRef.current;
      realtimeSessionIdRef.current = null;
      if (sessionId) {
        void closeRealtimeTranscriptionSession(sessionId).catch(() => undefined);
      }
    },
    [closeRealtimeTranscriptionStream]
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="relative overflow-hidden rounded-3xl border border-border/60 bg-card/40 p-4 md:p-6 animate-fade-in">
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute -left-24 -top-24 h-72 w-72 rounded-full bg-accent/20 blur-3xl" />
          <div className="absolute -right-20 -top-8 h-72 w-72 rounded-full bg-warning/20 blur-3xl" />
          <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-background/70 to-transparent" />
        </div>
        <div className="relative space-y-6">
          {messages.length === 0 && suggestions.length > 0 ? (
            <div className="rounded-2xl border border-dashed border-border/60 bg-background/60 p-6 text-center space-y-4">
              <div className="mx-auto h-1 w-12 rounded-full bg-gradient-to-r from-accent to-warning" />
              {emptyStateTitle && (
                <h3 className="text-xl font-semibold text-foreground">{emptyStateTitle}</h3>
              )}
              {emptyStateDescription && (
                <p className="text-sm text-muted-foreground">{emptyStateDescription}</p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {suggestions.map((suggestion) => (
                  <Button
                    key={suggestion.label}
                    variant="outline"
                    size="lg"
                    className="h-auto w-full justify-start gap-3 rounded-2xl border-border/60 bg-background/70 px-4 py-3 text-left shadow-[0_12px_30px_-24px_rgba(0,0,0,0.5)] hover:border-border-strong"
                    onClick={() =>
                      handleInputChange({
                        target: { value: suggestion.value },
                      } as React.ChangeEvent<HTMLInputElement>)
                    }
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent/10 text-accent">
                      <suggestion.icon className="h-4 w-4" />
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-foreground">
                        {suggestion.label}
                      </div>
                      <div className="text-xs text-muted-foreground">{suggestion.value}</div>
                    </div>
                  </Button>
                ))}
              </div>
            </div>
          ) : null}

          <div className="space-y-6">
            {messages.map((m) => {
              const messageMetadata = (m as {
                metadata?: { speaker?: string; speakingRequest?: string };
              }).metadata;
              const isSuggestionRequestMessage = messageMetadata?.speakingRequest === "suggest";
              if (isSuggestionRequestMessage) {
                return null;
              }
              const partnerSpeaker =
                m.role === "user" &&
                typeof messageMetadata?.speaker === "string" &&
                messageMetadata?.speaker === "partner";
              const roleStyle = partnerSpeaker
                ? { ...getRoleStyle(m.role), label: "Partner" }
                : getRoleStyle(m.role);
              const normalizedParts = (
                m.parts?.length
                  ? (m.parts as MessagePart[])
                  : m.content
                    ? [{ type: "text", text: String(m.content) } as MessagePart]
                    : []
              ).filter(Boolean);
              const visibleParts = normalizedParts.filter((part) => {
                if (part.type.startsWith("data-")) {
                  return false;
                }
                if (shouldHideSpeakingBoilerplate(part, speakingModeEnabled)) {
                  return false;
                }
                return true;
              });

              if (visibleParts.length === 0) {
                return null;
              }

              return (
                <div
                  key={m.id}
                  data-message-id={m.id}
                  className={cn(
                    "flex flex-col gap-2 rounded-2xl p-2 transition-colors",
                    roleStyle.align,
                    highlightedMessageId === m.id ? "bg-accent/10" : ""
                  )}
                >
                  <div
                    className={cn(
                      "flex items-center gap-2",
                      m.role === "user" ? "flex-row-reverse" : "flex-row"
                    )}
                  >
                    <Badge
                      variant={roleStyle.badge}
                      className="uppercase tracking-[0.2em] text-[10px]"
                    >
                      {roleStyle.label}
                    </Badge>
                  </div>
                  <div className={cn("flex flex-col gap-2", roleStyle.align)}>
                    {visibleParts.map((p, idx) => {
                      const rendered = renderPart(p, {
                        addToolResult: addToolResult ? addToolResultWithTracking : undefined,
                        addToolApprovalResponse: addToolApprovalResponse
                          ? addToolApprovalResponseWithTracking
                          : undefined,
                        submittingToolIds,
                        markSubmitting,
                        onSuggestionSelect: handleSuggestionSelect,
                        speakingConfig,
                      });
                      if (!rendered) {
                        return null;
                      }
                      if (isToolPart(p)) {
                        return (
                          <div key={`${m.id}-${idx}`} className="w-full max-w-[min(720px,100%)]">
                            {rendered}
                          </div>
                        );
                      }
                      return (
                        <div
                          key={`${m.id}-${idx}`}
                          className={cn(
                            "max-w-[min(720px,100%)] rounded-2xl px-4 py-3 text-sm leading-relaxed backdrop-blur",
                            roleStyle.bubble,
                            roleStyle.tail
                          )}
                        >
                          {rendered}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {showWaitingStatus && statusText ? (
              <div className="flex items-center justify-center">
                <div className="flex flex-col items-center gap-2 text-xs text-muted-foreground">
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin rounded-full border-2 border-accent/30 border-t-accent"
                  />
                  <span aria-live="polite" aria-atomic="true">
                    {statusText}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-2">
        <div className="glass flex items-center gap-2 rounded-2xl p-2 shadow-[0_18px_60px_-36px_rgba(0,0,0,0.6)]">
          {speakingModeEnabled ? (
            <Button
              type="button"
              variant={isRecordingPartner ? "destructive" : "outline"}
              className="px-4"
              disabled={isTranscribingPartner || isLoading}
              onClick={() => {
                void togglePartnerRecording();
              }}
            >
              {isRecordingPartner ? "Stop Mic" : isTranscribingPartner ? "Starting..." : "Partner Mic"}
            </Button>
          ) : null}
          {speakingModeEnabled ? (
            <Button
              type="button"
              variant="outline"
              className="px-4"
              disabled={isTranscribingPartner || isLoading}
              onClick={toggleSpeakingTurn}
            >
              {activeSpeaker === "partner" ? "Partner speaking" : "You speaking"}
            </Button>
          ) : null}
          <Input
            value={input}
            onChange={handleInputChange}
            placeholder={placeholder}
            className="h-12 flex-1 border-transparent bg-transparent text-base shadow-none focus:border-transparent focus:ring-0"
            disabled={isLoading || isTranscribingPartner}
          />
          <Button
            type="submit"
            variant="accent"
            size="lg"
            className="px-6"
            disabled={!input || !input.trim() || isLoading || isTranscribingPartner}
          >
            {isLoading ? t("assistant.sending") : t("assistant.send")}
          </Button>
        </div>
        {speakingModeEnabled && isRecordingPartner ? (
          <div className="text-xs text-muted-foreground">
            Recording live. Toggle speaker to mark turns. Switching to You auto-suggests.
          </div>
        ) : null}
        {speakingModeEnabled && liveTranscriptDisplay ? (
          <div className="rounded-lg border border-border/60 bg-background/40 px-3 py-2 text-xs text-muted-foreground">
            <span className="mr-2 font-semibold uppercase tracking-[0.08em] text-foreground/80">
              Live Transcript
            </span>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans leading-relaxed">
              {liveTranscriptDisplay}
            </pre>
          </div>
        ) : null}
        {recordingError ? <div className="text-xs text-destructive">{recordingError}</div> : null}
      </form>
    </div>
  );
}

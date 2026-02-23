import { Injectable, Logger } from "@nestjs/common";
import type { EnvService } from "@corely/config";
import { streamText, convertToModelMessages, stepCountIs, tool, validateUIMessages } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { LanguageModelPort } from "../../application/ports/language-model.port";
import type { DomainToolPort } from "../../application/ports/domain-tool.port";
import { buildAiTools } from "../tools/tools.factory";
import type { ToolExecutionRepositoryPort } from "../../application/ports/tool-execution-repository.port";
import type { AuditPort } from "../../application/ports/audit.port";
import type { OutboxPort } from "@corely/kernel";
import { buildCollectInputsTool } from "../tools/interactive-tools";
import { type CopilotUIMessage } from "../../domain/types/ui-message";
import {
  CopilotDataPartSchemas,
  SpeakingAssistantAssistResultSchema,
  type SpeakingAssistantAssistResult,
  type SpeakingAssistantConfig,
} from "@corely/contracts";
import { type ObservabilityPort, type ObservabilitySpanRef } from "@corely/kernel";
import { type LanguageModelUsage, type StreamTextResult } from "ai";
import { type WorkspaceKind, PromptRegistry } from "@corely/prompts";
import { PromptUsageLogger } from "../../../../shared/prompts/prompt-usage.logger";
import { buildPromptContext } from "../../../../shared/prompts/prompt-context";
import { copilotMessageMetadataSchema } from "../../application/validation/copilot-message-metadata.schema";

export const normalizeSpeakingAssistToolOutput = (
  output: SpeakingAssistantAssistResult,
  config: SpeakingAssistantConfig
): SpeakingAssistantAssistResult => {
  const sameLanguage = config.partnerLang === config.userLang;
  return {
    ...output,
    translation: config.showTranslation ? output.translation : undefined,
    suggestions: output.suggestions.slice(0, config.suggestionsCount).map((suggestion) =>
      sameLanguage ? { ...suggestion, gloss: undefined } : suggestion
    ),
  };
};

export const buildSpeakingAssistantSystemPrompt = (config: SpeakingAssistantConfig) => {
  const sameLanguage = config.partnerLang === config.userLang;
  const translationRule = config.showTranslation
    ? sameLanguage
      ? `Set "translation" to a short paraphrase/clarification in ${config.userLang}.`
      : `Set "translation" to the partner utterance translated into ${config.userLang}.`
    : 'Set "translation" to undefined.';

  const modeRule = sameLanguage
    ? "Coach mode: suggestions must improve phrasing, clarity, politeness, and confidence while staying natural."
    : "Interpreter mode: suggestions must be direct, useful replies for the partner.";

  const glossRule = sameLanguage
    ? 'For each suggestion, omit "gloss" by default.'
    : `For each suggestion, set "gloss" in ${config.userLang}.`;

  return [
    "You are a speaking assistant for live conversations.",
    "If the latest user message is plain text, treat it as what the partner said.",
    "If the latest user message contains SPEAKING_SUGGESTION_REQUEST blocks, use the labels exactly:",
    "- PARTNER_RECENT: partner utterances.",
    "- USER_RECENT and USER_DRAFT_TO_IMPROVE: user-side replies/draft.",
    "Never swap partner and user roles.",
    `Partner language (listening + reply target): ${config.partnerLang}.`,
    `User language (translation + gloss target): ${config.userLang}.`,
    `Tone: ${config.tone}. Suggestions count: ${config.suggestionsCount}.`,
    modeRule,
    `Suggestions.text MUST be in ${config.partnerLang}.`,
    glossRule,
    translationRule,
    "You MUST call the tool `speaking_assist` exactly once with valid schema output.",
    "Suggestions must always be present, practical, and match the requested count.",
    "If uncertain/ambiguous, include at least one clarifying-question suggestion.",
    "Do not invent facts.",
    "After the tool call, provide a brief 1-2 sentence assistant reply in the user language.",
  ].join("\n");
};

@Injectable()
export class AiSdkModelAdapter implements LanguageModelPort {
  private readonly openai: ReturnType<typeof createOpenAI>;
  private readonly anthropic: ReturnType<typeof createAnthropic>;
  private readonly logger = new Logger(AiSdkModelAdapter.name);

  constructor(
    private readonly toolExecutions: ToolExecutionRepositoryPort,
    private readonly audit: AuditPort,
    private readonly outbox: OutboxPort,
    private readonly env: EnvService,
    private readonly observability: ObservabilityPort,
    private readonly promptRegistry: PromptRegistry,
    private readonly promptUsageLogger: PromptUsageLogger
  ) {
    this.openai = createOpenAI({
      apiKey: this.env.OPENAI_API_KEY || "",
    });
    this.anthropic = createAnthropic({
      apiKey: this.env.ANTHROPIC_API_KEY || "",
    });
  }

  async streamChat(params: {
    messages: CopilotUIMessage[];
    tools: DomainToolPort[];
    runId: string;
    tenantId: string;
    toolTenantId?: string;
    workspaceId?: string;
    userId: string;
    workspaceKind?: WorkspaceKind;
    environment?: string;
    observability: ObservabilitySpanRef;
    speakingConfig?: SpeakingAssistantConfig;
  }): Promise<{ result: StreamTextResult<any, any>; usage?: LanguageModelUsage }> {
    const toolTenantId = params.toolTenantId ?? params.tenantId;
    const aiTools = buildAiTools(params.tools, {
      toolExecutions: this.toolExecutions,
      audit: this.audit,
      outbox: this.outbox,
      tenantId: toolTenantId,
      workspaceId: params.workspaceId,
      runId: params.runId,
      userId: params.userId,
      observability: this.observability,
      parentSpan: params.observability,
    });

    const provider = this.env.AI_MODEL_PROVIDER;
    const modelId = this.env.AI_MODEL_ID;

    const model = provider === "anthropic" ? this.anthropic(modelId) : this.openai(modelId);

    let systemPromptText: string;
    let toolset: Record<string, any>;

    if (params.speakingConfig) {
      const speakingConfig = params.speakingConfig;
      const speakingAssistTool = tool({
        description:
          "Capture translation/paraphrase and partner-language suggestions for speaking assistant mode.",
        inputSchema: SpeakingAssistantAssistResultSchema,
        execute: async (input) => normalizeSpeakingAssistToolOutput(input, speakingConfig),
      });

      systemPromptText = buildSpeakingAssistantSystemPrompt(speakingConfig);
      toolset = {
        speaking_assist: speakingAssistTool,
      };

      this.observability.setAttributes(params.observability, {
        "prompt.id": "speaking-assistant.system",
        "prompt.version": "1",
      });
    } else {
      const promptContext = buildPromptContext({
        env: this.env,
        tenantId: toolTenantId,
        workspaceKind: params.workspaceKind,
        environmentOverride: params.environment,
      });

      const systemPrompt = this.promptRegistry.render("copilot.system", promptContext, {
        CUSTOMER_SEARCH_TOOL: "customer_search",
        INVOICE_CREATE_FROM_CUSTOMER_TOOL: "invoice_create_from_customer",
        COLLECT_INPUTS_TOOL: "collect_inputs",
      });
      this.observability.setAttributes(params.observability, {
        "prompt.id": systemPrompt.promptId,
        "prompt.version": systemPrompt.promptVersion,
        "prompt.hash": systemPrompt.promptHash,
      });
      this.promptUsageLogger.logUsage({
        promptId: systemPrompt.promptId,
        promptVersion: systemPrompt.promptVersion,
        promptHash: systemPrompt.promptHash,
        modelId,
        provider,
        tenantId: toolTenantId,
        userId: params.userId,
        runId: params.runId,
        purpose: "copilot.system",
      });

      const collectInputsDescription = this.promptRegistry.render(
        "copilot.collect_inputs.description",
        promptContext,
        {}
      );
      this.promptUsageLogger.logUsage({
        promptId: collectInputsDescription.promptId,
        promptVersion: collectInputsDescription.promptVersion,
        promptHash: collectInputsDescription.promptHash,
        modelId,
        provider,
        tenantId: toolTenantId,
        userId: params.userId,
        runId: params.runId,
        purpose: "copilot.tool.collect_inputs",
      });

      toolset = {
        ...aiTools,
        collect_inputs: buildCollectInputsTool(collectInputsDescription.content),
      };
      systemPromptText = systemPrompt.content;
    }

    this.logger.debug(`Starting streamText with ${Object.keys(toolset).length} tools`);

    const systemMessage: CopilotUIMessage = {
      id: `copilot-system-${params.runId}`,
      role: "system",
      parts: [
        {
          type: "text" as const,
          text: systemPromptText,
        },
      ],
    };

    const messagesWithIds = [systemMessage, ...params.messages].map((message, index) => ({
      ...message,
      id: message.id ?? `copilot-${params.runId}-${index}`,
    }));

    const normalizedMessages = messagesWithIds
      .map((message) => {
        const normalizeToolPart = (part: CopilotUIMessage["parts"][number]) => {
          if (!part || typeof part !== "object") {
            return part;
          }
          if (typeof part.type !== "string" || !part.type.startsWith("tool-")) {
            return part;
          }
          const toolPart = part as {
            type: string;
            state?: string;
            toolCallId?: string;
            input?: unknown;
            rawInput?: unknown;
            output?: unknown;
            result?: unknown;
            errorText?: string;
          };
          if (!toolPart.toolCallId) {
            return undefined;
          }
          if (toolPart.state === "output-available" && toolPart.output === undefined) {
            if (toolPart.result !== undefined) {
              return { ...toolPart, output: toolPart.result };
            }
            return {
              ...toolPart,
              state: "output-error",
              errorText: toolPart.errorText ?? "tool output missing",
              rawInput: toolPart.rawInput ?? {},
            };
          }
          if (toolPart.state !== "input-streaming" && toolPart.input == null) {
            if (toolPart.rawInput != null) {
              return { ...toolPart, input: toolPart.rawInput };
            }
            if (toolPart.state === "output-error") {
              return { ...toolPart, rawInput: {} };
            }
            return undefined;
          }
          return toolPart;
        };

        if (Array.isArray(message.parts) && message.parts.length > 0) {
          return {
            ...message,
            parts: message.parts
              .map(normalizeToolPart)
              .filter(
                (part): part is CopilotUIMessage["parts"][number] =>
                  Boolean(part) && typeof part === "object"
              ),
          };
        }
        const content = (message as { content?: unknown }).content;
        if (typeof content === "string") {
          return {
            ...message,
            parts: [{ type: "text" as const, text: content }],
          };
        }
        return undefined;
      })
      .filter(
        (message): message is CopilotUIMessage =>
          Boolean(message) && Array.isArray(message.parts) && message.parts.length > 0
      );

    const validatedMessages = await validateUIMessages<CopilotUIMessage>({
      messages: normalizedMessages,
      metadataSchema: copilotMessageMetadataSchema,
      dataSchemas: CopilotDataPartSchemas,
      tools: toolset,
    });

    const modelMessages = await convertToModelMessages(validatedMessages, {
      tools: toolset,
      ignoreIncompleteToolCalls: true,
    });

    const result = streamText({
      model,
      messages: modelMessages,
      tools: toolset,
      stopWhen: stepCountIs(5),
      experimental_telemetry: {
        isEnabled: true,
        functionId: "copilot.streamChat",
      },
    });

    let usage: LanguageModelUsage | undefined;
    try {
      usage = await result.usage;
    } catch (err) {
      this.logger.warn(`Failed to resolve usage: ${err}`);
    }

    return { result, usage };
  }
}

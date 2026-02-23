import { type CopilotUIMessage } from "../../domain/types/ui-message";
import { type DomainToolPort } from "./domain-tool.port";
import { type ObservabilitySpanRef } from "@corely/kernel";
import { type WorkspaceKind } from "@corely/prompts";
import { type LanguageModelUsage, type StreamTextResult } from "ai";
import { type SpeakingAssistantConfig } from "@corely/contracts";

export interface LanguageModelPort {
  streamChat(params: {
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
  }): Promise<{ result: StreamTextResult<any, any>; usage?: LanguageModelUsage }>;
}

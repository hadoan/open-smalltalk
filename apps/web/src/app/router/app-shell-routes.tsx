import React from "react";
import { Route } from "react-router-dom";
import { AppShell } from "../AppShell";
import { WorkspaceOnboardingPage } from "../../modules/workspaces";
import { RequireAuth } from "./require-auth";
import { appSettingsRoutes } from "./app-settings-routes";
import { CopilotPage } from "../../routes/copilot";
import { todoRoutes } from "../../modules/todos/routes";
import { AssistantPage } from "../../modules/assistant";

export const appShellRoutes = (
  <Route element={<RequireAuth />}>
    <Route element={<AppShell />}>
      <Route path="/onboarding" element={<WorkspaceOnboardingPage />} />
      <Route path="/assistant" element={<AssistantPage />} />
      <Route path="/assistant/t/:threadId" element={<AssistantPage />} />
      <Route path="/copilot" element={<CopilotPage />} />
      {todoRoutes}
      {appSettingsRoutes}
    </Route>
  </Route>
);

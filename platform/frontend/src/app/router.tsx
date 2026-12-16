// This file is part of Prometheus
// https://inl.gov/super-intelligence/prometheus/
//
// Copyright 2026 Battelle Energy Alliance, LLC
// All rights reserved, see NOTICE.txt for full restrictions
// https://github.com/idaholab/prometheus_core/blob/main/NOTICE.txt
//
// Licensed under the MIT License, please see LICENSE for details
// https://github.com/idaholab/prometheus_core/blob/main/LICENSE
//
// SPDX-License-Identifier: MIT

/**
 * The route table (React Router data mode). Paths come from ./paths; access
 * comes from the loaders in ./guards, which run before a route renders. To add
 * a screen: add its path to PATHS, a pages/PageX.tsx, and an entry here.
 */
import { createBrowserRouter, redirect, type LoaderFunctionArgs, type RouteObject } from "react-router";
import { prefetchAdminUsers } from "@/features/admin";
import { LayoutApp } from "@/layouts/LayoutApp";
import { PageAgentRegistry } from "@/pages/PageAgentRegistry";
import { PageApprovalQueue } from "@/pages/PageApprovalQueue";
import { PageArtifacts } from "@/pages/PageArtifacts";
import { PageDataManagement } from "@/pages/PageDataManagement";
import { PageError } from "@/pages/PageError";
import { PageJobsConsole } from "@/pages/PageJobsConsole";
import { PageLogin } from "@/pages/PageLogin";
import { PageNotFound } from "@/pages/PageNotFound";
import { PageOrgSettings } from "@/pages/PageOrgSettings";
import { PageProjectManagement } from "@/pages/PageProjectManagement";
import { PageProjectSettings } from "@/pages/PageProjectSettings";
import { PageSetup } from "@/pages/PageSetup";
import { PageWorkflows } from "@/pages/PageWorkflows";
import { guestOnly, requireAdmin, requireUser, setupOnly } from "./guards";
import { orgSettingsPath, PATHS } from "./paths";
import { StartupLoader } from "./startupLoader";

/** Org settings: the admin guard first, then start loading the users list (the
 * default tab) so it's usually there when the page paints. */
async function adminLoader(args: LoaderFunctionArgs) {
  await requireAdmin(args);
  prefetchAdminUsers();
  return null;
}

/** /admin was Org settings' address before it was renamed. Send old links
 * there, with a `?tab=` value moved into the path (/admin?tab=x goes to
 * /org-settings/x). The page sends an unknown tab on to Members & roles. */
function legacyAdminRedirect({ request }: LoaderFunctionArgs) {
  const tab = new URL(request.url).searchParams.get("tab");
  return redirect(tab ? orgSettingsPath(encodeURIComponent(tab)) : PATHS.orgSettings);
}

/** Child paths are relative to the shell's "/". */
const child = (path: string) => path.slice(1);

export const routes: RouteObject[] = [
  {
    errorElement: <PageError />,
    // Until the guards answer, the loader index.html painted stays on screen.
    hydrateFallbackElement: <StartupLoader />,
    children: [
      { path: PATHS.login, loader: guestOnly, element: <PageLogin /> },
      { path: PATHS.setup, loader: setupOnly, element: <PageSetup /> },
      {
        path: PATHS.home,
        loader: requireUser,
        element: <LayoutApp />,
        children: [
          // Home itself is rendered by LayoutApp, which keeps it mounted.
          { index: true, element: null },
          { path: child(PATHS.agentRegistry), element: <PageAgentRegistry /> },
          { path: child(PATHS.workflows), element: <PageWorkflows /> },
          { path: child(PATHS.approvalQueue), element: <PageApprovalQueue /> },
          { path: child(PATHS.artifacts), element: <PageArtifacts /> },
          { path: child(PATHS.projectManagement), element: <PageProjectManagement /> },
          { path: child(PATHS.dataManagement), element: <PageDataManagement /> },
          { path: child(PATHS.jobsConsole), element: <PageJobsConsole /> },
          // The tab is in the URL; /project-settings alone opens the first one.
          { path: `${child(PATHS.projectSettings)}/:tab?`, element: <PageProjectSettings /> },
          {
            path: `${child(PATHS.orgSettings)}/:tab?`,
            loader: adminLoader,
            element: <PageOrgSettings />,
          },
          { path: child(PATHS.legacyAdmin), loader: legacyAdminRedirect },
          { path: "*", element: <PageNotFound /> },
        ],
      },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}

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

/* Feature: running a workflow template from the Workflow Console.
 *
 * The console lists the workflow library the backend reads from the agent. In
 * the e2e stack that's the stub agent (platform/e2e/stub-client-agent), which
 * serves one template, the client-agent's golden Comprehensive Material
 * Analysis, with two required inputs. "Approve & Execute Pipeline" asks for
 * them, then starts the run as a chat turn with the template's workflow_id and
 * the values, in a new chat on Home. The stub answers that turn as it answers
 * every message, so the test sees the turn, not the workflow's result.
 *
 * Every test starts signed in as the e2e admin (global-setup.ts). */
import { expect, test } from "./fixtures";

// The stub's fixed answer (TEXT_ANSWER in platform/e2e/stub-client-agent/agent.py)
const STUB_ANSWER = "This is the e2e stub agent. It gives this same answer to every message.";

/**
 * Behavior: a template run from the console becomes a chat turn in a new chat.
 * - Given a signed-in user on the Workflow Console, with the stub's template selected,
 * - when they press "Approve & Execute Pipeline", fill in its required inputs and press Run,
 * - then Home opens with "Run Comprehensive Material Analysis" in the transcript,
 * - and the agent's reply appears after it, and the chat settles,
 * - and the turn's POST carried the workflow_id and the values.
 *
 * Why end-to-end: the run goes through nginx, the backend's chat route and the agent,
 * which a faked test would only restate.
 */
test("a template run from the Workflow Console starts a chat turn on Home", async ({ page }) => {
  await page.goto("/workflows");
  const main = page.getByRole("main");
  await main.getByRole("button", { name: "Approve & Execute Pipeline" }).click();

  const form = main.getByRole("form", { name: "Run inputs" });
  await form.getByLabel("Material ID").fill("SS316");
  await form.getByLabel("Coolant temperature (C)").fill("300");
  const sent = page.waitForRequest(
    (r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/chat/messages",
  );
  await form.getByRole("button", { name: "Run" }).click();

  const body = (await sent).postDataJSON();
  expect(body).toMatchObject({
    query: "Run Comprehensive Material Analysis",
    workflow_id: "comprehensive_material_analysis",
    workflow_inputs: { material_id: "SS316", "context.temperature_c": 300 },
  });
  await expect(page).toHaveURL(/\/$/);
  await expect(main.getByText("Run Comprehensive Material Analysis", { exact: true })).toBeVisible();
  await expect(main.getByText(STUB_ANSWER, { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(main.getByLabel("Assistant is thinking")).toHaveCount(0);
});

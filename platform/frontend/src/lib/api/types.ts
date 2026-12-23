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
 * TypeScript mirror of the backend wire contract.
 *
 * Hand-kept in sync with `backend/app/contract.py` (and `backend/CONTRACT.md`).
 * These are the shapes the `/api` client and the chat store code against. If the
 * backend contract changes, update this file + the store/adapter together.
 */

// --- Status + enums ---------------------------------------------------------

export type ChatStatus =
  | "needs_info"
  | "plan_ready"
  | "executing"
  | "completed"
  | "recommendation"
  | "answer"
  | "backgrounded"
  | "error";

export type RenderHint =
  | "pdf"
  | "image"
  | "json"
  | "ifc"
  | "cad"
  | "mesh"
  | "mermaid"
  | "thermal"
  | "report"
  | "html"
  | "code"
  | "table"
  | "reference"
  | "file"
  | "unknown";

export type FieldInputType =
  "text" | "number" | "email" | "password" | "date" | "datetime" | "textarea" | "select" | "checkbox";

// --- needs_info form schema -------------------------------------------------

export interface SelectOption {
  label: string;
  value: string;
}

export interface FormField {
  id: string;
  label: string;
  input_type: FieldInputType;
  required: boolean;
  options?: SelectOption[] | null;
  default?: unknown;
  help?: string | null;
  placeholder?: string | null;
  rows?: number | null;
  min?: number | null;
  max?: number | null;
  step?: number | null;
}

// --- artifacts --------------------------------------------------------------

export interface Citation {
  source?: string | null;
  section?: string | null;
  page?: string | null;
}

export interface ArtifactMeta {
  artifact_id: string;
  name: string;
  mime_type?: string | null;
  json_type?: string | null;
  description: string;
  uri?: string | null;
  tags: string[];
  json_body?: unknown;
  render_hint: RenderHint;
  /** Where to fetch the bytes: the conversation-scoped content route. Empty when the
   * backend knows no conversation, and absent on fixtures and samples; both fall back
   * to the session-scoped route. */
  content_url?: string;
  /** For a mesh artifact with a URI: where to fetch its MeshViewer props, converted on
   * first request. Empty for any other artifact, for a mesh without a URI, and when the
   * backend knows no conversation; the client then uses `json_body`, else offers a
   * download. Absent on fixtures and samples. */
  mesh_url?: string;
  citation?: Citation | null;
  producer_agent_id?: string | null;
  created_at?: string | null;
  /** `inline` in the message body (default) or `panel`: only in the side
   * artifact panel. Set by the producing agent; mirrors `ArtifactMeta.display`
   * in backend/app/contract.py. */
  display?: ArtifactDisplay;
}

export type ArtifactDisplay = "inline" | "panel";

// --- uploads ----------------------------------------------------------------

export interface UploadDescriptor {
  upload_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
}

/** One file the user attached to a turn, and whether DeepLynx saved it. Mirrors
 * `UploadStatus` in backend/app/contract.py. */
export interface UploadStatus {
  name: string;
  mime_type: string;
  size_bytes?: number | null;
  saved: boolean;
  /** Set only when saved. */
  artifact_id?: string | null;
  /** The shaped catalog entry, for the thumbnail and the viewer; `null` when the
   * file was not saved or the catalog does not hold it. */
  artifact?: ArtifactMeta | null;
}

// --- chat request / response ------------------------------------------------

export interface ChatMessageRequest {
  query: string;
  followup_answers?: Record<string, unknown> | null;
  plan_approved?: boolean;
  plan_rejected?: boolean;
  workflow_id?: string | null;
  /** Input values for the run that `workflow_id` starts, keyed by input path. */
  workflow_inputs?: Record<string, unknown> | null;
  /** How the user chose `workflow_id`: `composer` when attached to the message, whose inputs the model fills from `query`. */
  selection_source?: "composer" | null;
  upload_ids?: UploadDescriptor[] | null;
  /** Client-made id for this turn (see `backend/CONTRACT.md`, "Delivery"). */
  turn_id?: string | null;
}

export interface ChatMessageResponse {
  turn_id: string;
  status: ChatStatus;
  message?: string | null;
  // needs_info
  followup_questions?: FormField[] | null;
  // plan_ready
  plan?: Record<string, unknown> | null;
  auto_approve?: boolean;
  // completed | answer | recommendation | needs_info (outputs made before the form)
  artifacts?: ArtifactMeta[] | null;
  // completed | answer | recommendation
  report?: string | null;
  response_text?: string | null;
  recommended_materials?: string[] | null;
  follow_up_suggestions?: string[] | null;
  // backgrounded
  task_id?: string | null;
  // every status, when the turn carried files; never part of `artifacts`
  uploads?: UploadStatus[] | null;
}

// --- SSE events (discriminated on `type`) -----------------------------------

export interface StatusEvent {
  type: "status";
  turn_id: string;
  message: string;
  history?: string[] | null;
}

export interface TaskProgressEvent {
  type: "task_progress";
  task_id: string;
  message: string;
}

export interface TaskDoneEvent {
  type: "task_done";
  task_id: string;
  state: string;
  message?: string | null;
  response?: ChatMessageResponse | null;
}

/** A chat turn finished; `response` is the body its POST returned. */
export interface TurnDoneEvent {
  type: "turn_done";
  turn_id: string;
  response: ChatMessageResponse;
}

/** `GET /api/chat/turns/{turn_id}`. */
export interface TurnStateResponse {
  turn_id: string;
  state: "running" | "done";
  response?: ChatMessageResponse | null;
}

/** A running agent's yes/no question to the user (backend `Interaction`). */
export type InteractionState = "pending" | "accepted" | "declined" | "expired" | "cancelled";
export type InteractionResolvedBy = "user" | "timeout" | "agent" | "system";

export interface Interaction {
  id: string;
  kind: "approval";
  conversation_id: string;
  task_id: string;
  turn_id?: string | null;
  agent: string;
  skill: string;
  /** Markdown. */
  message: string;
  state: InteractionState;
  /** ISO-8601 UTC. */
  created_at: string;
  expires_at: string;
  resolved_at?: string | null;
  resolved_by?: InteractionResolvedBy | null;
}

export interface ApprovalRequestedEvent {
  type: "approval_requested";
  interaction: Interaction;
}

export interface ApprovalResolvedEvent {
  type: "approval_resolved";
  interaction_id: string;
  state: InteractionState;
  resolved_by: InteractionResolvedBy;
}

export type ServerEvent =
  | StatusEvent
  | TaskProgressEvent
  | TaskDoneEvent
  | ApprovalRequestedEvent
  | ApprovalResolvedEvent
  | TurnDoneEvent;

// --- auth / session / config ------------------------------------------------

export interface User {
  identifier: string;
  role: string;
  provider: string;
}

/** One permission a role grants, by name (see the backend's permission catalog). */
export interface MePermission {
  resource: string;
  action: string;
}

/** A role the signed-in user holds, with its permissions. The Admin role lists the whole catalog. */
export interface MeRole {
  id: string;
  name: string;
  is_admin: boolean;
  permissions: MePermission[];
}

/** A project where the signed-in user holds at least one role. */
export interface MeProject {
  id: string;
  name: string;
  roles: MeRole[];
}

/** An organization the signed-in user belongs to. */
export interface MeOrganization {
  id: string;
  name: string;
  /** Holds the organization's Admin role, so sees every project in it. Writes still need the platform admin role. */
  is_admin: boolean;
  roles: MeRole[];
  /** Only projects where the user holds a role; GET /api/organizations/{id}/projects lists every visible one. */
  projects: MeProject[];
}

/** GET /api/auth/me: the user, plus their memberships and role grants. Login and bootstrap return a plain User. */
export interface Me extends User {
  organizations: MeOrganization[];
}

export interface SetupStatus {
  needs_setup: boolean;
}

export interface AuthProvider {
  provider_id: string;
  display_name: string;
}

// --- admin: users -------------------------------------------------------------

export interface AdminUser {
  id: string;
  username: string;
  role: string;
  provider: string;
  external_subject?: string | null;
  email?: string | null;
  display_name?: string | null;
  is_active: boolean;
  created_at: string;
  last_login_at?: string | null;
}

export interface AdminUserCreate {
  username: string;
  password: string;
  role: string;
}

export interface AdminUserUpdate {
  role?: string;
  password?: string;
  is_active?: boolean;
  display_name?: string;
  email?: string;
}

// --- admin: signing keys -------------------------------------------------------

export interface SigningKey {
  id: string;
  kid: string;
  public_key_pem: string;
  is_active: boolean;
  created_at: string;
  retired_at?: string | null;
}

// --- admin: OIDC identity providers --------------------------------------------

export interface OidcProvider {
  id: string;
  provider_id: string;
  display_name: string;
  issuer_url: string;
  client_id: string;
  scopes: string;
  default_role: string;
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface OidcProviderCreate {
  provider_id: string;
  display_name: string;
  issuer_url: string;
  client_id: string;
  client_secret: string;
  scopes: string;
  default_role: string;
  is_enabled: boolean;
}

export interface OidcProviderUpdate {
  display_name?: string;
  issuer_url?: string;
  client_id?: string;
  client_secret?: string;
  scopes?: string;
  default_role?: string;
  is_enabled?: boolean;
}

// --- workflows ----------------------------------------------------------------

export type WorkflowComplexity = "complex" | "moderate" | "simple";

/** `local` for a client-agent workflow file, `agent_card` for a workflow an agent card declares. */
export type WorkflowSource = "local" | "agent_card";

/** One row of `GET /api/workflows` (`Workflow` in `contract.py`). */
export interface Workflow {
  /** The library id; the value `ChatMessageRequest.workflow_id` takes to run it. */
  workflow_id: string;
  name: string;
  summary: string;
  /** `General` when none is set. */
  category: string;
  version: string;
  source: WorkflowSource;
  owner: string | null;
  complexity: WorkflowComplexity | null;
  estimated_runtime_seconds: number | null;
  /** Raw speed-up over the manual baseline, e.g. 2.0; the UI formats "2.0x". */
  speedup: number | null;
  /** Whether chat pauses for the user's approval before the workflow runs. */
  requires_approval: boolean;
  /** Distinct agents over the `skill` nodes. */
  agent_count: number;
  checkpoint_count: number;
}

export interface GraphNodeInput {
  port: string;
  source: string | null;
  optional: boolean;
}

export interface GraphNode {
  node_id: string;
  kind: "skill" | "checkpoint" | "qa_gate";
  skill_id: string | null;
  /** The skill's name from its agent card when known, else the step id. */
  label: string;
  /** Null when no registered agent serves the skill. */
  agent_name: string | null;
  /** Whether the step's output is the workflow's result. */
  is_final: boolean;
  inputs: GraphNodeInput[];
}

/** `data` when the target reads the source's output, `order` when it only runs after it. */
export type GraphEdgeKind = "data" | "order";

export interface GraphEdge {
  edge_id: string;
  from_node: string;
  to_node: string;
  kind: GraphEdgeKind;
  /** The target input port of a `data` edge; null for an `order` edge. */
  port: string | null;
}

export interface WorkflowGraph {
  workflow_id: string;
  mode: "dag" | "sequential" | "parallel";
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** One workflow input as a form field: `id` is the input path; `unit` and `example` are null when unknown. */
export interface WorkflowInputField extends FormField {
  unit: string | null;
  example: unknown;
}

/** The inputs a workflow declares, as form fields: the required ones, then the optional ones. */
export interface WorkflowInputs {
  required: WorkflowInputField[];
  optional: WorkflowInputField[];
}

/** `GET /api/workflows/{workflow_id}`: one template with its inputs and graph. */
export interface WorkflowDetail extends Workflow {
  inputs: WorkflowInputs;
  graph: WorkflowGraph;
}

/** `GET /api/workflows`. `available` is false when the client-agent workflow library is
 * unreachable or off; `workflows` is then empty (200, as `GET /api/agents`). */
export interface WorkflowListResponse {
  available: boolean;
  workflows: Workflow[];
}

/** Body of `POST /api/sessions` (`CreateSessionRequest` in `contract.py`).
 *
 * Rebind ordering: the server applies a rebind (`POST /sessions`, `/resume`) only
 * if its `bind_seq` is greater than the last one it applied, so a slow, superseded
 * request cannot rebind the session after a newer one. A superseded create still
 * answers 200 with a fresh `conversation_id` that is not bound; discard it. */
export interface CreateSessionRequest {
  profile?: string;
  bind_seq?: number;
}

export interface ConversationResumeRequest {
  bind_seq?: number;
}

export interface SessionResponse {
  conversation_id: string;
  profile: string;
  chat_intro: string;
  chat_suggestion_title: string;
  workflow_suggestions: string[];
  auto_approve_steps: boolean;
}

export interface ChatProfile {
  name: string;
  markdown_description: string;
  icon?: string | null;
}

export interface ConfigResponse {
  profiles: ChatProfile[];
  chat_intro: string;
  chat_suggestion_title: string;
  workflow_suggestions: string[];
  auto_approve_steps: boolean;
  max_upload_bytes: number;
}

// --- slash commands ---------------------------------------------------------

export interface SlashCommand {
  /** The command's name, without the leading `/`. */
  name: string;
  /** How to type the command, such as `/tasks [id]`. */
  usage: string;
  description: string;
  kind: "builtin" | "workflow";
}

export interface CommandListResponse {
  /**
   * False when the client-agent could not list its commands (unreachable,
   * non-2xx, or a malformed body); `commands` is then empty.
   */
  available: boolean;
  commands: SlashCommand[];
}

// --- history ----------------------------------------------------------------

export interface ConversationSummary {
  conversation_id: string;
  title: string;
  query: string;
  status: string;
  timestamp: string;
  pending: boolean;
}

export interface ConversationHistoryResponse {
  available: boolean;
  conversations: ConversationSummary[];
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  /** Ids of the artifacts this turn produced, resolved in the detail's `artifacts`. */
  artifact_ids: string[];
  /** The files the user attached to this turn, saved or not. User turns only. */
  uploads: UploadStatus[];
}

export interface ConversationDetailResponse {
  conversation_id: string;
  title: string;
  profile: string;
  auto_approve_steps: boolean;
  messages: ConversationMessage[];
  artifacts: ArtifactMeta[];
}

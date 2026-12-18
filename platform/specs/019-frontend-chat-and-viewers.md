# 019 - Frontend chat and artifact viewers

status: implemented
sources: frontend/src/features/chat/ (Chat.tsx, store/chat.ts, store/openConversation.ts, store/pendingHistoryRow.ts, store/transcriptArtifacts.ts, store/turnId.ts, slashCommands.ts, SlashCommandMenu.tsx, ChatHistory.tsx, ChatHistoryItem.tsx, FollowupForm.tsx, WelcomeScreen.tsx, SuggestionCard.tsx, useChatType.ts), frontend/src/lib/api/events.ts, frontend/src/features/dashboard/ (LayoutHome.tsx, StatusPanel.tsx), frontend/src/features/artifacts/, frontend/src/lib/ (highlight/, table/csv.ts, mime.ts), frontend/src/dev/viewer-playground/, frontend/src/config.ts, frontend/e2e/full/ (chat, viewers)
depends-on: 005, 006, 007, 008, 009, 010, 011, 013, 018

## Purpose
The Home screen's chat: it opens a session, sends turns and settles each exactly once from its POST reply or `turn_done` event,
renders forms, plans and progress, and lists past conversations; the status panel and artifact layer show each `ArtifactMeta` in its viewer.

## Requirements
- PLT-REQ-019-01: On Home mount the chat store MUST load `GET /api/config`, then resume the tab's remembered conversation or create a session with the
  chat-type profile ("Beginner Chat" or "Advanced Chat"), then open the `/api/events` stream with credentials.
- PLT-REQ-019-02: The open conversation id MUST be kept in `sessionStorage["prometheus.openConversationId"]`, per tab; a reload MUST resume it, a 404
  on resume MUST forget it and start a new session, and any other failure MUST keep it; a throwing storage MUST NOT break bootstrap.
- PLT-REQ-019-03: Every session rebind (create, resume, new chat) MUST send a strictly increasing `bind_seq`, and a rebind superseded by a newer one
  MUST apply neither its transcript, its conversation id nor its error.
- PLT-REQ-019-04: Each turn MUST carry a fresh v4 `turn_id`, from `crypto.randomUUID()` or, where that is missing (plain http), built from
  `crypto.getRandomValues()`.
- PLT-REQ-019-05: A turn MUST settle exactly once, from whichever of its POST reply or matching `turn_done` arrives first; the second copy, another
  tab's `turn_done` and a stopped turn's late reply MUST be ignored.
- PLT-REQ-019-06: The store MUST await at most one turn per conversation and any number across conversations; while the on-screen conversation awaits,
  sends, follow-up submits and plan decisions MUST be refused and the composer MUST keep the draft.
- PLT-REQ-019-07: A turn that settles while its conversation is not on screen MUST add nothing to the transcript and only refresh the history list;
  reopening a conversation whose turn still runs MUST show its reply when it settles.
- PLT-REQ-019-08: A POST that fails with a network error, 409, 502, 503 or 504 MUST read `GET /api/chat/turns/{turn_id}` once: `done` settles it, 404
  ends it with "Error communicating with agent.", and `running` or a failed lookup arms a re-check after `TURN_LEASE_MS` (60 s) plus 5 s.
- PLT-REQ-019-09: Each awaited turn MUST get at most `MAX_RECHECKS` (2) re-checks, one pending at a time, none while its POST is in flight, cancelled
  when the turn settles or stops; every event-stream (re)connect MUST look up each awaited turn once, leaving a 404 to a POST still in flight.
- PLT-REQ-019-10: Any other failed POST MUST end the turn with "Error communicating with agent: <message>", and a send before any conversation is open
  MUST show an error and send nothing.
- PLT-REQ-019-11: `status` events MUST update only the on-screen conversation's awaited turn's progress step; Stop MUST end only that turn client-side
  and mark its step done.
- PLT-REQ-019-12: A closed event stream MUST probe `GET /api/auth/me`: 401/403 sets `authLost` (spec 018 then ends the session as lost), anything else
  appends a "Live updates stopped" message; a stream error while it retries on its own MUST do nothing.
- PLT-REQ-019-13: `status` `answer` and `recommendation` (`response_text`), and `completed` (`report`) MUST render an assistant message with its
  inline artifacts, recommended materials and one button per follow-up suggestion that sends that text.
- PLT-REQ-019-14: A `needs_info` reply with questions MUST render the message, the artifacts the turn produced before pausing, then a form; with no
  questions it MUST render as a plain assistant message with those artifacts.
- PLT-REQ-019-15: The follow-up form MUST render each `FormField` by `input_type`, disable Submit while a required field is empty, and submit
  `followup_answers` keyed by field id, after which the form stays disabled.
- PLT-REQ-019-16: A `plan_ready` reply MUST show its steps with Approve and Reject, which send `plan_approved`/`plan_rejected`; with `auto_approve` it
  MUST send approval at once and show no buttons.
- PLT-REQ-019-17: `executing` and `backgrounded` replies MUST show a progress step; a backgrounded task's `task_progress` updates it and its
  `task_done` closes it and applies the task's response or error.
- PLT-REQ-019-18: Files MUST attach by drop or file picker through `POST /api/uploads`, one chip each; a file over `max_upload_bytes` (default 100
  MiB) MUST show a limit error and not upload, and uploads MUST be refused while a turn runs or a conversation resumes; a file dropped outside the
  composer MUST NOT open in the browser, and a text or link drag MUST NOT show the drop target.
- PLT-REQ-019-19: Typing `/` as the whole first token MUST open the slash menu, fetching `GET /api/commands` once per Chat mount and again only after
  a failure; `available: false` or an error MUST show the unavailable text, and an empty match MUST show "No matching commands.".
- PLT-REQ-019-20: The slash menu MUST filter by case-insensitive name prefix in list order; ArrowUp/Down move (wrapping), Tab or Enter complete to
  `/<name> `, Esc closes, a mouse press completes and keeps focus, Shift+Enter neither completes nor sends; Enter on a command typed in full (ignoring
  case), or with no option to complete, MUST send the input as typed.
- PLT-REQ-019-21: With no messages Chat MUST show the welcome screen with `chat_intro` and `chat_suggestion_title` from config (falling back to
  `src/config.ts`), suggestion cards only for the Beginner chat type (a click sends its text), and "Loading conversation…" instead while a resume is
  in flight.
- PLT-REQ-019-22: The chat history MUST list `GET /api/conversations/recent`, refetched whenever `historyVersion` changes; opening a row MUST go Home
  and resume it, and the row being resumed MUST show as active.
- PLT-REQ-019-23: A new chat awaiting its first reply and missing from the server list MUST show as a local pending row at the top until the server
  lists its id; while any row is pending the list MUST be polled every 8 s.
- PLT-REQ-019-24: History rows MUST offer rename (`PATCH`) and delete (`DELETE`) and show the backend's message on failure; an unavailable list MUST
  show the header only.
- PLT-REQ-019-25: A resumed conversation MUST give each assistant turn exactly the catalog artifacts named by its `artifact_ids`, each once, skipping
  ids the catalog lacks; catalog entries no turn names MUST NOT render.
- PLT-REQ-019-26: Message bodies MUST render only artifacts whose `display` is not `panel`.
- PLT-REQ-019-27: The status panel's Artifacts tab MUST list every artifact of the on-screen transcript once by `artifact_id`; code, report, json,
  table, image and pdf open in the panel with "All artifacts" back, and any other kind links to its content URL.
- PLT-REQ-019-28: A panel-only, panel-viewable artifact that arrives live MUST open itself on the Artifacts tab, expanding a collapsed panel; ones
  present at mount or loaded with a resume MUST NOT, and of several the newest opens.
- PLT-REQ-019-29: `artifactToElement` MUST map `render_hint` to one element and stamp `props.artifact_id`, overriding any manifest's own; file-backed
  kinds use `GET /api/artifacts/{id}/content` as their URL.
- PLT-REQ-019-30: A `mesh` artifact MUST mount the mesh viewer only when `json_body` carries `baseUrl`, `manifest` or `datasetId`, else render a file
  download; `json`, `code`, `table` and `report` MUST use an inline string or JSON body when present and otherwise fetch the content URL.
- PLT-REQ-019-31: `ElementList` MUST drop repeat deliveries keyed by element type and the artifact id, else the artifact URL, else the element id
  (compared exactly), never by display name or filename.
- PLT-REQ-019-32: Each element MUST render inside an error boundary that shows "Viewer crashed." on a throw, and a kind with no viewer MUST show a
  download card saying "No viewer available yet".
- PLT-REQ-019-33: The JSON viewer MUST show "Loading…" while fetching, an error row on failure, "Empty file" for an empty body, raw text with an
  "unparsed" badge for invalid JSON, and Copy only once the body is loaded.
- PLT-REQ-019-34: The table viewer MUST parse CSV/TSV (quoted fields, CRLF/CR, BOM, detected tab or semicolon delimiter, TSV known by name or MIME),
  sort by column with numbers before text, draw at most 1000 rows, and open files over 5,000,000 characters as raw text.
- PLT-REQ-019-35: The code viewer MUST pick a language by MIME type, then whole file name, then extension (checking the URI before the name), leave
  `application/json` to the JSON viewer, and render unknown, empty or oversized input unhighlighted; Copy MUST copy the raw source.
- PLT-REQ-019-36: The Mermaid, IFC and mesh viewers MUST follow the app theme (`data-theme`), redrawing or recoloring on a theme switch.
- PLT-REQ-019-37: The viewer playground (`/dev/viewers/`) MUST render each `cases/*.case.ts` through `artifactsToElements` and `ElementList`, answer
  mapped `/api/` paths from the shared samples, 404 other `/api/` paths, pass other URLs through, and MUST NOT be in the app build.

## Behavior
- PLT-BEH-019-01: GIVEN a turn whose POST is dropped WHEN its `turn_done` arrives THEN its reply shows once and the composer is free.
- PLT-BEH-019-02: GIVEN a running turn in conversation A WHEN the user opens New chat and sends there THEN both turns run, and A's reply appears only when A is reopened.
- PLT-BEH-019-03: GIVEN a lookup answering `running` WHEN the lease passes and the next lookup is 404 THEN the turn ends with an error and nothing polls further.
- PLT-BEH-019-04: GIVEN `/he` in the composer WHEN the user presses Tab THEN the input reads `/help ` and nothing is sent.
- PLT-BEH-019-05: GIVEN one reply carrying two artifacts both named `plot.png` with different ids WHEN it renders THEN both images show.
- PLT-BEH-019-06: GIVEN the full stack and the stub agent WHEN the user asks for a mesh, IFC, diagram or JSON sample THEN its viewer opens in the reply and draws or lists its content.

## Interfaces
- `@/features/chat`: `Chat`, `ChatHistory`, `ChatTypeSelect`, `chatStore` (`bootstrap`, `connect`, `disconnect`, `sendTurn`, `submitFollowup`,
  `decidePlan`, `stop`, `reset`, `loadConversation`, `suspendForReauth`, `clear`), `useChatState`, `useAuthLost`, `ChatState`, `chatProfileName`, `useChatType`.
- `openEventStream(handlers): () => void` (`lib/api/events.ts`), listening for `status`, `task_progress`, `task_done`, `turn_done`; `onError({closed})`.
- `@/features/artifacts`: `ElementList`, `artifactToElement`, `artifactsToElements`, `inlineArtifacts`, `isPanelOnly`, `AnyElement`. `@/features/dashboard`: `LayoutHome`.
- Adapter output: custom elements `IFCViewer`, `MeshViewer`, `MermaidViewer`, `CollapsibleJson`, `ThermalAnalysisViewer`, `ReportViewer`, `CodeViewer`, `TableViewer`, `ReferenceViewer`; `image`, `pdf`, `file` elements.
- Storage: `sessionStorage["prometheus.openConversationId"]`, `localStorage["prometheus.chatType"]` (`Beginner` | `Advanced`, default Beginner).
- `src/config.ts`: fallback `chatIntro`, `chatSuggestionTitle`, `workflowSuggestions`. A `?prompt=` query prefills the composer once (never sent) and is removed.
- Playground: `ViewerCase {title, note, viewer, artifact, files}`, `resolveSample`, `installSampleFetch`, `@viewer-samples` alias to `e2e/samples/`.
- Backend endpoints used, owned elsewhere: config, sessions (005); chat, turns (006); events (007); conversations (008); uploads (009); artifacts (010); mesh (011); commands (013).

## Constraints
- Chat state, the stream and the history list stay outside RTK Query (`useSyncExternalStore` stores and `lib/api/client.ts`).
- The IFC, mesh, Mermaid and code viewers load lazily in production builds; the IFC viewer fetches web-ifc from unpkg, so it needs network access.

## Out of scope / Non-goals
- Approval cards for `request_user_approval` (spec 014); this spec covers only the plan Approve/Reject of `plan_ready` turns.
- Server-side stop: Stop is client-only, as no cancel endpoint exists.
- The status panel's Active Jobs tab, which only shows an empty state.
- Mesh `representation` (never read) and per-block visibility after load: both need a backend pipeline change.

## Open questions
- No test yet: PLT-REQ-019-12, PLT-REQ-019-13, PLT-REQ-019-15, PLT-REQ-019-17, PLT-REQ-019-21, PLT-REQ-019-22, PLT-REQ-019-23, PLT-REQ-019-24, PLT-REQ-019-32.
- The JSON viewer header shows `CollapsibleJson`, not the file name (PPLT-467); image, PDF, code, table, report, thermal and reference viewers have no playground case or e2e test (PPLT-468).
- `classifyElement` still maps Chainlit-era names (`FollowUpSuggestions`, `PlanViewer`, `SVGViewer`) that the adapter never emits: dead paths.

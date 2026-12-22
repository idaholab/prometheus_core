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

/* Drops on the chat composer, through a live <Chat> with the chat store and the API
 * client mocked. The config, the slash commands, uploads and resuming a conversation go
 * through the RTK Query cache, so a fetch stub (`server` below) answers them under a
 * Provider of a fresh store. Each describe block covers one test-plan entry and shares the
 * render helper, the store state and the stub. A test that sets `mocks.realStore` renders
 * the real store's state instead, driven through the fake API. */
import { createRef } from "react";
import { Provider } from "react-redux";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type {
  ArtifactMeta,
  ChatMessageRequest,
  ChatMessageResponse,
  CommandListResponse,
  ConfigResponse,
  ConversationDetailResponse,
  Interaction,
  SlashCommand,
  UploadDescriptor,
  TurnDoneEvent,
  UploadStatus,
  WorkflowDetail,
} from "@/lib/api/types";
import { OTHER, OTHER_DETAIL, SEED, SEED_DETAIL } from "@/test/workflowFixtures";
import { baseApi } from "@/lib/api/baseApi";
import { ApiError } from "@/lib/api/client";
import { appStore, createAppStore } from "@/lib/api/store";
import { eventStream } from "@/lib/api/stream";
import { approvalsApi } from "@/features/user-approval";
import { chatStore, useChatState, type ChatState } from "./store/chat";
import { Chat } from "./Chat.tsx";
import { selectProject } from "@/features/shell";

/** The `turn_id` of the newest POST: the store settles only the turn it sent (PR #382). */
const sentTurnId = (): string => mocks.sendMessage.mock.calls.at(-1)?.[0]?.turn_id ?? "";

type ComposerState = Pick<ChatState, "items" | "awaiting" | "resumingConversationId" | "conversationId">;

const mocks = vi.hoisted(() => ({
  state: {} as ComposerState,
  sendTurn: vi.fn(),
  sendMessage: vi.fn<(body: ChatMessageRequest) => Promise<ChatMessageResponse>>(),
  /** The handlers the app's event stream passed to `openEventStream`, so a test can send `turn_done`. */
  stream: {} as { onTurnDone?: (e: TurnDoneEvent) => void },
  /** When set, <Chat> reads and drives the real store instead of `state` and `sendTurn`. */
  realStore: false,
}));

vi.mock("./store/chat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./store/chat")>();
  return {
    ...actual,
    useChatState: () => {
      const real = actual.useChatState();
      return mocks.realStore ? real : mocks.state;
    },
    chatStore: {
      ...actual.chatStore,
      sendTurn: (...args: Parameters<typeof actual.chatStore.sendTurn>) =>
        mocks.realStore ? actual.chatStore.sendTurn(...args) : mocks.sendTurn(...args),
    },
  };
});
vi.mock("@/lib/api/events", () => ({
  openEventStream: (handlers: { onTurnDone?: (e: TurnDoneEvent) => void }) => {
    mocks.stream = handlers;
    return () => {};
  },
}));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const { artifactContentUrl } = await importOriginal<typeof import("@/lib/api/client")>();
  class StubApiError extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
      this.name = "ApiError";
    }
  }
  return {
    ApiError: StubApiError,
    api: {
      sendMessage: mocks.sendMessage,
    },
    artifactContentUrl,
  };
});

// jsdom has no ResizeObserver; Chat observes the message list once it has messages.
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
// jsdom has no matchMedia or Element.scrollTo; Chat scrolls to the latest turn when items change.
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
Element.prototype.scrollTo = () => {};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** The multipart `file` field of a POST /api/uploads, as the stub receives it. */
interface UploadedPart {
  name: string;
  type: string;
  size: number;
}
const partOf = (file: File): UploadedPart => ({ name: file.name, type: file.type, size: file.size });

/** The FormData each request was built from. Node 24's undici does not read a jsdom File,
 * so it serializes the part empty and `request.formData()` then rejects; the stub reads
 * the form that fetchBaseQuery handed to `new Request` instead of the serialized body. */
const formOf = new WeakMap<Request, FormData>();
vi.stubGlobal(
  "Request",
  class extends Request {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(input, init);
      if (init?.body instanceof FormData) formOf.set(this, init.body);
    }
  },
);

const CONFIG: ConfigResponse = {
  profiles: [],
  chat_intro: "",
  chat_suggestion_title: "",
  workflow_suggestions: [],
  auto_approve_steps: false,
  max_upload_bytes: 100 * 1024 * 1024,
};

/** What the backend answers. Each test sets the parts it reads. */
const server = {
  config: CONFIG,
  commands: vi.fn<() => Promise<Response>>(),
  upload: vi.fn<(part: UploadedPart) => Promise<Response>>(),
  /** The conversation that POST /api/conversations/{id}/resume returns. */
  conversation: null as ConversationDetailResponse | null,
  /** What GET /api/interactions?state=pending returns: Chat's approval cards load it. */
  pending: [] as Interaction[],
  /** GET /api/workflows, which the add menu lists. */
  workflows: vi.fn<() => Promise<Response>>(),
  /** GET /api/workflows/{id}, which the input hint reads. */
  details: {} as Record<string, WorkflowDetail>,
};

const fetchMock = vi.fn<typeof fetch>(async (input) => {
  const request = input as Request;
  const call = `${request.method} ${new URL(request.url).pathname}`;
  if (call === "GET /api/config") return json(server.config);
  if (call === "GET /api/commands") return server.commands();
  if (call === "GET /api/interactions") return json(server.pending);
  if (call === "GET /api/workflows") return server.workflows();
  const detail = /^GET \/api\/workflows\/([^/]+)$/.exec(call);
  if (detail && server.details[decodeURIComponent(detail[1])]) {
    return json(server.details[decodeURIComponent(detail[1])]);
  }
  if (call === "POST /api/uploads") {
    const file = formOf.get(request)?.get("file");
    if (file == null || typeof file === "string") return json({ detail: "No file field" }, 422);
    return server.upload(partOf(file));
  }
  if (
    server.conversation &&
    call === `POST /api/conversations/${server.conversation.conversation_id}/resume`
  ) {
    return json(server.conversation);
  }
  return json({ detail: `No stub for ${call}` }, 404);
});
vi.stubGlobal("fetch", fetchMock);

/** "METHOD /path" of every request the stub received, in order. */
function requests(): string[] {
  return fetchMock.mock.calls.map(([input]) => {
    const request = input as Request;
    return `${request.method} ${new URL(request.url).pathname}`;
  });
}

/** Waits until the stub has received `count` uploads. */
const uploadsReceived = (count: number) => waitFor(() => expect(server.upload).toHaveBeenCalledTimes(count));

/** A file that a test drops after the step it checks. Its upload reaches the stub after
 * any request that step started, so once its chip is ready no earlier upload is still on its way. */
const laterFile = new File(["x,y\n1,2\n"], "later.csv", { type: "text/csv" });
async function dropLaterFileAndWait() {
  server.upload.mockImplementation(async () => json(descriptorFor(laterFile)));
  dropFiles([laterFile]);
  await waitFor(() => expect(chipSpinner(laterFile.name)).toBeNull());
}

beforeEach(() => {
  fetchMock.mockClear();
  server.config = CONFIG;
  server.upload.mockReset();
  server.conversation = null;
  server.pending = [];
  server.workflows.mockReset();
  server.workflows.mockImplementation(async () => json({ available: true, workflows: [SEED, OTHER] }));
  server.details = { [SEED.workflow_id]: SEED_DETAIL, [OTHER.workflow_id]: OTHER_DETAIL };
  localStorage.clear(); // the add menu's recent workflows
  mocks.sendMessage.mockReset();
  mocks.stream = {};
  mocks.realStore = false;
});
afterEach(() => {
  chatStore.clear(); // the real store is a module singleton
  eventStream.stop(); // and so is the stream, which opening a conversation starts
  appStore.dispatch(baseApi.util.resetApiState()); // the store the chat store dispatches to
});

/** Open an empty conversation in the real store: since PR #382 a send needs one. */
async function openEmptyConversation(): Promise<void> {
  server.conversation = {
    conversation_id: "c-send",
    title: "",
    profile: "",
    auto_approve_steps: false,
    messages: [],
    artifacts: [],
  } as ConversationDetailResponse;
  chatStore.connect(); // what the app shell does once signed in
  await act(() => chatStore.loadConversation("c-send"));
}

function renderChat(
  state: Partial<ComposerState> = {},
  scrollRef = createRef<HTMLDivElement>(),
  store = createAppStore(),
  onBrowseWorkflows?: () => void,
) {
  mocks.state = {
    items: [],
    awaiting: false,
    resumingConversationId: null,
    conversationId: null,
    ...state,
  };
  const tree = () => (
    <Provider store={store}>
      <Chat scrollContainerRef={scrollRef} onBrowseWorkflows={onBrowseWorkflows} />
    </Provider>
  );
  const result = render(tree());
  /** Re-renders the same chat, on the same cache, with `next` merged into the store state. */
  const setState = (next: Partial<ComposerState>) => {
    mocks.state = { ...mocks.state, ...next };
    result.rerender(tree());
  };
  return { ...result, setState };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const descriptorFor = (file: File): UploadDescriptor => ({
  upload_id: `u-${file.name}`,
  name: file.name,
  mime_type: file.type,
  size_bytes: file.size,
});

// The pointer is over the textarea; the events bubble to the composer box.
const composer = () => screen.getByRole("textbox", { name: "Message" });

/** Drags files from the desktop onto the composer and drops them there. */
function dropFiles(files: File[]) {
  const dataTransfer = { types: ["Files"], files, dropEffect: "none" };
  fireEvent.dragEnter(composer(), { dataTransfer });
  fireEvent.dragOver(composer(), { dataTransfer });
  fireEvent.drop(composer(), { dataTransfer });
}

const chipOf = (name: string) =>
  screen.getByRole("button", { name: `Remove ${name}` }).closest("[title]") as HTMLElement;
const chipSpinner = (name: string) => within(chipOf(name)).queryByRole("img", { name: "Uploading" });

describe("composer_drop_attaches_files", () => {
  test("a dropped file shows an uploading chip that turns ready when the upload answers", async () => {
    const upload = deferred<Response>();
    server.upload.mockReturnValue(upload.promise);
    const file = new File(["hello"], "a.txt", { type: "text/plain" });
    renderChat();

    dropFiles([file]);

    await uploadsReceived(1);
    expect(server.upload).toHaveBeenCalledExactlyOnceWith(partOf(file));
    expect(screen.getByText("a.txt")).toBeInTheDocument();
    expect(chipSpinner("a.txt")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

    upload.resolve(json(descriptorFor(file)));

    await waitFor(() => expect(chipSpinner("a.txt")).toBeNull());
    expect(screen.getByText("a.txt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  });

  test("a drop of two files uploads each and shows two chips; Remove a.txt removes only its chip", async () => {
    const user = userEvent.setup();
    server.upload.mockImplementation(() => deferred<Response>().promise);
    const a = new File(["hello"], "a.txt", { type: "text/plain" });
    const b = new File(["x,y\n1,2\n"], "b.csv", { type: "text/csv" });
    renderChat();

    dropFiles([a, b]);

    await uploadsReceived(2);
    expect(server.upload).toHaveBeenNthCalledWith(1, partOf(a));
    expect(server.upload).toHaveBeenNthCalledWith(2, partOf(b));
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(2);
    expect(screen.getByText("a.txt")).toBeInTheDocument();
    expect(screen.getByText("b.csv")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove a.txt" }));

    expect(screen.queryByText("a.txt")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove a.txt" })).not.toBeInTheDocument();
    expect(screen.getByText("b.csv")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(1);
  });

  test("a file picked with the paperclip attaches through the same path as a drop", async () => {
    // user-event does not read accept="*/*" as a wildcard, so it would drop every file.
    const user = userEvent.setup({ applyAccept: false });
    const upload = deferred<Response>();
    server.upload.mockReturnValue(upload.promise);
    const file = new File(["hello"], "picked.txt", { type: "text/plain" });
    const { container } = renderChat();
    // The input is hidden; the "Attach files" button opens its picker.
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();

    await user.upload(input!, file);

    await uploadsReceived(1);
    expect(server.upload).toHaveBeenCalledExactlyOnceWith(partOf(file));
    expect(chipSpinner("picked.txt")).not.toBeNull();
    expect(input!.value).toBe("");

    upload.resolve(json(descriptorFor(file)));

    await waitFor(() => expect(chipSpinner("picked.txt")).toBeNull());
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  });

  test("a failed upload marks its chip with the backend's message and sends nothing", async () => {
    server.upload.mockImplementation(async () => json({ detail: "The file is too large to store" }, 413));
    const file = new File(["hello"], "a.txt", { type: "text/plain" });
    renderChat();

    dropFiles([file]);

    await waitFor(() => expect(chipOf("a.txt")).toHaveAttribute("title", "The file is too large to store"));
    expect(chipSpinner("a.txt")).toBeNull();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  });

  test("an upload that fails beside a ready one marks only its own chip, and the ready file still sends", async () => {
    const a = new File(["hello"], "a.txt", { type: "text/plain" });
    const b = new File(["x,y\n1,2\n"], "b.csv", { type: "text/csv" });
    server.upload.mockImplementation(async (part) =>
      part.name === a.name ? json(descriptorFor(a)) : json({ detail: "Could not store b.csv" }, 500),
    );
    renderChat();

    dropFiles([a, b]);

    await waitFor(() => expect(chipOf("b.csv")).toHaveAttribute("title", "Could not store b.csv"));
    await waitFor(() => expect(chipSpinner("a.txt")).toBeNull());
    expect(chipOf("a.txt")).not.toHaveAttribute("title", "Could not store b.csv");
    expect(chipSpinner("b.csv")).toBeNull();
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  });

  test("an upload that fails while another is still uploading leaves that one uploading", async () => {
    const pending = deferred<Response>();
    const a = new File(["hello"], "a.txt", { type: "text/plain" });
    const b = new File(["x,y\n1,2\n"], "b.csv", { type: "text/csv" });
    server.upload.mockImplementation((part) =>
      part.name === a.name
        ? pending.promise
        : Promise.resolve(json({ detail: "Could not store b.csv" }, 500)),
    );
    renderChat();

    dropFiles([a, b]);

    await waitFor(() => expect(chipOf("b.csv")).toHaveAttribute("title", "Could not store b.csv"));
    expect(chipSpinner("a.txt")).not.toBeNull();
    expect(chipOf("a.txt")).not.toHaveAttribute("title", "Could not store b.csv");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

    pending.resolve(json(descriptorFor(a)));

    await waitFor(() => expect(chipSpinner("a.txt")).toBeNull());
    expect(chipOf("b.csv")).toHaveAttribute("title", "Could not store b.csv");
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  });
});

describe("composer_drop_size_limit", () => {
  // Far below the 100 MB default, so only a limit read from GET /api/config rejects 11 bytes.
  const config: ConfigResponse = { ...CONFIG, chat_intro: "Files up to 10 bytes", max_upload_bytes: 10 };

  /** Renders the chat once GET /api/config has answered: the welcome screen shows its intro. */
  async function renderWithLimit() {
    server.config = config;
    renderChat();
    await screen.findByRole("heading", { level: 2, name: config.chat_intro });
  }

  test("a dropped file above max_upload_bytes shows the limit error chip and is not uploaded; a smaller file in the same drop uploads", async () => {
    const upload = deferred<Response>();
    server.upload.mockReturnValue(upload.promise);
    const big = new File(["x".repeat(11)], "big.bin", { type: "application/octet-stream" });
    const small = new File(["hello"], "small.txt", { type: "text/plain" });
    await renderWithLimit();

    dropFiles([big, small]);

    // big.bin comes first in the drop, so an upload of it would reach the stub before small.txt's.
    await uploadsReceived(1);
    expect(server.upload).toHaveBeenCalledExactlyOnceWith(partOf(small));
    expect(chipOf("big.bin")).toHaveAttribute("title", "File exceeds the upload limit");
    expect(chipSpinner("big.bin")).toBeNull();
    expect(chipSpinner("small.txt")).not.toBeNull();

    upload.resolve(json(descriptorFor(small)));

    await waitFor(() => expect(chipSpinner("small.txt")).toBeNull());
    expect(chipOf("small.txt")).not.toHaveAttribute("title", "File exceeds the upload limit");
    expect(chipOf("big.bin")).toHaveAttribute("title", "File exceeds the upload limit");
    expect(server.upload).toHaveBeenCalledExactlyOnceWith(partOf(small));
  });

  test("a dropped file of exactly max_upload_bytes uploads and shows no limit error", async () => {
    const upload = deferred<Response>();
    server.upload.mockReturnValue(upload.promise);
    const atLimit = new File(["x".repeat(10)], "limit.bin", { type: "application/octet-stream" });
    await renderWithLimit();

    dropFiles([atLimit]);

    await uploadsReceived(1);
    expect(server.upload).toHaveBeenCalledExactlyOnceWith(partOf(atLimit));
    expect(chipSpinner("limit.bin")).not.toBeNull();
    expect(chipOf("limit.bin")).not.toHaveAttribute("title", "File exceeds the upload limit");

    upload.resolve(json(descriptorFor(atLimit)));

    await waitFor(() => expect(chipSpinner("limit.bin")).toBeNull());
    expect(chipOf("limit.bin")).not.toHaveAttribute("title", "File exceeds the upload limit");
  });
});

describe("composer_drop_ignored_when_disabled", () => {
  test.each<[string, Partial<ComposerState>]>([
    ["a turn is sending", { awaiting: true }],
    ["a conversation is resuming", { resumingConversationId: "c-1" }],
  ])(
    "while %s a file drag shows no drop target and a drop attaches nothing but is still defaultPrevented",
    async (_when, state) => {
      server.upload.mockImplementation(() => deferred<Response>().promise);
      const file = new File(["hello"], "a.txt", { type: "text/plain" });
      // Starts at "copy", so only the disabled composer's dragOver can turn it to "none".
      const dataTransfer = { types: ["Files"], files: [file], dropEffect: "copy" };
      const { setState } = renderChat(state);

      fireEvent.dragEnter(composer(), { dataTransfer });
      fireEvent.dragOver(composer(), { dataTransfer });

      expect(screen.queryByText("Drop files to attach")).not.toBeInTheDocument();
      expect(dataTransfer.dropEffect).toBe("none");

      // fireEvent returns false when a handler called preventDefault().
      const notPrevented = fireEvent.drop(composer(), { dataTransfer });

      expect(notPrevented).toBe(false);
      expect(screen.queryByText("a.txt")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /^Remove / })).not.toBeInTheDocument();

      // Once the composer is enabled again, a later drop uploads only its own file.
      setState({ awaiting: false, resumingConversationId: null });
      await dropLaterFileAndWait();
      expect(server.upload).toHaveBeenCalledExactlyOnceWith(partOf(laterFile));
      expect(screen.queryByText("a.txt")).not.toBeInTheDocument();
    },
  );
});

describe("composer_drag_state", () => {
  const dropTarget = () => screen.queryByText("Drop files to attach");
  // The composer box holds the drag handlers; the textarea sits inside it.
  const composerBox = () => screen.getByRole("group", { name: "Message composer" });
  const fileDrag = () => ({ types: ["Files"], files: [] as File[], dropEffect: "none" });

  /** Dispatches a drop on window, outside the composer; jsdom has no DragEvent. */
  function dropOnWindow(types: string[]) {
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { types, files: [] } });
    act(() => {
      window.dispatchEvent(event);
    });
    return event;
  }

  test("a file dragEnter shows the drop target; a dragEnter on the textarea then a dragLeave from the box keeps it; the final dragLeave hides it", () => {
    const dataTransfer = fileDrag();
    renderChat();

    fireEvent.dragEnter(composerBox(), { dataTransfer });

    expect(dropTarget()).toBeInTheDocument();

    fireEvent.dragEnter(composer(), { dataTransfer });
    fireEvent.dragLeave(composerBox(), { dataTransfer });

    expect(dropTarget()).toBeInTheDocument();

    fireEvent.dragLeave(composer(), { dataTransfer });

    expect(dropTarget()).not.toBeInTheDocument();
  });

  test("a dragend on window after a file dragEnter hides the drop target", () => {
    renderChat();

    fireEvent.dragEnter(composer(), { dataTransfer: fileDrag() });

    expect(dropTarget()).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event("dragend"));
    });

    expect(dropTarget()).not.toBeInTheDocument();
  });

  test("a drop of files on the composer hides the drop target", () => {
    server.upload.mockImplementation(() => deferred<Response>().promise);
    const dataTransfer = { ...fileDrag(), files: [new File(["hello"], "a.txt", { type: "text/plain" })] };
    renderChat();

    fireEvent.dragEnter(composer(), { dataTransfer });
    fireEvent.dragOver(composer(), { dataTransfer });

    expect(dropTarget()).toBeInTheDocument();

    fireEvent.drop(composer(), { dataTransfer });

    expect(dropTarget()).not.toBeInTheDocument();
  });

  test("a drag of text or a link shows no drop target, and its leave and drop attach nothing", async () => {
    const dataTransfer = { types: ["text/plain", "text/uri-list"], files: [] as File[], dropEffect: "none" };
    renderChat();

    fireEvent.dragEnter(composer(), { dataTransfer });
    fireEvent.dragOver(composer(), { dataTransfer });

    expect(dropTarget()).not.toBeInTheDocument();

    fireEvent.dragLeave(composer(), { dataTransfer });
    // fireEvent returns true when no handler called preventDefault(), so the text drops as usual.
    const notPrevented = fireEvent.drop(composer(), { dataTransfer });

    expect(notPrevented).toBe(true);
    expect(dropTarget()).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove / })).not.toBeInTheDocument();

    // A later file drop uploads only its own file: the text drop started no upload.
    await dropLaterFileAndWait();
    expect(server.upload).toHaveBeenCalledExactlyOnceWith(partOf(laterFile));
    expect(screen.getAllByRole("button", { name: /^Remove / })).toHaveLength(1);
  });

  test("a file drop on window outside the composer is defaultPrevented; a text drop is not", () => {
    renderChat();

    expect(dropOnWindow(["Files"]).defaultPrevented).toBe(true);
    expect(dropOnWindow(["text/plain", "text/uri-list"]).defaultPrevented).toBe(false);
  });
});

describe("needs_info_renders_turn_artifacts", () => {
  test("artifacts produced before a follow-up form render with it", () => {
    renderChat({
      items: [
        {
          id: "ni-1",
          kind: "needs_info",
          turnId: "t1",
          message: "Gate 2: approve?",
          fields: [{ id: "gate_action", label: "Decision?", input_type: "text", required: true }],
          artifacts: [
            {
              artifact_id: "a1",
              name: "criterion_status.png",
              mime_type: "image/png",
              description: "Criterion status chart",
              tags: [],
              render_hint: "image",
            },
          ],
          submitted: false,
        },
      ] as ComposerState["items"],
    });
    const message = screen.getByText("Gate 2: approve?");
    const img = document.querySelector('img[src="/api/artifacts/a1/content"]');
    const form = document.querySelector("form");
    expect(img).not.toBeNull();
    expect(form).not.toBeNull();
    // Between the message and the form.
    expect(message.compareDocumentPosition(img!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(img!.compareDocumentPosition(form!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("a panel-only artifact on a form isn't rendered above it", () => {
    const image = (id: string, display?: "panel") => ({
      artifact_id: id,
      name: `${id}.png`,
      mime_type: "image/png",
      description: "",
      tags: [],
      render_hint: "image",
      ...(display ? { display } : {}),
    });
    renderChat({
      items: [
        {
          id: "ni-1",
          kind: "needs_info",
          turnId: "t1",
          message: "Gate 2: approve?",
          fields: [{ id: "gate_action", label: "Decision?", input_type: "text", required: true }],
          artifacts: [image("inline"), image("side", "panel")],
          submitted: false,
        },
      ] as ComposerState["items"],
    });
    expect(document.querySelector('img[src="/api/artifacts/inline/content"]')).not.toBeNull();
    expect(document.querySelector('img[src="/api/artifacts/side/content"]')).toBeNull();
    expect(screen.queryByText("side.png")).toBeNull();
  });
});

describe("slash command menu", () => {
  // Made-up commands; "/he" matches help and heat-report, in this order.
  const SLASH_COMMANDS: SlashCommand[] = [
    { name: "help", usage: "/help", description: "List the commands", kind: "builtin" },
    { name: "tasks", usage: "/tasks [id]", description: "Show the running tasks", kind: "builtin" },
    {
      name: "heat-report",
      usage: "/heat-report",
      description: "Run the heat report workflow",
      kind: "workflow",
    },
  ];

  const slashMenu = () => screen.getByRole("listbox", { name: "Slash commands" });
  const querySlashMenu = () => screen.queryByRole("listbox", { name: "Slash commands" });
  /** The menu's options, once the fetched list has rendered. */
  const findSlashOptions = () => within(slashMenu()).findAllByRole("option");

  /** Answers GET /api/commands with `list`. */
  const commandsAnswer = (list: CommandListResponse) => async () => json(list);
  /** GET /api/commands calls, so a test can count the fetches. */
  const commandRequests = () => requests().filter((call) => call === "GET /api/commands");

  /** Renders the chat with SLASH_COMMANDS behind GET /api/commands; returns the user-event user. */
  function renderSlashChat(commands: SlashCommand[] = SLASH_COMMANDS) {
    server.commands.mockImplementation(commandsAnswer({ available: true, commands }));
    const user = userEvent.setup();
    renderChat();
    return user;
  }

  /** Types `text` into the Message textbox; user-event keys such as `{Enter}` work too. */
  const typeMessage = (user: ReturnType<typeof userEvent.setup>, text: string) => user.type(composer(), text);

  beforeEach(() => {
    server.commands.mockReset();
    mocks.sendTurn.mockReset();
  });

  describe("slash_menu_keyboard", () => {
    test("typing / opens the listbox with every command's usage and description", async () => {
      const user = renderSlashChat();

      await typeMessage(user, "/");
      const options = await findSlashOptions();

      expect(commandRequests()).toHaveLength(1);
      expect(composer()).toHaveAttribute("aria-controls", slashMenu().id);
      expect(options).toHaveLength(SLASH_COMMANDS.length);
      SLASH_COMMANDS.forEach((command, i) => {
        expect(within(options[i]).getByText(command.usage)).toBeInTheDocument();
        expect(within(options[i]).getByText(command.description)).toBeInTheDocument();
      });
    });

    test("ArrowDown then Enter sets the input to the second command and a space, and sends nothing", async () => {
      const user = renderSlashChat();
      await typeMessage(user, "/");
      const options = await findSlashOptions();
      expect(options[0]).toHaveAttribute("aria-selected", "true");

      await user.keyboard("{ArrowDown}");

      expect(options[1]).toHaveAttribute("aria-selected", "true");
      expect(options[0]).toHaveAttribute("aria-selected", "false");
      expect(composer()).toHaveAttribute("aria-activedescendant", options[1].id);

      await user.keyboard("{Enter}");

      expect(composer()).toHaveValue("/tasks ");
      expect(querySlashMenu()).not.toBeInTheDocument();
      expect(mocks.sendTurn).not.toHaveBeenCalled();
    });

    test("/he then Tab completes the input to /help and sends nothing", async () => {
      const user = renderSlashChat();
      await typeMessage(user, "/he");
      expect(await findSlashOptions()).toHaveLength(2);

      await user.keyboard("{Tab}");

      expect(composer()).toHaveValue("/help ");
      expect(composer()).toHaveFocus();
      expect(querySlashMenu()).not.toBeInTheDocument();
      expect(mocks.sendTurn).not.toHaveBeenCalled();
    });

    test("Enter on a fully typed command sends it, ignoring case, without completing", async () => {
      const user = renderSlashChat();
      await typeMessage(user, "/Help");
      expect(await findSlashOptions()).toHaveLength(1);

      await user.keyboard("{Enter}");

      expect(mocks.sendTurn).toHaveBeenCalledExactlyOnceWith("/Help", []);
    });

    test("Tab on a fully typed command still completes it and sends nothing", async () => {
      const user = renderSlashChat();
      await typeMessage(user, "/help");
      await findSlashOptions();

      await user.keyboard("{Tab}");

      expect(composer()).toHaveValue("/help ");
      expect(mocks.sendTurn).not.toHaveBeenCalled();
    });

    test("Esc hides the listbox and the next Enter sends /he", async () => {
      const user = renderSlashChat();
      await typeMessage(user, "/he");
      await findSlashOptions();

      await user.keyboard("{Escape}");

      expect(querySlashMenu()).not.toBeInTheDocument();
      expect(composer()).toHaveValue("/he");
      expect(mocks.sendTurn).not.toHaveBeenCalled();

      await user.keyboard("{Enter}");

      expect(mocks.sendTurn).toHaveBeenCalledExactlyOnceWith("/he", []);
    });
  });

  describe("slash_menu_click_and_states", () => {
    const UNAVAILABLE_TEXT = "Commands are unavailable. Type / again to retry, or press Enter to send.";
    /** The menu's status line beside the listbox: loading, unavailable or no match. The
     * add button's menu has a status region too, so this one is found in the slash menu. */
    const slashStatus = () =>
      within(screen.getByRole("listbox", { name: "Slash commands" }).parentElement!).getByRole("status");

    test("a pending command list shows the loading text and Enter sends /", async () => {
      server.commands.mockReturnValue(new Promise<Response>(() => {}));
      const user = userEvent.setup();
      renderChat();

      await typeMessage(user, "/");

      expect(slashStatus()).toHaveTextContent("Loading commands…");
      expect(slashMenu()).toHaveAttribute("aria-busy", "true");
      expect(within(slashMenu()).queryAllByRole("option")).toHaveLength(0);

      await user.keyboard("{Enter}");

      expect(mocks.sendTurn).toHaveBeenCalledExactlyOnceWith("/", []);
    });

    test("an unavailable command list shows the unavailable text and Enter sends /", async () => {
      server.commands.mockImplementation(commandsAnswer({ available: false, commands: [] }));
      const user = userEvent.setup();
      renderChat();

      await typeMessage(user, "/");

      expect(await screen.findByText(UNAVAILABLE_TEXT)).toBe(slashStatus());
      expect(within(slashMenu()).queryAllByRole("option")).toHaveLength(0);

      await user.keyboard("{Enter}");

      expect(mocks.sendTurn).toHaveBeenCalledExactlyOnceWith("/", []);
    });

    test("/zz shows the no-match text and Enter sends /zz", async () => {
      const user = renderSlashChat();

      await typeMessage(user, "/zz");

      expect(await screen.findByText("No matching commands.")).toBe(slashStatus());
      expect(within(slashMenu()).queryAllByRole("option")).toHaveLength(0);

      await user.keyboard("{Enter}");

      expect(mocks.sendTurn).toHaveBeenCalledExactlyOnceWith("/zz", []);
    });

    test("a mouse press on /agents sets the input to /agents and a space, and the textarea keeps focus", async () => {
      // Last in the list, so the pressed option is not the active one.
      const commands: SlashCommand[] = [
        ...SLASH_COMMANDS,
        { name: "agents", usage: "/agents", description: "List the agents", kind: "builtin" },
      ];
      const user = renderSlashChat(commands);
      await typeMessage(user, "/");
      const options = await findSlashOptions();
      const agents = options[commands.length - 1];
      expect(within(agents).getByText("/agents")).toBeInTheDocument();
      expect(agents).toHaveAttribute("aria-selected", "false");

      // Press only: user-event moves focus on mousedown unless the menu prevents it.
      await user.pointer({ keys: "[MouseLeft>]", target: agents });

      expect(composer()).toHaveValue("/agents ");
      expect(composer()).toHaveFocus();
      expect(querySlashMenu()).not.toBeInTheDocument();
      expect(mocks.sendTurn).not.toHaveBeenCalled();
    });

    // Review FE-3 / TECH-6: the list is fetched once per slash session, at its first key, and
    // once per mount; a later session fetches again only after a failure or an unavailable list.
    test("one slash session typed key by key makes one commands request", async () => {
      const user = renderSlashChat();
      await typeMessage(user, "/");
      await findSlashOptions();

      // The same session goes on, one key at a time.
      await typeMessage(user, "h");
      await typeMessage(user, "e");

      expect(await findSlashOptions()).toHaveLength(2);
      expect(composer()).toHaveValue("/he");
      // A file dropped after the last key reaches the stub after any request a key started.
      await dropLaterFileAndWait();
      expect(commandRequests()).toHaveLength(1);
    });

    test.each<[string, () => Promise<Response>]>([
      ["an unavailable list", commandsAnswer({ available: false, commands: [] })],
      ["a failed list request", async () => json({ detail: "Registry down" }, 503)],
    ])("after %s, a new slash session fetches the commands again and shows them", async (_after, first) => {
      server.commands.mockImplementationOnce(first);
      const user = userEvent.setup();
      renderChat();
      await typeMessage(user, "/");
      expect(await screen.findByText(UNAVAILABLE_TEXT)).toBe(slashStatus());

      await user.clear(composer());
      server.commands.mockImplementationOnce(commandsAnswer({ available: true, commands: SLASH_COMMANDS }));
      await typeMessage(user, "/");

      expect(await findSlashOptions()).toHaveLength(SLASH_COMMANDS.length);
      expect(commandRequests()).toHaveLength(2);
      expect(slashStatus()).toBeEmptyDOMElement();
    });

    test("a failure while the menu stays open is not retried by more keys of the same session", async () => {
      server.commands.mockImplementationOnce(commandsAnswer({ available: false, commands: [] }));
      server.commands.mockImplementation(commandsAnswer({ available: true, commands: SLASH_COMMANDS }));
      const user = userEvent.setup();
      renderChat();
      await typeMessage(user, "/");
      expect(await screen.findByText(UNAVAILABLE_TEXT)).toBe(slashStatus());

      await typeMessage(user, "he");

      expect(composer()).toHaveValue("/he");
      await dropLaterFileAndWait();
      expect(commandRequests()).toHaveLength(1);
      expect(slashStatus()).toHaveTextContent(UNAVAILABLE_TEXT);
    });

    test("a remounted Chat with a cached unavailable result fetches again on its first /", async () => {
      const store = createAppStore();
      server.commands.mockImplementationOnce(commandsAnswer({ available: false, commands: [] }));
      const user = userEvent.setup();
      const first = renderChat({}, undefined, store);
      await typeMessage(user, "/");
      expect(await screen.findByText(UNAVAILABLE_TEXT)).toBe(slashStatus());
      first.unmount();

      // The same cache, well within keepUnusedDataFor: the unavailable result is still cached.
      server.commands.mockImplementationOnce(commandsAnswer({ available: true, commands: SLASH_COMMANDS }));
      renderChat({}, undefined, store);
      await typeMessage(user, "/");

      expect(await findSlashOptions()).toHaveLength(SLASH_COMMANDS.length);
      expect(commandRequests()).toHaveLength(2);
    });

    // Intended, as on devel: each mount fetches the list once, even when a cached one is fresh.
    test("a remounted Chat fetches the commands again on its first /, after a success too", async () => {
      const store = createAppStore();
      server.commands.mockImplementation(commandsAnswer({ available: true, commands: SLASH_COMMANDS }));
      const user = userEvent.setup();
      const first = renderChat({}, undefined, store);
      await typeMessage(user, "/");
      await findSlashOptions();
      expect(commandRequests()).toHaveLength(1);
      first.unmount();

      renderChat({}, undefined, store);
      await typeMessage(user, "/");

      await waitFor(() => expect(commandRequests()).toHaveLength(2));
      expect(await findSlashOptions()).toHaveLength(SLASH_COMMANDS.length);
    });

    test("a ?prompt=/he prefill fetches the commands once and shows the filtered menu", async () => {
      server.commands.mockImplementation(commandsAnswer({ available: true, commands: SLASH_COMMANDS }));
      window.history.replaceState(null, "", "/?prompt=/he");
      renderChat();

      expect(composer()).toHaveValue("/he");
      expect(await findSlashOptions()).toHaveLength(2);
      expect(window.location.search).toBe("");
      await dropLaterFileAndWait();
      expect(commandRequests()).toHaveLength(1);
    });

    // The quotes come off before the slash check, so a quoted /name opens the menu too
    test('a quoted ?prompt="/he" prefill drops the quotes and shows the filtered menu', async () => {
      server.commands.mockImplementation(commandsAnswer({ available: true, commands: SLASH_COMMANDS }));
      window.history.replaceState(null, "", '/?prompt="/he"');
      renderChat();

      expect(composer()).toHaveValue("/he");
      expect(await findSlashOptions()).toHaveLength(2);
      expect(window.location.search).toBe("");
      await dropLaterFileAndWait();
      expect(commandRequests()).toHaveLength(1);
    });

    test("a plain ?prompt=hello prefill fills the input and does not fetch the commands", async () => {
      server.commands.mockImplementation(commandsAnswer({ available: true, commands: SLASH_COMMANDS }));
      window.history.replaceState(null, "", "/?prompt=hello");
      renderChat();

      expect(composer()).toHaveValue("hello");
      expect(window.location.search).toBe("");
      expect(querySlashMenu()).not.toBeInTheDocument();
      // A file dropped after the mount reaches the stub after any request the prefill started.
      await dropLaterFileAndWait();
      expect(commandRequests()).toHaveLength(0);
    });

    test("an available list is fetched once: a later / reads it from the cache", async () => {
      const user = renderSlashChat();
      await typeMessage(user, "/");
      await findSlashOptions();

      await user.clear(composer());
      await typeMessage(user, "/");

      expect(await findSlashOptions()).toHaveLength(SLASH_COMMANDS.length);
      // A file dropped after the second / reaches the stub after any refetch that / started.
      await dropLaterFileAndWait();
      expect(commandRequests()).toHaveLength(1);
    });

    test("Shift+Enter with an active option neither completes the input nor sends", async () => {
      const user = renderSlashChat();
      await typeMessage(user, "/");
      const options = await findSlashOptions();
      expect(options[0]).toHaveAttribute("aria-selected", "true");

      await user.keyboard("{Shift>}{Enter}{/Shift}");

      expect(composer()).toHaveValue("/\n");
      expect(mocks.sendTurn).not.toHaveBeenCalled();
    });
  });
});

describe("approval_card_placement", () => {
  const interaction = (id: string, turnId: string | null): Interaction => ({
    id,
    kind: "approval",
    conversation_id: "c-1",
    task_id: "t",
    turn_id: turnId,
    agent: "thermal-agent",
    skill: "",
    message: `question ${id}`,
    state: "pending",
    created_at: "2026-11-17T12:00:00Z",
    expires_at: "2026-11-17T12:15:00Z",
  });

  test("a card sits under its turn's step list; others go last, oldest first", async () => {
    // jsdom has no scrolling; a transcript with messages scrolls to the latest one.
    Element.prototype.scrollTo = () => {};
    const store = createAppStore();
    await store.dispatch(
      approvalsApi.util.upsertQueryData("listPendingInteractions", undefined, [
        interaction("ia_turn", "turn-1"),
        { ...interaction("ia_later", null), created_at: "2026-11-17T12:01:00Z" },
        interaction("ia_loose", null),
        { ...interaction("ia_other", null), conversation_id: "c-2" },
      ]),
    );
    renderChat(
      {
        conversationId: "c-1",
        items: [
          { id: "u1", kind: "user", text: "first", uploads: [] },
          { id: "tool1", kind: "tool", turnId: "turn-1", name: "Running", history: [], done: false },
          { id: "u2", kind: "user", text: "second", uploads: [] },
        ],
      },
      undefined,
      store,
    );

    const text = document.body.textContent ?? "";
    expect(text.indexOf("question ia_turn")).toBeGreaterThan(text.indexOf("Running"));
    expect(text.indexOf("question ia_turn")).toBeLessThan(text.indexOf("second"));
    expect(text.indexOf("question ia_loose")).toBeGreaterThan(text.indexOf("second"));
    expect(text.indexOf("question ia_later")).toBeGreaterThan(text.indexOf("question ia_loose"));
    expect(screen.queryByText("question ia_other")).toBeNull();
  });

  test("a card on an empty conversation replaces the welcome screen", async () => {
    Element.prototype.scrollTo = () => {};
    const store = createAppStore();
    renderChat({ conversationId: "c-1" }, undefined, store);
    const welcome = screen.getByRole("heading", { level: 2 }).textContent;
    // Chat's own load of the pending list has answered, so the card seeded next lands on a loaded list.
    await waitFor(() =>
      expect(approvalsApi.endpoints.listPendingInteractions.select()(store.getState()).isSuccess).toBe(true),
    );

    await act(() =>
      store.dispatch(
        approvalsApi.util.upsertQueryData("listPendingInteractions", undefined, [
          interaction("ia_new", null),
        ]),
      ),
    );
    expect(await screen.findByText("question ia_new")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: welcome ?? "" })).toBeNull();

    // A write, not an upsert: an upsert merges, and a merge without a GET's ids drops nothing.
    await act(() =>
      store.dispatch(approvalsApi.util.updateQueryData("listPendingInteractions", undefined, () => [])),
    );
    expect(await screen.findByRole("heading", { level: 2, name: welcome ?? "" })).toBeInTheDocument();
  });
});

describe("user_message_shows_upload_lines", () => {
  const chart: ArtifactMeta = {
    artifact_id: "up1",
    name: "chart.png",
    mime_type: "image/png",
    description: "",
    tags: [],
    render_hint: "image",
  };
  const savedPng: UploadStatus = {
    name: "chart.png",
    mime_type: "image/png",
    size_bytes: 2048,
    saved: true,
    artifact_id: "up1",
    artifact: chart,
  };
  const failedTxt: UploadStatus = { name: "notes.txt", mime_type: "text/plain", size_bytes: 5, saved: false };
  const chartFile = new File([new Uint8Array(2048)], "chart.png", { type: "image/png" });
  const notesFile = new File(["hello"], "notes.txt", { type: "text/plain" });
  const ask = "Describe these files";
  const answer = "Here is what the files hold.";
  // The assistant avatar is the only other <img>; every upload thumbnail is an artifact URL.
  const thumbnails = () => document.querySelectorAll('img[src^="/api/artifacts/"]');
  const before = (a: Node, b: Node) =>
    Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  /** Attach a 2 KB PNG and a 5 B text file and send them; returns the pending reply. */
  async function sendTwoFiles() {
    mocks.realStore = true;
    server.upload.mockImplementation(async (part) =>
      json(descriptorFor(part.name === chartFile.name ? chartFile : notesFile)),
    );
    const reply = deferred<ChatMessageResponse>();
    mocks.sendMessage.mockReturnValue(reply.promise);
    const user = userEvent.setup();
    renderChat();
    await openEmptyConversation();
    dropFiles([chartFile, notesFile]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled());
    await user.type(composer(), ask);
    await user.click(screen.getByRole("button", { name: "Send message" }));
    return { reply, user };
  }

  /** The saved PNG line (the only thumbnail) and the not-saved line sit under the user
   * bubble and before the reply. */
  function expectSettledLines() {
    const saved = screen.getByRole("button", { name: "Open chart.png" });
    expect(saved).toHaveAccessibleDescription("Uploaded · 2 KB · saved ✓");
    expect(saved.querySelector("img")).toHaveAttribute("src", "/api/artifacts/up1/content");
    expect(thumbnails()).toHaveLength(1);
    const failed = screen.getByText("5 B · not saved");
    expect(before(screen.getByText(ask), saved)).toBe(true);
    expect(before(failed, screen.getByText(answer))).toBe(true);
    expect(screen.queryByRole("button", { name: "Open notes.txt" })).not.toBeInTheDocument();
  }

  test("a sent turn shows saving lines, then the saved PNG and the not-saved file under the user bubble", async () => {
    const { reply, user } = await sendTwoFiles();
    expect(screen.getByText("2 KB · saving…")).toBeInTheDocument();
    expect(screen.getByText("5 B · saving…")).toBeInTheDocument();

    // The backend keeps uploads out of `artifacts`; they arrive only in `uploads`.
    await act(async () =>
      reply.resolve({
        turn_id: sentTurnId(),
        status: "answer",
        response_text: answer,
        artifacts: null,
        uploads: [savedPng, failedTxt],
      }),
    );
    expectSettledLines();

    const { result } = renderHook(() => useChatState());
    await user.click(screen.getByRole("button", { name: "Open chart.png" }));
    expect(result.current.artifactRequest?.id).toBe("up1");
  });

  test.each<[string, (reply: ReturnType<typeof deferred<ChatMessageResponse>>) => void]>([
    ["the POST fails", (reply) => reply.reject(new ApiError(400, "Bad request"))],
    [
      "the response carries no uploads",
      (reply) => reply.resolve({ turn_id: sentTurnId(), status: "answer", response_text: answer }),
    ],
    [
      "the turn ends through turn_done with no uploads",
      () =>
        mocks.stream.onTurnDone?.({
          type: "turn_done",
          turn_id: sentTurnId(),
          response: { turn_id: sentTurnId(), status: "error", message: "Error communicating with agent." },
        }),
    ],
    ["the user stops the turn", () => fireEvent.click(screen.getByRole("button", { name: "Stop response" }))],
  ])("when %s, each line settles to status unknown with no control", async (_when, settle) => {
    const { reply } = await sendTwoFiles();
    await act(async () => settle(reply));

    expect(screen.getByText("2 KB · status unknown")).toBeInTheDocument();
    expect(screen.getByText("5 B · status unknown")).toBeInTheDocument();
    expect(screen.queryByText(/not saved|saved ✓|saving…/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open chart.png" })).not.toBeInTheDocument();
    expect(thumbnails()).toHaveLength(0);
  });

  test("a turn sent before a conversation is open settles its lines to status unknown", async () => {
    mocks.realStore = true;
    renderChat();
    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    await act(() => chatStore.sendTurn(ask, [descriptorFor(file)]));

    expect(mocks.sendMessage).not.toHaveBeenCalled();
    expect(screen.getByText("5 B · status unknown")).toBeInTheDocument();
  });

  /** A reopened conversation: one user turn with `uploads`, then the reply. */
  async function reopen(turnUploads: UploadStatus[], artifacts: ArtifactMeta[]) {
    mocks.realStore = true;
    server.conversation = {
      conversation_id: "c-1",
      title: "Files",
      profile: "default",
      auto_approve_steps: false,
      messages: [
        { role: "user", content: ask, timestamp: "", artifact_ids: [], uploads: turnUploads },
        { role: "assistant", content: answer, timestamp: "", artifact_ids: [], uploads: [] },
      ],
      artifacts,
    };
    renderChat();
    await act(() => chatStore.loadConversation("c-1"));
  }

  // Behavior: the assistant's mark beside a reply is the picked project's:
  // the Prometheus mark by default, ONIQS's logo once it's picked (PPLT-627).
  test("the assistant mark follows the picked project", async () => {
    await reopen([], []);
    expect(screen.getByRole("img", { name: "Prometheus" })).toHaveAttribute(
      "src",
      "/images/Prometheus_mark_white.png",
    );
    act(() => selectProject("oniqs"));
    expect(screen.getByRole("img", { name: "ONIQS" })).toHaveAttribute(
      "src",
      "/brands/oniqs-placeholder.svg",
    );
  });

  // Behavior: a logo that fails to load falls through to the next, then to
  // the Prometheus mark, as the sidebar's does, so no reply shows a broken image.
  test("an assistant mark that fails to load falls through to the default mark", async () => {
    await reopen([], []);
    act(() => selectProject("oniqs"));
    const mark = screen.getByRole("img", { name: "ONIQS" });
    expect(mark).toHaveAttribute("src", "/brands/oniqs-placeholder.svg");
    fireEvent.error(mark);
    expect(screen.getByRole("img", { name: "ONIQS" })).toHaveAttribute(
      "src",
      "/images/Prometheus_mark_white.png",
    );
  });

  test("a reopened conversation shows the same upload lines under the user bubble", async () => {
    await reopen([savedPng, failedTxt], [chart]);
    expectSettledLines();
  });

  test("a saved upload with no panel viewer is a download link to its content", async () => {
    const mesh: ArtifactMeta = { ...chart, artifact_id: "up2", name: "x.vtk", render_hint: "mesh" };
    await reopen(
      [{ ...savedPng, name: "x.vtk", size_bytes: 3 * 1024 * 1024, artifact_id: "up2", artifact: mesh }],
      [mesh],
    );

    const link = screen.getByRole("link", { name: "Download x.vtk" });
    expect(link).toHaveAttribute("href", "/api/artifacts/up2/content");
    expect(link).toHaveAttribute("download");
    expect(link).toHaveAccessibleDescription("Uploaded · 3.0 MB · saved ✓");
    expect(link.querySelector("img")).toBeNull();
  });
});

describe("scroll_to_latest_inert", () => {
  // While hidden, the button must be out of the tab order and the accessibility
  // tree, not just transparent. React 19 renders `inert` from a boolean only, so
  // this pins the attribute, not just the styling.
  test("the hidden button's wrapper is inert until the reader scrolls up", () => {
    const scrollRef = createRef<HTMLDivElement>();
    renderChat({ items: [{ id: "u1", kind: "user", text: "hello", uploads: [] }] }, scrollRef);
    const button = screen.getByRole("button", { name: "Scroll to latest message", hidden: true });
    expect(button.closest("[inert]")).not.toBeNull();

    fireEvent.scroll(scrollRef.current!, { target: { scrollTop: 400 } });
    fireEvent.scroll(scrollRef.current!, { target: { scrollTop: 100 } });
    expect(button.closest("[inert]")).toBeNull();
  });
});

// The composer starts from ?prompt= (one pair of quotes dropped), never sends
// it, and the param is cleared so a reload doesn't fill the composer again.
describe("prompt_param_prefills_composer", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  test("fills the composer from ?prompt= and clears it from the url", () => {
    window.history.replaceState(null, "", '/chat?prompt="Summarize the report"');
    renderChat();
    expect(composer()).toHaveValue("Summarize the report");
    expect(window.location.search).toBe("");
    expect(window.location.pathname).toBe("/chat");
    expect(mocks.sendTurn).not.toHaveBeenCalled();
  });

  test("an empty composer and an untouched url without ?prompt=", () => {
    window.history.replaceState(null, "", "/chat?tab=files");
    renderChat();
    expect(composer()).toHaveValue("");
    expect(window.location.search).toBe("?tab=files");
  });
});

// Figma B′.2, B′.11, B′.12: the add button's menu, and the workflow it attaches to the next message.
describe("composer_workflow", () => {
  // The sends of one test mustn't reach another's "nothing was sent"
  beforeEach(() => {
    mocks.sendTurn.mockReset();
  });

  const addButton = () => screen.getByRole("button", { name: "Add" });
  const addMenu = () => screen.getByRole("menu", { name: "Add to message" });
  const workflowGroup = () => within(addMenu()).getByRole("group", { name: "Use a workflow" });
  const chip = (name: string) => screen.queryByRole("button", { name: `Remove workflow ${name}` });
  const SEED_ITEM = `${SEED.name} v${SEED.version}`;
  const OTHER_ITEM = `${OTHER.name} v${OTHER.version}`;

  async function attach(user: ReturnType<typeof userEvent.setup>, item: string) {
    await user.click(addButton());
    await user.click(await within(workflowGroup()).findByRole("menuitem", { name: item }));
  }

  test("the add button opens Attach files and the listed workflows with their versions, fetched on open", async () => {
    const user = userEvent.setup();
    const browse = vi.fn();
    renderChat({}, undefined, undefined, browse);
    expect(addButton()).toHaveAttribute("aria-haspopup", "menu");
    expect(requests()).not.toContain("GET /api/workflows");

    await user.click(addButton());

    expect(within(addMenu()).getByRole("menuitem", { name: "Attach files" })).toHaveFocus();
    await within(workflowGroup()).findByRole("menuitem", { name: "Browse all workflows…" });
    const items = within(workflowGroup()).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual([
      `${SEED.name}v${SEED.version}`,
      `${OTHER.name}v${OTHER.version}`,
      "Browse all workflows…",
    ]);
    await user.click(within(workflowGroup()).getByRole("menuitem", { name: "Browse all workflows…" }));
    expect(browse).toHaveBeenCalledTimes(1);
  });

  test("while the list loads the menu says so, and Attach files still opens the file picker", async () => {
    const user = userEvent.setup();
    server.workflows.mockImplementation(() => new Promise(() => {}));
    const pick = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    renderChat();

    await user.click(addButton());
    expect(within(workflowGroup()).getAllByRole("menuitem")).toHaveLength(1);
    expect(within(workflowGroup()).getByRole("menuitem", { name: "Loading workflows..." })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.click(within(addMenu()).getByRole("menuitem", { name: "Attach files" }));

    expect(pick).toHaveBeenCalledTimes(1);
    pick.mockRestore();
  });

  test.each([
    ["fails (503)", () => json({ detail: "down" }, 503)],
    ["is unavailable", () => json({ available: false, workflows: [] })],
  ])("when the list %s the menu says so", async (_case, answer) => {
    const user = userEvent.setup();
    server.workflows.mockImplementation(async () => answer());
    renderChat();

    await user.click(addButton());

    expect(
      await within(workflowGroup()).findByText("The workflows can't be listed right now."),
    ).toBeInTheDocument();
    expect(within(addMenu()).getByRole("menuitem", { name: "Attach files" })).toBeEnabled();
  });

  test("with nothing attached there is no chip and the placeholder is the usual one", () => {
    renderChat();
    expect(screen.queryByRole("button", { name: /^Remove workflow/ })).not.toBeInTheDocument();
    expect(composer()).toHaveAttribute("placeholder", "Message...");
  });

  test("a chosen workflow shows as a chip and the placeholder says what it needs", async () => {
    const user = userEvent.setup();
    renderChat();

    await attach(user, SEED_ITEM);

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(chip(SEED.name)).toBeInTheDocument();
    expect(screen.getByTitle(SEED_ITEM)).toHaveTextContent(`Workflow: ${SEED.name}v${SEED.version}`);
    await waitFor(() =>
      expect(composer()).toHaveAttribute(
        "placeholder",
        "Material ID and coolant temperature (°C), e.g. SS316, 300",
      ),
    );
    expect(composer()).toHaveFocus();
  });

  test("choosing another workflow replaces it, and one with no inputs keeps the usual placeholder", async () => {
    const user = userEvent.setup();
    renderChat();

    await attach(user, SEED_ITEM);
    await attach(user, OTHER_ITEM);

    expect(chip(SEED.name)).not.toBeInTheDocument();
    expect(chip(OTHER.name)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Remove workflow/ })).toHaveLength(1);
    await waitFor(() => expect(composer()).toHaveAttribute("placeholder", "Message..."));
    // The one used last leads the menu next time
    await user.click(addButton());
    await within(workflowGroup()).findByRole("menuitem", { name: SEED_ITEM });
    const first = within(workflowGroup()).getAllByRole("menuitem")[0];
    expect(first).toHaveAccessibleName(OTHER_ITEM);
  });

  test("removing the chip clears the workflow and its hint", async () => {
    const user = userEvent.setup();
    renderChat();
    await attach(user, SEED_ITEM);
    await waitFor(() => expect(composer()).not.toHaveAttribute("placeholder", "Message..."));

    await user.click(chip(SEED.name)!);

    expect(chip(SEED.name)).not.toBeInTheDocument();
    expect(composer()).toHaveAttribute("placeholder", "Message...");
    expect(composer()).toHaveFocus();
  });

  test("sending runs the workflow with the message, and the chip clears like file chips", async () => {
    const user = userEvent.setup();
    renderChat();
    await attach(user, SEED_ITEM);

    await user.type(composer(), "Comprehensive analysis of SS316 at 350 °C{Enter}");

    expect(mocks.sendTurn).toHaveBeenCalledWith("Comprehensive analysis of SS316 at 350 °C", [], {
      workflowId: SEED.workflow_id,
      name: SEED.name,
      version: SEED.version,
    });
    expect(chip(SEED.name)).not.toBeInTheDocument();
    expect(composer()).toHaveValue("");
  });

  test("a workflow alone can be sent, and a normal send carries none", async () => {
    const user = userEvent.setup();
    renderChat();
    await user.type(composer(), "hello{Enter}");
    expect(mocks.sendTurn).toHaveBeenLastCalledWith("hello", []);

    await attach(user, OTHER_ITEM);
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(mocks.sendTurn).toHaveBeenLastCalledWith(
      "",
      [],
      expect.objectContaining({ workflowId: OTHER.workflow_id }),
    );
  });

  test("Escape closes the add menu and returns focus to the add button", async () => {
    const user = userEvent.setup();
    renderChat();
    await user.click(addButton());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(addButton()).toHaveFocus();
  });

  test("a workflow picked from the / menu attaches as a chip instead of being typed", async () => {
    const user = userEvent.setup();
    const workflowCommand: SlashCommand = {
      name: "comprehensive_material_analysis",
      usage: "/comprehensive_material_analysis [details]",
      description: SEED.summary,
      kind: "workflow",
    };
    server.commands.mockImplementation(async () =>
      json({ available: true, commands: [workflowCommand] } satisfies CommandListResponse),
    );
    renderChat();

    await user.type(composer(), "/comp");
    await screen.findByRole("option", { name: /comprehensive_material_analysis/ });
    // The workflow list loads with the commands, so the pick can become a chip
    await waitFor(() => expect(requests()).toContain("GET /api/workflows"));
    await waitFor(() => expect(requests().filter((r) => r === "GET /api/workflows")).toHaveLength(1));
    await user.keyboard("{Tab}");

    await waitFor(() => expect(chip(SEED.name)).toBeInTheDocument());
    expect(composer()).toHaveValue("");
  });

  test("an empty workflow list says there are none", async () => {
    const user = userEvent.setup();
    server.workflows.mockImplementation(async () => json({ available: true, workflows: [] }));
    renderChat();
    await user.click(addButton());
    expect(await within(workflowGroup()).findByText("No workflows are available.")).toBeInTheDocument();
  });

  test("a sent message with a workflow shows its chip, without a remove button", () => {
    renderChat({
      items: [
        {
          id: "u1",
          kind: "user",
          text: "SS316 at 350",
          uploads: [],
          workflow: { name: SEED.name, version: SEED.version },
        },
      ],
    });
    expect(screen.getByTitle(SEED_ITEM)).toHaveTextContent(`Workflow: ${SEED.name}`);
    expect(chip(SEED.name)).not.toBeInTheDocument();
  });

  test("Enter in an empty composer with nothing attached sends nothing", async () => {
    const user = userEvent.setup();
    renderChat();
    await user.type(composer(), "{Enter}");
    expect(mocks.sendTurn).not.toHaveBeenCalled();
  });
});

describe("plan card", () => {
  const planItem = (plan: Record<string, unknown>) =>
    [
      {
        id: "p1",
        kind: "plan",
        turnId: "t1",
        message: "Here is my plan.",
        plan,
        autoApprove: false,
        decided: null,
      },
    ] as ComposerState["items"];

  test("a task plan renders as a task list with Approve and Reject", () => {
    renderChat({
      items: planItem({
        kind: "task_plan",
        steps: ["Create the SVG"],
        task_plan: {
          goal: "g",
          tasks: [{ id: "1", title: "Create the SVG", status: "pending", depends_on: [] }],
        },
      }),
    });

    expect(screen.getByRole("list", { name: "Task plan" })).toHaveTextContent("Create the SVG");
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  test("any other plan lists its steps as before", () => {
    renderChat({
      items: planItem({ steps: [{ agent: "Test Agent", description: 'review_document(title="SAR")' }] }),
    });

    expect(screen.queryByRole("list", { name: "Task plan" })).toBeNull();
    expect(screen.getByText('Test Agent — review_document(title="SAR")')).toBeInTheDocument();
  });
});

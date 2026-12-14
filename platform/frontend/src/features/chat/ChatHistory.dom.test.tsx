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

/* Chat History on the RTK Query cache: two lists on one store show a rename at once, a
 * delete drops the row and a failed rename or delete puts it back with its error under it,
 * an unavailable or failed list shows the header alone, a turn_done or task_done on the
 * stream refetches the list, the list polls only while a row is pending, the open
 * conversation gets a local pending row while it awaits, and a click opens a row. `fetch`
 * is stubbed and the store is real; the chat store's state comes from a mocked `useChatState`. */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createAppStore, type AppStore } from "@/lib/api/store";
import type { StreamHandlers } from "@/lib/api/stream";
import { bridgeStreamToCache } from "@/lib/api/streamCache";
import type {
  ConversationHistoryResponse,
  ConversationSummary,
  TaskDoneEvent,
  TurnDoneEvent,
} from "@/lib/api/types";
import { chatApi } from "./chatApi.ts";
import { chatStore, type ChatState } from "./store/chat";
import { ChatHistory, PENDING_POLL_MS } from "./ChatHistory.tsx";

type HistoryState = Pick<ChatState, "conversationId" | "resumingConversationId" | "items" | "awaiting">;

const mocks = vi.hoisted(() => ({ state: {} as HistoryState }));

vi.mock("./store/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store/chat")>()),
  useChatState: () => mocks.state,
}));

const fetchMock = vi.fn<typeof fetch>();

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Answer each request by its "METHOD /path?query". */
function serve(reply: (call: string) => Response | Promise<Response>) {
  fetchMock.mockImplementation((input) => {
    const request = input as Request;
    const url = new URL(request.url);
    return Promise.resolve(reply(`${request.method} ${url.pathname}${url.search}`));
  });
}

/** "METHOD /path?query" of every request, in order. */
function calls(): string[] {
  return fetchMock.mock.calls.map(([input]) => {
    const request = input as Request;
    const url = new URL(request.url);
    return `${request.method} ${url.pathname}${url.search}`;
  });
}

/** A reply that stays open until the test sends it. */
function heldOpen() {
  let send: (response: Response) => void = () => {};
  const response = new Promise<Response>((resolve) => {
    send = resolve;
  });
  return { response, send };
}

const RECENT = "GET /api/conversations/recent?limit=20";
const listLoads = () => calls().filter((call) => call === RECENT).length;

function conversation(title: string, pending = false, id = "c1"): ConversationSummary {
  return {
    conversation_id: id,
    title,
    query: "mesh the bracket",
    status: "completed",
    timestamp: "2026-01-02T03:04:05Z",
    pending,
  };
}

function history(...conversations: ConversationSummary[]): ConversationHistoryResponse {
  return { available: true, conversations };
}

const recent = history(conversation("Old title"));

/** The open conversation `id`, with its first message sent and its turn awaiting a reply. */
function awaitingIn(id: string, firstQuery: string): HistoryState {
  return {
    conversationId: id,
    resumingConversationId: null,
    items: [{ id: "u1", kind: "user", text: firstQuery, uploads: [] }],
    awaiting: true,
  };
}

/** Render `count` Chat History lists on `store`, each in a region named "list <n>", and a
 * status line that reads the list's request state from the same store. */
function renderHistory(store: AppStore, count = 1, onOpenConversation = () => {}) {
  const tree = () => (
    <Provider store={store}>
      <ListStatus />
      {Array.from({ length: count }, (_, i) => (
        <section key={i} aria-label={`list ${i + 1}`}>
          <ChatHistory onNewChat={() => {}} onOpenConversation={onOpenConversation} />
        </section>
      ))}
    </Provider>
  );
  const view = render(tree());
  return { rerender: () => view.rerender(tree()) };
}

/** Shows whether a list request is in flight. It re-renders in the same store notification
 * as the lists, so once it says "list settled", the lists show the last response too. */
function ListStatus() {
  const { isUninitialized, isFetching } = chatApi.endpoints.getRecentConversations.useQueryState(undefined);
  return <p role="status">{isUninitialized || isFetching ? "list loading" : "list settled"}</p>;
}

const list = (n: number) => screen.getByRole("region", { name: `list ${n}` });

/** The row of `scope` whose button is named `name`: the bordered line that holds it. */
function rowOf(scope: HTMLElement, name: string | RegExp): HTMLElement {
  return within(scope).getByRole("button", { name }).parentElement!;
}

type User = ReturnType<typeof userEvent.setup>;

/** Open the rename input of the one row of `scope` through its options menu. */
async function openRename(user: User, scope: HTMLElement): Promise<HTMLElement> {
  // jsdom gives <summary> no button role, so the menu is found by its label.
  await user.click(within(scope).getByLabelText("Chat options"));
  await user.click(within(scope).getByRole("button", { name: "Rename" }));
  return within(scope).getByRole("textbox");
}

/** Rename the one row of `scope` to `title` through its options menu, ending with Enter. */
async function renameRow(user: User, scope: HTMLElement, title: string): Promise<HTMLElement> {
  const input = await openRename(user, scope);
  await user.clear(input);
  await user.type(input, `${title}{Enter}`);
  return input;
}

const patches = () => calls().filter((call) => call === "PATCH /api/conversations/c1").length;

/** Open the options menu of the one row of `scope` and press Delete. */
async function deleteRow(user: User, scope: HTMLElement) {
  // jsdom gives <summary> no button role, so the menu is found by its label.
  await user.click(within(scope).getByLabelText("Chat options"));
  await user.click(within(scope).getByRole("button", { name: "Delete" }));
}

beforeEach(() => {
  mocks.state = { conversationId: null, resumingConversationId: null, items: [], awaiting: false };
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("rename and delete through the shared cache", () => {
  test("a rename in one list shows its title in a second list on the same store, with no second GET", async () => {
    const user = userEvent.setup();
    const patch = heldOpen();
    let server = recent;
    serve((call) => {
      if (call === RECENT) return json(server);
      server = history(conversation("New title"));
      return patch.response;
    });
    renderHistory(createAppStore(), 2);
    await within(list(2)).findByRole("button", { name: "Old title" });

    await renameRow(user, list(1), "New title");

    // The PATCH is still open, so only the cache can have put the title into the second list.
    expect(await within(list(2)).findByRole("button", { name: "New title" })).toBeInTheDocument();
    expect(within(list(2)).queryByRole("button", { name: "Old title" })).not.toBeInTheDocument();
    expect(calls()).toEqual([RECENT, "PATCH /api/conversations/c1"]);

    patch.send(json(conversation("New title")));
    await vi.waitFor(() => expect(listLoads()).toBe(2));
    expect(await within(list(2)).findByRole("button", { name: "New title" })).toBeInTheDocument();
  });

  test("the rename input stays open and busy until the PATCH answers, then closes on the new title", async () => {
    const user = userEvent.setup();
    const patch = heldOpen();
    let server = recent;
    serve((call) => {
      if (call === RECENT) return json(server);
      server = history(conversation("New title"));
      return patch.response;
    });
    renderHistory(createAppStore(), 2);
    await within(list(1)).findByRole("button", { name: "Old title" });

    const input = await renameRow(user, list(1), "New title");

    // Busy: the same input, with the typed title, while the other list already shows it.
    await within(list(2)).findByRole("button", { name: "New title" });
    expect(within(list(1)).getByRole("textbox")).toBe(input);
    expect(input).toHaveValue("New title");
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute("aria-busy", "true");

    patch.send(json(conversation("New title")));

    await vi.waitFor(() => expect(within(list(1)).queryByRole("textbox")).not.toBeInTheDocument());
    expect(within(list(1)).getByRole("button", { name: "New title" })).toBeInTheDocument();
    expect(within(list(1)).queryByRole("alert")).not.toBeInTheDocument();
    expect(patches()).toBe(1);
  });

  const renameFailures: [string, unknown, string][] = [
    ["the backend's message", { detail: "Could not save the title" }, "Could not save the title"],
    // An empty detail leaves the error without a message, so the row falls back to its own text.
    ["`Failed to rename.` when the backend sends no message", { detail: "" }, "Failed to rename."],
  ];

  test.each(renameFailures)(
    "a failed rename keeps the typed title in the input with %s under it, and the old title in the other list",
    async (_name, body, message) => {
      const user = userEvent.setup();
      let loads = 0;
      // The refetch after the failure stays open, so the lists show only the rollback.
      serve((call) => {
        if (call === RECENT) return loads++ === 0 ? json(recent) : heldOpen().response;
        return json(body, 500);
      });
      renderHistory(createAppStore(), 2);
      await within(list(1)).findByRole("button", { name: "Old title" });

      const input = await renameRow(user, list(1), "New title");

      const alert = await within(list(1)).findByRole("alert");
      expect(alert).toHaveTextContent(message);
      expect(input.nextElementSibling).toBe(alert);
      expect(input).toHaveValue("New title");
      expect(input).toBeEnabled();
      expect(input).toHaveAttribute("aria-busy", "false");
      expect(await within(list(2)).findByRole("button", { name: "Old title" })).toBeInTheDocument();
      expect(within(list(2)).queryByRole("button", { name: "New title" })).not.toBeInTheDocument();
      expect(patches()).toBe(1);
    },
  );

  test("after a failed rename, an edit and Enter send one more PATCH, and its success closes the input", async () => {
    const user = userEvent.setup();
    let server = recent;
    serve((call) => {
      if (call === RECENT) return json(server);
      if (patches() === 1) return json({ detail: "Could not save the title" }, 500);
      server = history(conversation("Newer title"));
      return json(conversation("Newer title"));
    });
    renderHistory(createAppStore());
    await within(list(1)).findByRole("button", { name: "Old title" });
    const input = await renameRow(user, list(1), "New title");
    await within(list(1)).findByRole("alert");
    await vi.waitFor(() => expect(input).toBeEnabled());

    await user.clear(input);
    await user.type(input, "Newer title{Enter}");

    await vi.waitFor(() => expect(within(list(1)).queryByRole("textbox")).not.toBeInTheDocument());
    expect(await within(list(1)).findByRole("button", { name: "Newer title" })).toBeInTheDocument();
    expect(within(list(1)).queryByRole("alert")).not.toBeInTheDocument();
    expect(patches()).toBe(2);
  });

  test("Escape after a failed rename closes the input on the old title, with no error left", async () => {
    const user = userEvent.setup();
    let loads = 0;
    serve((call) => {
      if (call === RECENT) return loads++ === 0 ? json(recent) : heldOpen().response;
      return json({ detail: "Could not save the title" }, 500);
    });
    renderHistory(createAppStore());
    await within(list(1)).findByRole("button", { name: "Old title" });
    const input = await renameRow(user, list(1), "New title");
    await within(list(1)).findByRole("alert");
    await vi.waitFor(() => expect(input).toBeEnabled());

    await user.keyboard("{Escape}");

    expect(within(list(1)).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(list(1)).getByRole("button", { name: "Old title" })).toBeInTheDocument();
    expect(within(list(1)).queryByRole("alert")).not.toBeInTheDocument();
    expect(patches()).toBe(1);
  });

  test("Enter followed at once by a blur sends one PATCH, and the input stays busy until it answers", async () => {
    const user = userEvent.setup();
    const patch = heldOpen();
    let server = recent;
    serve((call) => {
      if (call === RECENT) return json(server);
      server = history(conversation("New title"));
      return patch.response;
    });
    renderHistory(createAppStore());
    await within(list(1)).findByRole("button", { name: "Old title" });
    const input = await openRename(user, list(1));
    await user.clear(input);
    await user.type(input, "New title");

    // In the same tick, before the store tells the row about the new title: the blur
    // that leaving the input (or disabling it) fires right after Enter.
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);

    await vi.waitFor(() => expect(input).toHaveAttribute("aria-busy", "true"));
    expect(within(list(1)).getByRole("textbox")).toBe(input);
    expect(input).toHaveValue("New title");
    expect(patches()).toBe(1);

    patch.send(json(conversation("New title")));
    await vi.waitFor(() => expect(within(list(1)).queryByRole("textbox")).not.toBeInTheDocument());
    expect(within(list(1)).getByRole("button", { name: "New title" })).toBeInTheDocument();
    expect(patches()).toBe(1);
  });

  const noRename: [string, (user: User, input: HTMLElement) => Promise<void>][] = [
    [
      "Escape on an edited title",
      async (user, input) => {
        await user.clear(input);
        await user.type(input, "New title{Escape}");
      },
    ],
    ["Enter on the unchanged title", (user) => user.keyboard("{Enter}")],
  ];

  test.each(noRename)("%s, then a blur, closes the input with no PATCH", async (_name, finish) => {
    const user = userEvent.setup();
    serve(() => json(recent));
    renderHistory(createAppStore());
    await within(list(1)).findByRole("button", { name: "Old title" });
    const input = await openRename(user, list(1));

    await finish(user, input);
    await user.click(within(list(1)).getByRole("heading", { name: "Chat History" }));

    expect(within(list(1)).queryByRole("textbox")).not.toBeInTheDocument();
    expect(within(list(1)).getByRole("button", { name: "Old title" })).toBeInTheDocument();
    expect(within(list(1)).queryByRole("alert")).not.toBeInTheDocument();
    expect(calls()).toEqual([RECENT]);
  });

  test("a failed delete brings the row back with `Failed to delete.` under it", async () => {
    const user = userEvent.setup();
    let loads = 0;
    // The refetch after the failure stays open, so the row shows only the rollback. An empty
    // detail leaves the error without a message, so the row falls back to its own text.
    serve((call) => {
      if (call === RECENT) return loads++ === 0 ? json(recent) : heldOpen().response;
      return json({ detail: "" }, 500);
    });
    renderHistory(createAppStore());
    await within(list(1)).findByRole("button", { name: "Old title" });

    await deleteRow(user, list(1));

    const alert = await within(list(1)).findByRole("alert");
    expect(alert).toHaveTextContent("Failed to delete.");
    await within(list(1)).findByRole("button", { name: "Old title" });
    expect(rowOf(list(1), "Old title").nextElementSibling).toBe(alert);
    expect(calls()).toContain("DELETE /api/conversations/c1");
  });

  test("a delete drops the row at once, and it stays gone with no error after the list refetches", async () => {
    const user = userEvent.setup();
    const remove = heldOpen();
    let server = history(conversation("Old title"), conversation("Other chat", false, "c2"));
    serve((call) => {
      if (call === RECENT) return json(server);
      server = history(conversation("Other chat", false, "c2"));
      return remove.response;
    });
    renderHistory(createAppStore());
    await within(list(1)).findByRole("button", { name: "Old title" });

    await user.click(within(rowOf(list(1), "Old title")).getByLabelText("Chat options"));
    await user.click(within(rowOf(list(1), "Old title")).getByRole("button", { name: "Delete" }));

    // The DELETE is still open, so only the cache can have dropped the row.
    await vi.waitFor(() =>
      expect(within(list(1)).queryByRole("button", { name: "Old title" })).not.toBeInTheDocument(),
    );
    expect(calls()).toEqual([RECENT, "DELETE /api/conversations/c1"]);

    remove.send(new Response(null, { status: 204 }));
    await vi.waitFor(() => expect(listLoads()).toBe(2));
    await vi.waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("list settled"));
    expect(within(list(1)).queryByRole("button", { name: "Old title" })).not.toBeInTheDocument();
    expect(within(list(1)).getByRole("button", { name: "Other chat" })).toBeInTheDocument();
    expect(within(list(1)).queryByRole("alert")).not.toBeInTheDocument();
  });

  // The undo puts back the list from before the edit, so a list
  // that arrived while the request ran is lost until the refetch after the undo answers.
  test.each(["rename", "delete"] as const)(
    "a failed %s after a newer list arrived refetches the list once, and the newer row comes back",
    async (edit) => {
      const user = userEvent.setup();
      const request = heldOpen();
      const refetch = heldOpen();
      let server = history(conversation("Old title"));
      serve((call) => {
        if (call !== RECENT) return request.response;
        // The list before the edit, the newer list, then the refetch after the failure.
        return [json(server), json(server)][listLoads() - 1] ?? refetch.response;
      });
      const store = createAppStore();
      renderHistory(store);
      await within(list(1)).findByRole("button", { name: "Old title" });

      if (edit === "rename") await renameRow(user, list(1), "New title");
      else await deleteRow(user, list(1));
      // A turn ends elsewhere while the request runs: the list gains a newer chat.
      server = history(conversation("Newer chat", false, "c2"), conversation("Old title"));
      await act(() =>
        store.dispatch(chatApi.endpoints.getRecentConversations.initiate(undefined, { forceRefetch: true })),
      );
      expect(await within(list(1)).findByRole("button", { name: "Newer chat" })).toBeInTheDocument();

      request.send(json({ detail: "" }, 500));
      await within(list(1)).findByRole("alert");
      // The undo dropped the newer row; the one refetch after it is still open.
      expect(within(list(1)).queryByRole("button", { name: "Newer chat" })).not.toBeInTheDocument();
      await vi.waitFor(() => expect(listLoads()).toBe(3));

      refetch.send(json(server));
      expect(await within(list(1)).findByRole("button", { name: "Newer chat" })).toBeInTheDocument();
      // A failed rename keeps its input open on the typed title; a failed delete shows the row.
      if (edit === "delete")
        expect(within(list(1)).getByRole("button", { name: "Old title" })).toBeInTheDocument();
      else expect(within(list(1)).getByRole("textbox")).toHaveValue("New title");
      expect(listLoads()).toBe(3);
    },
  );

  test("a failed delete of the open conversation while its turn awaits brings back the server row alone", async () => {
    mocks.state = awaitingIn("c1", "mesh the bracket");
    const user = userEvent.setup();
    const remove = heldOpen();
    let loads = 0;
    // The refetch after the failure stays open, so the list shows only the rollback.
    serve((call) => {
      if (call === RECENT) return loads++ === 0 ? json(recent) : heldOpen().response;
      return remove.response;
    });
    renderHistory(createAppStore());
    await within(list(1)).findByRole("button", { name: "Old title" });

    await deleteRow(user, list(1));

    // While the DELETE runs the row is gone, and no local pending row stands in for it.
    await vi.waitFor(() =>
      expect(within(list(1)).queryByRole("button", { name: "Old title" })).not.toBeInTheDocument(),
    );
    expect(within(list(1)).queryByRole("button", { name: /mesh the bracket/ })).not.toBeInTheDocument();

    remove.send(json({ detail: "Could not delete the conversation" }, 500));

    expect(await within(list(1)).findByRole("alert")).toHaveTextContent("Could not delete the conversation");
    await within(list(1)).findByRole("button", { name: "Old title" });
    expect(within(list(1)).getAllByRole("button", { name: /Old title|mesh the bracket/ })).toHaveLength(1);
    expect(within(list(1)).queryByLabelText("Response in progress")).not.toBeInTheDocument();
  });
});

describe("the header alone shows when the list is not available", () => {
  const cases: [string, () => Response][] = [
    ["the list is unavailable", () => json({ available: false, conversations: [conversation("Old title")] })],
    ["the list request fails", () => json({ detail: "Valkey is down" }, 500)],
  ];

  test.each(cases)("%s: no row and no local pending row", async (_name, reply) => {
    // An open conversation whose turn awaits, so a local pending row would show over any list.
    mocks.state = awaitingIn("c-new", "mesh the new part");
    serve(reply);
    renderHistory(createAppStore());

    await vi.waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("list settled"));

    expect(within(list(1)).getByRole("heading", { name: "Chat History" })).toBeInTheDocument();
    expect(
      within(list(1))
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["New Chat"]);
    expect(within(list(1)).queryByLabelText("Response in progress")).not.toBeInTheDocument();
    expect(listLoads()).toBe(1);
  });
});

describe("refreshing the list", () => {
  /** A stream that hands its one subscriber back to the test. */
  let subscriber: StreamHandlers | null = null;
  const fakeStream = {
    subscribe: (handlers: StreamHandlers) => {
      subscriber = handlers;
      return () => {
        subscriber = null;
      };
    },
  };
  let unbridge: (() => void) | null = null;

  afterEach(() => {
    unbridge?.();
    unbridge = null;
  });

  const turnDone: TurnDoneEvent = {
    type: "turn_done",
    turn_id: "t1",
    response: { turn_id: "t1", status: "answer" },
  };
  const taskDone: TaskDoneEvent = { type: "task_done", task_id: "job-1", state: "completed" };
  const events: [string, (stream: StreamHandlers) => void][] = [
    ["turn_done", (stream) => stream.onTurnDone?.(turnDone)],
    ["task_done", (stream) => stream.onTaskDone?.(taskDone)],
  ];

  test.each(events)("a %s from the stream refetches the list", async (_name, send) => {
    let loads = 0;
    serve(() => json(loads++ === 0 ? recent : history(conversation("Answered chat"))));
    const store = createAppStore();
    unbridge = bridgeStreamToCache(store, fakeStream);
    renderHistory(store);
    await within(list(1)).findByRole("button", { name: "Old title" });
    expect(listLoads()).toBe(1);

    act(() => send(subscriber!));

    expect(await within(list(1)).findByRole("button", { name: "Answered chat" })).toBeInTheDocument();
    expect(listLoads()).toBe(2);
  });

  describe("with fake timers", () => {
    beforeEach(() => {
      // Timers, animation frames (RTK notifies the hooks on one) and the clock; the stubbed
      // fetch's body still resolves on its own.
      vi.useFakeTimers({
        toFake: [
          "setTimeout",
          "clearTimeout",
          "setInterval",
          "clearInterval",
          "requestAnimationFrame",
          "cancelAnimationFrame",
          "Date",
        ],
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    /** Run the timers due by `ms` from now, and the work they start. */
    async function advance(ms: number) {
      await act(() => vi.advanceTimersByTimeAsync(ms));
    }

    test(`a pending row refetches the list every PENDING_POLL_MS (${PENDING_POLL_MS} ms)`, async () => {
      serve(() => json(history(conversation("Running chat", true))));
      renderHistory(createAppStore());
      // The poll starts when the pending row renders, one animation frame after the load.
      await advance(100);
      expect(within(list(1)).getByLabelText("Response in progress")).toBeInTheDocument();
      expect(listLoads()).toBe(1);

      // The poll started within that first 100 ms: still short of one interval, then past it.
      await advance(PENDING_POLL_MS - 200);
      expect(listLoads()).toBe(1);
      await advance(200);
      expect(listLoads()).toBe(2);
    });

    test("with no row pending the list does not refetch", async () => {
      serve(() => json(recent));
      renderHistory(createAppStore());
      await advance(100);
      expect(within(list(1)).getByRole("button", { name: "Old title" })).toBeInTheDocument();

      await advance(60_000);
      expect(listLoads()).toBe(1);
    });
  });
});

test("the open conversation shows a local pending row while it awaits and the list lacks it", async () => {
  mocks.state = awaitingIn("c-new", "mesh the new part");
  serve(() => json(recent));
  const { rerender } = renderHistory(createAppStore());

  const pendingRow = await within(list(1)).findByRole("button", { name: /^mesh the new part/ });
  expect(within(pendingRow).getByLabelText("Response in progress")).toBeInTheDocument();
  expect(within(list(1)).getByRole("button", { name: "Old title" })).toBeInTheDocument();

  mocks.state = { ...mocks.state, awaiting: false };
  rerender();
  expect(within(list(1)).queryByRole("button", { name: /^mesh the new part/ })).not.toBeInTheDocument();
  expect(within(list(1)).getByRole("button", { name: "Old title" })).toBeInTheDocument();
});

test("a click on a row opens that conversation, and the row shows as active once it is open", async () => {
  const user = userEvent.setup();
  const load = vi.spyOn(chatStore, "loadConversation").mockResolvedValue();
  const onOpenConversation = vi.fn();
  serve(() => json(history(conversation("Old title"), conversation("Other chat", false, "c2"))));
  const { rerender } = renderHistory(createAppStore(), 1, onOpenConversation);
  await within(list(1)).findByRole("button", { name: "Other chat" });
  // The row exposes no active state to assistive tech, and jsdom has no CSS, so the active
  // row's two surface tokens stand in; ChatHistoryItem.browser.test.tsx checks their colors.
  const isActive = (row: HTMLElement) =>
    row.classList.contains("border-primary-mark") || row.classList.contains("bg-tint-primary-strong");
  expect(isActive(rowOf(list(1), "Other chat"))).toBe(false);

  await user.click(within(list(1)).getByRole("button", { name: "Other chat" }));

  expect(onOpenConversation).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledExactlyOnceWith("c2");

  mocks.state = { ...mocks.state, conversationId: "c2" };
  rerender();
  expect(rowOf(list(1), "Other chat")).toHaveClass("border-primary-mark", "bg-tint-primary-strong");
  expect(isActive(rowOf(list(1), "Old title"))).toBe(false);
});

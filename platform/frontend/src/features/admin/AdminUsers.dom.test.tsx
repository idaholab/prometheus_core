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

/* Org settings > Members & roles with the real RTK Query cache and a stubbed fetch: its loading,
 * error and empty states, editing and deleting a user (and each being
 * rejected), a create the backend rejects, how often it fetches (the /admin loader's prefetch is
 * not fetched again, a list older than LIST_MAX_AGE_SECONDS is), and that
 * coming back to the tab shows the cached list at once. The full create, edit
 * and delete flow is covered end to end in e2e/full/admin-users.spec.ts. */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AdminUser } from "@/lib/api/types";
import { createAppStore } from "@/lib/api/store";
import { adminApi, LIST_MAX_AGE_SECONDS } from "./adminApi.ts";
import { AdminUsers } from "./AdminUsers.tsx";

const fetchMock = vi.fn<typeof fetch>();

function user(username: string): AdminUser {
  return {
    id: username,
    username,
    role: "user",
    provider: "local",
    is_active: true,
    last_login_at: null,
  } as AdminUser;
}

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Answer each request from `routes`, keyed by "METHOD /path"; the last answer for a key repeats. */
function serve(routes: Record<string, Response[]>) {
  fetchMock.mockImplementation(async (input) => {
    const req = input as Request;
    const answers = routes[`${req.method} ${new URL(req.url).pathname}`];
    if (!answers) throw new Error(`unexpected ${req.method} ${req.url}`);
    return (answers.length > 1 ? answers.shift() : answers[0])!.clone();
  });
}

/** The JSON body of the request matching "METHOD /path". */
async function bodyOf(match: string): Promise<unknown> {
  const call = fetchMock.mock.calls.find(([input]) => {
    const req = input as Request;
    return `${req.method} ${new URL(req.url).pathname}` === match;
  });
  return (call![0] as Request).clone().json();
}

function renderUsers(store = createAppStore()) {
  return {
    store,
    ...render(
      <Provider store={store}>
        <AdminUsers />
      </Provider>,
    ),
  };
}

// jsdom has no modal dialogs: showModal and close just set the open attribute
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("shows Loading until the list arrives, then the users", async () => {
  let resolve!: (r: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)));
  renderUsers();

  expect(screen.getByText("Loading...")).toBeInTheDocument();
  resolve(respond(200, [user("someone")]));
  expect(await screen.findByRole("cell", { name: "someone" })).toBeInTheDocument();
  expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
});

test("an empty list says there are no users", async () => {
  fetchMock.mockResolvedValueOnce(respond(200, []));
  renderUsers();
  expect(await screen.findByText("No users yet.")).toBeInTheDocument();
});

test("each user's row has a text Edit and an error Delete button named for that user", async () => {
  const user_ = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  fetchMock.mockResolvedValueOnce(respond(200, [user("alice"), user("bob")]));
  renderUsers();
  await screen.findByRole("cell", { name: "alice" });

  const table = screen.getByRole("table", { name: "Users" });
  for (const username of ["alice", "bob"]) {
    for (const action of ["Edit", "Delete"]) {
      const button = within(table).getByRole("button", { name: `${action} ${username}` });
      // The visible label is a bare text node; the username is in an sr-only
      // span (Button's srLabel), not in an aria-label
      const label = [...button.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
      expect(label?.textContent).toBe(action);
      expect(button).not.toHaveAttribute("aria-label");
      expect(within(button).getByText(username)).toHaveClass("sr-only");
    }
    expect(within(table).getByRole("button", { name: `Delete ${username}` })).toHaveClass("btn-error");
    expect(within(table).getByRole("button", { name: `Edit ${username}` })).not.toHaveClass("btn-error");
  }

  // Each body row holds exactly these buttons, in this order. screen.getByRole
  // throws unless the name is unique on the page, so no two rows share a button name
  const rows = within(within(table).getAllByRole("rowgroup")[1]).getAllByRole("row");
  expect(rows).toHaveLength(2);
  ["alice", "bob"].forEach((username, i) => {
    expect(within(rows[i]).getAllByRole("button")).toEqual(
      ["Edit", "Delete"].map((label) => screen.getByRole("button", { name: `${label} ${username}` })),
    );
  });

  // Delete still asks first, naming the user; cancelled, nothing is sent
  await user_.click(within(table).getByRole("button", { name: "Delete bob" }));
  expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"bob"'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("each row shows its user's status and last login, or never", async () => {
  const lastLogin = "2026-03-04T05:06:07Z";
  fetchMock.mockResolvedValueOnce(
    respond(200, [
      { ...user("carol"), last_login_at: lastLogin },
      { ...user("dave"), is_active: false },
    ]),
  );
  renderUsers();
  await screen.findByRole("cell", { name: "carol" });

  const table = screen.getByRole("table", { name: "Users" });
  const rowOf = (username: string) =>
    within(table).getByRole("cell", { name: username }).closest("tr") as HTMLElement;

  const carol = rowOf("carol");
  expect(within(carol).getByRole("cell", { name: "active" })).toBeInTheDocument();
  expect(within(carol).getByRole("cell", { name: new Date(lastLogin).toLocaleString() })).toBeInTheDocument();

  const dave = rowOf("dave");
  expect(within(dave).getByRole("cell", { name: "inactive" })).toBeInTheDocument();
  expect(within(dave).getByRole("cell", { name: "never" })).toBeInTheDocument();
});

test("a failed load shows the backend's message", async () => {
  fetchMock.mockResolvedValueOnce(respond(500, { detail: "Database is down" }));
  renderUsers();
  expect(await screen.findByRole("alert")).toHaveTextContent("Database is down");
});

test("a duplicate username shows the backend's message in the dialog, which stays open", async () => {
  const user_ = userEvent.setup();
  fetchMock.mockImplementation(async (input) => {
    const req = input as Request;
    return req.method === "POST"
      ? respond(409, { detail: "Username already exists" })
      : respond(200, [user("someone")]);
  });
  renderUsers();
  await screen.findByRole("cell", { name: "someone" });

  await user_.click(screen.getByRole("button", { name: "New user" }));
  const dialog = screen.getByRole("dialog", { name: "New user" });
  await user_.type(within(dialog).getByLabelText("Username"), "someone");
  await user_.type(within(dialog).getByLabelText("Password"), "pw");
  await user_.click(within(dialog).getByRole("button", { name: "Create" }));

  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Username already exists");
  expect(dialog).toHaveAttribute("open");
});

test("editing a user sends its role and active flag, no password unless one is typed, and refetches", async () => {
  const user_ = userEvent.setup();
  serve({
    "GET /api/admin/users": [
      respond(200, [user("someone")]),
      respond(200, [{ ...user("someone"), role: "admin" }]),
    ],
    "PATCH /api/admin/users/someone": [respond(200, { ...user("someone"), role: "admin" })],
  });
  renderUsers();
  await screen.findByRole("cell", { name: "someone" });

  await user_.click(screen.getByRole("button", { name: "Edit someone" }));
  const dialog = screen.getByRole("dialog", { name: "Edit someone" });
  await user_.selectOptions(within(dialog).getByLabelText("Role"), "admin");
  await user_.click(within(dialog).getByRole("button", { name: "Save" }));

  const row = screen.getByRole("cell", { name: "someone" }).closest("tr") as HTMLElement;
  expect(await within(row).findByText("admin")).toBeInTheDocument();
  expect(dialog).not.toHaveAttribute("open");
  expect(await bodyOf("PATCH /api/admin/users/someone")).toEqual({ role: "admin", is_active: true });
});

test("a new password is sent with the edit", async () => {
  const user_ = userEvent.setup();
  serve({
    "GET /api/admin/users": [respond(200, [user("someone")])],
    "PATCH /api/admin/users/someone": [respond(200, user("someone"))],
  });
  renderUsers();
  await screen.findByRole("cell", { name: "someone" });

  await user_.click(screen.getByRole("button", { name: "Edit someone" }));
  const dialog = screen.getByRole("dialog", { name: "Edit someone" });
  await user_.type(within(dialog).getByLabelText("New password (optional)"), "new-pw");
  await user_.click(within(dialog).getByRole("button", { name: "Save" }));

  await waitFor(() => expect(dialog).not.toHaveAttribute("open"));
  expect(await bodyOf("PATCH /api/admin/users/someone")).toEqual({
    role: "user",
    is_active: true,
    password: "new-pw",
  });
});

test("an edit the backend rejects shows its message in the dialog, which stays open", async () => {
  const user_ = userEvent.setup();
  serve({
    "GET /api/admin/users": [respond(200, [user("someone")])],
    "PATCH /api/admin/users/someone": [respond(409, { detail: "Can't demote the last admin" })],
  });
  renderUsers();
  await screen.findByRole("cell", { name: "someone" });

  await user_.click(screen.getByRole("button", { name: "Edit someone" }));
  const dialog = screen.getByRole("dialog", { name: "Edit someone" });
  await user_.click(within(dialog).getByRole("button", { name: "Save" }));

  expect(await within(dialog).findByRole("alert")).toHaveTextContent("Can't demote the last admin");
  expect(dialog).toHaveAttribute("open");
});

test("deleting a user asks first, then sends the request and refetches the list", async () => {
  const user_ = userEvent.setup();
  vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  serve({
    "GET /api/admin/users": [respond(200, [user("someone")]), respond(200, [])],
    "DELETE /api/admin/users/someone": [new Response(null, { status: 204 })],
  });
  renderUsers();
  await screen.findByRole("cell", { name: "someone" });

  // Cancelled: nothing is sent
  await user_.click(screen.getByRole("button", { name: "Delete someone" }));
  expect(fetchMock).toHaveBeenCalledTimes(1);

  await user_.click(screen.getByRole("button", { name: "Delete someone" }));
  expect(await screen.findByText("No users yet.")).toBeInTheDocument();
});

test("a failed delete shows its message and keeps the list", async () => {
  const user_ = userEvent.setup();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  serve({
    "GET /api/admin/users": [respond(200, [user("someone")])],
    "DELETE /api/admin/users/someone": [respond(409, { detail: "Can't delete yourself" })],
  });
  renderUsers();
  await screen.findByRole("cell", { name: "someone" });

  await user_.click(screen.getByRole("button", { name: "Delete someone" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Can't delete yourself");
  expect(screen.getByRole("cell", { name: "someone" })).toBeInTheDocument();
});

test("a failed refresh shows its error in place of the rows from before it", async () => {
  fetchMock.mockResolvedValueOnce(respond(200, [user("someone")]));
  const { store } = renderUsers();
  expect(await screen.findByRole("cell", { name: "someone" })).toBeInTheDocument();

  // Still on the screen when the list refetches and fails (say the admin was demoted)
  fetchMock.mockResolvedValueOnce(respond(403, { detail: "Admin only" }));
  store.dispatch(adminApi.util.invalidateTags(["AdminUser"]));

  expect(await screen.findByRole("alert")).toHaveTextContent("Admin only");
  expect(screen.queryByRole("cell", { name: "someone" })).not.toBeInTheDocument();
});

test("a list the loader started is fetched once, whether it's still loading or already in", async () => {
  // Still in flight when the page mounts: the page joins that request
  fetchMock.mockImplementation(() => Promise.resolve(respond(200, [user("someone")])));
  const inFlight = createAppStore();
  void inFlight.dispatch(adminApi.endpoints.listAdminUsers.initiate());
  const first = renderUsers(inFlight);
  expect(await screen.findByRole("cell", { name: "someone" })).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  first.unmount();

  // Already in when the page mounts: shown from the cache, no second request
  fetchMock.mockClear();
  const settled = createAppStore();
  await settled.dispatch(adminApi.endpoints.listAdminUsers.initiate());
  renderUsers(settled);
  expect(screen.getByRole("cell", { name: "someone" })).toBeInTheDocument();
  await new Promise((r) => setTimeout(r, 50));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("coming back to the tab shows the cached list at once, and refreshes it once it's old", async () => {
  // Only the clock is faked; timers and promises run for real
  vi.useFakeTimers({ toFake: ["Date"] });
  const start = Date.now();
  fetchMock.mockResolvedValueOnce(respond(200, [user("first")]));
  const { store, unmount } = renderUsers();
  expect(await screen.findByRole("cell", { name: "first" })).toBeInTheDocument();
  unmount();

  // Back within the max age: the cached list, and no request
  vi.setSystemTime(start + (LIST_MAX_AGE_SECONDS - 1) * 1000);
  renderUsers(store).unmount();
  await new Promise((r) => setTimeout(r, 50));
  expect(fetchMock).toHaveBeenCalledTimes(1);

  // Back after it: the cached list at once, then the refreshed one
  vi.setSystemTime(start + (LIST_MAX_AGE_SECONDS + 1) * 1000);
  let resolve!: (r: Response) => void;
  fetchMock.mockReturnValueOnce(new Promise((r) => (resolve = r)));
  renderUsers(store);

  expect(screen.getByRole("cell", { name: "first" })).toBeInTheDocument();
  expect(screen.queryByText("Loading...")).not.toBeInTheDocument();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

  resolve(respond(200, [user("first"), user("second")]));
  expect(await screen.findByRole("cell", { name: "second" })).toBeInTheDocument();
});

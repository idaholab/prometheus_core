# 018 - Frontend shell, routing, auth and admin UI

status: implemented
sources: frontend/src/App.tsx, frontend/src/app/ (paths.ts, guards.ts, session.ts, endSession.ts, router.tsx), frontend/src/layouts/, frontend/src/pages/, frontend/src/features/shell/, frontend/src/features/auth/, frontend/src/features/admin/, frontend/src/lib/api/ (client.ts, baseApi.ts, store.ts), frontend/src/lib/useTheme.ts, frontend/index.html, frontend/nginx/default.conf.template, frontend/e2e/ (login, routing, theme, full/screens, full/admin-users)
depends-on: 001, 003, 004, 005

## Purpose
The React single-page app's frame: every screen has a URL, route guards decide who may open it (signed in, first-run
setup, admin), the shell holds the sidebar, header and settings, and the Login, Setup and Admin screens drive the
session and admin-plane APIs. It also owns how the API client reports errors and how a session ends in the browser.

## Requirements
- PLT-REQ-018-01: Every app URL MUST come from `PATHS` in `src/app/paths.ts`: `/login`, `/setup`, `/` (Home), `/agent-registry`,
  `/workflows`, `/approval-queue`, `/project-management`, `/data-management`, `/jobs-console`, `/admin`, each nav destination distinct.
- PLT-REQ-018-02: Every signed-in route MUST render inside the `LayoutApp` shell behind `requireUser`, which redirects a fresh install
  (`needs_setup`) to `/setup` and a signed-out visitor to `/login?next=<path+search>` (no `next` for Home).
- PLT-REQ-018-03: `/admin` MUST redirect anyone whose session role is not `admin` to `/` without rendering the page, and MUST start
  the users-list request (without awaiting it) only after the admin guard has passed.
- PLT-REQ-018-04: `/login` MUST send a signed-in visitor to their safe `next` path and a fresh install to `/setup`; `/setup` MUST be
  open only while setup is needed, sending a signed-in visitor to `/` and anyone else to `/login`.
- PLT-REQ-018-05: `safeNextPath` MUST accept only a path that starts with `/` and not with `//` or `/\`, and is not `/login` or `/setup`;
  anything else MUST resolve to `/`, so a crafted link cannot bounce the user off-site.
- PLT-REQ-018-06: `resolveSession` MUST answer from the in-memory current user without a request when one is known; otherwise it MUST
  ask `GET /api/setup/status` first, falling through to `GET /api/auth/me` when that probe fails, and concurrent calls MUST share one probe.
- PLT-REQ-018-07: Only a 401 or 403 from `GET /api/auth/me` MAY mark the visitor signed out; a network error or 5xx MUST be retried
  after 500, 1500 and 3000 ms (`AUTH_PROBE_BACKOFF_MS`) before giving up to Login.
- PLT-REQ-018-08: A URL no route matches MUST render "This page does not exist" with a link to Home inside the shell, and a route that
  throws MUST render the error page ("Something went wrong", a Reload button, and the HTTP status for a route error response).
- PLT-REQ-018-09: Home MUST stay mounted (hidden) while another section shows, so the chat keeps its scroll position and any reply in
  flight; the sidebar MUST mark the current section, including nested URLs, with `aria-current="page"`.
- PLT-REQ-018-10: A sidebar click on Workflows MUST remount the Workflows page (returning the Builder to the Console), while moving to
  another section MUST NOT remount the page being left.
- PLT-REQ-018-11: The sidebar MUST show the Admin entry only when the current user's role is `admin`.
- PLT-REQ-018-12: The header MUST show the breadcrumb `INL / Prometheus / <section label>[ / trail...]` and an `h1` title, which a page
  MAY override with `usePageHeader({title, trail})`; an unknown URL's title MUST be "Page not found".
- PLT-REQ-018-13: Log out MUST call `POST /api/auth/logout` and then end the session and go to `/login` even when that call fails.
- PLT-REQ-018-14: `endSession("logout")` MUST make chat forget this tab's conversation, while `endSession("lost")` MUST keep it for
  resuming after sign-in; both MUST clear the current user, navigate, and only after the navigation finishes empty the RTK Query cache.
- PLT-REQ-018-15: `lib/api/client.ts` requests MUST go to `/api` with `credentials: "include"`, MUST throw `ApiError(status, message)`
  on non-2xx (the body's string `detail`, else the status text), and MUST resolve a 204 to `undefined`.
- PLT-REQ-018-16: `baseApi` MUST turn every failure into `{status, message}`: the backend `detail`, else `Request failed (<status>)`;
  a non-JSON body (proxy error page) MUST keep its HTTP status, and a network failure MUST read `status: "network"`,
  "The server is unreachable".
- PLT-REQ-018-17: A 401 from any RTK Query request MUST call the handler registered with `onUnauthorized`; `App` MUST register one that
  ends the session as `"lost"` and goes to Login with `next` set to the current page, once for simultaneous 401s, and MUST unregister it on unmount.
- PLT-REQ-018-18: The Login form MUST post `{username, password}` as JSON to `POST /api/auth/login`, on success set the current user and
  open the safe `next` path, and on a 401 show "Invalid credentials".
- PLT-REQ-018-19: A login failure other than 401 MUST re-check `GET /api/auth/me` and continue signed in when the cookie is live; otherwise
  it MUST show "Invalid credentials" for 401/403 and "Could not reach the server, please try again" for anything else.
- PLT-REQ-018-20: Login MUST render one "Sign in with <display_name>" button per provider from `GET /api/auth/providers`, each a full-page
  navigation to `/api/auth/login/{provider_id}`; a failed provider list MUST show no buttons and no error.
- PLT-REQ-018-21: Finishing the Setup form MUST call `POST /api/setup/bootstrap`, set the returned admin as the current user and open Home.
- PLT-REQ-018-22: Setup MUST refuse to submit with a blank username or empty password ("Username and password are required") or mismatched
  passwords ("Passwords do not match"), and on a 409 MUST say setup was already completed and reload the page.
- PLT-REQ-018-23: Admin MUST offer three sub-tabs, Users (the default), Signing Keys and Identity Providers.
- PLT-REQ-018-24: Each Admin list MUST be an RTK Query list with its own tag (`AdminUser`, `SigningKey`, `OidcProvider`); each create, edit,
  delete or key action MUST invalidate only its own list's tag, and a list remounted within `LIST_MAX_AGE_SECONDS` (30) MUST show the cached copy without refetching.
- PLT-REQ-018-25: Admin Users MUST send only a typed password on edit (role and active flag always), MUST ask `window.confirm` before a delete,
  and MUST show a rejected create or edit's backend message inside the dialog, which stays open.
- PLT-REQ-018-26: Admin Signing Keys MUST label each key `active`, `inactive` or `retired`, offer Activate only for an inactive unretired key and
  Retire for any unretired key, and show a failed action's message while keeping the list.
- PLT-REQ-018-27: Admin Signing Keys MUST copy a key's `public_key_pem` to the clipboard from its copy button, ignoring a denied clipboard.
- PLT-REQ-018-28: Admin Identity Providers MUST require every create field except scopes, create providers enabled, send `client_secret` on edit
  only when a new one is typed, and confirm before a delete.
- PLT-REQ-018-29: The theme choice (System, Light, Dark) in the user menu MUST be saved in `localStorage["prometheus-theme"]` and applied as
  `<html data-theme>`; System MUST follow the OS live, a choice in another tab MUST apply here, and blocked storage MUST fall back to System.
- PLT-REQ-018-30: `index.html` MUST apply the saved theme before the app script loads, so a hard reload paints in the chosen theme.

## Behavior
- PLT-BEH-018-01: GIVEN a signed-out visitor WHEN they open `/agent-registry` and sign in THEN they pass through `/login?next=%2Fagent-registry` and land on `/agent-registry`.
- PLT-BEH-018-02: GIVEN a non-admin user WHEN they open `/admin` THEN they are on `/`, the Admin page never rendered and no users list was requested.
- PLT-BEH-018-03: GIVEN a signed-in user on `/approval-queue` WHEN they reload the page THEN nginx serves the app and the same screen opens with its nav item current.
- PLT-BEH-018-04: GIVEN an admin on `/admin` whose session expires WHEN the next list request gets a 401 THEN the app goes to Login with `next=/admin`, and signing in again returns there with the previous user's cached data dropped.
- PLT-BEH-018-05: GIVEN `/api/auth/me` failing with a network error at boot WHEN a retry succeeds THEN the user is signed in and never sees Login.

## Interfaces
- Routes: `PATHS` (above); unknown paths render `PageNotFound` in the shell. `navIdForPath(pathname)`, `safeNextPath(next)`, `loginPathFor(from)`.
- Guards (`src/app/guards.ts`): `requireUser`, `requireAdmin`, `guestOnly`, `setupOnly`. `resolveSession(): Promise<{kind: "needs_setup"|"unauthed"|"authed", user?}>`.
- `endSession(how: "logout" | "lost", leave: () => void | Promise<void>)` (`src/app/endSession.ts`).
- `api` and `ApiError` (`src/lib/api/client.ts`); `baseApi`, `baseQuery`, `onUnauthorized(handler | null)`, `ApiQueryError` (`baseApi.ts`); `appStore`, `createAppStore()` (`store.ts`).
- `@/features/auth`: `Login`, `SetupWizard`, `getCurrentUser`, `setCurrentUser`, `useCurrentUser`. `@/features/shell`: `Header`, `LeftPanel`, `SettingsPanel`, `ComingSoon`, `navLabel`, `NavId`, `usePageHeader`.
- `@/features/admin`: `LayoutAdmin`, `AdminSubTab`, `prefetchAdminUsers()`; `adminApi` hooks and `LIST_MAX_AGE_SECONDS` stay internal.
- `@/lib/useTheme`: `useTheme`, `useThemeChoice`, `setThemeChoice`, `startThemeSync`, `THEME_STORAGE_KEY`.
- Backend endpoints used, owned elsewhere: setup, login, logout, `me`, admin users (001); signing keys (003); auth providers, OIDC login and admin OIDC providers (004).
- Config: Vite dev server on port 5150 proxies `/api` to `VITE_BACKEND_URL` (default `http://localhost:8600`); nginx proxies `/api/` to `BACKEND_UPSTREAM` and answers any non-file path with `index.html`.

## Constraints
- Client-only React Router 7 in data mode (`createBrowserRouter`); loaders gate access and never return page data.
- Other code imports a feature only through its `index.ts`, and code outside its folder only with `@/`; `npm run lint` fails a deep or `../` import.
- The current user lives only in memory; it is re-derived from `/api/auth/me` after a reload.

## Out of scope / Non-goals
- Placeholder screens built on hardcoded data with no backend calls (marked "placeholder: replace with API (see PPLT-244)" or "Placeholder ... from Figma"):
  Agent Registry (`AGENTS`), Data Management, Project Management, Approval Queue (checkpoints and counters), and the Workflows Console and Builder.
  Their search, chip and toggle behaviour is tested but is not a contract here. Jobs Console is a "Coming soon" stub (PPLT-103).
- The Settings panel's Model and Approval Type selects (kept in component state only) and the header's Notifications button (no action).
  Its Chat Type select is spec 019.
- Chat, the status panel and artifacts (spec 019); approval cards (spec 014).

## Open questions
- No test yet: PLT-REQ-018-19, PLT-REQ-018-20, PLT-REQ-018-22, PLT-REQ-018-27.
- Partly tested only: PLT-REQ-018-12 (the `usePageHeader` override and the "Page not found" title) and PLT-REQ-018-28 (the required-field check).
- Admin sub-tabs and the Workflows Builder have no URL of their own yet (PPLT-240); the Workflows remount on re-click is a stopgap for that.
- The full-stack e2e tests cite Confluence requirement IDs (`ROUTE-1`, `ROUTE-3`, `ROUTE-5`) that have no PLT equivalent yet.
- `features/auth/store/session.ts` still says the user is cleared by `App.tsx`'s `handleLogout`; it is cleared by `endSession`.

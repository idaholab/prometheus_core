# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

The app runs on React 19 with Vite. [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md) turns JSX into JavaScript and does Fast Refresh (hot reload that keeps component state), using Vite's built-in compiler (oxc). Babel would only run if the React Compiler were turned on, and it isn't.

In the dev server the app runs in React's StrictMode, which mounts every component twice to show effects that don't clean up. An effect that fetches cancels its request in its cleanup, so a request such as the sign-in providers shows up twice in the browser's network tab, the first one cancelled. Data loaded through RTK Query, such as Chat History, is requested once. Production builds mount once.

## Expanding the ESLint configuration

If you are developing a production application, we recommend updating the configuration to enable type aware lint rules:

- Configure the top-level `parserOptions` property like this:

```js
   parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    project: ['./tsconfig.json', './tsconfig.node.json'],
    tsconfigRootDir: __dirname,
   },
```

- Replace `plugin:@typescript-eslint/recommended` to `plugin:@typescript-eslint/recommended-type-checked` or `plugin:@typescript-eslint/strict-type-checked`
- Optionally add `plugin:@typescript-eslint/stylistic-type-checked`
- Install [eslint-plugin-react](https://github.com/jsx-eslint/eslint-plugin-react) and add `plugin:react/recommended` & `plugin:react/jsx-runtime` to the `extends` list

## Formatting

Code is formatted with [Prettier](https://prettier.io) (settings in `.prettierrc.json`, skipped files in `.prettierignore`). It installs with the other dev dependencies, so there's nothing extra to set up.

```bash
npm run format        # format everything (also: make format)
npm run format:check  # fail if anything isn't formatted (also: make format-check)
```

CI runs `make format-check` in the `platform: frontend npm` job (that job calls the Makefile for each check, so the targets stay working), so an unformatted file fails the PR; `npm run format` fixes it. `make check` runs it too. To format on save, install the Prettier extension for your editor (VS Code: `esbenp.prettier-vscode` with "Format On Save"; JetBrains: Settings, Prettier, "On save"). It picks up the project settings and version.

Markdown is not formatted, so docs keep their hand-written line breaks and tables. ESLint's style rules that would conflict are turned off (`eslint-config-prettier`), so ESLint checks code and Prettier checks layout.

## Where code and tests go

Code is grouped by the product area it belongs to, so the work for one screen or flow stays in one folder:

```
src/
  app/        the router: paths.ts (every URL), guards.ts (who may open a route), router.tsx (the route table)
  layouts/    the app shell: LayoutApp (sidebar, header) and LayoutAuth (sign-in screens)
  pages/      PageX.tsx, what a route renders: one per screen
  features/   one folder per product area (a domain, not a page): chat, artifacts (with every viewer), workflows,
              approval-queue, agent-registry, data-management, project-management, auth, admin,
              dashboard, shell (header, sidebar, nav)
  components/ui/<Name>/   shared design-system components, one folder each, with their stories (see "Storybook")
  lib/        code with no UI that several features use: api/, highlight/, mime, table/, useTheme
  test/       Vitest setup and the tests that check rules across the app
  dev/        dev-only pages, not in the app build: the viewer playground (see dev/viewer-playground/README.md) and the Storybook design token pages
e2e/          Playwright end-to-end tests, by user flow
```

- **A feature folder holds everything for its area:** components, hooks, helpers and tests. Stores go in a `store/` subfolder, as in `features/chat/store/chat.ts`.
- **Every screen has a page and a layout.** `pages/PageX.tsx` owns the logic: data, state, the header (`usePageHeader`), and route params and filters. It has very little markup. `features/<area>/LayoutX.tsx` owns the arrangement: it takes props and renders the feature's pieces, with no data loading or route logic. `PageAgentRegistry` and `LayoutAgentRegistry` are the example.
- **A feature is a domain, not a page.** A piece lives in the feature its data belongs to, even when another page shows it. A screen's layout lives in the feature that owns the screen. When the Jobs Console lands, for example, `features/jobs` would hold the console's layout and also a summary that the Home layout imports from `@/features/jobs`.
- **Other code imports a feature only through its `index.ts`.** Write `import { Chat } from "@/features/chat"`, not `@/features/chat/Chat`. The index names what the feature shares; everything else in the folder is internal to it, so it can change without touching other features. When another feature needs something new, export it from the index. Inside a feature, import its own files directly.
- **Import anything outside your own folder with `@/`**, never `../`, so a file can move without its imports breaking. Use `./` only within the same folder or below it.
- **A shared component gets its own folder** in `components/ui/`, holding the component, its helpers, its tests and an `index.ts` that re-exports it: `components/ui/Button/` has `Button.tsx`, `buttonStyle.ts`, `Button.dom.test.tsx`, `Button.browser.test.tsx`, `Button.stories.tsx` and `index.ts`. Import it as `@/components/ui/Button`.
- **Code moves to `lib/` or `components/ui/` once a second feature needs it**, not before. The exception is the common building blocks every screen uses: tables, dialogs, menus, form fields, toasts and the like.
- **Common building blocks are shared from the first use.** A screen that needs a table, a dialog or another common element uses the shared one in `components/ui/` (`DataTable` for tables, `Alert` for a message on the page), not DaisyUI markup written in the feature. If there isn't one yet, add it to `components/ui/`, with its story, in the same PR, or say in the PR that it's missing. One shared version means a framework or DaisyUI upgrade changes one file instead of every screen, and each screen's PR stays smaller.
- **A table is `DataTable`, and its row actions are the shared Button.** An action that changes data is a text button ("Edit", "Revoke"). Only the one obvious action of a row may be an icon, which shows its `ariaLabel` as a hover and focus tooltip. A destructive action passes `variant="error"` to the Button, never a text color class. Every row button passes the row's name as `srLabel`, so its name names the action and its row. On a text button, a screen reader reads `srLabel` after the visible label: "Edit a.vance" instead of a column of identical "Edit"s (`features/project-management/TeamMembersRegistry.tsx` is the example). On an icon button, the name is `ariaLabel` followed by `srLabel`, and the tooltip shows `ariaLabel` alone. DataTable calls a column's `cell` as a plain function while it renders. A `cell` therefore must not call React hooks. Put a hook in a component, and return that component from `cell`. Chat Markdown tables are the one exception to DataTable, because react-markdown hands over finished cells, not rows and columns. `components/ui/Markdown/Markdown.tsx` therefore reuses `dataTableClasses()` from `components/ui/DataTable/dataTableStyle.ts` to look the same. DataTable's props (`size`, `zebra`, `pinRows`, `framed`, `maxRows`, `uppercaseHeaders`, and a column's `wrap`) are shown in its stories.

`npm run lint` enforces the import rules: it fails a deep import into another feature, any `../` import, and an `api` import from `lib/api/client.ts` outside the allowlist (see "Server data").

### OpenCascade files

The CAD viewer (`features/artifacts/viewers/cad/`) reads STEP, IGES and BREP files with `occt-import-js`, OpenCascade compiled to WebAssembly (LGPL-2.1). Its files come from the npm package, pinned exactly in `package.json`. `occtVendor` in `vite.config.ts` serves `node_modules/occt-import-js/dist/` at `/vendor/occt/` in dev, and copies the same files unmodified into `dist/vendor/occt/` in a build, with a generated `SOURCE.md`. They never go into an app chunk, so a build of the same API can replace them. `THIRD_PARTY_NOTICES.md` lists them with the other 3D packages.

Never import `occt-import-js` from `src`, not even with `?url`: the import would bundle it. `npm run lint` fails an import of `occt-import-js` or of a path under it (`no-restricted-imports` in `eslint.config.js`). The viewer's Web Worker loads `/vendor/occt/occt-import-js-worker.js` by URL instead. To upgrade the package, follow "Upgrading `occt-import-js`" in the CadViewer section of `platform/docs/docs/dev-docs/visualization-plugins.md`.

## Routes

The app uses [React Router](https://reactrouter.com) 7 in data mode (`createBrowserRouter`), as a client-only single-page app. Every URL is in `src/app/paths.ts`, so links never spell out a path and a prefix such as a workspace can be added in one place.

To add a screen:

1. Add its path to `PATHS` in `src/app/paths.ts`. If it's in the sidebar, also add it to `NAV_PATHS` and `features/shell/nav.tsx`.
2. Add `pages/PageX.tsx` and the layout it renders (see "Every screen has a page and a layout" above).
3. Add a route in `src/app/router.tsx`. Signed-in screens go under the `LayoutApp` route, which already requires sign-in. For extra access rules, give the route a `loader` from `src/app/guards.ts`, as Org settings uses `requireAdmin`.

The sidebar pins Project settings and then Org settings to its bottom (`features/shell/LeftPanel.tsx`). Project settings shows to every signed-in user for now, until project roles exist. Org settings shows to admins only.

Notes:

- **Loaders gate access.** A guard either returns or throws a `redirect`. Pages load their own data through RTK Query hooks; a loader may *start* a page's query early (see "Server data"), but never waits for it or returns data.
- **Link with `<Link>`, `<NavLink>` or `<Button navTo>`,** not `window.location`, so navigation stays in the app.
- **A download that looks like a button is `<Button download={{ href, filename }}>`,** which renders a real `<a download>` with the button's styling, so the browser's Save link as and Copy link still work. Don't style a raw `<a download>` with `btn` classes.
- **Params** (`/jobs-console/:jobId`) go in the route's `path`. Pages read them with `useParams()`. Add a helper next to `PATHS` that builds the URL, such as `jobPath(id)`.
- **A page's tabs go in the path** as an optional last segment (`/org-settings/:tab?`, e.g. `/org-settings/signing-keys`), so a reload or a shared link opens the same tab. The page reads it with `useParams()`, sends the bare path or a tab it doesn't know (or that the user can't see) to its first tab, and changes tabs with `replace` so Back leaves the page rather than stepping through them. Build tab URLs with a helper next to `PATHS` (`projectSettingsPath(tab)`, `orgSettingsPath(tab)`). Project settings and Org settings are the examples.
- **A renamed address keeps a redirect.** When a page moves, its old path stays in `PATHS` and the route table as a loader that redirects to the new one, as `/admin` does to `/org-settings` (moving an old `?tab=x` into the path, `/org-settings/x`).
- **Unknown URLs** show `PageNotFound` inside the shell, and a route that throws shows `PageError`.
- **Production:** nginx serves `index.html` for any path that isn't a file (`nginx/default.conf.template`), so a reload or deep link reaches the router.

### Settings pages: saving and leaving

A settings tab is a column of cards, one per section, each a `<section>` with an `id` and an `<h2>` title, and help text under the title. `OnThisPage` beside the column lists the sections and jumps to each, and `SaveBar` comes last in the tab's scrolling area. The tab's content comes in as props, from a placeholder file next to it until its API lands. Org settings › Branding & customization (`features/admin/OrgBranding.tsx`, content in `orgBrandingPlaceholders.ts`) is the example. Its name field is a plain labeled input until the shared Field and TextInput are built.

A settings page has one save bar, `SaveBar` from `@/components/ui/SaveBar`, not a Save button per card, and no Cancel. Put it last in the page's scrolling content area: it sticks to the bottom of that area and takes up its own space, so it never covers the last field. Pass it the labels of the fields that changed since the last save (`changedFields`), and it shows while there are any, and for a moment after a save clears them. Set `status` to `"saving"` while the save is in flight and `"failed"` if it didn't go through; a failed save keeps the changes and Save becomes Try again. While saving, focus that was on Save waits on the bar instead of falling to the top of the page, and when the save fails it moves to Try again. When the save goes through, clear `changedFields` (no status needed, and a save that doesn't wait can clear them right away in `onSave`). If `status` goes back to `"idle"` before the fields clear, as with an RTK Query mutation that settles before the refetch, the bar stays busy until they do, for up to 3 seconds (`SETTLE_TIMEOUT_MS`); an `input` event on the page, a file dropped, a click on a control outside the bar (a button that puts a field back, say), Discard changes or a different set of changed fields in between counts as a new change and brings Save back, and so does the wait running out, for fields that never clear (a refetch that failed, or a value the server stored differently). Fields that clear after the wait, with none of those in between, still count as the save going through. When the page turns a Save away because something is wrong, pass the reason as `problem` ("Fix the Theme colors to save."): the bar shows it in the error color in place of the changed fields and screen readers hear it. A failed save's message wins over it, and so do a save in flight (Saving…) and "Changes saved". Move focus to what needs fixing too, the first wrong field or the warning that explains it. Once they clear, the bar says "Changes saved", without buttons, for 1.5 seconds, then hides, and focus that was in the bar goes back to where it was before Save, or, if that element is gone, to the page title (the first `h1` that can take focus, which in the app is the header's; one in a hidden pane, such as the Home pane, is skipped). Actions on one item, such as deleting a row or sending a test email, stay with that item and don't go through the bar.

A long settings tab lists its cards in one array, top to bottom, with each card's id and label, and renders both the cards and its `OnThisPage` from it, so adding a card is one line. Project settings › Branding & customization (`features/project-settings/BrandingTab.tsx`) is the example. Its Name card previews the sidebar header with `BrandHeaderView` from `@/features/shell`, the same view the sidebar draws, so the preview can't drift from it.

The tab's edit state lives in one hook, `useProjectBrandingDraft`, and the cards only draw what it passes them. The saved values are the branding store's, the draft is what the fields and the preview show, and the save bar's changed fields come from comparing the two, so putting a field back by hand drops it from the list. Save writes the draft to the store with `setBranding`, which moves the sidebar header and the browser tab with it. An empty name or short name, or a short name over 6 characters (what the collapsed rail fits, and what the short name's hint says), turns Save away with the error under the field and moves focus to the first field that's wrong. A chosen logo previews through an object URL. The hook keeps the object URLs it knows and, after each render, frees any that neither the draft nor the saved branding shows, so a URL is freed once it's replaced, discarded, or the tab closes without saving it, and never while the sidebar still shows it. Typing and logo updates are functional (`setDraft((current) => …)`), so two events in one batch build on each other rather than on a stale draft.

**Asking before leaving, the one pattern.** A settings tab calls `useLeaveGuard(changedFields.length > 0)` from `@/lib/useLeaveGuard`, once, in the tab component that holds the drafts (`ProjectBrandingTab`), never in a draft hook or a card. React Router allows one blocker per page, so a second call switches the first off (it warns "A router only supports one blocker at a time" in development, and `ProjectBrandingTab.theme.dom.test.tsx` fails if a theme-only or name-only edit doesn't ask exactly once). While there are unsaved changes, a link, Back or another tab's address asks first, and a reload or closing the tab gets the browser's own prompt. A jump within the page, such as an "On this page" link, doesn't ask, and neither does going to Login when the session ends (signing out or the session expiring): those navigations pass `state: LEAVE_WITHOUT_ASKING`. `useLeaveGuard` is the only entry point pages use. Today it wraps SaveBar's `useUnsavedChangesGuard`, which asks through `confirmLeave` (`components/ui/SaveBar/confirmLeave.ts`, the browser's `window.confirm`). When the shared ConfirmDialog (PPLT-579) lands, `useLeaveGuard` is where it plugs in: it will return what the tab renders for the dialog, and each tab adds that one line. Don't call `useUnsavedChangesGuard` from a page directly.

A settings tab keeps its edit state in draft hooks in its feature, the tab component joins them and guards leaving, and the cards stay presentational. Org branding is one example and Project branding below is the other: `useOrgBrandingDraft` (`features/admin`) holds the saved values, the draft, and any field error, and `OrgBrandingTab` passes them to `OrgBranding`. The changed fields come from comparing the draft with the saved values, field by field, so undoing an edit by hand drops it from the save bar. `OrgBrandingTab`, not the hook, calls `useLeaveGuard`, as the leave-guard pattern above says, and since each tab is its own path, switching tabs with unsaved changes asks too. The org's name and logo come from the branding store, the one source the sidebar reads, so the tab and the sidebar never show two different names, and Save writes them back with `setBranding`. Until its API lands, the rest (the default preset and the org's Custom… colors) is kept in a small module next to the hook (`orgBrandingSession.ts`), and stored in this browser like the rest of branding (see Branding under Server data). Picking Custom… opens the same color editor as a project (`ThemeEditor` and `useThemeDraft` from `@/features/branding`) under the preset row, for the org default. While Custom… is picked, the save bar lists its color changes ("Default theme (dark colors)"), and Save is all or nothing with the same contrast rule as Project branding: an empty name moves focus to the name, and a failing color moves focus to the editor's warning with "Fix the Default theme colors to save." on the bar. A chosen file previews through an object URL, freed the same way as Project branding's below: from what's rendered, with functional draft updates.


## Server data

The frontend keeps one cache for server data: [RTK Query](https://redux-toolkit.js.org/rtk-query/overview)'s, which fetches, caches and refetches it. If the backend has a REST endpoint for something, screens read it through RTK Query. That holds even when the event stream (`/api/events`) also sends updates about it. Screens use its hooks and don't call `lib/api/client.ts` themselves. New code that handles a stream event updates that cache (`updateQueryData`, or tag invalidation so it refetches); it doesn't feed a separate store. Admin, Workflows, Chat, approval requests and the mesh viewer use RTK Query today; other screens move when their real API lands. Chat's history, config, sessions, commands and uploads go through `features/chat/chatApi.ts`, and approval requests through `features/user-approval/approvalsApi.ts`. New server data uses RTK Query from the start.

Four kinds of state are exceptions. The client owns them, so they keep their own stores:

- **The running turn:** its progress and result, from the POST reply or `turn_done` (`backend/CONTRACT.md`, "Delivery"), in `features/chat/store/chat.ts`. Its `GET /api/chat/turns/{turn_id}` is a recovery read, not the source of the turn. The chat store keeps only this: `sendMessage`, `getTurn` and settling the turn. Settling a turn invalidates the Conversation `LIST` tag, so a reply that arrives while the stream is down still refreshes the list.
- **The signed-in session:** `app/session.ts` and `features/auth`. It decides routing before any screen loads, so it reads `GET /api/auth/me` itself.
- **UI state,** such as the page header.
- **Branding, until it has an API:** `features/shell/store/branding.ts` holds each project's name, short name, tagline and logo, the org's name and logo, and which project is picked. There are two projects for now, Prometheus and ONIQS (`BUILT_IN_PROJECTS`; the short name is the name's first letter, and ONIQS's logo is a placeholder, `public/brands/oniqs-placeholder.svg`). The sidebar's project switcher (`features/shell/ProjectSwitcher.tsx`, Figma S′.1m, PPLT-627) picks one with `selectProject`, and the sidebar header, the collapsed rail, the browser tab's title and icon, and the chat's assistant mark all follow it without a reload. The pick is a per-person choice, so it stays in this browser even once the API lands; only each project's branding moves to the server. Chats, jobs and artifacts are shared by both projects for now, and the app isn't recolored with a project's theme yet (PPLT-658). The settings pages change the picked project's branding with `setBranding` (the org's fields are shared by every project). Project settings' Branding tab is keyed by the picked project, so a switch starts it from that project's saved branding, and while it has unsaved changes the switcher asks first, as leaving the page does (`useProjectSwitchGuard` and `confirmProjectSwitch` in `lib/useLeaveGuard.ts`). Org settings don't ask, since a switch doesn't change what they edit. Both Branding & customization tabs are labeled "Advanced preview" (`BrandingPreviewNote` in `@/features/branding`). The sign-in page keeps the app's own name and mark. The logo is the project's, then the org's, then the default mark, and one that fails to load falls through to the next. The tab shows the project name while the app shell is open. The short name is only for the collapsed rail, since it can be a single letter. `index.html`'s title, "Prometheus", shows before the app loads and on the sign-in screens. When the branding API lands, the data moves to RTK Query and this store goes. What a settings tab last saved, before its API lands, lives in a small session module (`features/branding/projectThemeSession.ts`, `features/admin/orgBrandingSession.ts`). The branding store (`features/shell/store/branding.ts`) is one too. Each one registers its reset with `registerSessionReset` from `@/lib/sessionState`, and everything registered is reset after every test (the shared setup in `src/test`), so a test never has to reset one by hand. Signing out doesn't reset branding, since it belongs to the org and project, not to whoever signed in. Each module and its registration go when its API lands. Saved branding is also kept in this browser, in IndexedDB (`lib/brandingStorage.ts`), so it survives a reload and a dropped connection. IndexedDB rather than localStorage because logos are files: they're stored as Blobs and come back as object URLs. Each module that saves branding stores its own entry (`shell` for the org's branding and the picked project, `project:<id>` for each project's, `projectTheme`, `org`), and `app/restoreBranding.ts` puts them back in `main.tsx` before the first render. It waits at most a second (`RESTORE_TIMEOUT_MS`): if IndexedDB stalls, the app starts with the placeholder content rather than a blank page, and a late answer is ignored. Each save stores only the fields it changed, merged into what's stored, so a save made after a late answer was ignored can't write the placeholder content over the rest. A logo is read into a file as Save happens, so freeing its preview URL afterwards can't lose it. Stored data that doesn't have the shape the app expects is ignored (a value that isn't an entry is dropped as it loads, and each part checks its own values), and a part that still can't use its entry keeps its placeholder content without stopping the first render, and where IndexedDB can't be used (a private window, blocked storage, the Node and jsdom tests) the app keeps its placeholder content. Nothing is cleared on sign-out, since branding belongs to the org and project. When the branding API lands (PPLT-628), this becomes a cache: the stored copy shows at once on load, and `replaceStoredBranding` swaps in the server's copy when it arrives and on every save.
- **A project's theme colors are data, not app styling.** Project settings' Theme card (`features/branding/ThemeCard.tsx`, the color editor Org settings' Custom… default shares, imported from `@/features/branding`) paints its preview in the project's own colors by setting the theme variables (`--color-primary`, `--color-base-100` and so on) inline on the preview box, so the shared Button, ListCard and StepBar inside it paint in those colors. Text on each color is black or white, whichever has more contrast (`features/branding/contrast.ts`). Every other color the app draws from the theme is worked out the way index.css works out its own (`features/branding/themeColors.ts`): Primary and Secondary as text (the preview's `-ink` and `-mark` variables) and the four status colors start from the brand or the app's own status color and keep its hue, lightened in dark and darkened in light until they reach 4.5 : 1 on Page, Panels, Lines and their own tint, unless a surface stops every color of the hue, in which case they reach it on the other surfaces (see the Status colors bullet below). The raw brand color often can't read on the page (#4F46E5 on a dark Page is 2.8 : 1), the way the app's own `primary` needs `primary-ink`. That's the one place a component may set colors from hex values: they come from the project, and the rest of the card uses theme tokens. Its placeholder content is in `features/branding/themePlaceholders.ts`.
  - **Status colors** are locked by default: each shows a color that passes the color check for this theme ("Passes color check") unless a surface stops it, so no one has to solve every color in the app. When a surface stops every color of a status's hue (a mid-gray Panels, say), the status is worked out for the other surfaces so it keeps its hue, and its row names that surface ("Fails color check: Panels") rather than going black or white. When more than one does, the row names the one it reads worst on. A switch under each ("Set Warning myself") unlocks it, and the field starts at the app's own color. An unlocked status is used as picked, not adjusted, so the check can tell the person when it doesn't read. They're saved in `ProjectTheme.status`, per set, only while unlocked. Locking it again drops the picked color.
  - **The contrast check** (`features/branding/appColorPairs.ts`, WCAG 2.1 AA), called "color check" in the UI, checks every color the app draws from the theme, in both sets: gray text at each level (`base-content`, `content-muted`, `content-subtle`) on Page, Panels and Lines and on each tint, subtle text on the hover and selected fills (`fill-hover`, `fill-selected`) over Page and Panels, each tone's `-ink` at 4.5 : 1 and `-mark` at 3 : 1 on every surface and on its own tint, and the black or white text on the Primary, Secondary and Accent buttons and on each status color's solid fill, such as the warning button "Review in Approval Queue". The preview sets each status color's `-content` the same way. `TOKEN_CHECKS` lists every color token in index.css with how it's checked, or why it's exempt (Accent is decorative, borders and the overlay aren't text), and `appColorPairs.test.ts` fails when a token is added to index.css without an entry. Page, Panels and Lines share one text color, as base-100, base-200 and base-300 share base-content, so a Panels or Lines far from Page is a common failure. A unit test sweeps every placeholder preset in both sets for zero failures. The check's result is named either way, "Color check passed" under the preview or a warning titled "Color check failed", so a status row's "Passes color check" points to it.
  - **The warning** (`features/branding/themeCheck.ts`) has one line per color to fix, in plain words first and the ratio second ("Text on Panels is hard to read. Pick a darker Panels to save. (Contrast 3.9 : 1, needs 4.5 : 1.)"), adding how many other pairs fail on that color too, with the set named if it isn't the one on screen. Each line suggests the nearest color of the same hue that fixes every pair on that color without breaking another, as a "Use #XXXXXX for Panels" button. When no color of that hue can, for example when all three surfaces are a mid gray, the line says so and points to "Reset to preset", which puts back the colors of the last preset picked, or the saved theme when none was picked. Save does nothing while any line is there, and there's no way to save past it: these are government apps, held to Section 508.
  - **The Linked rule** (`features/branding/linkedBase.ts`): with Linked on, Panels and Lines are Page with its OKLCH lightness lowered by fixed steps, keeping its chroma and hue. The steps are the ones index.css takes from base-100 to base-200 and base-300 in that theme: 2.454 and 5.908 points in dark, 2 and 6 in light. `linkedBase.test.ts` reads them from index.css, so it fails if the app's surfaces change and the rule doesn't follow. Linked is per set, and turning it on works Panels and Lines out from the Page shown. While it's on, a contrast failure on Panels or Lines tells you to change Page or turn off Linked, since those two tiles can't be set.
  - **Edit state** lives in `useThemeDraft` (`useProjectThemeDraft` is the project's, over its saved theme), over a pure reducer in `features/branding/themeDraft.ts`, and the card stays presentational. The save bar lists "Theme preset" when the preset differs from the saved one, even if no color changed (picking Custom counts), then "Theme (dark colors)" and "Theme (light colors)" for each set whose colors or Linked switch differ from the saved theme. Until the branding API lands, Save keeps the theme for the session in `features/branding/projectThemeSession.ts` and nothing else reads it, so the app isn't recolored. The card says in one line under the preview that it shows how saved colors will look across the project. On the Branding tab, `ProjectBrandingTab` joins this draft with `useProjectBrandingDraft`'s: one save bar lists both cards' changes, and Save is all or nothing, so it keeps neither while the name is wrong or a color fails contrast. A wrong name moves focus to the first wrong field. A contrast failure alone moves focus to the Theme card's warning, which can be off screen, and the save bar says "Fix the Theme colors to save."

`npm run lint` enforces the rule in `src/features`, `src/pages`, `src/layouts` and `src/app`, test files included. There, `@/lib/api/client` may be imported only for `ApiError` and the three helpers that load no server data: `artifactContentUrl`, `loginUrl` and `logout`. A test there that needs the client mocks the module with `vi.mock("@/lib/api/client", ...)` instead of importing `api`. Each file that still imports `api` is listed in `eslint.config.js`, with the `api` methods it may call and its reason. So a new call in that file fails lint too. The change that moves a call to RTK Query deletes that method, and the file's entry once it has none left.

- **One API, in `src/lib/api/baseApi.ts`.** It uses the same `/api` base and session cookie as `client.ts`. Errors reach screens as `{ status, message }`, where `message` is the backend's `detail`, or a generic message when the body isn't JSON (a proxy's error page). A 401 from any request sends the user to Login and back to the page afterward (wired in `App.tsx`). A 401 to a request sent before `endSession` reaches its caller but doesn't end the next session.
- **Endpoints live in their feature.** A feature adds its endpoints with `baseApi.injectEndpoints` in its own file, as `features/admin/adminApi.ts` does, and exports the hooks it generates.
- **The store is in `src/lib/api/store.ts`.** It holds only RTK Query's cache. Tests call `createAppStore()` for a fresh cache each.
- **Chat waits for its session.** On load, `chatStore.bootstrap()` creates the chat session in the background. A message sent before it is ready waits for it, and the Stop button and the loading dots show. It is then sent into the conversation the session opened, instead of failing with "no conversation is open yet". Stop, New chat, opening another conversation, and signing out or back in cancel the waiting message. The error still shows when the session could not be created.
- **The event stream has one owner, `src/lib/api/stream.ts`.** `eventStream.start()` opens `GET /api/events` once per session (`LayoutApp` starts it), and `eventStream.stop()` closes it (`endSession` stops it). The backend relays background-task events only for the conversation bound when the stream connects. It keeps that relay while any stream of the session is connected. So a rebind to another conversation holds `eventStream.suspend()`: New chat, opening another chat, or the first bind after sign-in. The stream closes before the rebind request is sent, and reopens once it answers, whether the rebind won, lost or failed. Overlapping rebinds close it once and reopen it once, after the last one answers; a rebind to the conversation already bound keeps it open. `eventStream.subscribe(handlers)` delivers every event to each subscriber and returns the unsubscribe. A subscriber's `onOpen` gets `{ first, afterDrop }`. `first` is `true` for the first open after `start()`, again after `stop()` then `start()`, and `false` for every later one. `afterDrop` is `true` when the stream dropped since the last open (an error, even one `EventSource` recovers from, or a `CLOSED` source that `start()` reopens), and `false` for the first open after `start()` and for the reopen after a rebind with no drop in between. So an open that is neither `first` nor `afterDrop` is the reopen after a rebind. Features subscribe; they never open their own stream.
- **Stream-fed data is a rule, not a subscriber.** A feature whose cached data the stream changes calls `registerStreamRules(key, rules, { staleOnReconnect, staleOnReopen })` (`src/lib/api/streamCache.ts`) in its API file; each tag list defaults to none. A second call with the same key replaces that key's rules and tags. A rule names an event type and the tags it invalidates (`invalidate`) or a cache write it makes (`update`). `features/chat/chatApi.ts` registers under `"chat"`: `turn_done` and `task_done` invalidate the Conversation `LIST` tag, and it registers no reopen tags. `features/user-approval/approvalsApi.ts` registers under `"approvals"`, with the Interaction `PENDING` tag in both lists. `bridgeStreamToCache`, wired in `src/lib/api/store.ts`, runs the rules. The stream does not replay what it sent while it was down, so an open after a drop (`afterDrop`) invalidates every key's `staleOnReconnect` tags. An open that is neither `first` nor `afterDrop` is the reopen after a rebind, and it invalidates every key's `staleOnReopen` tags. A key opts in when an event lost while the rebind held the stream closed would leave its data wrong, since the rebind invalidates only what it changes: an `approval_resolved` lost then would leave the card pending. The first open with no drop invalidates nothing, since its queries have just loaded.
- **A session ends in one place, `src/app/endSession.ts`.** Logging out, a lost event stream and a 401 all go through it. It closes the event stream, stops chat, forgets the user and goes to Login. Then it empties the cache, so the next user in the tab never sees the previous one's data.

To add an endpoint:

1. In the feature's API file, add a `build.query` (to read) or `build.mutation` (to change), with the path and method from the backend router.
2. Give each list a tag (`providesTags`) and have each change invalidate it (`invalidatesTags`), so the list refetches after a create, edit or delete. Add a new tag name to `tagTypes` in `baseApi.ts`.
3. Export the hook (`useListThingsQuery`, `useCreateThingMutation`) and use it in the screen. For a mutation, `await createThing(input).unwrap()` throws on failure, with the error's `message` to show.

In a screen:

```tsx
const list = useListAdminUsersQuery(undefined, { refetchOnMountOrArgChange: LIST_MAX_AGE_SECONDS });
const users = list.data ?? null;   // null until the first load: show the loading state
const [createUser] = useCreateAdminUserMutation();
```

`refetchOnMountOrArgChange` with a number of seconds shows the cached list at once when the user comes back to the screen, and fetches it again only when it's older than that, so a list a loader has just fetched isn't fetched twice. A change refetches its list straight away through its tag, whatever its age.

**Starting a query before the page renders:** a route `loader` can call a feature's helper that dispatches the query's `initiate()` without awaiting it, as the `/org-settings` route does with `prefetchAdminUsers()`. The page's own hook then picks up the request already in flight.

## Storybook

[Storybook](https://storybook.js.org) shows the shared components on their own, outside the app, in both themes.

```bash
make storybook        # http://localhost:6006, reloads on save; runs until you stop it (Ctrl-C)
make build-storybook  # a static build in dist-storybook/, as CI checks
make test-storybook   # check every story for accessibility problems; see "Accessibility checks"
```

Each is also `npm run <name>` (`npm run test:storybook` for the last), and from `platform/` it's `make react-storybook` / `make react-test-storybook`.

- **Stories sit beside their component** as `<Component>.stories.tsx`, as `components/ui/Button/Button.stories.tsx` does. Storybook picks up any `*.stories.tsx` under `src/`.
- **Stories look like the app.** `.storybook/preview.tsx` loads the app's fonts and `index.css` (Tailwind and DaisyUI), and Storybook builds with `vite.config.ts`, so `@/` imports work.
- **The toolbar's theme switch** sets `data-theme` on `<html>` to `light` or `dark`, as the app's theme setting does.
- **Every story renders inside a router** (a memory router), so a component that links, such as `<Button navTo>`, works and its clicks stay in the story.
- **Design tokens** (Storybook's "Design tokens" section) show the colors, type and spacing. The color page shows each color's light and dark values side by side; type and spacing are the same in both themes, so they follow the toolbar's theme switch. The color and shape pages read `index.css` itself (`src/dev/design-tokens/themeTokens.ts`), so a token added or renamed there shows up with no edit, and `themeTokens.test.ts` fails if the two themes stop defining the same tokens. The sizes shown are measured in the page.
- **"Start here"** is the first section in the sidebar: **Welcome** (who Storybook is for and the rules for following Prometheus) and **Updates** (what changed in the shared components and tokens, and what someone building on them has to change). They're stories in `src/dev/storybook-docs/`, so they use the app's CSS and theme. They and the Design tokens pages are tagged `page`, which shows them without the addons panel (`.storybook/manager.ts`): they're for reading, so there are no Controls and no Accessibility tab over them, but `make test-storybook` still checks them like every story. **A change to a shared component or token adds an entry to Updates** in the same PR, at the top of `src/dev/storybook-docs/updates.ts`, with no date or PR number. Storybook fills both in when it starts or builds, from git: the devel merge that first added the entry, found by its ticket and title (`.storybook/updateDates.ts`), gives the day, in Mountain time, and the PR from its subject ("Merge pull request #598 …"). Each entry shows its Jira ticket and a link to that PR under the date. Until the PR merges the entry shows In review, and once it's on devel it shows that day and PR with no follow-up commit. Renaming a merged entry's title dates it from the merge that renamed it. Locally the dates come from `upstream/devel`, else `origin/devel`, else `devel`, so fetch to see the latest. A shallow clone has no history to read, so every entry shows In review and the build log says why; CI's frontend job checks out with `fetch-depth: 0`.
- Story files don't count toward test coverage. Telemetry is off.
- **If a run logs "optimized dependencies changed. reloading"**, Vite found a package late and reloaded the stories mid-run, which fails the ones that were loading. Add the packages from the "dependencies optimized:" line above it to the `optimizeDeps.include` list in `.storybook/main.ts`, which explains why the list is there. Locally Vite's cache is usually warm, so you may never see it. CI starts on a cold cache and fails the "Story accessibility checks" step on a reload. The hidden `src/test/MissingAsset.stories.tsx` asks for a missing file, so every run goes through the path that finds packages late.

### Adding a story

**A new or changed shared component gets a story in the same PR.** That covers anything in `components/ui/`: a new component gets a `<Component>.stories.tsx` in its folder, and a change that adds a variant, a state or a prop that changes how it looks gets a story for it. Storybook is where the platform team, and anyone building an app or viewer that has to look and behave like Prometheus, looks up what the shared components are and how to use them, so a component without a story is one they won't find and will rebuild. Feature components (`features/<area>/`) don't need one.

A story file has a `meta` that names the component and its place in the sidebar, and one export per state worth showing:

```tsx
import type { Meta, StoryObj } from "@storybook/react-vite";
import { StatusPill } from "./StatusPill";

const meta = {
  title: "UI/StatusPill",      // "UI/<Component>" for everything in components/ui
  component: StatusPill,
  args: { label: "Running", tone: "info" },  // shared by every story below
} satisfies Meta<typeof StatusPill>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Info: Story = {};
export const Failed: Story = { args: { label: "Failed", tone: "error" } };
```

- **Show every state someone would pick between:** each variant and size, disabled, loading, empty, and long text that wraps or truncates. One story per state, with `args`, so each can be opened and checked on its own.
- **Use the app's real words** for labels and sample data ("Run workflow", "Failed"), not "Lorem ipsum" or "Click me", so a story shows how the component reads in place.
- **Don't wrap stories in a theme or router;** the preview already does both. Switch the theme from the toolbar and check the story in both.
- **Check the Accessibility tab** before opening the PR, and handle what it finds as in "Accessibility checks" below.
- **A short comment above an export** (`/** ... */`) says when to pick that state.

`components/ui/Button/Button.stories.tsx` is the working example.

### Accessibility checks

Every story, and every main screen of the app, is checked for accessibility problems with [axe](https://github.com/dequelabs/axe-core), against WCAG 2.1 AA, the level the platform must meet.

```bash
make test-storybook   # every story in Chromium, once in the light theme and once in dark
make test-e2e-full    # every main screen, in both themes, against the e2e stack (see "Screen scans" below)
```

**What's checked, and how, is set in one place:** `src/test/a11yConfig.ts` holds the WCAG tags axe runs, any rules turned off (each with its reason), and the themes. The Storybook checks and the screen scans both read it, and nothing else sets them, so a rule or theme added there is checked everywhere. `vitest.storybook.config.ts` can't import from `src`, so it spells the themes out, and `src/test/storyProjects.test.ts` fails if they differ. Turn a rule off only when it can't be right for this app, never to hide a real problem: that goes in the known issues below, with a backlog item.

A passing run is not the same as accessible: problems are warnings, and automated checks catch only some of them (see "What these checks can't catch" below).

`make test-storybook` downloads the Chromium build Playwright needs. **On Linux and WSL2** it also needs system libraries the first time; if Chromium won't start ("missing dependencies" or "error while loading shared libraries"), run `sudo npx playwright install-deps chromium` once. macOS needs nothing extra.

- **In Storybook,** the **Accessibility** tab under a story lists its problems for the theme you're viewing. It's in the addons panel, which component stories show (Alt+A, or the panel button at the top right, brings it back if you close it); the reading pages have no panel, so check them with `make test-storybook`. Each one names the axe rule, the elements it found, and a link to how to fix it.
- **In the terminal and CI,** a story's problems are **warnings by default: they don't fail the build or block a merge.** After a run, every story's problems are listed by story and theme, and in CI they're added to the job summary of "platform: frontend e2e" as "Accessibility warnings". A story set to fail (below) does fail the build.
- **Both themes are checked** because contrast differs between them: `text-warning` on the page passes in dark and fails in light. For a color as text on the page, or an icon that means something on its own, use its `-ink` class, such as `text-warning-ink`, which passes in both. A small mark that means something, such as a status dot or a progress bar, needs 3:1 and uses its `-mark` class, such as `bg-success-mark`. A decorative icon beside its label uses `text-accent`, the brand indigo, which doesn't have to pass. Gray text uses a named level: `text-base-content` for headings and values, `text-content-muted` for body text, `text-content-subtle` for labels, timestamps and hints. Never an opacity such as `text-base-content/50`: anything lighter than `content-subtle` fails. `src/test/grayText.test.ts` fails on one, apart from a disabled or hidden item, which WCAG exempts.
- **Borders, fills, tints and shadows are named tokens too,** never an opacity of a color. A border or divider is `border-line`, or `border-line-strong` when hovered or emphasized. A hovered row or inset panel is `bg-fill-hover`, a selected tab or neutral pill `bg-fill-selected`. A tone's fill is `bg-tint-<tone>` (primary, info, success, warning, error), `bg-tint-<tone>-strong` only for a selected or hovered control, or a decorative brand fill in primary such as the default logo mark (a status at rest, such as a pill, badge or toast, uses the plain tint), with `border-line-<tone>` for a soft border in the tone (a border that carries meaning uses `-mark`). A frosted control over a 3D view is `bg-overlay`. Shadows are `shadow-raised`, `shadow-overlay` (menus, popovers, toasts) or `shadow-dock` (a bar docked to the bottom). Gray text passes on every tint, and a tone's `-ink` passes on its tint over base-100 and base-200. Over the light theme's base-300, lay the tint over a solid `bg-base-100`. `src/test/surfaceTokens.test.ts` fails on any `bg-x/N`, `opacity-N`, `color-mix`, rgba or Tailwind shadow size in app code, apart from the states and colors it lists with their reasons: disabled and hidden items, fades, the graph's drag preview, code syntax colors and the mesh colorbar. Purely decorative marks can be exempt too, as long as they stay in the app's own colors: the sign-in page's background grid is base-content at 2%. Each exemption also says how many times its file uses it, so it can't quietly cover a new use. If none of the tokens fits, add one to `src/index.css` in its own change rather than writing an opacity.
- **What does fail the run:** a problem in a story set to fail, a story that crashes while rendering, and the checks not running at all. `src/test/A11yFixture.stories.tsx` breaks a rule on purpose (it's hidden from the sidebar); if axe stops reporting it, the run fails, so an empty warnings list really means no warnings.

**When a story shows a problem,** fix it in the same PR if you can; otherwise file a backlog ticket for it, and say so with a comment on the story:

```tsx
export const Warning: Story = {
  // PPLT-123: warning text is too light on the light theme
};
```

**To make a story fail on new problems** once it's clean, opt it in. A problem in it then fails CI and blocks the merge. Every shared component in `components/ui` opts its stories in when it gets them, as `Button.stories.tsx` and `DetailsPopover.stories.tsx` do, so they must pass; stories elsewhere, such as viewers, stay as warnings:

```tsx
export const Primary: Story = {
  parameters: { a11y: { test: "error" } },
};
```

It also works on a whole file's `meta`. Don't use `"off"`, which hides the problems entirely.

**What these checks can't catch.** Automated checks find roughly a third to a half of accessibility problems. They can't tell whether:

- the page can be used with only a keyboard, in a sensible order, with focus always visible
- a screen reader announces things in a way that makes sense, including live updates and errors
- text alternatives and labels are actually meaningful, not just present
- the page still works zoomed to 200% or at phone width
- a control that's out of sight can't be reached with Tab. axe only checks what's in the page, not whether it shows: a hidden panel that stays mounted is made `inert`, as the closed settings drawer is in `src/layouts/LayoutApp.tsx`, and `e2e/full/chat.spec.ts` checks the chat's scroll-to-latest button by tabbing past it

Those need a person to test by hand with a keyboard and a screen reader, so a manual keyboard and screen reader audit is still needed before a release. Passing scans don't replace it.

#### Screen scans

`e2e/full/a11y.spec.ts` opens every main screen (the list in `e2e/full/screens.ts`, which the routing tests in `screens.spec.ts` share) and scans the whole page with axe, once in each theme. These catch what one story can't: real contrast with the app's CSS and fonts, and how a screen fits together, such as a closed drawer that's still in the page. They run with the other full-platform tests, so they need the e2e stack ("Against the full platform" below):

```bash
make up-e2e                                        # in platform/
npx playwright test -c playwright.full.config.ts e2e/full/a11y.spec.ts   # in frontend/: only the scans
```

Unlike the story checks, **a serious or critical violation fails the run**, unless `e2e/full/a11y.known-issues.ts` lists it. Each entry there is a problem that's already there, with the backlog item that fixes it, the screens and themes it's on, and how many elements break the rule. Moderate and minor violations don't fail; every scan attaches what axe found (`axe-violations.json`) to its result in the HTML report.

- **A new problem fails** its screen's test, with the elements axe found. Fix it in the same change. A problem that was already there but isn't listed gets a backlog item and an entry.
- **A fixed problem fails too,** with "no longer happens here" or "fewer than the N known", until you take its entry out or lower its count. So the list only holds problems that are really there, and a fixed one can't come back unnoticed.
- **The list itself is checked:** every entry needs a ticket like `PPLT-123`, a screen that exists, and no rule listed twice for the same screen and theme.

How a scan is judged is in `src/test/a11yScan.ts`, with its tests beside it.


## Testing

```bash
npm test             # run every test once (also: make test; make check runs format-check + lint + typecheck + test)
npm run test:watch   # rerun on save
```

Tests use [Vitest](https://vitest.dev) and sit next to the code they test, in the same folder:

- `*.test.ts` runs in Node, for logic: stores, parsers, formatters. `features/chat/store/chat.test.ts` sits beside `chat.ts`.
- `*.test.tsx` runs in jsdom, except `*.browser.test.tsx` (see below), with [React Testing Library](https://testing-library.com/docs/react-testing-library/intro/), for components. Name it `<Component>.dom.test.tsx`. Find elements by role and accessible name and act through `@testing-library/user-event`. `src/components/ui/FilterChips/FilterChips.dom.test.tsx` is the example.
- `*.browser.test.tsx` runs in headless Chromium with the app's CSS and fonts, for how a component looks: colors, hover and focus styles, sizes, overflow and wrapping, which jsdom can't show because it loads no CSS. Name it `<Component>.browser.test.tsx`, beside the `.dom.test.tsx`, and compare what the browser paints (`getComputedStyle`, element boxes), not class names. `src/test/browserColors.ts` resolves a theme color such as `token("primary", 20)` to compare against, and `setTheme` switches theme. `src/components/ui/Button/Button.browser.test.tsx` is the example.
- A test for a screen as a whole sits beside the screen's main component, such as `features/workflows/NodeInspector.dom.test.tsx` beside `NodeInspector.tsx`.
- A test that checks a rule across the app, rather than one file, goes in `src/test/`.

A test file named any other way never runs, so `src/test/testFiles.test.ts` fails if a file under `src/` imports Vitest or Testing Library without a `.test.ts` or `.test.tsx` name.

`make test` and `make test-coverage` install the browser the browser tests need first (`make e2e-browsers`); plain `npm test` doesn't, so after a Playwright update run `make e2e-browsers` once. CI runs every test in `src/` through `npm run test:coverage`, wherever it sits. Coverage counts every file in `src/` except tests, Storybook stories, type declarations (`*.d.ts`), `src/test/` and `src/main.tsx`, which only starts the app. Each piece `main.tsx` calls has its own tests.

If a browser test run logs "optimized dependencies changed. reloading", Vite found a package late and reloaded mid-run, which fails the test files loading at that moment ("Failed to import test file", "iframe did not become ready"). Add the packages from the "dependencies optimized:" line above it to `optimizeDeps.include` in `vite.config.ts`; the comment above that list explains why it is there. A test that asks for a missing file gets the app's index.html back and pulls in the whole app, which is the usual way a package turns up late. CI fails the frontend tests when its log has that line, even if every test passed, and prints the packages to add.

Not every change needs tests. Test shared components, non-trivial logic and flows that would hurt to break.

### End-to-end tests

```bash
npm run test:e2e      # build the app, serve it on port 5160 and run e2e/ in headless Chromium (also: make test-e2e)
npm run test:e2e:ui   # Playwright's UI mode, to step through a test and watch it run
```

`make test-e2e` and `make test-e2e-full` install the browser the tests need first, so a Playwright update can't leave them without one. The `npm run` commands don't; after a Playwright update, run `make e2e-browsers` once before using them.

End-to-end tests use [Playwright](https://playwright.dev) and live in `e2e/` as `*.spec.ts`, apart from the Vitest suite, so `npm test` stays fast and never runs them. They load the built app in a real browser. Nothing runs behind it, so each test answers the `/api` calls it needs with `page.route`. Find elements by role and accessible name, the same way the component tests do. `e2e/login.spec.ts` is the example. Import `test` and `expect` from `e2e/fixtures.ts`, not from `@playwright/test`: each test then starts as a signed-out visitor with the sign-in calls stubbed, and fails if the app makes an `/api` call that no stub answers.

Use only made-up credentials and data in these tests. CI uploads a failed test's screenshots and trace, including what the page showed and every request and response, and the repo is public, so anyone signed in to GitHub can download them.

Playwright builds and starts the app itself on every run, so the tests always check your current code. If something is already using port 5160, the run fails instead of testing it; stop that server first. When a test fails it keeps a trace and a screenshot in `test-results/`; open a trace with `npx playwright show-trace <path>/trace.zip`. In CI, the `platform: frontend e2e` job uploads them with the HTML report as the `frontend-e2e-report` artifact.

#### Against the full platform

The tests in `e2e/full/` run against the e2e stack: the whole platform, served by nginx, with nothing faked. They check what the faked tests can't: nginx's `/api` proxy, the real backend and its database.

```bash
make up-e2e              # in platform/: start the e2e stack, nginx on http://localhost:8090
npm run test:e2e:full    # in frontend/: run e2e/full/ against it (also: make test-e2e-full)
make down-e2e            # in platform/: stop it and delete its data
```

`make up-e2e` needs no LLM key and nothing for DeepLynx. The backend sends chat turns to a stub agent, `platform/e2e/stub-client-agent`, instead of the client agent: it gives the same answer to every message (its `TEXT_ANSWER`) and never calls an LLM, so `e2e/full/chat.spec.ts` knows the reply in advance. The stub doesn't save chats, so Chat History stays empty in this stack. When a prompt names a mesh, an IFC model, a diagram or JSON, the stub's reply carries that sample from `e2e/samples/` as an artifact, which `e2e/full/viewers.spec.ts` opens in each viewer. The IFC viewer loads web-ifc from unpkg, so that test needs network access. The stack still sets a made-up LLM profile and key and made-up DeepLynx credentials of its own, because the stack won't start without a profile and every agent refuses to start without DeepLynx credentials, and nothing in it calls a model or reaches DeepLynx. Your real `LLM_*`, `EMBEDDING_API_KEY` and `DEEPLYNX_*` values in `platform/.env` don't reach this stack. On a fresh clone it creates `.env` with its secrets and asks only whether to build the SDK image locally. It saves no LLM profile and no DeepLynx answer, so your first `make up` still asks for those.

The e2e stack is its own compose project on its own ports (nginx 8090, the backend 8610, Valkey 6390 and Postgres 5442), so it runs beside a dev stack without touching it. `platform/tests/infrastructure/test_e2e_stack.py` fails if one of them is a port a dev stack uses. If one is taken on your machine, move it with its `E2E_` name, such as `make up-e2e E2E_ADMIN_DB_LOCAL_PORT=5452` (the others are `E2E_REDIS_LOCAL_PORT`, `E2E_BACKEND_PORT` and `E2E_FRONTEND_PROD_PORT`, and a moved frontend port needs `E2E_BASE_URL` for the tests too). Its ports are on `127.0.0.1` only, so other machines can't reach it, because its test admin's password is in the repo. To do the same for your dev stack, set `PUBLISH_ADDR=127.0.0.1` in `platform/.env`. Rebuild it with `make up-e2e` after changing the frontend, since it serves the production build. The first run creates a test admin, `e2e-admin`, which only exists in the e2e stack. Each test starts signed in as it; a test that signs in itself starts from an empty `storageState`, as `e2e/full/sign-in.spec.ts` does (through the form) and `e2e/full/sign-in-api.spec.ts` does (through the API, including a wrong password and a stack that already has its admin).

Import `test` and `expect` from `e2e/full/fixtures.ts`. Nothing is faked there, but a test fails if the page throws or an `/api` call fails or is refused (any status of 400 or more, except the answers the fixture expects). Each run writes to its own folder under `test-results-full/` (set `E2E_RUN_ID` to name it), so two runs at once don't delete each other's files; a failed test keeps its trace in that folder, and `rm -rf test-results-full` clears the old ones. CI's `platform: frontend e2e full` job uploads them as `frontend-e2e-full-report`. That job reports on every pull request but isn't a required check yet.

The platform has no behavior specs yet, so these tests stand in for them. Keep one feature per spec file, say what the feature is in a comment at the top of the file, and give each test a `Behavior:` comment that a reader can follow without the code: who does what, and what they should then see (given, when, then). Say why a test needs the whole stack when a faked test might seem enough. Where a Confluence spec has a requirement ID for the behavior, start the test's name with it, as in `"ROUTE-1: ..."`. `e2e/full/screens.spec.ts` is the example: it opens every main screen from the sidebar and from its own address.

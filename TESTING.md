# Testing

How we test Prometheus: which kind of test a change needs, how much coverage is
enough, and the rules every test follows. [CONTRIBUTING.md](CONTRIBUTING.md#5-run-the-checks)
lists the commands that run them.

## Which test a change needs

Test at the narrowest level that proves the behavior. A test that can run
without a browser, a container or a network should.

| The change | The test | Where it goes | Example |
|---|---|---|---|
| Python logic, a route, an A2A handler | **Unit** (pytest) | The package's `tests/` | `platform/backend/tests/test_sessions.py` |
| Python code that needs a real service: Valkey, Postgres, DeepLynx | **Integration** (pytest, marked `integration`) | `platform/tests/infrastructure/` | `test_integration_*.py` |
| Frontend logic: stores, parsers, formatters | **Unit** (Vitest, `*.test.ts`, runs in Node) | Next to the file it tests | `features/chat/store/chat.test.ts` |
| A shared frontend component in `components/ui` | **Component** (Vitest and Testing Library, `*.dom.test.tsx`, runs in jsdom) | Next to the component | `components/ui/FilterChips/FilterChips.dom.test.tsx` |
| How a shared component looks: colors per variant and theme, hover and focus styles, sizes, overflow and wrapping | **Browser** (Vitest in headless Chromium with the app's CSS, `*.browser.test.tsx`) | Next to the component, beside its `.dom.test.tsx` | `components/ui/Button/Button.browser.test.tsx` |
| Every state a shared component in `components/ui` can show, for reviewers and anyone building on it | **Story** (Storybook, `*.stories.tsx`), checked for accessibility in both themes by `make test-storybook` | Next to the component | `components/ui/Button/Button.stories.tsx` |
| A screen's own behavior: a filter, a form, a dialog | **Component**, of the screen as a whole | Next to the screen's main component | `features/workflows/builder/NodeInspector.dom.test.tsx` |
| A flow across screens in the built app, with the backend's answers faked: sign-in, routing, a chat reply | **End-to-end** (Playwright, `*.spec.ts`) | `platform/frontend/e2e/` | `e2e/login.spec.ts` |
| A flow that needs the real backend, nginx or database: real sign-in, an artifact opening in its viewer | **Full-stack end-to-end** (Playwright, `*.spec.ts`, against the e2e stack) | `platform/frontend/e2e/full/` | `e2e/full/screens.spec.ts` |

End-to-end tests are slow and the hardest to debug, so write one only for a flow
that a unit or component test can't prove, because the bug would be in how the
pieces connect. Prefer the faked kind; use `e2e/full/` only for what faking
would hide, such as the real backend's answers or nginx's `/api` proxy, and say
in the test why it needs the whole stack. A screen's behavior belongs in a component test, not an
end-to-end test. jsdom loads no CSS, so a component test can't tell how
something looks; check that in a browser test, by what the browser paints
(computed colors, element sizes), never by class names. A new or changed shared component gets its stories in the same PR. Its story
file opts into failing on an accessibility problem (`parameters: { a11y: { test:
"error" } }` on its `meta`), so a shared component that passes stays that way;
other stories, such as viewers, only warn. The frontend README describes how to [write each kind of
frontend test](platform/frontend/README.md#testing) and [where code and tests
go](platform/frontend/README.md#where-code-and-tests-go).

The SDK's [testing guide](sdk/docs/TESTING.md) covers running its suites. It
traces its tests to its specifications; follow
[sdk/docs/SDD_TESTING_STANDARD.md](sdk/docs/SDD_TESTING_STANDARD.md) and
[sdk/docs/SDD_SPEC_AUTHORING.md](sdk/docs/SDD_SPEC_AUTHORING.md) there.

## Accessibility

The platform must meet WCAG 2.1 AA. Automated checks catch only part of that:

- **Every story** is checked by axe in the light and dark themes (`make test-storybook`, and in CI). Shared components' stories fail the build on a problem; other stories warn.
- **Every test finds elements by role and accessible name** (see the rules below), so a control a screen reader can't find fails its test.
- **Each main screen** is to be scanned in the end-to-end tests (PPLT-318).

These checks use the same rules (WCAG 2.1 AA and the A rules under it) and both themes. Automated checks can't tell whether a page works with only a keyboard, whether a screen reader announces it sensibly, or whether labels mean anything, so a change to how a screen is used is also tried by hand with a keyboard. The frontend README's "Accessibility checks" says how to read and fix what the checks find.

## When a change needs no new test

Some changes have nothing a test could usefully check:

- Layout and styling only on a screen: spacing, colors, copy, rearranged
  markup, where no new line has behavior to test. A styling change to a shared
  component in `components/ui` does get a browser test, since every screen uses
  it.
- Wiring that TypeScript or mypy already checks, such as passing a prop through.
- Docs, comments, and configuration that CI already exercises.

Say so in the PR under **Impact**: "No new tests: layout only" is enough. Check
the change by hand, and say how: which screens, which themes, which browser.
A reviewer can still ask for a test.

Everything else gets a test with it. In particular, **a bug fix includes a test
that fails without the fix.**

## How much coverage is enough

Codecov reports coverage on every pull request and annotates uncovered lines in
the diff. "Patch coverage" counts only the lines a PR adds or changes, so code
that was untested before never fails your PR.

### Python

- **100% of new and changed lines** (Codecov patch check). This blocks merging.
- **Total coverage doesn't drop** (Codecov project check). This blocks merging.
- **Each package's floor holds.** `fail_under` in each `pyproject.toml` is the
  lowest total CI accepts. Raise it as coverage improves; never lower it.

### Frontend

- **100% of new and changed lines**, everywhere in `src/`: shared components,
  stores, `lib/`, and screens and layouts too. Cover a screen through its
  behavior (component tests, end-to-end tests), not with a test that only
  renders it; if a line can only be reached that way, it probably isn't needed.
- **Total coverage doesn't drop.**

These are targets, not yet merge blocks. About a third of the existing frontend
has no tests yet (around 70% of lines are covered), so a failing check today would
block work for code a PR didn't write. Codecov reports both numbers on every PR,
and reviewers hold PRs to them: a PR below 100% patch says why under
**Impact**. Blocking comes once the existing gaps are closed, and the target
doesn't change then.

## Rules for every test

- **Test the behavior, not the implementation.** A refactor should pass the
  existing tests without changing their assertions. If you have to change an
  assertion, the behavior changed; say so in the PR.
- **Name tests for the behavior** they check (`test_expired_session_returns_401`,
  `"wrong credentials show an error"`), not the function they call.
- **Describe each end-to-end test well enough to stand in for a spec.** The
  platform has no requirements yet, so its end-to-end tests are the only record
  of the behavior they check. Keep one feature per spec file, and give each
  test a name a reader can understand without opening the code: who does what,
  and what they should see. When the platform gets specs, these
  descriptions become its behavior spec.
- **Keep unit and component tests hermetic.** No network, no real credentials,
  and no reliance on test order or the wall clock. They must pass without a
  `.env` file.
- **Fake the server, not the code under test.** A frontend unit or component test never calls the real backend. Outside `lib/api` it doesn't import `api` either: lint fails that, test files included. It mocks `@/lib/api/client` with `vi.mock`, or feeds RTK Query's store, as the frontend README's "Server data" describes. Assert on what the user sees, not on which client method was called, so the test still passes when a screen moves from the client to RTK Query.
- **Find elements the way a user does.** Frontend tests query by role and
  accessible name, not by class or test id, so they also check that screen
  readers can find the element.
- **Use only made-up data** in tests and fixtures. The repo is public, and CI
  uploads a failed end-to-end test's screenshots and trace.
- **Don't skip or delete a failing test** to get CI green. Fix it, or explain in
  the PR why the test is wrong.
- **Integration and end-to-end tests that need a running stack** are excluded
  from the default `make test`. Run them when you touch those paths, and say so
  in the PR.

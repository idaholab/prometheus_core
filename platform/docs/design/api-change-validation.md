# Backend API Change Validation: Detecting Breaking Changes in `openapi.json`

| | |
| --- | --- |
| **Ticket** | PPLT-343 (spike) |
| **Status** | Proposed 2026-12-08, for discussion with the backend, SDK and frontend developers. Not built. |
| **Approver** | To be decided |
| **Evidence** | The tool comparisons in section 3 were run locally on 2026-12-08, on copies of the spec. A draft PR with a deliberate breaking change, and its CI result, is in [section 8](#8-the-test-run). Ruleset and approver facts were read from GitHub on the same day. |

CI checks that `platform/backend/openapi/openapi.json` matches the app and lints it,
but nothing tells a reviewer that a change *breaks a client*. This document records
what was tried, what was found, and what is proposed.

Readers: backend, SDK and frontend developers, and CODEOWNERS.

## Decisions needed

**Planned regardless (not a decision).** Add a "Breaking API changes" section to
`DEVELOPMENT.md`. It says that a break on `/v1/*`, `/a2a/*` or `/.well-known/*` is
handled like an SDK change (a version bump, a section in
`sdk/docs/agent/AGENT_MIGRATIONS.md`, updated callers), and that a break on `/api/*`
needs the frontend updated in the same PR and the difference explained. Also put the
severity-file reasons into `platform/backend/README.md`, and make the new job and
`platform: backend openapi` required checks (section 9).

**Three decisions remain.** Options A, B and C in section 6 map onto them:

1. **Require an SDK version bump?** CI would check that `version` in
   `sdk/pyproject.toml` changed and that `AGENT_MIGRATIONS.md` gained a section
   (option B). It applies only to breaks on the SDK-facing routes; a break on
   `/api/*` has no SDK version to bump.
2. **Require a PR label?** For example `breaking-api`, which turns the failure into a
   pass (the first half of option C).
3. **Require code owner approval for changes to `openapi.json`?** Repository-wide or
   scoped to the file (section 7; the second half of option C).

How they interact:

- To be a *required* check, the job needs a way to go green on an intended break.
  Decisions 1 and 2 are the two ways this document describes. With neither, an
  intended break cannot get through the merge queue (the ruleset lists no bypass
  actors), so the job would have to stay advisory.
- Decision 1 alone leaves `/api/*` breaks with no way to pass, so that run would
  have to stay advisory, or decision 2 is also needed.
- Decision 2 alone is self-service: anyone with triage permission can add the label.
  It needs decision 3 to mean anything.
- Decision 3 does not turn the check green, so it does not replace 1 or 2. It
  works whether or not the job is required.
- A label is awkward in the merge queue: a `merge_group` run has no
  `pull_request` in its event, so the job has to find the PR and read its labels
  through the API. What is known and not known is under "The label in the merge
  queue" in section 6.

My lean, not agreed: 2 and 3, with 1 as a later addition once the `/v1/*` migration
notes are routine.

## 1. Context and problem

- The snapshot test (#163) was removed in idaholab/prometheus_core#423. The committed
  `openapi.json` is now the only record of an API change, and its diff mixes
  behavior changes with wording edits.
- The `platform: backend openapi` job regenerates the file and fails if it is stale,
  then lints it with Redocly. It does not compare against the previous API.
- **That job is not in the `default branch` ruleset's required checks**, so today a
  stale or lint-failing document can still merge. (Confirmed on 2026-12-08 by
  reading the ruleset through the API: 51 required checks, none with "openapi" in
  the name.)
- The ruleset requires one approval and does not require code owner review, so any
  approver can merge an `openapi.json` change.
- `DEVELOPMENT.md` already asks for a version bump and a migration note for SDK
  changes, but for a backend API change it only asks the PR to explain a non-wording
  diff. It does not link the two, although the SDK and agents outside this
  repository call `/v1/*`.

Who calls what (grep of `sdk/` and `agent-template/`; not exhaustive):

| Surface | Called by | Evidence |
| --- | --- | --- |
| `/v1/agents` | the SDK's registry client, every agent | `sdk/prometheus_api/agent/registry.py` |
| `/v1/interactions`, `/a2a/{agent_name}` | agents, the client-agent | route docs; no SDK Python found calling them |
| `/.well-known/jwks.json` | agents verifying identity tokens (`JWKS_URL`) | `sdk/docs/agent/IDENTITY_KEY_MANAGEMENT.md`; the SDK's fetch is in `identity.py` |
| `/api/*` | the in-repo React frontend | no other caller found; **to be confirmed** |

## 2. Questions the spike was asked

1. Is reviewing the diff enough, or should CI flag breaking changes with a tool?
2. Which changes fail the build, and does that differ for SDK-facing and frontend routes?
3. Must a backend code owner approve spec changes?

## 3. Tools tried

Run on a copy of the real spec (OpenAPI 3.1.0, 45 paths) with about 20 deliberate
mutations, and on the last 16 committed diffs of `openapi.json`. The history runs used
an untagged oasdiff Docker build; ten of the mutations were re-run on the tagged
v1.42.0 release that CI uses, with the same results.

| Tool | Result |
| --- | --- |
| **oasdiff** v1.42.0 | Works on 3.1. Reports per operation ("in API POST /v1/interactions"). Exit code and severity are configurable, and it can include or exclude paths by regex. |
| **openapi-changes** (pb33f) v0.4.4, built from source | Works on 3.1. Exits 1 on breaking changes. Reports per schema, not per route. No path filter. |
| **openapi-diff** (Atlassian) 0.24.1 | Rejected: supports OpenAPI 3.0.x only. |

oasdiff and openapi-changes disagree on real history, in both directions:

| Commit | What changed | oasdiff | openapi-changes | Right |
| --- | --- | --- | --- | --- |
| `4e1678a2` | response field optional/nullable became required/non-null | info | breaking | oasdiff |
| `a07fe27c` | `pattern` added to request `agent_name` | error | not breaking | oasdiff |
| `b4a059fc` | `format: password` annotation added to a request field | error | not breaking | openapi-changes |
| `88e02ea0` | login `requestBody` appeared as required (documentation added) | error | breaking | neither can tell |
| `8e4b4f3d`, `f618c8f0` | `operationId` renames | not reported | breaking | depends on whether a client is generated from the spec |

Other mutations (exit 1 means the build fails):

| Mutation | oasdiff, default | oasdiff, with severity file | openapi-changes |
| --- | --- | --- | --- |
| response field removed or renamed (required) | fail | fail | fail |
| **optional response field renamed** | **pass** | fail | fail |
| route removed | fail | fail | fail |
| request field became required | fail | fail | fail |
| request `maxLength` tightened | fail | fail | **pass** |
| response enum value added | fail | fail | **pass** |
| route became anonymous (`security` emptied) | pass | fail | fail |
| `503` status removed | pass | warn | fail |
| `operationId` or tag renamed | pass | pass | fail |
| wording-only edit, route added | pass | pass | pass |

Reading: oasdiff follows what a client experiences more closely, and its gaps can be
closed with a configuration file. openapi-changes misses request tightening and
response enum widening, and I found no setting that changes that (not tested: its
rules file is keyed by element type, and I did not try every key). Neither tool is a
superset of the other.

**The default oasdiff misses the README's own example** (renaming a response field),
because most response fields are optional in the generated schema. It needs a
severity file; see [section 5](#5-what-fails-the-build).

## 4. Is reading the diff enough?

No, in my assessment. The `agent_token` to `token` rename in [section 8](#8-the-test-run)
is a 6-line spec diff. Nothing in it says an SDK client breaks. History shows
error-level findings in 3 of 16 spec diffs (about one per five to six changes), and
each was a real contract change or an annotation worth a second look, so a
mechanical check would have been noticeable without being constant noise. Sample size is small
and spans a period when the document was being brought up to a documentation
standard.

## 5. What fails the build

Proposed, for discussion.

**Strict** on `^/(v1|a2a|\.well-known)/` (what agents and other SDK clients call), using
the three overrides below with `--fail-on ERR`:

```
response-optional-property-removed err
response-non-success-status-removed warn
api-security-anonymous-access-added err
```

oasdiff's severity file does not allow comments, so the reasons are here:

- `response-optional-property-removed`: a renamed or removed optional response field
  breaks the client that reads it; default level is `info`.
- `response-non-success-status-removed`: only a warning, since clients rarely depend
  on an error status being absent.
- `api-security-anonymous-access-added`: a route that stops requiring authentication;
  default level is `info`. Authentication is declared per route under "Documenting a
  route" in `platform/backend/README.md`.

**Everything else** (`/api/*`, probes) uses oasdiff's default levels with
`--fail-on ERR`, which still fails on a removed route, a removed required response
field, a request field that became required, and a type change.

Open: whether the default-level run on `/api/*` should fail the build or only
report. The frontend ships from this repository, so a break is caught by its own
tests if it uses the field, but a field the frontend does not read is not caught by
anything. Failing and requiring an explicit override is the safer default, and costs
a reviewer step.

`.well-known` is in the strict set (agreed with the spike's author) because
`/.well-known/jwks.json` is the route third-party agents point `JWKS_URL` at. Its response schema is an untyped object, so
oasdiff sees a rename of the route or of `keys` but not a change inside a key.
Typing it would be a follow-up. The agents' own `/.well-known/*` routes come from
the SDK base class and are not in this document at all.

Known false positives with this setup: annotation-only changes such as
`format: password` (`b4a059fc`) and generated-documentation changes (`88e02ea0`)
fail. They need the override path in [section 6](#6-getting-an-intended-break-through).

## 6. Getting an intended break through

The tool cannot tell an intended break from an accident, so a person must say so. The
options below are not exclusive; the choice is open.

**A. Document only.** Add a "Breaking API changes" section to `DEVELOPMENT.md`: a
break on `/v1/*`, `/a2a/*` or `/.well-known/*` needs an SDK version bump
(`make bump-minor`), a section in `sdk/docs/agent/AGENT_MIGRATIONS.md`, and updated
callers, the same as an SDK change. CI still fails; the author explains in the PR and
a reviewer decides. Cheapest. Relies on the reviewer noticing the failure and
asking for the migration note.

**B. CI checks the workflow was followed.** When the strict run fails, the job passes
only if the same PR also changes the `version` in `sdk/pyproject.toml` (the value
differs from the base commit's, not just the file being touched) and adds a section
to `sdk/docs/agent/AGENT_MIGRATIONS.md`. Mechanical. It proves a version was bumped
and the file was edited, not that the migration note is right, and a bump in the
wrong direction (patch for a break) would pass. Whether to require a minimum bump
(minor, or major once the SDK is 1.0) is open.

**C. Label plus owner approval.** A PR label (for example `breaking-api`) turns the
failure into a pass, and a code owner must approve `openapi.json` changes
([section 7](#7-code-owner-approval)). Human judgment decides. The label can be added
by anyone with triage permission, so the owner rule carries the real approval.

Recommendation (mine, not agreed): A for the written rule, plus C for enforcement,
with B left as a possible later step. Not thought through: whether a label can be
applied by the PR author who also wants the merge.

**The label in the merge queue.** Looked at on 2026-12-08 and 2026-12-09, in two
places: the repository's own queue runs (read through `gh api actions/runs`), and a
scratch repository in a personal organization with a merge-queue ruleset, where
`merge_group` runs could be read in full. (The fork of this repository cannot use a
merge queue: its ruleset page has no "Require merge queue" option, because merge
queue is not offered on user-owned repositories.)

- **What the event carries.** The `merge_group` payload has `base_ref`, `base_sha`,
  `head_ref`, `head_sha` and `head_commit` (id, message, author, committer,
  timestamp, tree id). It has no pull request number, no list of pull requests and
  no labels. The run's `pull_requests` array is empty.
- **Where the number is.** `head_ref` is
  `refs/heads/gh-readonly-queue/<base>/pr-<number>-<sha>` (the sha is the previous
  queue commit), and `head_commit.message` reads "Merge pull request #<n> from ...".
  A job that takes `<number>` from `head_ref` found the right pull request in the
  runs tried. The format is not documented by GitHub, so it could change.
- **Reading the labels works.** With the organization's default read-only token and
  `permissions: pull-requests: read` on the job, `gh api repos/<repo>/issues/<n>`
  returned the labels for a queued pull request, labeled (`["breaking-api"]`) and
  unlabeled (`[]`).
- **Skipped jobs.** A job skipped by its own `if:` on the `merge_group` event
  (`pr-only`) did not block the merge. It was not a required check, so this does not
  show how a skipped *required* job counts.
- **Groups.** The scratch repository's ruleset allowed up to 5 entries. Two pairs of
  pull requests were queued within seconds of each other, once with a minimum group
  size of 1 and once with 2. Both times the queue made two separate `merge_group`
  runs one second apart, each named for one pull request (`head_ref` and
  `head_commit.message` name that pull request only), with the second run built on
  top of the first's queue commit (`base_sha` of the second is the first's queue
  commit). The pair then merged in the same second. With the minimum at 2, then, the
  setting appears to decide when entries merge together, not how they are tested
  (an inference; I found no documentation). Each run's job read its own pull
  request's labels: in the group of two, #5's job saw `[]` and #6's job saw
  `["breaking-api"]`. Groups larger than 2 were not tried. In this repository every
  observed queue run (about 30) is also named for one pull request.
- **The repository already uses labels** (`do not merge`, `pr: ready for merge`,
  `pr: ready for review`), so a `breaking-api` label fits an existing habit.
- **Alternative.** Run the label-gated check only on `pull_request` and let the job
  be skipped in the queue. It avoids the lookup, but the queue would not re-check a
  break introduced by two pull requests that interact, or a label removed after the
  pull request passed.

## 7. Code owner approval

Facts:

- `CODEOWNERS` lists `/platform/` as dschwen, brandonbiggs, zachmprince, maxnezdyur,
  `/platform/frontend/` as samthuey and adampluth, `/sdk/` as dschwen, brandonbiggs
  and isaachuffman37, and `/.github/` as brandonbiggs, dschwen and loganharbour.
  `openapi.json` falls under `/platform/`.
- The `default branch` ruleset's "Require review from Code Owners" is not set. Read
  through the API on 2026-12-08 (`require_code_owner_review: false`, one approval,
  51 required checks, none matching "openapi", `required_reviewers: []`, no bypass
  actors listed). A third ruleset, `block`, exists and is disabled.

Commits touching each area in the last 300 non-merge commits (2026-11-20 to
2026-12-02; commits, not PRs):

| Area | Commits |
| --- | --- |
| platform, not frontend | 151 |
| platform/frontend | 120 |
| sdk | 46 |
| `.github` | 10 |
| `openapi.json` | 16 |

| Option | Effect |
| --- | --- |
| Turn on "Require review from Code Owners" in the ruleset | Applies to every path in `CODEOWNERS`. An owner must approve nearly every PR, and the frontend owners about 40% of commits. Simple; changes how every PR is reviewed. |
| A rule scoped to `openapi.json` | Affects about 5% of commits. Needs a path-aware ruleset rule or check. The ruleset's `pull_request` rule has a `required_reviewers` field (empty today), which suggests path-scoped reviewers are available, but I did not try configuring one. |
| Do not require it | Any approver can merge a break. The tool then only informs. |

A new `CODEOWNERS` line for `openapi.json` is needed only if its approvers should
differ from the `/platform/` owners, which cover it today. Note that GitHub does not
count an author's own approval: when the author is the only owner on a path, another
owner must review, which is why a small owner list matters.

Who has been approving `openapi.json` PRs (read with `gh` on 2026-12-08). The 21
commits that touched the file on `devel` belong to 10 merged PRs; the approver is
whoever left an `APPROVED` review:

| PR | Author | Approved by | Approver in `/platform/` owners? |
| --- | --- | --- | --- |
| #402 | MengnanLi91 | samthuey | no (frontend owner) |
| #422 | loganharbour | drew-rizk | no (not in `CODEOWNERS`) |
| #451 | maxnezdyur | zachmprince | yes |
| #456 | brandonbiggs | dschwen | yes |
| #513 | maxnezdyur | drew-rizk | no (not in `CODEOWNERS`) |
| #521 | dschwen | maxnezdyur | yes |
| #522 | dschwen | maxnezdyur | yes |
| #537 | maxnezdyur | drew-rizk | no (not in `CODEOWNERS`) |
| #544 | maxnezdyur | dschwen | yes |
| #547 | dschwen | maxnezdyur | yes |

Six of the ten were approved by a `/platform/` owner; four were not (drew-rizk three
times, samthuey once). In #422, the PR that added the document and its check, the
only approver was not an owner. So a code owner rule on `openapi.json` would have
changed who reviewed four of ten changes, and would not have blocked anything in the
other six. In #521, #522, #544 and #547 the eventual approver first requested changes. These
counts say who approved, not whether the approver read the spec diff. The
`/platform/` owners are four people, and two of them (dschwen and maxnezdyur)
authored or approved eight of the ten PRs, so an owner rule would rarely lack an
available reviewer.

## 8. The test run

Branch `pplt-343-oasdiff-breaking-change-test`. The change renames
`CreateInteractionResponse.agent_token` to `token` in
`platform/backend/app/routers/interactions.py` and regenerates `openapi.json` with
`scripts/export_openapi.py`. The spec diff is:

```diff
-          "agent_token": {
+          "token": {
             "type": "string",
-            "title": "Agent Token",
+            "title": "Token",
...
-          "agent_token"
+          "token"
```

Locally, oasdiff reports `response-required-property-removed` on
`POST /v1/interactions` and the job script exits 1; with the spec unchanged it exits
0.

Backend unit tests (`uv run --frozen pytest` in `platform/backend`, run 2026-12-08 on
this branch): **6 failed, 838 passed**. All 6 failures are in
`tests/test_interactions.py` with `KeyError: 'agent_token'`. The same file passes
(21 of 21) on `origin/devel` without the rename. So the existing tests do catch this
rename, because they read the field. They would not catch it if the author updated
the tests along with the code, and they say nothing about clients outside the
repository, which is what the oasdiff check adds.

Draft PR: idaholab/prometheus_core#586, opened from a fork as a draft against
`devel`, to be closed without merging. Results from the first run (2026-12-08):

| Job | Result |
| --- | --- |
| `platform: backend openapi breaking changes` | **failed**, in 6 seconds. Steps for the base fetch, change detection and the sha256-checked oasdiff download succeeded; only "Compare with the base" failed. |
| `platform: backend openapi` (stale check and lint) | passed, as expected, since the spec was regenerated |
| `platform: backend python 3.12`, `3.13`, `3.14` | failed in the `Test` step, as the 6 local failures predict |
| `codecov/project` | failed. Codecov's comment says all modified lines are covered and project coverage is 77.78%, and does not say why the check failed. My guess is that the 6 failing tests uploaded incomplete coverage; not verified. |
| every other job (about 50: `gitleaks`, `ruff`, `image pins`, docs, docker, alembic, infrastructure, frontend, agents) | passed |

CI's backend run matched the local one exactly: 6 failed, 838 passed, and coverage
91.2% against a floor of 82.5%. All five failing checks are explained by the rename
or by the test failures it causes. Nothing unexpected failed.

In the job's log, the strict group (`^/(v1|a2a|\.well-known)/`) reported the
`agent_token` removal, and the default-level group for the remaining routes ran and
reported nothing, so the path split worked on a runner as it did locally.

The fork PR's workflows ran without a maintainer approving them first. That may not
hold for a first-time contributor; GitHub's default is to ask.

The job's annotations on the PR:

1. `response-required-property-removed`: "in API POST /v1/interactions removed the
   required property `agent_token` from the response with the `200` status". This
   is the right finding, but its path is the runner's temporary base file
   (`/home/runner/work/_temp/base.json`), so GitHub cannot attach it to the diff.
2. The closing message "The API change above breaks existing clients. If it is
   intentional, see platform/docs/design/api-change-validation.md", on
   `openapi.json` at line 0. It appears on the file, not at the changed lines.
3. A generic "Process completed with exit code 1".

The log shows why the second and third land where they do: a `::error` message
without a `file=` and line is attached to the workflow file, and one with `file=` but
no `line=` goes to line 0.

So the check works on a real runner, and a reviewer sees which route and field
broke, but the finding is not shown next to the changed lines.

Follow-up commit on the branch, not yet run in CI: the job now asks oasdiff for JSON
and passes it through `platform/scripts/report_api_changes.py`. oasdiff's JSON gives
each finding's rule, route, level and a location in the *base* document only
(`revisionSource` is null for a removed property), and base lines are not lines of the
pull request's version of the file. So the script puts the annotation on the line
where the finding's route starts in the new document, which exists in both, with
`file=` and `line=` set. It also writes a table of errors and warnings to the job
summary. oasdiff lists findings of every level in its JSON whatever `--fail-on` says
(checked: a removed `503`, a warning, exits 0 but appears in the JSON), so the script
applies the threshold itself: errors annotate and fail, warnings only appear in the
summary. The script has 17 tests in `platform/tests/infrastructure/`. Locally the
step, run against `origin/devel`, printed one annotation on the `"/v1/interactions"`
line and exited 1.

## 9. Proposed follow-up task

Title: Enforce breaking-change detection on the backend OpenAPI document.

1. Merge the `platform: backend openapi breaking changes` job from the branch
   (`.github/workflows/test.yml`, `platform/backend/openapi/oasdiff-severity.txt`).
   It ran correctly on PR #586. Check it on a real merge queue run
   (`merge_group.base_sha` is untested) and with zizmor.
2. Check that the annotation lands on the route in `openapi.json` and the summary
   renders (built, not yet seen on GitHub; on #586 the tool's finding pointed at a
   temporary file, and the closing message landed at line 0).
3. A repo admin adds the job to the required checks, and adds
   `platform: backend openapi` as well, which is missing today.
4. Write the "Breaking API changes" section in `DEVELOPMENT.md` and the severity
   reasons into `platform/backend/README.md`.
5. Implement the chosen override (section 6) and code owner rule (section 7).
6. Type the `/.well-known/jwks.json` response so a change inside a key is visible.
7. Decide `/api/*` strictness and whether `operationId` renames matter (is a client
   generated from this spec? not checked).

## 10. Not tested

- The job in the merge queue (`merge_group`); only the `pull_request` path has run.
  The label lookup and its permissions, the `head_ref` parse, and a queued pair were
  tried in a scratch repository (section 6). Still untested: a group of more than
  two, how a skipped job counts when it is itself a required check, and any of this
  on the upstream repository's queue.
- oasdiff's GitHub Action, and reading the rules file from the base revision so a PR
  cannot weaken its own policy (openapi-changes' Action documents that behavior). As
  built, the job and the severity file come from the PR's own head, so a PR could
  edit either; changes to them fall under the `/.github/` and `/platform/` owners.
- `--warn-ignore` for per-finding overrides.
- Path-scoped required reviewers in the repository's plan.
- Whether anything outside the repository calls `/api/*`.

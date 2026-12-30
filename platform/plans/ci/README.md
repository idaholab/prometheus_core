# Faster CI: run only what a change touches

The `test` workflow runs all 55 jobs on every pull request, every merge-queue
entry and every push to `devel`. A green run takes about 9 minutes, set by
`platform: up deeplynx` (8 min) and `platform: up` (6.5 min). Of the last 150
merged pull requests, 40% touched only the frontend and 4% only docs, slides,
speccheck or platformctl, and none of those needed the stack jobs.

The goal is to run a job only when the files it tests changed. Two things
stand in the way, and steps 1 to 3 remove them before step 4 adds the
filtering:

- The branch ruleset requires 51 checks by name. A matrix job skipped by an
  `if:` reports under its unexpanded name, so a required `sdk: python 3.12`
  would stay pending forever.
- `codecov/project` and `codecov/patch` are required, and Codecov waits for a
  fixed number of uploads (`after_n_builds`). A skipped job never uploads.
  Carrying a flag forward lapses after about ten commits, which already made
  `codecov/project` fail on unrelated pull requests (#347).

Planned on 2026-12-29 from the job timings and failures of the 300 `test`
runs between 2026-12-18 and 2026-12-29.

## Steps

Each step is one pull request and leaves `devel` working.

1. **One gate job.** `ci-ok` needs every job that blocks a merge today and
   fails when one failed or was cancelled; a skipped job passes. A drift test
   (`platform/tests/infrastructure/test_ci_gate.py`) fails when a job is in
   neither `ci-ok`'s `needs` nor the test's `NOT_REQUIRED` list. After it
   merges, an admin replaces the ruleset's 47 job contexts with `ci ok`. The
   four `codecov/*` contexts stay until step 3.
2. **Changed lines checked in the jobs.** The shared coverage action checks
   the changed lines with `diff-cover` at 100% against the base commit, on
   pull requests and merge groups. `codecov/patch` becomes informational.
   `codecov/project` still blocks: several `fail_under` floors are well below
   what the unit reaches today (the sdk's is 69.7 against about 84), so they
   can't replace it until step 3 has tightened them. The frontend stays
   informational.
3. **Nightly coverage job, then the floors take over.** On `devel`, runs the
   units that report coverage on every supported Python, takes each unit's
   lowest total rounded down to one decimal, and opens or updates one issue
   listing the `fail_under` values that can rise. A person makes the change.
   Pull requests never fail for being above the floor. Once the floors match
   what the units reach, `codecov/project` becomes informational,
   `after_n_builds` goes, and the four `codecov/*` contexts leave the ruleset.
4. **Path filtering.** A `changes` job runs a script from this repository that
   diffs against the pull request's base, or the merge group's base, and sets
   one output per area. Jobs get an `if:` on those outputs, and the agent
   matrix is built from them. A path no rule matches runs everything. The push
   to `devel` stays unfiltered, so a wrong filter shows up there without
   blocking anyone.
5. **Split the stack jobs.** `platform: up` and `platform: up deeplynx` keep
   the first start and the integration tests. The four restart variants run
   only when the Makefile, the compose files, `platform/scripts` or
   `platform/ctl` change.
6. **Cleanup.** `platformctl.yml` and `speccheck.yml` come under the gate,
   which ends platformctl's unfiltered merge-queue runs.

## Decisions

- **Frontend-only changes skip both `platform: up` jobs.** They still run the
  frontend jobs, `platform: frontend e2e full` (the whole stack behind nginx)
  and `platform: up frontend prod`. What they lose is the dev frontend's
  `/api` proxy check in `make up`.
- **The merge queue is filtered like a pull request**, against the merge
  group's base, so the diff covers every pull request in the group.
- **Project coverage never drops, until a unit is at 100%.** The floor is the
  unit's `fail_under`. Deleting well-covered code lowers the percentage, and
  that pull request lowers the floor where a reviewer sees it.
- **Floors are strict, with no tolerance.** The nightly job keeps them tight,
  so coverage gained since the last bump can be lost again for at most a day.

## What each area runs (step 4)

| Changed | Runs |
|---|---|
| Anything | gitleaks, ruff, markings, uv lock, image pins, hadolint + shellcheck, both compose checks, helm lint, `platform: infrastructure` (its tests read across the repository) |
| `platform/frontend/` | frontend npm, e2e, e2e full, frontend docker, `up frontend prod` |
| `platform/backend/` | backend python, docker, alembic, openapi, both `up` jobs, e2e full, helm smoke, `agent-template: platform` |
| `sdk/` | the sdk jobs and everything that installs it: backend, every agent, agent-template, the stack jobs |
| One agent's folder | that agent's leg of `platform: agent`, and `platform: up` |
| Docs, slides, k3d, the chart | their own job |
| `.github/`, `codecov.yml`, `common/certs/`, or a path no rule matches | everything |

## To check along the way

- That Codecov's statuses are informational in the merge queue once they leave
  the ruleset (step 3).

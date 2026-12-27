# 0071. Repo-hygiene checks are steps of one job

- **Status:** Accepted
- **Date:** 2026-12-28
- **Enforced by:** `.github/workflows/repo-hygiene.yml`, `main`'s required status check `repo-hygiene`

## Context

`repo-hygiene` ran 14 jobs on every PR, each a few seconds long and each taking a runner. With a
stack of PRs pushed at once, jobs waited minutes for a runner.

## Decision

One job, `repo-hygiene`, runs every check as a step. Each step runs even after an earlier one
fails. `main` requires that one check, so all 14 checks now block a merge; before, six did.

## Alternatives considered

- **Two or three jobs:** shorter runs, but more runners per PR for about 3 minutes of work.
- **Keep the six required jobs and merge the rest:** 7 runners per PR.
- **Summary jobs carrying the old names:** no settings change, but more runners.
- **Path filters:** a required check that does not run blocks the PR.

## Consequences

- A run takes about 3 minutes instead of about 1 when runners are free.
- The red check is always `repo-hygiene`; the failing step names the problem.
- A re-run repeats every check.

# 0068. A PR runs only the frontend CI its change needs; a push to `main` runs everything

- **Status:** Accepted
- **Date:** 2026-12-26
- **Enforced by:** `.github/workflows/frontend.yml`, `.github/workflows/retarget.yml`

## Context

Any change under a frontend path ran every frontend job over every package. With stacks of
about ten PRs, one fix at the bottom re-ran all of it on each PR above.

## Decision

On a pull request:

- lint, typecheck and unit tests use `turbo run --affected` against the PR's base;
- build and E2E run only if the PR targets `main` and changes more than unit tests and Markdown;
- image builds run only if the PR targets `main` and changes what an image build depends on;
- changing a PR's base to `main` runs the workflow again (`retarget.yml`).

A push to `main` runs every job with `--force`, so `ci_gate.py` never passes a deploy on a
replayed or skipped result.

This reverses the earlier rule that a stacked PR gets the same gate as one targeting `main`.

## Alternatives considered

- **Test only what the last commit changed:** a failure from an earlier commit would show green.
- **`edited` in `frontend.yml`'s triggers:** a title edit would create skipped runs under the same check names.
- **Our own change-detection script:** the `paths-filter` action already does it.

## Consequences

- Nothing blocks a merge made before the retarget run finishes. The first full run is then the
  push to `main`, where a failure stops the deploy.
- It is unproven that GitHub's automatic retarget (after a parent branch is deleted) starts
  `retarget.yml`. If it does not, push a commit or close and reopen the PR.
- A source change that breaks only a Docker image shows on the push to `main`.
- `api.yml` is unchanged: the Django suite runs in full.

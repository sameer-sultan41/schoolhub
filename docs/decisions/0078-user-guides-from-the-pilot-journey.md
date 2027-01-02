# 0078. User guides are text in the repo, with pictures from the pilot journey

- **Status:** Accepted
- **Date:** 2026-12-28
- **Enforced by:** `guides:check` in `frontend.yml`

## Context

Schools need step-by-step guides with screenshots, in English and Urdu. Screenshots taken by hand go out of
date quietly, and a guide can describe a step that no longer works.

## Decision

1. The text lives in `docs/09-user-guides/{en,ur}/`, one file per role, and changes in the same pull request
   as the screen it describes.
2. The pictures come from `pilot-school-journey.spec.ts` on a manual `e2e-live` run with `capture_guide` on.
   A guide's numbered steps are ones that journey performs, so a green run shows that they work.
3. Pictures are not committed. A guide names one with `{{shot:<name>}}`.
4. Button names are written as message keys, and the builder fills in the English or Urdu wording.
5. `guides:check` fails on an unknown key, a malformed `{{…}}`, a step without a picture, or a step whose
   picture or button names differ between English and Urdu. `guides:build` fails on a missing picture. It
   writes one web page holding every guide, and a PDF of each.

## Alternatives considered

- **Committing the pictures.** Ninety images, all of them replaced whenever a shared part of the screen changes.
- **A separate screenshot script.** It would drift from the journey that is tested.
- **A documentation site generator.** A second site to host and style for ten short pages.
- **Writing the guides straight into a published page.** They would sit outside the pull requests that change
  the screens.

## Consequences

- Publishing new guides is a manual step: a capture run, a build, and a look at every picture.
- A renamed button changes the guide's wording at the next build. A step that moved still needs its text edited.
- The sidebar has no message keys, so its names are typed out and nothing checks them.
- Something the journey does not do, such as asking for leave, has no guide until the journey does it.

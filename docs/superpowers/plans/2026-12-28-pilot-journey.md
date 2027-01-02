# Pilot journey: live test and end-user guides — Implementation Plan

**Work tier:** 2

> **For agentic workers:** execute with superpowers:executing-plans, task by task. Never run tests, linters or typechecks locally. Every commit and push needs the user's go-ahead.

**Goal:** one live browser test takes an unseeded school from creation to a parent seeing results and fees; its screenshots then become a plain-language guide per role, in English and Urdu.

**Architecture:** one Playwright spec in the nightly `live` lane drives the real screens, one signed-in browser context per person, reading invitations from Mailpit. An opt-in capture mode saves each named step in both languages. A small builder turns `docs/` Markdown plus those pictures into web pages and PDFs.

**Tech stack:** Playwright, TypeScript, Mailpit (already in compose), `marked` (new e2e dev dependency, PR B only).

**Spec:** the user's brief; `docs/07-quality/2026-12-phase-2-exit-audit.md` §2, §3, §10 (PR 25).

## Context

Every live spec uses seeded people whose roles and scopes are already right, so blockers B1, B2 and B7 passed CI. PR 25 is the proof that a real school can do the whole thing. The `phase-2-exit-audit` session had started a plan (no code). The user chose this session to take over, and it handed over its plan and review.

**State of other PRs**

| PR | State | Effect here |
| --- | --- | --- |
| #330 withdrawal check | Merged | None: the journey withdraws nobody |
| #331 finance file access | Open | The receipt download is a finance file. The test clicks the screen's button, so it should pass before and after; re-run the lane once #331 merges |
| #332 one-off invoice | Open | It edits the audit report. Do not touch that file until it merges |
| #326 hygiene as one job | Open | Avoid editing `repo-hygiene.yml` |

## Global constraints

- Only the platform operator may exist beforehand. No seeded role, scope or record, and no database access.
- Live lane only (nightly and manual), never the PR gate. Specs import from `@/fixtures`; no `expect` in `src/pages/`.
- One sign-in per person. After it, move by clicks, not `page.goto` (each cold load spends a refresh).
- A product bug is reported to the user with a proposed separate fix PR, never worked around.
- No `.env` or `.env.example` edits. Shared-file edits are additive. Generated files come from their generators.
- PRs: ELI5 section, assigned to the user, `needs review` label, no AI attribution, merge left to the user.
- No real names, phones, emails, invite links or passwords in any picture.

## Choices made for you

| # | Choice | Why |
| --- | --- | --- |
| 1 | Local Docker email goes to Mailpit instead of the console (you decide) | Nothing else lets a test read an invitation. Two committed files change, no `.env`. The other session reports you said yes; approving this plan confirms it |
| 2 | "Only the operator exists" means the journey uses nothing else (you decide) | The lane's database also holds other specs' seeded schools; the journey never touches them |
| 3 | The operator's steps are in the browser too, but get no guide (you decide) | You listed five guides, none for the operator |
| 4 | The owner sets up the school, including fee head and structure, invites staff, imports students and invites the parent (you decide) | Matches your owner guide; the owner holds every key, so no extra school-admin person |
| 5 | The teacher holds two roles, Class teacher and Teacher, both limited to assigned classes (you decide) | Class teacher alone cannot enter marks. This is on the "confusing" list |
| 6 | The exam officer holds Exam staff and Vice principal (you decide) | Exam staff alone has no approve right, so a refusal would prove only a missing key. This proves the two-person rule itself |
| 7 | Six-day week, Monday to Saturday; Sunday is added only when the test runs on a Sunday (you decide) | Realistic pictures, and the register must be markable on any day |
| 8 | Pictures may show invented emails ending `.example` and obviously fake phone numbers (you decide) | Staff and guardian screens show them; none belongs to anyone |
| 9 | Urdu pictures come from the same run by switching the language cookie at each step (you decide) | Same data in both languages, one run |
| 10 | Pictures are not committed; the guide text is (you decide) | About 100 PNGs would bloat the repo. A manual run recreates them |
| 11 | PDFs are written to `~/Documents/schoolhub-guides/` (you decide) | Outside the repo, survives a reboot |
| 12 | Parent email alerts are not asserted (you decide) | Not in your brief. Alerts go only to parents already invited, which is on the "confusing" list |
| 13 | A rule in root `AGENTS.md` and a `guides:check` CI step keep guides in step with screens (you decide) | You asked for guides to change in the same PR as screens; without a check nothing enforces it |

## The people and the data

School "Greenfield Model School", `greenfield-model`, Asia/Karachi, PKR. Outside capture mode a run tag is added to the name, slug and email addresses so reruns never collide; in capture mode names are clean.

| Person | Role and scope | Does |
| --- | --- | --- |
| Operator (seeded) | Platform | Creates a plan and the school, provisions it |
| Nadia Rahman | Owner | Setup, staff, import, parent invite |
| Sana Malik | Class teacher + Teacher, assigned | Register and marks for Grade 5 A |
| Imran Qureshi | Exam staff + Vice principal, all | Exam, schedule, lock, process |
| Farah Siddiqui | Principal, all | Approves and publishes |
| Bilal Ahmed | Accountant, all | Invoice run, payment, receipt |
| Kamran Ali | Parent of Ayesha Ali | Views the portal |

| Student | Class | Family | Why |
| --- | --- | --- | --- |
| Ayesha Ali | Grade 5 A | Kamran Ali | The parent's own child; marked absent; pays part of the bill |
| Hamza Tariq | Grade 5 A | Another family | Has attendance, a mark and an invoice, so a parent scoped `all` would see him and the test would fail |
| Zoya Hassan | Grade 6 A | Another family | Fills the class the teacher may not open |

Session: from the 1st of this UTC month for one year, one term covering all of it. Admission date: session start. Fee due day: 28. Plan modules: `module.school`, `.staff`, `.students`, `.academics`, `.attendance`, `.examinations`, `.fees_finance`, `.parent_portal`.

---

# PR A — the journey test (`test/pilot-journey`)

### Task 0: Take over the worktree

- [ ] Copy the old untracked plan `2026-12-28-pilot-journey-live-test.md` to this session's scratchpad, then remove it from the worktree.
- [ ] In `../schoolhub-pilot-journey`: `git fetch origin`, then `git switch -c test/pilot-journey origin/main`. Leave `test/pilot-journey-live` alone (it has no commits).
- [ ] Copy this plan to `docs/superpowers/plans/2026-12-28-pilot-journey.md`.

### Task 1: Local email reaches Mailpit

**Files:** `infra/compose/docker-compose.yml` (`x-api-env`), `apps/api/config/settings/dev.py:49`, comments in `apps/api/config/settings/base.py:704` and the `EmailAdapter` docstring in `apps/api/core/notifications/adapters.py`.

- [ ] Compose: add `EMAIL_BACKEND: django.core.mail.backends.smtp.EmailBackend` beside `EMAIL_HOST`.
- [ ] `dev.py`: remove the hard-coded backend so `base.py`'s `env("EMAIL_BACKEND", default=console)` applies; read `EMAIL_HOST` (default `localhost`), `EMAIL_PORT` (int, default `1025`) and `EMAIL_USE_TLS` (bool, default `False`).
- [ ] Outside compose the default stays the console; `prod.py` is untouched.

### Task 2: Mail, people and capture helpers

**Files:** create `e2e/src/lib/live-mail.ts`, `e2e/src/lib/pilot-journey/{school,people,capture}.ts`; modify `e2e/src/env.ts`.

**Produces:**
- `env.MAILPIT_URL` from `E2E_MAILPIT_URL`, default `http://localhost:8025`; `env.CAPTURE_GUIDE: boolean` from `E2E_CAPTURE_GUIDE`.
- `invitationLink(email: string, timeoutMs?: number): Promise<string>`: polls Mailpit `/api/v1/search`, compares the `To` address exactly (its `to:` filter is a substring match), takes the newest message containing `/accept-invite#`, reads its text from `/api/v1/message/{id}`. Fails naming the address, never the link.
- `pilotSchool()`: the names, dates and import file above. Extend `buildImportFile`'s column list by import, do not copy it; include `guardian_email`.
- `joinSchool(person, link)`, a fixture in `src/fixtures/index.ts` that closes its contexts: opens a guest context with `baseURL: dashboardTenantOrigin(slug)`, opens the link, sets a password generated per run, signs in on `/login`, returns `{ page, api }`. The parent's context is 390×844 mobile; everyone else is 1440×900.
- `api`: an `ApiClient` whose token is the `Authorization` header that page sends. Tokens last 15 minutes, so it reloads the page and takes a fresh header before each group of calls: one refresh, no extra sign-in.
- `shot(page, name)`: returns at once unless `env.CAPTURE_GUIDE`. Otherwise saves `guide-shots/en/<name>.png`, sets the `sh_locale` cookie to `ur`, calls `window.next.router.refresh()` (what `useSelectLocale` does; it keeps open dialogs and typed values), waits for `html[lang=ur]` and fonts, saves `guide-shots/ur/<name>.png`, then switches back and waits for `html[lang=en]`. It throws if the page text contains the password or an invite link. `window.next.router` is an undocumented Next global, so only capture mode uses it.

### Task 3: The spec

**Files:** create `e2e/tests/live/pilot-school-journey.spec.ts`; one file per act in `e2e/src/lib/pilot-journey/` if the spec passes about 400 lines; add missing locators to existing page objects (sitting form, working week save, portal invite button, operator plan form).

Reuse the page objects in `e2e/src/pages/`, `totpCode`, `today()`, `LIVE_JOB_TIMEOUT_MS`, and the wizard steps in `onboarding-journey.spec.ts`. Read every label from `messages/en.json`, not from memory.

Settings: guest `storageState`; `retries: 0` (a retry buries the first error); `trace: "retain-on-failure"`; timeout = `4 * LIVE_JOB_TIMEOUT_MS` + one 30 s TOTP step + a named 10-minute screen budget.

| Step | Who | Proves |
| --- | --- | --- |
| 1. Sign in with password and code; create a plan with the modules; create the school; provision it | Operator | If the code was already used in this 30 s step, wait for the next one, as `live-platform.ts` does |
| 2. Open the emailed link, set a password, sign in | Owner | The email, the link and the school's own address work |
| 3. Wizard: profile, campus, session and term, Grade 5 A and Grade 6 A, subject, fee head, fee structure | Owner | Each step turns "Done" |
| 4. Working week; curriculum for both classes | Owner | |
| 5. Add four staff records (the teacher as teaching staff); invite each with a role and scope; add the second role for two of them | Owner | Role names offered are the real defaults |
| 6. Make the teacher class teacher of Grade 5 A; allocate the subject | Owner | |
| 7. Import three students with guardians and classes; go live | Owner | "3 imported"; all enrolled |
| 8. Each staff member accepts from their own email and signs in | Staff | |
| 9. Mark today's register: Ayesha absent, Hamza present | Teacher | **Refusal:** My registers lists Grade 5 A and not Grade 6 A; opening Grade 6 A's register by its address is refused (the API answers 404); a direct `:bulk-mark` is 422 on `section_id`; the owner then reads no row for Zoya |
| 10. Create the exam, add the paper for Grade 5, add a sitting, publish the schedule | Exam officer | |
| 11. Enter and submit marks for both students | Teacher | |
| 12. Lock marks and process results | Exam officer | **Refusal:** Approve is disabled with the "own run" note, and a direct `:approve-results` is a 422 on `approved_by` |
| 13. Approve and publish | Principal | A different person can |
| 14. Run this month's invoices, take a part payment in cash at the counter, download the receipt PDF | Accountant | Three invoices issued; the file starts `%PDF-` |
| 15. Invite the parent from Ayesha's Guardians tab | Owner | |
| 16. Accept, sign in, see the child's absence, published result, invoice and receipt | Parent, phone width | Only Ayesha is shown |
| 17. Call `/students`, `/student-attendance`, `/results`, `/fee-invoices` with the parent's token | Parent | **Refusal:** every row is Ayesha's, and Hamza's student, attendance, result and invoice ids are each 404. First check that the owner's token can read those same ids, so the 404 means something |

- [ ] The class picker is no proof of step 9's refusal: an assigned teacher gets an empty class list, Grade 5 A included.
- [ ] One `today()` value feeds the register, the exam's dates, the sitting and the working week, which must include that weekday: a sitting on a closed day blocks publishing.
- [ ] Assert invoices by number and balance, not by an "Issued" label: from the 29th an unpaid one can show as overdue.
- [ ] Portal month: it uses the school's date, the register the UTC date. If they fall in different months, step back one month with `previousMonth`.
- [ ] Call `shot(page, "<guide>-<nn>-<what>")` at each step the guides need, for example `teacher-03-mark-absent`.

### Task 4: The workflow's capture option

**Files:** `.github/workflows/e2e-live.yml`, `.gitignore`.

- [ ] Add a `workflow_dispatch` boolean input `capture_guide`, default false; pass `E2E_CAPTURE_GUIDE` to the run step only when true; upload `e2e/guide-shots/` as `guide-shots` when true. The schedule and existing steps do not change.
- [ ] Ignore `e2e/guide-shots/`.

### Task 5: Docs

- [ ] `docs/deferred-work.md`: remove the "emailed journey has no live-lane test" entry. `docs/project-status.md`: add the journey.
- [ ] `e2e/README.md` (Mailpit, capture mode, and that failure traces hold this throwaway stack's passwords and links), `e2e/AGENTS.md` (sign-in count, plus seven), `infra/README.md` (invitation links are read in Mailpit), and the stale headers in `tests/live/api/account-invitations.spec.ts` and `tests/dashboard/account-invitations.spec.ts:25`.
- [ ] Leave the audit report until #332 merges, then update it.

### Task 6: Prove it

- [ ] Run `change-reviewer` with this plan. Ask before committing and pushing.
- [ ] `gh workflow run e2e-live.yml --ref test/pilot-journey`. Read failures from the report artifact; report product bugs and wait for their fix PRs.
- [ ] Prove the refusals can fail, on a throwaway draft branch that is never merged: give parents scope `all`, remove the processor check, and give the teacher scope `all`. Each run must fail at its own step. Record the results in the PR body as `fails when <file:line> <change> — verified`.
- [ ] Open the PR. Then run once with `-f capture_guide=true` on a day other than Sunday.

---

# PR B — the guides (`docs/user-guides`, cut from `main` after PR A merges)

### Task 7: The text

**Files:** `docs/09-user-guides/README.md`, `docs/09-user-guides/{en,ur}/{owner,teacher,exam-office,accountant,parent}.md`; a row in `docs/README.md`, `docs/AGENTS.md` and `docs/02-architecture/repo-structure.md`; `docs/project-status.md`; a new ADR for the guide pipeline (text in the repo, pictures from the journey, pages and PDFs built); `docs/09-user-guides/ur/**` in `cspell.json`'s `ignorePaths`. Invented names the spell check rejects go in `.cspell/project-words.txt`, in PR A or B as they appear. Keep Urdu text out of `README.md`.

- [ ] Each guide: What you can do; Before you start; numbered steps (picture, what to click, what you should see); Common problems; Who to contact.
- [ ] Describe only steps the green run performed. A picture is a placeholder, `{{shot:teacher-03-mark-absent}}`, not a Markdown link, because the link check would reject a link to a file that is not in the repo.
- [ ] Button names are written as message keys, `{{attendance.register.submit}}`, and the builder fills in the English or Urdu text, so a guide cannot show an old name. Labels that are hard-coded English in the app are written as they appear.
- [ ] Every Urdu page starts with a "draft, not yet checked by a fluent speaker" notice, in both languages.
- [ ] "Who to contact" says the school office or the school's SchoolHub administrator; no invented phone number or address.
- [ ] Add one line to root `AGENTS.md`'s "Docs change in the same PR" rule: a changed screen updates its guide.

### Task 8: The builder

**Files:** create `e2e/scripts/build-user-guides.mjs`; `e2e/package.json` gains `guides:check`, `guides:build` and `marked`; `pnpm-lock.yaml`, updated by pnpm; in `frontend.yml`, one step plus `docs/09-user-guides/**` in both trigger lists and the `frontend` filter.

- [ ] `guides:check`: fails on an unknown message key, on a step without a picture name, or when the English and Urdu guides differ in steps. `frontend.yml` runs it, so renaming a button's key fails that PR.
- [ ] `guides:build --shots <dir> --out <dir>`: writes `index.html`, one page per role and language, and one A4 PDF per role and language through Playwright's `page.pdf()`. Urdu pages are `dir="rtl"` with Noto Nastaliq Urdu (open licence, the app's own Urdu font) embedded as a file; wait for `document.fonts.ready` before printing. Fails on a missing picture.
- [ ] Pages read well at 390 px wide and have print styles.

### Task 9: Check, publish and hand over

- [ ] Look at every picture in both languages for private data, clipped text and wrong direction before using it.
- [ ] Open every page at phone width and every PDF.
- [ ] Read the Claude artifact guide (`pages`, `design`), then publish the pages as one **private** artifact. Sharing is the user's.
- [ ] Save the ten PDFs to `~/Documents/schoolhub-guides/`.
- [ ] Run `change-reviewer`, ask, push, open the PR.
- [ ] Final report: both PR links, the live run's result, artifact link, PDFs, and the list below as the run confirmed it.

## Already found: confusing or missing for a real school

From reading the code; the run will confirm or correct each.

1. In Urdu, the sidebar, breadcrumb, home widgets, most of the Staff screen and every table's paging text stay in English. Urdu pictures will show that.
2. Parents cannot switch to Urdu: the portal, sign-in and invitation pages have no language switch. Only staff have one. The Urdu parent guide would show pages a parent cannot reach by themselves.
3. A class teacher cannot enter marks without a second role.
4. The invite takes one role; a second is added afterwards on the staff record.
5. The working week is not in the setup steps, and defaults to Monday to Friday.
6. A receipt downloads as a file; there is no print button that opens the printer.
7. Parents need an email address, are invited one at a time, and get no alerts for anything before their invitation.
8. Refusal messages from the server are English only.
9. A teacher limited to their own classes finds the register's class picker empty and must use My registers.

**Item 2 is your decision:** I will propose a separate PR adding a language switch for parents, before the guides (recommended). The alternative is to ship the Urdu parent guide with a note.

## Alternatives considered (why not)

- **Most steps over the API** (the earlier plan). Faster, but proves less of what a school does and gives no pictures.
- **A test-only endpoint that returns invite tokens, or a token written to the database.** The first is a sign-in bypass in the product; both skip the email, which was blocker B6.
- **`EMAIL_BACKEND` set only in the e2e-live job.** Local stacks would still contradict `infra/README.md`.
- **A second full journey in Urdu.** Doubles the time and needs every locator twice. Reloading the page in Urdu instead would close open dialogs.
- **A separate screenshot script.** It would drift from the tested journey.
- **Several smaller tests.** Each depends on the one before, so they could not run independently.
- **Committing pictures, or writing guides straight into the artifact.** The first bloats the repo; the second leaves the text outside the PRs that change screens.

PR A needs no ADR: it follows ADR-0026 (live lane) and ADR-0033 (invitations). PR B adds one (Task 7).

## Risks

| Risk | Handling |
| --- | --- |
| Signing in on `<slug>.app.localhost:3000` is unproven, though Chromium already opens it in the PR lane | Push after step 2 and run the lane before writing the rest |
| The journey adds several minutes to a 30-minute job that now takes 6 to 9 | Measure on the first full run; tell the user before changing the limit |
| Another spec uses the operator's code in the same 30 s | Wait for the next code and retry once |
| The new workflow input is not on `main` yet | GitHub reads inputs from the chosen branch; if it refuses, capture waits for PR A to merge |
| Urdu text quality | Marked draft until a fluent speaker checks it |

## Review focus

1. A second, newer invitation email: the newest link is used (`invitationLink`).
2. A run near midnight UTC or at month end: the register date and portal month still match (step 16).
3. A parent scope check that passes because nothing else exists: Hamza's rows are first read with the owner's token (step 17).
4. A refusal that passes because the key is missing: the exam officer holds the approve right (step 12).
5. A renamed button: `guides:check` fails (Task 8).

## Verification

PR A: a green `e2e-live` run on the branch, the three deliberate breakages each failing at their own step, and green PR checks. PR B: `guides:check` green in CI, every page and PDF opened and looked at, the artifact private.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-28
- **Verdict:** REVISE — right approach; fix the `shot:` syntax, the empty-picker assertion, context baseURL and token freshness, date handling, and PR B's CI, lockfile, status-doc and ADR gaps.
- **Findings addressed:** all 14, in the tasks above. The review was read from code; nothing was run.
- **Unresolved:** three for the user: the local email change (choice 1), the parent language switch ("Already found", item 2), and the `AGENTS.md` rule with the `guides:check` step (choice 13).

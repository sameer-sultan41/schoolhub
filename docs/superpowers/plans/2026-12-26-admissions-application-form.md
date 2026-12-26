# Staff can enter and correct an admission application

**Work tier:** 2

**Goal:** Admission staff can enter an application at the front desk, and correct or complete one until a decision is pending. Finding M22 of the Phase 2 exit audit (#277).

## What is wrong today (origin/main `e9c44fad3`)

- `POST /applications` and `PATCH /applications/{id}` work, and the dashboard service has `createApplication` and `updateApplication`, but no screen calls them.
- `applications-toolbar.tsx` says applications start from a lead. The module doc's summary says they can also be "entered at the front desk".
- `:convert` creates a draft without the campaign's own questions. `:submit` then refuses it when one is required, and nothing on the application page can answer it. So a converted lead can get stuck, and a wrong phone number or date of birth can never be corrected.

## Design

1. **Two dialogs over shared fields** (`features/admissions/applications/`), on `FormDialogLayout` and `useFormDialogSubmit`:
   - `application-create-dialog.tsx`, from "New application" on the list, for `admissions.application.create` (admission staff by default; reception does not hold it). Campaigns are the open ones whose dates include the school's today (`useSchoolToday`). The campus is asked for only when the campaign has none. After saving, the draft opens.
   - `application-edit-dialog.tsx`, from "Edit" on the page, for `admissions.application.update`. The campaign cannot change.
   - `application-applicant-fields.tsx` and `application-answer-fields.tsx` are shared.
2. **When Edit shows** comes from the server: `applications/actions.py` adds `edit` for `services.EDITABLE_STATUSES`.
3. **Classes:** the campaign's targets, or every active class when it targets none.
4. **The campaign's questions**, one input per `form_schema` field by type. Yes/no is a select with a blank choice, so "not answered" differs from "no". Blank answers are left out.
   - A draft may leave required answers blank; they are marked.
   - An edit checks the answers only when one changed. The API does the same, so a phone number can be corrected on a submitted application with an unanswered question.
5. **Edit sends only what differs from the record.** The comparison is with the values the form was filled with, not `dirtyFields`, because the schema needs the same answer. `form_data` goes whole, because the API replaces it. A cleared email or gender goes as `""`.
6. **A saved class, campus or answer no longer offered** stays listed and marked. An unchanged class or campus is not sent. An unchanged answer is sent with the others when one changes, so the form then asks for a listed option instead of dropping it silently.
7. **The campaign read:** while it is pending, Edit is held. When it failed, the fixed fields can be edited and `form_data` is never sent.
8. **A record changed while the form is open:** the certificates module's `useChangedElsewhere` and its notice move to `hooks/` and `components/` and are used here too. An edited answer is laid over the latest saved answers, so a colleague's other answers are kept.
9. **The page keeps showing the application when a later read fails**, so an open form is not lost.
10. **Errors:** `form_data.<key>` shows under its input; anything without an input shows as the form's message.
11. **Also:** yes/no answers on the Overview tab are translated.

## Alternatives considered (why not)

- **A full page for the form.** The campaign, enquiry and lead forms are dialogs; a page would be the only one, and the application page already exists for everything after saving.
- **Edit only the missing answers.** A wrong phone number or date of birth would stay wrong, and the applicant's emails would keep going to the wrong address.
- **Work out "can edit" in the dashboard.** A copy of the status list drifts; the page already reads `allowed_actions`.
- **Ask the campaign's questions in the convert dialog.** Fixes only the lead path, and the parent may not be there to answer.

## Out of scope

- Entering an application outside the campaign's dates. The API already allows it for `admissions.campaign.update`, without a reason; offering it needs a reason field in the API.
- The audit entry's `before` is read outside the row lock, and holds personal data in full. Written in `deferred-work.md`.
- The application fee and the public apply form.

## Tests

| Lane | Proves |
| ---- | ------ |
| Backend | `allowed_actions` lists `edit` in exactly the statuses where PATCH succeeds, for every status |
| Jest, helpers | Blank and unknown answers are dropped; number and yes/no answers keep their type; the edit body holds only changed fields |
| Jest, dialog | Each question type renders; required answers block after submission and not on a draft; changing the campaign clears the answers; a `form_data.<key>` refusal shows under its input; a double click sends one request |
| Jest, page | New application and Edit appear only with their key, and Edit only when the server lists it |
| E2E mocked | Staff enter an application with one question of their own, correct the phone number, then submit it |

## Steps

- [x] Backend: `edit` in `allowed_actions`, tests.
- [x] Dashboard: schema, helpers, answer fields, dialog, two buttons, both languages, Jest.
- [x] E2E mock and journey, docs.
- [ ] `change-reviewer`, then the PR.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-26
- **Verdict:** REVISE — right approach and proven premises; fix the post-submission required rule, the empty target-class case, whole-`form_data` overwrites and the campaign-read states before approval.
- **Findings addressed:** answers checked only when one changed (design 4); a campaign with no target class admits every class (3); a record changed meanwhile (8); the campaign read's states (7); choices no longer offered (6); the late-create text (1, out of scope); yes/no with a blank (4); cleared fields (5); the audit order, deferred in writing; the browser mock, its keys and page object; the exact-list backend test; `edit` in `ApplicationAction`; the shared `isSchoolWide`; translated yes/no (11); the tracking-link hint after an email change; the documentation and Urdu note.
- **Unresolved:** choosing a campaign outside its dates, and the audit entry's order and personal data. Both are in `docs/deferred-work.md`.

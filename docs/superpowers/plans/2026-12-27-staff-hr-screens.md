# HR screens: designations, staff documents, qualifications

**Work tier:** 2

**Goal:** close audit finding M24. HR can keep the designation list, and staff documents and qualifications, in the dashboard. The API exists; no screen uses it.

**Spec:** [`staff-management.md`](../../03-modules/staff-management.md) §4 to §6, §11 and §16.

## What gets built

Two pull requests, each from `main`: **A** designations (rows 1 to 5), then **B** staff records (rows 6 to 10).

| # | What | Where | Why |
| --- | --- | --- | --- |
| 1 | `is_active` filter on `GET /designations` | `staff_management/designations/filters.py`, `viewset.py` | The list filters by status, as every School list does |
| 2 | A designation can be deactivated while people hold it; deleting it stays blocked | `designations/services.py`, `serializers.py` | §6 blocks only deletion. Today a title held by someone who left can never be retired |
| 3 | Editing a staff member checks the department and designation only when they change | `staff/serializers.py` | Otherwise a person holding an inactive one cannot be edited at all (L18, L92) |
| 4 | **Designations** screen at `/school/designations`: list, add, edit, deactivate, remove | `features/school/designations/`, `services/modules/designations/`, `school-sections.ts`, `paths.ts` | Managed by `school_admin` and `hr_staff`, next to Departments |
| 5 | The staff form offers active designations, plus the inactive one the person already holds | `staff-form-dialog.tsx`, `useDesignations({ isActive })` | The API refuses a move to an inactive one (§11) |
| 6 | Verifying a qualification needs a certificate that opens (`servable_file`): 422 on `document_file_id`. Rejecting does not | `staff_qualifications/services.py`, a hook in `_verify_record` | §11 requires it and nothing enforces it |
| 7 | A qualification edit that changes a stored value returns a decided record to `pending`; one that changes nothing leaves it | a locked `update_qualification` service, `viewset.py` | Otherwise a verified record can be changed and stay verified, and a rejected one can never be corrected: there is no delete |
| 8 | `:verify` on a qualification sends the `updated_at` the user saw; 409 when it changed | `staff_qualifications/serializers.py`, `services.py` | [ADR-0051](../../decisions/0051-stale-action-version-conflict.md): with row 7 a record can change and still be `pending` |
| 9 | **Documents** tab on the staff sheet: list, upload, download, verify, reject, delete | `features/staff/records/`, `services/modules/staff-records/` | §5.6 |
| 10 | **Qualifications** tab: list, add with an optional certificate, edit, download, verify, reject | same | §5.5 |

## Decisions

- **Designations live under School, not HR.** They are school structure, like departments. The section is gated on the `staff.designation` write keys. Seeded `hr_staff` sees the School menu through its `school.*.view` keys, with this one entry; a custom role holding only `staff.designation.*` gets no menu entry, though the address works. The screen is called "Designations", the word the staff form, the leave policies and the HR reports already show.
- **Its query keys sit under the `staff` module,** which every designation picker already reads. A designation write also refreshes `dashboard` and `hr-reports`, which show the name (L264). The School list and remove dialog are tied to `school-organization`, so the table calls `usePagedList` itself and `RemoveRecordDialog` takes the refresh as a prop.
- **The shared designation list stays complete.** The leave-policy editor and the HR report filter need inactive titles. `isActive` is an option that is part of the query key, as `useCampuses` does it.
- **Row 7 is one locked service:** lock the row through the caller's scoped queryset, take the audit `before` from it, apply the changes, and set the status, verifier and time together (L163, L203). It gets a short ADR.
- **Who sees the tabs.** A viewer with the `.view` key sees them on their own record (`user_id` equals their account), and on a colleague's only with a manager key: `.manage`, `.verify` or `.delete` for documents, `.update` or `.verify` for qualifications. The server decides; a 404 inside the tab reads "not available to you", and a refused action shows inline.
- **Verify is disabled with the reason shown** when a qualification has no certificate. The add form says one is needed for verification and that HR can attach it later.
- **Record writes also refresh `staff-history`,** the tab beside them.
- **One new `RecordCard` in `components/`,** with no staff wording, serves both tabs. Students and admissions have older lists of the same kind; moving them is deferred.
- **The tabs belong to the staff feature,** so `StaffDetailTabs` takes them as a prop, before the tabs other modules provide.

## Alternatives considered (why not)

- **A separate `/staff/[id]` page.** The staff record is a sheet with tabs today; a second place to read it would split the feature.
- **A Staff menu group holding Designations.** It turns a one-click entry into a group for every role, for a screen two roles use.
- **Moving the students' and admissions' document lists onto the new card.** Worth doing, but it changes two more modules and their tests; it goes in `deferred-work.md`.
- **Keeping deactivation blocked while people hold the title,** or ignoring only those who left. Both contradict §6, and a school could not stop offering a title without first moving everyone.
- **Blocking edits once verified,** instead of going back to pending. A wrong year on a verified record could then never be fixed.

## Left out, recorded in `deferred-work.md`

- Someone can verify their own document or qualification (already recorded). A school with one HR person could not verify that person's documents otherwise, so it needs the owner's decision.
- A school's own extra document types (`staff_document_types`) are accepted by the API but not exposed to the client; the picker offers the six built-in types.
- Expiry reminders and the "verified or rejected" notice (§12).
- A designations step on the setup checklist, now possible because the screen exists.

## Tests

- **Backend A:** the filter, and it stays inside the tenant; deactivating a held title is 200 (this replaces `test_deactivating_a_designation_assigned_to_staff_is_rejected`, which asserted the opposite of §6); deleting it is still 422; an unrelated edit and a re-send of the same inactive designation or department are 200; moving to another inactive one is 422.
- **Backend B:** verify with no certificate, or one that no longer opens, is 422 and leaves it pending; reject without one is 200; a stale `updated_at` is 409; an edit that changes a value resets a verified and a rejected record; the same body changes nothing; a view handed a stale row still audits and resets from the locked one. `test_verify_a_qualification` and `test_verifying_a_qualification_twice_is_a_conflict` get a certificate and `updated_at`.
- **Jest:** designations (list, add, edit with cleared optional fields sent as `null`, refusal on remove inline, no actions without the keys, the module-off message, refreshes); School sections, with an `hr_staff` case; the staff form's inactive title; tabs (own record, colleague with and without a manager key); documents and qualifications (empty, load error and retry, 404, a failed save keeps the uploaded file, each action behind its key, verify disabled without a certificate).
- **E2E mocked:** add a designation and see it in the staff form; upload and verify a staff document. No live case: these are service rules the backend tests prove.

## Steps

- [ ] A1. Backend rows 1 to 3 with tests; regenerate the contract.
- [ ] A2. Designations screen, staff form, tests, `en` and `ur` text, docs.
- [ ] A3. `change-reviewer`, PR, CI.
- [ ] B1. Backend rows 6 to 8 with tests and the ADR; regenerate the contract.
- [ ] B2. Both tabs, tests, text, docs.
- [ ] B3. `change-reviewer`, PR, CI.

## Risks

| Risk | Handling |
| --- | --- |
| Existing data verified with no certificate | Untouched: the rule applies to new decisions only |
| #292 and #301 also change `staff_management` or staff files | Both are other sessions' work; check with `git merge-tree` before pushing |
| The staff sheet gains up to two tabs beside History and Certificates | The tab list must scroll on a phone; check its overflow |

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-27
- **Verdict:** REVISE — right approach and correct permission rules; fix designation deactivation, the locking and no-op handling of "back to pending", and the certificate check before building.
- **Findings addressed:** all 16. Deactivation follows §6 and staff edits check only what changes; the qualification edit is one locked service that resets only on a real change; the certificate must open; refreshes, helpers, tests, the ADR and the deferred list are as recommended; the live case is dropped.
- **Unresolved:** none. The two open questions are answered by §6 (deactivation is allowed while held) and ADR-0051 (`:verify` sends the version seen).

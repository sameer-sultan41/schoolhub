# Report cards that families can download and keep

**Work tier:** 2. It changes a table's unique index and adds a portal action.

**Goal:** A guardian or student downloads their published report card from the portal, and keeps it
while the school prepares a corrected one. Closes findings M25 and M26 of the
Phase 2 exit audit (PR #277).

**Spec:** [`docs/03-modules/examinations.md`](../../03-modules/examinations.md) §5.7 and §6
("regeneration versioning"), [`docs/03-modules/parent-portal.md`](../../03-modules/parent-portal.md) §5.4.

## Problem

| Finding | Cause |
| ------- | ----- |
| M26: regenerating a published card takes it away from the family | `services.upsert_report_card` reuses the one row: it bumps `version`, clears `file` and sets `draft`. `visible_report_cards` then hides it until someone publishes again. If the render fails, the old PDF is lost to everyone |
| M25: no download in the portal | The API is built and portal-readable (`:download`, ADR-0021). The Results page never got the button |
| M25: families are sent staff names | `ResultSerializer` returns `processed_by`, `approved_by` and both names to every caller |

## Design

**1. A new version is a new row.** A student has at most one published card and one unpublished card
per exam. Regenerating a published card creates the next version as a draft and does not touch the
published row. Publishing the new version soft-deletes the old one in the same transaction, so its
record and file remain.

- Constraints: `report_cards_one_per_exam` (tenant, exam, student; live rows) is replaced by
  `report_cards_one_published_per_exam` (live and published) and
  `report_cards_one_unpublished_per_exam` (live and not published). Migration
  `0013_report_card_versions`. No data change: every existing row satisfies both. The term index
  stays as it is, because nothing generates term cards yet.
- `prepare_report_cards(*, exam, results, summaries, actor_id) -> list[ReportCard]` replaces the
  per-student `upsert_report_card`. It locks the exam (`lock_exam`), reads every live card of the
  exam once, then writes with `bulk_create` and `bulk_update`. An unpublished card is reset in
  place, as today. Otherwise a draft is created with `version = published.version + 1` and the
  published card's two remarks, or version 1.
- `publish_report_cards(*, exam, actor_id) -> dict`: takes the same exam lock first, then soft-deletes
  the published cards it replaces and publishes the ready ones. The answer's shape does not change.
- The render job saves its file with a conditional `UPDATE` that skips a published card, and retires
  the file when nothing was updated (`render_admit_cards_task`'s pattern). A job that renders nothing
  is marked failed.
- `ReportCardViewSet.perform_update` re-reads the card under a row lock through the scoped queryset
  before its 409 check, so a remark cannot overwrite a publish.
- `visible_report_cards`, the download action and the remarks rule (409 on a published card) do not
  change. Remarks can be edited on the new draft while the family still has the old card.
- Staff see both rows in the Report cards tab, told apart by the version and status columns.

**2. Results without staff identities for families.** For a restricted principal
(`is_restricted_principal`), `ResultSerializer` answers `null` for `processed_by`,
`processed_by_name`, `approved_by` and `approved_by_name`, and does not look the names up. All four
are nullable in the contract already, so the contract does not change.

**3. The portal's download.** `ReportCardPageQuery.examId` becomes optional and gains `studentId`
(the API filter exists). `PortalResults` reads the child's cards with `fetchAllPages` and shows a
`PortalDownloadButton`, "Download report card for {exam}", on the result whose `exam_id` matches.

- No card, or a card without a file: no button.
- The cards fail to load: the results still show, with one line and a "Try again" button.
- The download fails: the button's own message, and the list is read again, because a new version
  may have replaced the card.
- The request is made only when the viewer holds `exams.report-card.view`.

## Alternatives considered (why not)

| Alternative | Why not |
| ----------- | ------- |
| Add `published_file` and `published_version` columns to the one row | Remarks, attendance and version would each need a published copy too, or the family would read the draft's. Every reader would have to know which half to use |
| A separate `report_card_versions` table | A second tenant table with its own RLS policy and endpoints, for what two partial indexes express |
| Regenerate into the same row and keep the old file until the render finishes | The family would still see unpublished remarks, and publishing would stop being a separate step (§5.6) |
| Leave the staff fields out of the portal's answer instead of `null` | The generated types say the fields are present; `null` is already a valid value for them |
| A separate "Report cards" page in the portal | A card belongs to one result, and the parent is already looking at it |

## Files

| File | Change |
| ---- | ------ |
| `apps/api/apps/examinations/models.py`, `migrations/0013_report_card_versions.py` | The two constraints; docstring |
| `apps/api/apps/examinations/services.py` | `prepare_report_cards`, `publish_report_cards` |
| `apps/api/apps/examinations/tasks.py`, `views.py` | The conditional render write, the locked remarks edit, `for_family` |
| `apps/api/apps/examinations/serializers.py` | Staff fields `null` for families |
| `apps/api/apps/examinations/tests/test_report_cards.py`, `test_report_card_download.py`, `test_results_contract.py` | Tests below |
| `apps/dashboard/src/services/modules/report-cards/` | `studentId` in the query |
| `apps/dashboard/src/features/portal/results/portal-results.tsx`, `use-child-report-cards.ts` | The button |
| `apps/dashboard/messages/{en,ur}.json` | Four texts under `portal.results` |
| `e2e/src/mocks/domains/portal*.ts`, `e2e/tests/dashboard/portal-child-pages.spec.ts`, the portal page object | The mocked download |
| `docs/` | ADR-0070, the audit rows, `examinations.md` §20, `parent-portal.md` §20, `entities/examinations.md`, `deferred-work.md` (the closed entry) |

## Tests

Backend:

- [ ] `test_regenerating_a_published_card_leaves_it_with_the_family`: the published row keeps its id,
      file, version and status, a guardian still lists and downloads it, and the new row is a draft
      at version 2 with the same remarks.
- [ ] `test_regenerating_twice_keeps_one_new_version`: still one draft, still version 2.
- [ ] `test_publishing_the_new_version_replaces_the_old_card`: the guardian sees version 2 only; the
      old row is soft-deleted and still has its file.
      A student whose card was not regenerated keeps it.
- [ ] `test_one_unpublished_and_one_published_card_per_student_per_exam`: the database refuses a
      second of each.
- [ ] `test_a_guardian_is_not_told_which_staff_handled_a_result`, and staff still are.
- [ ] Races: published during a render, during a remarks edit, and while a generation waits; the exam
      lock comes before any card read; the same number of queries for one student as for all.

Dashboard (Jest): the button appears only on the result with a card; it downloads through the signed
link; a failed download says so and reads the list again; a failed card list leaves the results
visible; no request without the key. Mocked E2E: a guardian downloads a report card.

## Risks

| Risk | Answer |
| ---- | ------ |
| Reversing the migration fails while a student has both rows | Stated in the migration. The alternative would delete someone's card |
| A parent has the page open when version 2 is published, so the old id is a 404 | The button says it failed, and the list is read again |
| An API client counts cards per exam | Only the staff tab lists them, and it shows version and status |

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-27
- **Verdict:** REVISE — one row per version is right, but the lock must be on the exam, and the render and remarks writes can still un-publish a card.
- **Findings addressed:** the exam lock comes first in both paths; the render write is conditional; the remarks edit is locked and re-read; race tests added; staff names are decided once per request and hidden when the flag is absent, `:withhold` included; the guardian's browser-test permissions and both mocks follow the server; ADR-0070 written; audit rows and module docs updated.
- **Unresolved:** none.

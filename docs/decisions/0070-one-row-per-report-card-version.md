# 0070. Each issue of a report card is its own row

- **Status:** Accepted
- **Date:** 2026-12-27
- **Enforced by:** `report_cards_one_published_per_exam` and `report_cards_one_unpublished_per_exam`
  (`examinations/0013`), and `examinations/tests/test_report_card_versions.py`

## Context

A student had one report-card row per exam. Regenerating a published card raised `version` on that row,
cleared its file and set it back to `draft`, so every family lost the card they had until the school
published again. If the render failed, the old PDF was lost to the school too.

## Decision

1. A student has at most one published and one unpublished live card per exam. Two partial unique indexes
   hold this.
2. Regenerating a published card creates the next `version` as a draft with the same remarks. The published
   row is not written. Regenerating an unpublished card resets it and keeps its version.
3. Publishing soft-deletes the card each new version replaces, in the same transaction. The old row and its
   file stay as the record of what was issued.
4. Generating and publishing both lock the exam before they read a card, as the results chain does.
   The render job and the remarks edit write only to a card that is still unpublished.

## Alternatives considered

- **`published_file` and `published_version` columns on one row.** Remarks and attendance would each need a
  published copy too, and every reader would have to know which to use.
- **A `report_card_versions` table.** A second tenant table, policy and endpoint for what two indexes express.
- **One row, keeping the old file until the new one renders.** The family would read unpublished remarks, and
  publishing would stop being its own step (§5.6).

## Consequences

- Staff see both rows while a new version waits; the version and status columns tell them apart.
- Migration `0013` cannot be reversed while a student has both rows. Publish the new versions first.
- A page opened before a new version is published holds an id that then answers 404. The portal reads the
  list again when a download fails.

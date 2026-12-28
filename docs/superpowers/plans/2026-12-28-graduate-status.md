# A graduate is recorded as graduated

**Work tier:** 2

**Goal:** Graduating a student changes their record, so they stop counting as a current student everywhere and stay reachable where a leaver should be. Closes the graduate finding of the [Phase 2 exit audit](../../07-quality/2026-12-phase-2-exit-audit.md) and "A graduate can be a borrower again" in `deferred-work.md`. This plan was written down after the code, from the brief the code was built to.

## What is wrong today (origin/main `9e21ac0c5`)

- Executing a graduation closes the enrolment and leaves `Student.status` at `active`. Graduates count towards the school's plan limit and the "active" list, and a librarian can make them borrowers again.
- `:revert` of a graduation batch reopens nothing, so a mistaken graduation has no way back.

## Design

1. `record_graduation` sets `graduated`, audited, when a graduation closes the student's last active enrolment. A student still enrolled in another session stays `active`.
2. Two ways back to `active`: `:revert` of the batch, and `:enroll` in a new session. Both check the plan limit. Revert is refused when a graduate has an enrolment created after the graduation, has withdrawn or transferred since, or the source session is closed. A student who stayed `active` only gets the enrolment back, and is not counted again. Each student gets an audit entry with the batch, the session and the previous status. Portal access, library membership and transport are not restored; staff do that.
3. A reversible data migration marks students who already graduated: `active`, latest enrolment `graduated`, no active enrolment. It leaves out a graduation whose executed batch was later reverted: the old revert left that enrolment closed. This reads `academics.StudentPromotion`; depending on `academics` `0003` makes no cycle, checked by loading the migration graph. It binds each school in turn, because of row-level security.
4. `LEFT_STUDENT_STATUSES` moves to `student_management/models.py` and is shared. Every reader of the status was checked; only announcement audiences needed a change.
5. The unrouted copies of the student views and services are deleted.

Reverting the whole batch needs no ADR. `:revert` already existed and already accepted an executed graduation batch; it left the enrolment closed. This completes that action and adds no new rule about who may revert or when a batch may be.

## Limits

- `:enroll` cannot put a graduate back in the year they left: a student has one enrolment row per session. It works for another session only.
- `:revert` is all or nothing. A retained or promoted student's new enrolment blocks it for the whole batch. Undoing one student is in `deferred-work.md`.

## Alternatives considered (why not)

- **Work "graduated" out from enrolments each time.** Every reader would need the same rule, and the library, usage and lists already read the status.
- **Refuse to revert a graduation.** A mistaken graduation could then never be undone in its own year, because `:enroll` cannot reopen that session.
- **A separate "reactivate" action.** `:enroll` already is the step that makes someone a current student.
- **Restore portal, library and transport on revert.** Each has its own rules and notices, and may have changed since.

## Tests

Backend: graduation records and audits, revert and re-enrol and their refusals, a student active through a third session, one who graduated twice, plan limit, library refusal, audiences, and the migration forwards and backwards for two schools, with graduations already reverted. Jest: the sheet's status, the filter, and the refresh after a batch runs or is reverted.

## Steps

- [x] Backend, migration, contract, tests.
- [x] Dashboard and Jest.
- [x] Docs.
- [x] `change-reviewer`, and its findings fixed.
- [ ] The PR.

## Independent review

- **Reviewer:** change-reviewer agent, 2026-12-28 (plan and code together; the plan was written after the code)
- **Verdict:** REVISE — right approach; revert refused a whole batch for a student who had stayed active, the migration marked graduations already reverted, and the limits of both ways back were not stated
- **Findings addressed:** all. Coming back is judged by enrolments created after the graduation; only graduates count towards the limit; the migration leaves out reverted graduations; the 409 descriptions name every conflict; the revert's audit entry names the batch, session and previous status; library and transport lists refresh; project status, ADR-0010, the module skill and `academics.md` corrected
- **Unresolved:** none. Deferred: undoing one student's graduation

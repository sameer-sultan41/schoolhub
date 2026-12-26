# 0064. Year-end steps over unfinished work need an explicit, audited acknowledgement

- **Status:** Accepted
- **Date:** 2026-12-26
- **Enforced by:** `academics/promotions/tests/test_readiness.py` (executing early or with unpublished results is a 422 until acknowledged; an inactive or missing next class is never guessed past), `school_organization/academic_sessions/tests/test_close_readiness.py` (the same for `:close`)

## Context

- Executing a promotion batch closes the students' current enrollments at once. Attendance
  registers and result processing read active enrollments only, so a batch executed before the
  year ended, or before results were published, removed the students from both without a word.
- The proposal took the next *active* class above. With Grade 6 switched off, Grade 5 was proposed
  into Grade 7; with the top class switched off, the class below it was proposed as graduates.
- Closing a session checked only the session's own status, though school-organization.md §7 said it
  was blocked while promotion batches or results were unfinished.

## Decision

1. **Warn and confirm, not block.** `:execute` and `:close` answer 422 with the list in
   `error.meta.unfinished` unless the body carries `acknowledge_unfinished: true`. The audit entry
   records the codes and counts that were acknowledged. This was decided for the product owner
   during the audit fixes; turning it into a hard block means refusing in `assert_acknowledged`.
2. **The list has its own read**, `execute-readiness` and `close-readiness`, behind the action's own
   permission key, since only a person who can take the step needs it. The dashboard shows it in the
   confirm dialog and asks for a tick.
3. **What counts as unfinished.** Executing: the source session has not ended (its last day still
   needs a register), and exams covering the class whose results are unpublished. Closing: batches in
   draft, pending or approved, exams with unpublished results, and students still actively enrolled.
   The end date is not listed on its own when closing: a running session has enrolled students, which
   already warns.
4. **Each module answers for its own data.** `school_organization.session_readiness` holds a registry
   that academics and examinations fill from `AppConfig.ready()`, so school-organization imports
   neither (ADR-0013). A module whose feature flag is off reports nothing.
5. **A proposal never guesses.** The next class is the one exactly one `level` up. If it is inactive or
   missing while a class exists above, the decision is `undecided` with a recorded reason, and submit
   refuses the batch until a person decides each student. `graduated` is proposed only when no class,
   active or not, sits above.

## Alternatives considered

- **A hard block.** An exam that was never held can be neither published nor deleted, so a school
  could never close its year. Schools also promote early on purpose.
- **Sending back the list the user saw (the version rule of ADR-0051).** That rule protects a record
  from being overwritten by someone acting on an old step. Nothing is overwritten here, and what
  mattered is recorded: the audit entry holds what was unfinished at the moment of the action.
- **Closing enrollments only when the new session starts.** Safer for registers, but it needs a
  scheduled job and an "executed, not yet effective" state in every reader of enrollments.
- **Skipping to the next active class with a warning.** A warning on a wrong default is still a
  wrong default for a whole class.

## Consequences

- A school that retired its top class must decide each student of the class below it, with a reason.
  A bulk choice is in `deferred-work.md`. The same goes for a school with gaps in its level numbers.
- A batch created before this keeps the proposal it recorded. If that proposal skipped a class, revert
  the batch and create it again.
- `close-readiness` counts are school-wide even for a campus-scoped holder of the key, because closing
  ends the year for every campus.
- An exam or batch created between the check and the write is not seen. The check is a warning, so
  this race is accepted.
- The acknowledgement is left out of the idempotency fingerprint: retrying a queued execution returns
  the same job whatever the flag says.

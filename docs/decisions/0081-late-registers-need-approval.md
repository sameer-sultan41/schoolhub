# 0081. A locked day's register is saved only once a second person approves it

- **Status:** Accepted
- **Date:** 2027-01-02
- **Enforced by:** `attendance/tests/test_late_registers.py`, `test_late_register_races.py`,
  `test_marking.py` (`test_a_register_past_the_window_is_refused`), `late_registers_one_pending`,
  `late_registers_second_person`

## Context

The lock window protected saved records and nothing else. A teacher could open last month's empty
register and fill it in alone, with no reason and no second person, while changing one saved mark from
yesterday took an approved correction. The Phase 2 audit listed this as M17.

## Decision

1. Past the lock window, `:bulk-mark` refuses the whole day (409).
2. The sender fills in the register as usual, gives a reason and posts it to `/late-registers`: one
   request for the class. Nothing is saved to `student_attendance`.
3. Someone else decides it, with `attendance.correction.approve`. Approving runs every marking check
   again and saves the marks as the sender's. If one check fails, nothing is saved and the request stays
   pending, to be rejected.
4. Sending takes `attendance.correction.create` and being allowed to mark the register. The school admin
   gains both.
5. A register has at most one pending request. Its sender can withdraw it, because a waiting request
   makes the register read-only.
6. A request names only students with no record that day. A saved record still takes a correction.
7. A caller reads their own requests and those their approve key reaches. The create key alone would show
   whole class registers to HR, who hold it for staff corrections.
8. No guardian is alerted about an old day. The historical import and approved leave still write past
   days directly.

## Alternatives considered

- **A correction that points at no record.** A correction holds one student's before and after values, so
  one class would need forty requests and forty decisions.
- **Saving the marks at once, flagged as unapproved.** Every report, portal page and exam rule that reads
  attendance would have to leave them out. One that forgot would show marks nobody agreed to.
- **Refusing late marking.** A teacher who was ill yesterday would leave a permanent hole.
- **A new pair of permission keys.** A school would grant two keys for one job, to the same people.

## Consequences

- With the default window, a register forgotten last night needs approval this morning. A school can set
  the window to as many as seven days.
- A school needs two people for this: one leader alone cannot approve their own request.
- A request nobody decides leaves the day unmarked. Nobody is told that one is waiting, as with
  corrections today.
- `staff_attendance` still takes a first record for any past day from one person (`deferred-work.md`).

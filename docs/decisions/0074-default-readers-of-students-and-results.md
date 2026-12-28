# 0074. Student records and exam results are read by default only by roles whose work needs them

- **Status:** Accepted
- **Date:** 2026-12-28
- **Enforced by:** `core/rbac/tests/test_student_and_result_viewers.py` (the exact roles of both keys, and the migration), `student_management/tests/test_record_scope.py` (`DefaultRoleReachTests`), `examinations/tests/test_report_catalog.py` (`ExamCatalogAccessTests`)

## Context

`students.student.view` and `exams.result.view` were default grants of every staff role. A role is
given with a record scope ([ADR-0061](0061-staff-role-assignment.md)), but the usual one for a
non-teaching role is the whole school. So a driver's or store keeper's login could open every
child's record: birth date, religion, blood group, home address and emergency contacts (medical notes
were already withheld). Any office login could read exam results before they were published.

## Decision

1. `students.student.view` is not a default of `transport_staff` or `store_keeper`. A driver keeps the
   route manifest, which holds the riders' names and phone numbers and has its own key.
2. `exams.result.view` is a default of `school_owner`, `school_admin`, `principal`, `vice_principal`,
   `teacher`, `class_teacher` and `exam_staff`. `student` and `guardian` keep it for their own
   published results.
3. The role sync only adds grants ([ADR-0036](0036-platform-scope-and-cross-tenant-access.md)), so a
   migration removes the old ones from the shared default roles. It leaves a school's own roles alone:
   what they hold is the school's choice. A school that wants wider access gives it in its own role.

## Alternatives considered

- **Let the sync remove grants the registry no longer lists.** Every release could then silently
  delete a grant that was added by hand. A migration names what it removes.
- **Rely on the `assigned` scope.** No scope is defined for a driver's riders, and whoever gives the
  role can still choose the whole school.
- **Keep the key and hide sensitive fields.** Every endpoint that reads a student would need the same
  rule, and a missed one leaks. The names alone are more than these roles need.

## Consequences

- The dashboard's home page leaves the student count out for a viewer without the key.
- Reversing the migration does not give the grants back.
- Running `migrate` from a checkout older than this change adds the grants back, and newer code does
  not remove them, because the migration is already recorded. To repair such a database, run
  `migrate rbac 0007` and then `migrate` from current code.
- A new default role gets neither key unless it is added to the lists and to the test.

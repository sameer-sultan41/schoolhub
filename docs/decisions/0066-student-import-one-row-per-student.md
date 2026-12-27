# 0066. A student import is one row per student, checked before it is saved

- **Status:** Accepted
- **Date:** 2026-12-26
- **Enforced by:** `apps/api/apps/student_management/student_imports/tests/`: `test_guardian_matching.py` (decision 2), `test_plan.py` (decisions 3 and 4), `test_save.py` (decisions 4 to 7), `test_concurrency.py` (decision 5), `test_endpoints.py` (decision 6)

## Context

The import created students only. A student needs a guardian, an emergency contact, a class and a
section before they appear on a register or an invoice, so a school moving 500 students still
opened each one by hand.

A clerk starts from an Excel register with one line per student. Brothers and sisters repeat their
parents' details. Many cells are misspelled, and national IDs are often missing. The file holds
children's and parents' personal data.

## Decision

1. **One sheet, one row per student.** The row holds the student, one or two guardians, an optional
   emergency contact, and the class and section. Class, section and one guardian are required.
2. **Two guardians are one person only by fixed rules.** The same national ID and name is one
   person. If either side has no ID, the same name and phone is one person, and the report says so. A
   shared phone alone never matches. Conflicting details refuse the row. A matched guardian is
   linked, never edited.
3. **A student already at the school is skipped.** They are recognised by admission number, name and
   birth date, or by name and birth date when the row has no number. The comparison ignores case,
   spacing, and Arabic or Urdu forms of a letter.
4. **The file is planned first, and the plan writes nothing.** A check reports the plan. A save
   plans the file again and then saves each good row in its own transaction, through the services the
   forms use.
5. **A row being saved checks again whatever may have changed.** It locks the school's row first, so
   the rows of two imports run one after the other. It then checks the session, the importer's
   access, the student, the guardians and the section.
6. **The uploaded file is never stored where it can be downloaded.** It stays in the job until the
   job starts, and is then removed. Reports, logs and errors name rows and columns, not cell text.
7. **`students.student.import` allows the whole import**, within its campus scope. The importer does
   not also need the keys for guardians and enrolments. No portal invitation is sent.

The guardian rules apply to imports. The guardian form and the admissions handoff still create a new
guardian without looking for the same person.

## Alternatives considered

| Decision | Rejected | Why |
| --- | --- | --- |
| 1 | Linked sheets for students, guardians and enrolments | The clerk would split the register and invent an ID that links the sheets. A broken link leaves a child without a parent. |
| 2 | Match guardians by phone | A mother and father who share a phone would become one person. |
| 4 | Run the real import and roll it back as the check | One transaction for 2,000 rows holds the plan-limit, numbering and section locks for its whole length. |
| 4 | Save all rows or none | One bad date would block every other student. |
| 4 | Write rows with `bulk_create` | It skips the services' rules and the audit entries. |
| 6 | Keep the checked file on the server for the save | Children's data would stay longer, and would need a private file kind and a clean-up. |
| 7 | Require the guardian and enrolment keys too | `it_admin` has the import by role and does not hold them. |

## Consequences

- A parent spelled two ways in the file becomes two guardians. The check notes a shared phone with a
  different name before anything is saved.
- Two students with the same name and birth date need an admission number and a reason.
- Imports of one school do not run at the same time as each other, row by row.
- Guardians are invited to the portal one at a time after an import.

# Complete Student Import: Implementation Plan

> **For agentic workers:**
> - REQUIRED SUB-SKILL: superpowers:subagent-driven-development (or superpowers:executing-plans). Steps use `- [ ]`.
> - Per PR: one `change-reviewer` pass with this plan, then one fix pass.
> - **Never run tests, lint, typecheck or `manage.py test` locally** (ADR-0007). "Read CI" means push, then `gh pr checks <n> --watch` / `gh run view <id> --log-failed`. Commit and push only after the user's go-ahead.
> - Generators are not checks: `apps/api/scripts/generate-openapi.sh`, then `pnpm --filter @schoolhub/api-client generate`.
> - Every subagent brief carries `docs/07-quality/agent-lessons.md` §2 and: stage only your own files by path; never touch `.env*`; no AI attribution (the repo's hook rejects it); never `--no-verify`.
> - Skills: `schoolhub-backend-module`, `schoolhub-testing`, `django-celery` (API); `schoolhub-api-services`, `schoolhub-dashboard-screen` (dashboard); `qa-readiness` before writing tests and before QA handoff.

**Work tier:** 2

## Context

Blocker B5 of the Phase 2 audit. The import creates only the student. Enrolment needs a guardian and an emergency contact, and is done one student at a time. After importing 500 students, staff must open each one before the student is on a register or an invoice.

**Goal:** A clerk uploads one file, checks it, and imports it. Every accepted row becomes a student with guardian, emergency contact, class and section, ready for registers and invoices.

**Architecture:** One row per student. A read-only *planning* step turns the file into row plans and row problems. The check-only run stops there. The save run plans again, then saves each good row in its own transaction through the existing services. New code lives in `apps/student_management/student_imports/`. **No new table, permission key or migration.**

```
file -> parse_rows -> plan_file --(check)--> report
                          \-----(save)---> save_row per row -> existing services + audit -> report
```

**Tech stack:** Django 6.1, DRF, Celery, openpyxl, Next.js 16, Playwright.

**Spec:** `docs/03-modules/student-management.md` §8, §9, §11; `docs/05-database/entities/people.md`; audit B5, §3, §10.

**Workspace:** worktree `../schoolhub-student-import` from latest `origin/main`.

| PR | Branch | Base | Delivers |
| -- | ------ | ---- | -------- |
| A | `feat/student-import-numbers` | main | Typed admission numbers, a named sheet in the parser, clearing the uploaded file |
| B | `feat/student-import-check` | A | Columns, planning, guardian matching, check-only run, template |
| C | `feat/student-import-save` | B | Saving rows, replaces the old importer |
| D | `feat/student-import-dashboard` | C | Check, review and import screen, template and error-list downloads |
| E | `feat/student-import-live` | D | Live test: import, register, invoice run |

B leaves the old save path working, so each PR is safe to merge alone. C updates the dashboard's column list, so the old dialog works with the new file until D.

## Decisions

Rows marked **(you decide)** are product choices I made for you.

**File**

| # | Decision | Why |
| - | -------- | --- |
| 1 | **(you decide)** One sheet, one row per student, with guardian and contact columns. | It is the shape of the register a clerk already has. See the comparison below. |
| 2 | **(you decide)** Class, section and one guardian are required on every row. The old student-only file is refused with the missing column names. | A row without them recreates B5. |
| 3 | **(you decide)** The emergency contact is optional. Blank means the first guardian. | The admissions handoff does the same (`enroll.py:282`). |
| 4 | **(you decide)** A second guardian is optional. The first is primary and fee-responsible. | Registers often list both parents. |
| 5 | **(you decide)** Dates are Excel date cells or `YYYY-MM-DD`. The upload form can switch text dates to `DD/MM/YYYY`. | A CSV saved in Pakistan has `DD/MM/YYYY`. Guessing would silently swap day and month. |
| 6 | **(you decide)** First and last names are both required, as on the form. Gender also accepts `M` and `F`. | The columns are NOT NULL. Splitting one "Name" column would guess wrong. |
| 7 | **(you decide)** At most 5,000 rows a file. The 5 MB cap stays. | Well above 2,000, and it bounds the job. |

**Guardians**

| # | Decision | Why |
| - | -------- | --- |
| 8 | Two people are the same only by the matching table below. A shared phone alone never matches. | Families share phones. |
| 9 | **(you decide)** A matched guardian is linked, never edited. The report says when the file's phone or ID differs from the saved one. | An import must not overwrite corrected contact details. |
| 10 | A campus-scoped importer matches only guardians they can reach. Others are treated as unknown, with no hint. | Linking an unseen guardian would give the importer access to them. |

**Class, section, session**

| # | Decision | Why |
| - | -------- | --- |
| 11 | **(you decide)** `class` takes the class code or name, `section` its name, ignoring case and spacing. The section must be in the row's campus. A text that names two classes is refused. | `Class.code` can be empty, and `Section` has no code. |
| 12 | **(you decide)** One session per file, chosen on the form, defaulting to the current one, or to the only open one (amended while building: the setup wizard imports students before the first session is activated). It must be planned or active. | A clerk imports one year at a time. |
| 13 | **(you decide)** Enrolment date is the admission date, or the session's first day if that is later. An admission date after the session ends is an error. | Existing students joined in earlier years, and `enroll_student` needs a date inside the session. |
| 14 | **(you decide)** An unknown section or a full one is an error on its row, and that student is not created. The import never creates sections or overrides capacity. | Overrides need a reason per student. The clerk raises the capacity and imports again. |

**Admission numbers and repeats**

| # | Decision | Why |
| - | -------- | --- |
| 15 | `admission_number` is optional. Blank means automatic numbering. | New schools have none, existing schools do. |
| 16 | A typed number that fits the school's pattern moves the counter past it when its row is saved. An automatic number is never one typed elsewhere in the file. If a number is still taken (the pattern changed), numbering jumps past the highest one in use. | Today a typed `2026-0001` would make every later "New student" fail with a 409, because the counter rolls back with it. Filling gaps could reissue a leaver's number. |
| 17 | Same number, name and birth date: skipped. Same number, different student: error. No number, same name and birth date: skipped. A deleted student's number may be typed again; a roll number held by an ended enrolment is still taken. A match at a campus the importer cannot reach gives one fixed message, with no class status. | Importing the same file twice adds nobody. |
| 18 | **(you decide)** A different number with the same name and birth date is refused unless the row fills `same_name_reason`. That column needs an admission number. | Birth dates of 1 January are common, so real pairs exist. Without a number a repeat import would add the student twice. |
| 19 | **(you decide)** Existing students are never changed. A skipped one with no class is named as such in the report. | Changing records is not importing. |

**Running it**

| # | Decision | Why |
| - | -------- | --- |
| 20 | The screen always checks first. `POST /student-imports` takes `mode`: `check` or `save` (default, so the current dialog keeps working). Saving plans the file again. | The server needs no stored file between the two steps, and school data may change in between. |
| 21 | Each row is one transaction. Good rows are kept when others fail. | Module doc §8: "re-imports failed rows only". |
| 22 | The student limit counts only rows that are not already students, before any job exists, for both modes. | Today a second upload of 1,800 students is refused although it would add nobody. |
| 23 | **(you decide)** `students.student.import` alone allows the whole import, limited to its campus scope. Recorded in the ADR. | §2 and §4 give bulk import to `it_admin`, who lacks the guardian and enrolment keys. The old importer ignored campus scope, and this fixes it. |
| 24 | **(you decide)** No portal invitations. | A wrong email would open a child's record to a stranger. Inviting stays the existing per-person action after review. **Bulk invite does not exist**: I recommend it as the next PR, after #279 and #280, and record it in `deferred-work.md`. |
| 25 | The file is held only in the job's payload and removed in the same transaction that claims the job. No API returns the payload, and the Django admin stops showing it. A daily sweep fails and clears import jobs still unfinished after 24 hours. | Stricter than a stored file: there is nothing to download, and a lost job does not keep children's data. |
| 26 | Reports name the row and column, never the cell's value. | The user's privacy rule. A shifted column would otherwise print a child's name as a "class". |
| 27 | The report stores at most 500 problems, 500 notes and 500 skipped rows, with true totals, and says when it is cut. | Every progress poll returns the whole result. |
| 28 | One audit entry per created record, with the same content the API writes. | Services do not audit, the views do (`views.py:256`), so the import must. |

**Matching a guardian.** Names compare ignoring case, spacing and the Arabic/Urdu forms of ی and ک. Phones compare by their last 9 digits, so `0300 1234567` and `+92 300 1234567` agree. National IDs compare on letters and digits only, so `35202-1234567-1` and `3520212345671` agree. An ID or admission number that Excel turned into `3.52E+12` is refused, because two people could then share it. The same rules apply to people from earlier rows and to people already saved.

| National ID | Phone and name | Result |
| ----------- | -------------- | ------ |
| Same | Name same | Same person: link |
| Same | Name differs | Error: one ID, two names |
| Both given, differ | Both same | Error: same name and phone, two IDs |
| Missing on either side | Both same, one match | Same person: link, with a note |
| Missing on either side | Both same, several matches | Error: add the national ID |
| Missing or different | Same phone, other name | New person, with a note to check the spelling |
| Anything else | | New person |

One person entered as both guardians of a child is an error on the `guardian2_` columns. The "one new guardian" guarantee covers imports; the guardian form and admissions do not check for repeats today, and the ADR says so.

**Matching a student.** One name key (the same folding as above) plus the birth date, used by planning, the limit count and the save. It is wider than the service's own rule (`iexact`), so the import can only skip more than the service, never create what the service refuses.

## Alternatives considered (why not)

**One row per student, or linked sheets**

| | One row per student | Students, guardians and enrolments on linked sheets |
| - | - | - |
| Clerk's work | Rename headings, add class and guardian columns | Split the register and invent an ID linking each sheet |
| Siblings | Repeat the parent's cells | One guardian row |
| Typical mistake | Parent spelled two ways: caught as a note or error | Broken link: the child has no parent |
| CSV | Works | Needs three files |
| Error report | One row number | Sheet and row |

| Alternative | Why not |
| ----------- | ------- |
| Run the check as a real import, then roll it back | One transaction for 2,000 rows would hold the quota, numbering and section locks for a minute or more and block the school's other work. |
| Roll back each row separately for the check | Rows would not see each other, so siblings, a section filling up and repeated numbers would be missed. |
| Match guardians by phone alone | Merges a mother and father who share a phone. |
| All rows or nothing | One bad date would block 1,999 students. |
| Keep the checked file on the server for the save | Stores children's data longer and needs a new private file kind and clean-up. |
| Create missing sections | A typing slip would create "Blue " beside "Blue". |
| Write students with `bulk_create` | Skips the services' rules and audit entries. |

## Global Constraints

- Students, guardians, links, contacts and enrolments are created only through `create_student`, `create_guardian`, `link_guardian`, `add_emergency_contact` and `enroll_student`.
- `services.py` edits are limited to `create_student`'s new argument, `allocate_admission_number`, and removing the old importer.
- No cell value in a log, `job.error`, `result` or audit entry of the import itself. An unexpected failure logs the job id, exception type and stack frames, never the exception's text. The user sees a fixed sentence.
- Lock order in a row: `tenants` row (`no_key`) → session row (`no_key`) → name and birth-date lock → quota → counter → section.
- The API uses the app-root `link_guardian`, `add_emergency_contact` and serializers (`student_management/{services,serializers}.py`). Use those, not the unrouted copies in the packages (L40). `create_guardian` is in `guardians/services.py`.
- Cross-tenant ids return 400 or 404 as elsewhere. An out-of-scope campus reads exactly like an unknown one.
- Tests use invented names only. Each test that must see two connections is a `TransactionTestCase`.
- Before each PR: rebase on `origin/main`, regenerate the contract, take the next free numbers. Today those are **ADR-0066 and L275** (0052, 0053 and 0060 to 0065, and lessons to L274, are taken by open PRs).
- PR body: ELI5, `--assignee @me`, `needs review` plus an existing change-type label, and for each test `test_x fails when <file:line> <change> — verified / not run`.

## Review Focus

1. **Excel saved Urdu names as plain CSV**, so they arrive as `????`. Expected: each such cell is an error telling the clerk to use .xlsx or "CSV UTF-8". Test: `test_names_lost_by_excel_are_refused` (B2).
2. **Two people import files sharing a parent at the same time.** Expected: one guardian, no student twice. Tests: `test_two_imports_share_one_new_guardian`, `test_the_same_file_twice_at_once` (C1).
3. **The clerk saves the template while the "Lists" sheet is open.** Expected: the "Students" sheet is still read. Test: `test_reads_the_named_sheet_not_the_open_one` (A2).
4. **The session closes, a section is switched off, or the importer loses access while the job waits or runs.** Expected: rows from then on are refused, earlier ones stay. Tests: `test_access_removed_while_queued_creates_nobody` and the three mid-file tests (C1).
5. **The worker stops halfway.** Expected: no half-created student, and the screen offers "Start again", and importing the file again finishes the rest. Tests: `test_a_second_run_finishes_an_interrupted_import` (C1), `an_old_running_job_offers_start_again` (D1).

---

## Task 0: Coordinate (no code)

- [x] `phase-2-exit-audit` confirmed on 2026-12-26 that it has not started PR 13 and leaves it to this session.
- [ ] Recheck #290, #267, #279, #292 and #286. **If #290 or #267 is still open, ask the user whether to wait.** #267 sits on three other open transport PRs (#260, #261, #263), so it may take longest.
- [ ] Create the worktree. Save this plan as `docs/superpowers/plans/2026-12-26-student-import.md`, PR A's first commit.

## PR A: `feat/student-import-numbers`

### Task A1: Typed admission numbers

**Files:** modify `core/tenancy/number_patterns.py`, `core/tenancy/sequences.py`, `student_management/services.py`; tests in `core/tenancy/tests/`, `student_management/tests/test_numbering.py`.

**Produces:**
- `number_patterns.sequence_in(pattern, *, values, number) -> int | None`: the sequence a number carries under this pattern. None when it does not fit, the pattern has no single `{seq}`, or it is longer than 9 digits.
- `sequences.advance_past(*, scope, series, tenant_id, value) -> None`: next value becomes at least `value + 1`, never lower.
- `create_student(..., admission_number: str | None = None, reserved_numbers: AbstractSet[str] = frozenset())`: a typed number in use is a `DomainRuleViolation` on `admission_number`; otherwise it advances the counter.
- `allocate_admission_number` checks its number against every student, deleted ones included. If taken or reserved, it allocates again with `at_least` = highest sequence in that series, saved or reserved, + 1. `POST /students` still ignores a typed number.

- [ ] Tests: `test_a_typed_number_moves_the_counter_past_it`, `test_a_lower_typed_number_never_moves_it_back`, `test_a_number_outside_the_pattern_leaves_the_counter`, `test_after_a_pattern_change_numbering_jumps_past_the_highest`, `test_a_deleted_students_number_is_not_issued_again`, `test_a_typed_number_in_use_names_its_field`, `test_a_pattern_without_seq_does_not_loop`, `test_another_schools_numbers_do_not_matter`.
- [ ] Implement. Read CI.

### Task A2: Parser and job payload

**Files:** modify `core/imports/tabular.py`, `core/jobs/services.py` and their tests.

**Produces:**
- `parse_rows(..., sheet_name: str | None = None)`: reads that sheet when the workbook has it, else the active one.
- `claim_import_job(*, tenant_id, job_id) -> tuple[BackgroundJob, bytes] | None`: claims the job (`claim_queued_job`) and removes `content_base64` from its payload in one transaction. The current student task switches to it. `mark_failed` also removes it, for a job that never reached the queue.
- `core/jobs/tasks.py`: the daily job also marks failed, and clears, any job still holding `content_base64` after `STALE_IMPORT_AFTER` (24 hours). The row stays as evidence. `BackgroundJobAdmin` excludes `payload`.

- [ ] Tests: `test_reads_the_named_sheet_not_the_open_one`, `test_falls_back_to_the_open_sheet`, `test_claiming_removes_the_file_from_the_job`, `test_a_second_delivery_gets_nothing`, `test_a_job_that_could_not_be_queued_keeps_no_file`, `test_the_sweep_fails_and_clears_an_old_unfinished_import`, `test_the_sweep_leaves_a_recent_job`, `test_the_admin_hides_the_payload`.
- [ ] Implement. The other importers keep their behaviour. Update the "finished import job keeps the raw file" entry. Read CI.

## PR B: `feat/student-import-check`

### Task B1: Columns and row reading

**Files:** create `student_imports/{__init__,columns,rows}.py`, `tests/{__init__,base,test_rows}.py`.

| Group | Columns (**bold** = required) |
| ----- | ----------------------------- |
| Student | `admission_number`, **`first_name`**, **`last_name`**, **`date_of_birth`**, **`gender`**, **`admission_date`**, `preferred_name`, `blood_group`, `nationality`, `religion`, `previous_school`, `same_name_reason` |
| Placement | **`campus_code`**, **`class`**, **`section`**, `roll_number` |
| First guardian | **`guardian_relationship`**, **`guardian_first_name`**, **`guardian_last_name`**, **`guardian_phone`**, `guardian_national_id`, `guardian_email`, `guardian_occupation` |
| Second guardian | the same with `guardian2_`; all blank, or the four required ones filled |
| Emergency | `emergency_contact_name`, `_relationship`, `_phone`; all blank or all filled |

**Produces:** `read_row(row, *, date_format: DateFormat) -> tuple[RowValues, list[Issue]]` and `Issue(row, field, issue)`. It returns every problem in the row, not the first.

**Rules:** subclass `StudentSerializer`, `GuardianSerializer` and `EmergencyContactSerializer` with the file's columns, as `import_titles.py` does, so lengths, choices and email rules stay in one place. Undo the export's leading apostrophe (`undo_spreadsheet_safe`). Trim, collapse spaces and drop invisible direction marks. Refuse a NUL, `U+FFFD`, or two or more question marks in a row. A phone needs at least 7 digits and no letters. National IDs and admission numbers in scientific notation are refused. Admission cannot be before birth.

- [ ] Tests: `test_every_bad_column_in_a_row_is_reported`, `test_names_lost_by_excel_are_refused`, `test_urdu_names_are_kept_exactly`, `test_day_first_dates_only_when_chosen`, `test_excel_date_cells_are_read`, `test_half_a_second_guardian_is_refused`, `test_an_issue_never_repeats_the_cell`, `test_a_phone_id_or_number_in_scientific_notation_is_refused`.
- [ ] Implement. Read CI.

### Task B2: Planning and guardian matching

**Files:** create `student_imports/{lookups,guardian_matching,plan}.py`, `tests/{test_guardian_matching,test_plan}.py`.

**Produces:**
- `load_lookups(*, tenant_id, actor_id, session_id) -> Lookups`: reachable campuses (`scope_queryset` with the import key, as `import_assets.py::_campus_ids`), active classes, active sections with free seats, taken roll numbers, existing students, reachable guardians. A fixed number of queries.
- `GuardianDirectory.resolve(person) -> SamePerson | NewPerson | Unclear`: the matching table. `SamePerson` and `NewPerson` may carry a note.
- `plan_file(rows, *, lookups, date_format) -> FilePlan` with `ready: list[RowPlan]`, `skipped`, `issues`, `notes`.
- `count_new_students(rows, *, tenant_id, date_format) -> int`: rows that match no existing student, for the limit. It reads rows with `read_row`, as planning does.

**Rules:** seats come from the existing `section_seats_remaining`, counted down row by row. The session, date and class rules call `assert_session_writable`, `assert_date_in_session` and `assert_section_belongs_to_class` directly. Two sections whose names differ only by case are refused as unclear. A repeat within the file (student, admission number, or roll number in a section) is an error on the later row, naming the earlier row's number. A row with an error uses no seat and no roll number.

- [ ] Tests, matching: one per row of the table (`test_same_id_same_name_is_one_person`, `test_one_id_two_names_is_refused`, `test_same_name_and_phone_two_ids_is_refused`, `test_same_name_and_phone_links_with_a_note`, `test_two_saved_matches_need_the_id`, `test_a_shared_phone_does_not_merge_parents`), plus `test_dashed_and_plain_ids_are_equal`, `test_two_parents_with_one_rounded_id_are_not_merged`, `test_one_person_as_both_guardians_is_refused`, `test_phone_formats_compare_equal`, `test_arabic_and_urdu_letters_compare_equal`, `test_a_guardian_out_of_reach_is_not_matched_or_mentioned`.
- [ ] Tests, planning: `test_siblings_share_one_new_guardian`, `test_the_last_seat_goes_to_the_first_row`, `test_a_section_on_another_campus_is_unknown`, `test_text_naming_two_classes_is_refused`, `test_the_same_file_again_is_all_skipped`, `test_a_repeat_typed_with_arabic_letters_is_skipped`, `test_a_student_out_of_reach_gets_the_fixed_message`, `test_a_deleted_students_number_can_be_typed`, `test_an_ended_enrolments_roll_number_is_taken`, `test_a_number_of_another_student_is_refused`, `test_same_name_and_birth_date_needs_a_reason_and_a_number`, `test_an_earlier_admission_starts_with_the_session`, `test_an_out_of_reach_campus_reads_as_unknown`, `test_planning_uses_the_same_queries_for_5_and_50_rows`.
- [ ] Implement. Read CI.

### Task B3: Check-only run and template

**Files:** create `student_imports/{serializers,viewset,urls,tasks,template}.py`, `tests/{test_endpoints,test_template}.py`; modify `student_management/{urls,tasks}.py`, `tests/test_cross_tenant.py`. The root `tasks.py` re-exports the new task, because Celery only discovers that module.

**Interfaces:**
- `POST /student-imports` (multipart): `file`, `mode` (`check` or `save`), `academic_session_id` (default: current; 400 when there is none), `date_format` (`iso` or `dmy`). Returns 202 and a job.
- `GET /student-imports/template`: an .xlsx, streamed as other modules stream PDFs. Key `students.student.import`.
- Result: today's `total`, `succeeded`, `failed`, `errors`, `skipped`, `skipped_rows`, plus `check_only`, `notes`, `guardians_created`, `guardians_linked`. `failed` counts rows; `errors` has one entry per cell. In a check, `succeeded` is the number ready to import.

**Template:** sheet "Students" has only the header row, with text format on phone, ID, number and roll columns so Excel keeps leading zeros, and drop-downs for gender, relationship, campus, class and section. Sheet "Lists" has the school's reachable campuses, classes and sections. Sheet "How to fill" explains each column. School text goes through `spreadsheet_safe`. It holds no student data.

**Rules:** in this PR `save` still runs the old task, and refuses (422) a file with a `guardian_phone` column, so nobody saves the new template through the old importer. The new task uses `claim_import_job`. The payload stores `students.csv` or `students.xlsx`, never the user's file name. The upload is audited with its mode, session and row count.

- [ ] Tests: `test_a_check_creates_nothing` (counts all five tables and the counter), `test_the_limit_counts_only_new_students`, `test_a_repeat_upload_at_the_limit_is_accepted` (both date formats), `test_saving_the_new_file_is_refused_until_the_new_importer`, `test_a_long_report_is_cut_with_true_totals`, `test_the_finished_job_holds_no_file`, `test_another_schools_session_is_refused`, `test_a_closed_session_is_refused`, `test_teacher_is_403`, `test_module_off_is_403`, `test_an_unexpected_failure_shows_and_logs_no_file_text`, `test_the_filled_template_imports_cleanly`, `test_the_template_lists_only_reachable_campuses`, `test_the_template_escapes_a_formula_name`, `test_too_many_rows_is_refused`.
- [ ] Implement, regenerate the contract. Read CI.

## PR C: `feat/student-import-save`

### Task C1: Save rows

**Files:** create `student_imports/save.py`, `tests/{test_save,test_concurrency}.py`; modify `tasks.py`; delete `import_student_row`, `IMPORT_COLUMNS` and `StudentImportViewSet` from the root modules; keep `import_students_task` for one release as a stub that fails its job with "Upload the file again"; move their tests, including the import cases in `platform_admin/tests/test_quotas.py`.

**Produces:** `save_file(plan, *, context, on_row) -> SaveCounts` and `save_row(row_plan, *, context) -> Issue | None`.

**Rules:**
- Every typed number in the file is held in memory and passed as `reserved_numbers`, as the library import does. The counter moves only when a row saves.
- Under the locks, each row checks again that the session is writable and the importer still reaches the campus. After `enroll_student`, which holds the section's lock, it checks the section is live, active and in the same class and campus; if not, the row rolls back.
- Guardians: under the `tenants` lock, a planned match is re-read by id and compared again. For a planned new person, compare the count and latest `updated_at` of the school's guardians with the directory's. If they changed, reload the directory and run the matching table again. This avoids comparing every guardian for every row (L196).
- Then student → guardians → links → contact → enrolment, then five or more `record_system_audit` calls using the API's own serializers.
- A guardian shared by siblings is created by the first row that succeeds, so a failed first row does not break the next.
- Service refusals map to the file's column with fixed wording. `assert_not_duplicate`'s own text names the student, so it is never passed on.
- Progress uses `update_progress_if_due`.

- [ ] Tests: `test_a_row_becomes_an_enrolled_student_with_guardian_and_contact`, `test_the_student_is_on_the_section_roster`, `test_a_full_section_leaves_no_student_or_guardian`, `test_siblings_survive_a_failed_first_row`, `test_the_same_file_twice_adds_nobody`, `test_a_second_run_finishes_an_interrupted_import`, `test_automatic_numbers_avoid_typed_ones_later_in_the_file`, `test_new_student_after_an_import_gets_the_next_number`, `test_every_created_record_is_audited_as_the_api_does`, `test_a_saved_guardian_is_linked_not_edited`, `test_access_removed_while_queued_creates_nobody`, `test_session_closed_mid_file_refuses_the_rest`, `test_section_switched_off_mid_file_refuses_its_rows`, `test_access_removed_mid_file_refuses_the_rest`, `test_every_row_the_check_calls_ready_is_saved`, `test_a_refused_row_does_not_move_the_counter`, `test_a_campus_importer_cannot_add_to_another_campus`, `test_no_invitation_is_sent`, `test_reports_and_logs_hold_no_names`, `test_queries_per_row_stay_the_same_for_5_and_20_rows`.
- [ ] Concurrency tests: `test_two_imports_share_one_new_guardian`, `test_the_same_file_twice_at_once`, `test_an_enrolment_takes_the_last_seat_during_an_import`.
- [ ] Implement. Update the dashboard's two column constants and the CSV in `e2e/tests/live/onboarding-journey.spec.ts` and `students-bulk.spec.ts`. Read #286 as merged before the permission tests.
- [ ] **Measure 2,000 rows** on a throwaway draft PR that runs `e2e-live` with a generated file. Targets: check under 30 s, save under 5 min. I estimate one to two minutes for a save, but have not measured it. Over target: stop and re-plan. Record the numbers in the PR.

### Task C2: Documents

- [ ] ADR-0066: one row per student, guardian and student matching and its limits, check before save, no stored file, the import key covering guardians and enrolments. Module doc §6, §8, §9, §11, §16, §20. `project-status.md`. Close the two `deferred-work.md` entries (the template one for students only). Add: bulk portal invitations, single-name people, import-result notification (already listed, still open). Read CI.

## PR D: `feat/student-import-dashboard`

### Task D1: Check, review, import

**Files:** modify `components/bulk-import-dialog.tsx`, `features/students/student-toolbar.tsx`, `services/endpoints.ts`, `services/modules/{students,jobs}/`, `messages/{en,ur}.json`; create `components/import-rows-table.tsx`, `features/students/import/student-import-button.tsx`; update their tests and `students-bulk.spec.ts`.

**Interfaces:** `BulkImportDialog` gains optional props `checkFirst` and `onDownloadTemplate`. `start` receives `(file, { checkOnly })`. Without the new props the other six importers behave as today.

**Screen flow:** choose session and date format → download template → choose file → **Check file** → report ("1,780 ready, 20 with problems, 3 already here", problems, notes) → **Import 1,780 students** → progress → result.

- After a page reload during a check, the report returns but the file does not. The dialog then asks for the file again.
- A job unfinished an hour after `started_at` (or `created_at` while queued) counts as stopped (L182), named `IMPORT_STALE_AFTER_MS`. The dialog says so and offers **Start again**. A 403 or 404 on the poll does the same.
- Tables show the first 100 rows with a count of the rest, and a button downloads the stored list as CSV (row, column, problem), made in the browser with a UTF-8 mark so Excel opens it.
- A failed job shows a fixed message (L153). The session picker follows `import-attendance-button.tsx`.
- The Import button is hidden when nothing is ready.

- [ ] Jest: `check_then_import_sends_the_same_file`, `import_is_not_offered_when_no_row_is_ready`, `notes_and_skipped_rows_are_listed`, `a_long_report_is_cut_and_downloadable`, `reopening_after_a_reload_asks_for_the_file`, `other_importers_start_at_once`, `an_old_running_job_offers_start_again`, `failed_job_hides_the_raw_error`.
- [ ] Mocked Playwright: the flow above in English, in Urdu (right to left), and at phone width.
- [ ] Implement. Flag the Urdu text for native review. Read CI.

## PR E: `feat/student-import-live`

### Task E1: The whole journey

**Files:** create `e2e/tests/live/student-import-journey.spec.ts`, `e2e/src/lib/live-student-import.ts`; modify `e2e/AGENTS.md` (login count), `student-management.md`.

**Test:** `an imported student is on the register and in an invoice run`. One browser login.
1. Over the API, make a run-unique class, a section and an active fee structure in today's session (`todaysSession`, `live-fees-scope.ts`).
2. In the browser, upload four rows: two siblings, one Urdu name with a typed admission number, one bad date. Check, see one problem, then import three.
3. Assert the three are on the section's register, in Urdu where typed, and the siblings share one guardian.
4. Run invoice generation and assert one invoice per imported student.
5. Import the same file again: three skipped, one problem, nobody added.

- [ ] Write it, dispatch `e2e-live` on the branch, record the run. Update the audit's B5 row if #277 has merged.

## Verification

- Every PR: CI green, with the mutation line for each test in the PR body.
- End to end: the PR E live run, plus the 2,000-row measurement from C1.
- Privacy: `test_reports_and_logs_hold_no_names` and `test_the_finished_job_holds_no_file`.

## Risks

| Risk | Handling |
| ---- | -------- |
| #267 waits on its transport stack | Ask you at approval. #267's change is small (lock strength in two functions), so rebasing over it later is cheap. |
| #290 rewrites `views.py`, `urls.py` and `tasks.py` lines near the ones C deletes | Start after it merges. |
| A parent spelled two ways becomes two guardians | The check notes a shared phone with a different name before anything is saved. |
| A mistyped, very high number moves numbering ahead | Sequences over 9 digits are ignored. Otherwise accepted: numbers may skip, but never repeat. |

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-26
- **Verdict:** REVISE — right approach and sound lock order; ID matching, mid-run re-checks and recovery after a dead worker had to be fixed first.
- **Findings addressed** (all in this revision; not re-reviewed):
  - High: H1 ID comparison and Excel-damaged IDs (matching rules, B1, B2). H2 session, section and access re-checked per row (C1). H3 a stopped job no longer locks the dialog (D1).
  - Medium: M1 claim and clear together, plus a sweep (A2). M2 guardian re-check method (C1). M3 one student name key (Decisions). M4 services called directly, plus a check/save parity test (B2, C1). M5 date format in the limit count (B2). M6 typed numbers reserved in memory (A1, C1). M7 same person as both guardians (B2). M8 out-of-reach students (17). M9 report cap (27). M10 old save path refuses the new file (B3).
  - Low: old task kept as a stub (C1). Root service versions named (Constraints). Three unstated rules (17, B2). Guardian guarantee and import key in the ADR (C2).
- **Unresolved:**
  - User: wait for #290 and #267, or start now?
  - User: confirm the "(you decide)" rows, especially 14, 18 and 23.
  - The 2,000-row time is unmeasured until PR C.

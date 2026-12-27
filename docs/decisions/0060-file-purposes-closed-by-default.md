# 0060. A file is served by the module that owns it; `/files` serves only the purposes listed as open to all staff

- **Status:** Accepted
- **Date:** 2026-12-26
- **Enforced by:** `core/files/tests/test_upload_purposes.py` (`OpenPurposeContractTests`: the pinned list of open purposes, and no job writing a file under a bare-string purpose), `core/files/tests/test_files.py` (`OpenPurposeTests`: a gated or undeclared purpose is out of the list and a 404), `core/jobs/tests/downloads.py` (the checks every job download route passes), `apps/staff_management/tests/test_own_records.py`

## Context

Every staff role holds `platform.file.view`, and `GET /files` and `POST /files/{id}:download` checked
only that key. A purpose was hidden from them only when its module set `module_gated=True`. Most
modules never did, and three purposes (`student.export`, `student.id-card-batch`, `staff.export`)
were never declared at all. Any staff login could list and download student and staff documents,
question papers before the exam, report cards, result exports and whole rosters: findings C1 and C2
of the [September audit](../07-quality/2026-09-module-audit-findings.md).

Staff documents had a second gap. `staff.document.view` and `staff.qualification.view` are granted to
every staff role so that people can see their own record, but nothing limited them to it.

## Decision

1. **`/files` lists and signs only a purpose that is declared and not `module_gated`.** A purpose
   nobody declared is refused, so a missing registration hides a file instead of publishing it.
2. **The open purposes are a pinned list in a test.** Opening one is then a visible decision. The list
   is the school logo, the syllabus and the four `fees.*` purposes, which finance has still to gate.
3. **The owning module serves a gated file through its own `:download`**, as
   [ADR-0021](0021-resource-scoped-download-actions-over-the-generic-files-endpoint.md) set out: its flag, its key, its record scope.
4. **A job's file goes to the person who started the job.** `core/jobs/downloads.py` is the shared
   base: the module names its job type, file purpose and key. The route also asks for the key the
   job was queued under, so a revoked export key stops an old export. A question paper checks the
   bank's record scope again as well.
5. **A staff member reaches their own documents and qualifications; a colleague's need a manager's
   key too.** A manager holds an action key on the resource: `staff.document.manage`, `.verify` or
   `.delete`, or `staff.qualification.update` or `.verify`. `staff.document.manage` is new. By default
   it goes to `hr_staff` and `principal`; `school_owner` holds every key.
6. **A receipt already attached to an expense keeps opening.** A manual expense could take any open
   file as its receipt. `RECEIPT_PURPOSES_BEFORE_GATING` in `apps/fees_finance/uploads.py` lists what
   was open until this decision, for stored rows only: the form refuses those files now.

## Alternatives considered

- **A permission key per purpose, checked in `FileViewSet`.** One place to change, but a key says
  nothing about which records it covers: a campus-scoped or `assigned` user would still reach every
  student's file. Only the owning module can apply its record scope.
- **Take `platform.file.view` away from most roles.** Uploads, logos and syllabi use the same routes,
  and it would only reduce the number of people who can read everything.
- **Take the staff document keys away from `ALL_STAFF`.** People could no longer see their own
  documents, which the module doc promises. It would also need a data migration, because
  `sync_default_roles` only adds grants. The manager's key narrows existing schools with no migration.
- **Rely on `own` record scope for staff documents.** Scope is set per role assignment, and the
  default assignment is `all`, so most teachers would still read everything.

## Consequences

- `school_admin`, `vice_principal` and every other staff role except `hr_staff`, `principal` and
  `school_owner` can no longer open a colleague's documents or qualifications. A school can give a
  role `staff.document.manage` or `staff.qualification.verify` to restore it.
- A custom role with a report's export key but not its view key can no longer download the file.
- A new file purpose needs a `:download` route in its module, or an entry in the pinned list.
- The library, admissions, certificates and inventory modules each have their own earlier job
  download. They keep working; moving them onto the shared base is recorded in
  [`deferred-work.md`](../deferred-work.md).
- `openly_servable_file`, which finance uses for a receipt, still accepts an undeclared purpose.
  No code writes one now, and the contract test keeps it that way.

## Amendment (2026-12-28): the finance files are closed too

Points 2 and 6 describe the state on 2026-12-26, when four `fees.*` purposes were still open.

- **`fees.receipt`, `fees.voucher`, `fees.report-export` and `fees.settlement-file` are gated.** The
  pinned open list is now the school logo and the syllabus.
- **A report export is served by `POST /finance-report-exports/{job_id}:download`,** on the shared base
  of point 4. A receipt or voucher keeps its own route, which renders the PDF each time.
- **A settlement file has no download route yet.** It holds every campus's payments, so whoever opens
  it must be allowed to see them all, and no screen needs it today.
- **A hand-entered expense takes only a `fees.expense-receipt`** the caller uploaded. Once finance's
  files were gated, "any open file" would have left only logos and syllabi.
- **The four purposes join `RECEIPT_PURPOSES_BEFORE_GATING`,** because an expense could still take one
  until this change. A receipt already attached keeps opening.

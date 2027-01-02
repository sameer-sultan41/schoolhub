# Bank vouchers for a whole month's invoices

**Work tier:** 2

**Goal:** An accountant issues and prints the bank vouchers of one billing period in one step. Closes finding M11 of the [Phase 2 exit audit](../../07-quality/2026-12-phase-2-exit-audit.md) and "Vouchers are issued only from an invoice" in `deferred-work.md`.

## What is wrong today (origin/main)

`POST /fee-invoices/{id}/vouchers` is the only way to issue a voucher, and `GET /vouchers/{id}/download` prints one. A school whose families pay at a bank opens every invoice, every month.

## Design

1. **`POST /vouchers:issue-run`** (`fees.payment.collect`, 202 + job, `Idempotency-Key` required). Body: `academic_session_id`, `period_label`, `provider`, optional `class_id`, `section_id` and `validity_days` (the single issue's own limits). The count checks run inside `replay_or_execute`, so a retry gets its job back.
2. **`GET /voucher-run-periods?academic_session_id=`** (same key) returns the distinct period labels of the caller's outstanding invoices in that session, each with its count. The screen's period select reads it, because labels are exact text ("2026-12", a term's name, a year, or a one-off invoice's title). One-off invoices are part of a run under their title.
3. **One function decides which invoices are covered,** used by the period list, the request and the job: live, a balance due, not canceled or draft, and in the caller's record scope for `fees.invoice.view` and then `fees.payment.collect`. Class is the enrolment's, as billed. Section is the enrolment's current one, which suits handing slips out. Campus scope is the student's current campus, as in the reports.
4. **A limit, `VOUCHER_RUN_MAX`,** checked in the request (422, with the count and "choose a class") and again in the job before anything is issued. Its value and the task's soft and hard time limits come from timing a throwaway render: at most 500, and lower when that takes over two minutes. No matching invoice is a 422.
5. **Each invoice is decided under its own row lock, in its own `tenant_atomic`,** in a new `voucher_runs.py` that calls `issue_voucher`. The lock comes before the vouchers are read. "Today" is one value for the run, from the same source as `issue_voucher` and the expiry sweep:

   | Open (`issued`) vouchers from this provider | Action |
   | --- | --- |
   | none | issue |
   | some past their date | mark those `expired`, as the sweep does, then apply the other rows |
   | any in date for another amount | skip, `open_for_another_amount` |
   | in date, all for today's balance | print the newest again |

   An invoice settled or canceled meanwhile is skipped. A database error on one invoice is caught outside its transaction, skipped as `could_not_issue`, and logged by id and exception type only; the rest go on. A reprint keeps its own last day.
6. **Before rendering, the chosen vouchers are read once more** in one query. Those no longer `issued` are counted as skipped. Rendering holds no transaction open.
7. **One PDF, one voucher a page (A4),** from the single download's template, in class, section and name order. A run page also shows class and section. The single download's output does not change.
8. **The task** uses `claim_queued_job`, has the time limits, is routed to `bulk`, and stores fixed error messages. It fails with one when the requester is inactive, lost the key, or the module is off. When it fails after issuing, the job's result keeps the counts, and the screen says to run it again to print them all.
9. **The file** has its own `module_gated` purpose, `fees.voucher-run`, signed only by `POST /voucher-runs/{job_id}:download` (`JobFileDownloadViewSet`), for the requester who still holds the key.
10. **Job result:** `result_file_id`, `issued`, `reprinted`, `skipped`, and the first 50 `skipped_invoices` (invoice id and number, reason code, the open voucher's consumer number). Never a name. With nothing to print, the job succeeds with no file.
11. **Audit:** `record_system_audit` with the requester, one `issue` row a voucher and one for the run.
12. **Dashboard:** "Print vouchers" on the Vouchers tab, with `fees.payment.collect`. The form asks for session, period, provider, and optionally class, section and validity. The watch lives in `PaymentsHome`, above the tabs, so leaving the tab does not lose it. The result stays open and can be reopened: counts, each skipped invoice as a link with its reason, "void it, then run again", and "and N more". The shared job hook gains an optional no-file outcome, the finished result and a longer time limit; other callers are unchanged.
13. **Single issue is fixed too.** `POST /fee-invoices/{id}/vouchers` applies no record scope today, so an accountant of one campus can issue for another. It gets the scope of point 3 and answers 404 outside it.
14. **ADR:** the skip, reprint and expire rules, with the next free number.

No migration. `generate_invoices` and the invoice screens are not touched: other open PRs change them.

## Alternatives considered (why not)

- **Issue vouchers inside `:generate`.** It ties a provider choice to billing, does nothing for invoices already issued, and changes a function three other PRs are editing.
- **Send a list of invoice ids from the list's checkboxes.** The list shows a page at a time, so a school of 400 would select twenty pages.
- **Void and re-issue when the amount changed.** The bank would then refuse, or the import would flag, a slip the family already holds.
- **Print only, for vouchers that exist.** Issuing is the slow part today.
- **Expire or void an open voucher for another amount automatically.** Settlement matches the voucher's own amount, so the slip is still good at the bank.
- **A stored "voucher run" table.** The job row and the audit row already hold who, when, what and how many.

## Tests

| Lane | What | Fails when |
| ---- | ---- | ---------- |
| Backend | issues one voucher for each unpaid invoice of the period, and none for paid, canceled, draft, other-period or other-session ones | a filter is dropped |
| Backend | running twice issues nothing new and prints the same vouchers | the reuse check is removed |
| Backend | an open voucher for another amount is skipped and named | it is voided or printed |
| Backend | an open voucher from another provider does not stop this one | the provider is left out of the check |
| Backend | class, section and campus narrow the run; the caller's campus scope limits it, in the request and in the job | either filter goes |
| Backend | a voucher that lapsed yesterday and was not swept yet is expired and replaced | the past-date row is dropped |
| Backend | a moved student is covered for the new campus's accountant and not the old one's, in a run and in a single issue | the scope is taken from the enrolment, or single issue loses it |
| Backend | two runs at once issue one voucher (two connections) | the vouchers are read before the lock |
| Backend | a consumer number that collides skips that invoice and prints the rest | the error is not caught per invoice |
| Backend | a voucher paid after it was chosen is not printed | the second read goes |
| Backend | the task run outside a test transaction finds its rows | a query runs outside `tenant_atomic` |
| Backend | a requester who lost the key gets a failed job, not "nothing to print" | the re-check goes |
| Backend | the period list counts only outstanding invoices the caller can reach | the shared function is bypassed |
| Backend | over the limit and no invoices are 422 before a job exists | the check moves into the job |
| Backend | the same `Idempotency-Key` starts one job | `replay_or_execute` is bypassed |
| Backend | a run that dies while rendering keeps its vouchers and counts, and a second run prints them all | one transaction wraps the run |
| Backend | only the requester downloads the file; the generic download refuses it; another school's session, class or job is 404 | the purpose loses `module_gated`, or a lookup ignores the caller |
| Backend | the HTML has each consumer number in class order, and the rendered document one page each | the template or the order changes |
| Backend | the read before rendering does not grow per voucher | a select_related is dropped |
| Jest | the job hook reports a success with no file without a failure message; the run survives a tab change | the no-file branch or the lifted watch goes |
| Jest | the button needs the key; the form's body; counts, skipped invoices and "nothing to print" are shown; the list refreshes | that part is removed |
| E2E mocked | print a period's vouchers and see the counts | the request or the result panel breaks |

## Steps

- [x] Backend, contract, tests.
- [x] Dashboard, both languages, Jest, mocked E2E.
- [x] Docs: `fees-finance.md` (§5, §7.2, §16, §20), `deferred-work.md`, ADR-0086. `project-status.md` needed no change.
- [x] `change-reviewer`, then the PR.

## Measured render

One throwaway run on a developer Mac under load, WeasyPrint 69.0, no database:

| Vouchers | Wall time | CPU time | PDF | Peak memory |
| --- | --- | --- | --- | --- |
| 100 | 1.5 s | 1.4 s | 109 KB | 158 MB |
| 200 | 3.9 s | 3.4 s | 210 KB | 194 MB |
| 500 | 9.6 s | 8.3 s | 514 KB | 364 MB |

So `VOUCHER_RUN_MAX` is 500. The task's hard limit is 600 seconds and its soft limit 540: a production worker shares one CPU between four jobs, and issuing 500 vouchers takes 500 transactions.

## Changed while building

- **A canceled invoice's voucher is dropped before printing too** (point 6). Canceling an invoice leaves its voucher `issued`, so the voucher's own status is not enough.
- **A slip that closed before printing moves from issued or reprinted to skipped,** so the three counts add up to the invoices covered.
- **The session's row is locked before the `Idempotency-Key` is looked up** (point 1). Without it, two clicks at the same moment both miss the stored answer and start two jobs.
- **The print order adds the section's id after its name** (point 7), so two campuses' "A" sections stay apart.
- **The run's audit row and result leave out the period label** (points 10 and 11). A one-off invoice's title can be about one child. The request also writes a `create` row for the job, as `:generate` does.
- **The task is in `tasks.py`,** where Celery finds it. It only calls `voucher_runs.run_job`.
- **The period list is cached with the invoices' queries** on the dashboard (point 12), so billing or paying an invoice refreshes it.
- **The nightly sweep and the run share `expire_lapsed_vouchers`,** taken out of `expire_tenant_vouchers`.
- **"Today" is the UTC date,** as in `issue_voucher` and the nightly expiry, not the school's own (L158). A run with another clock could expire a voucher the sweep still holds open. `deferred-work.md` says to move all three together.
- **The settlement import now locks the invoice before its voucher,** as every other path does. In the old order, an import and a run (or a counter payment) could each hold what the other needed, and PostgreSQL would stop one; a stopped import lost its whole file.
- **A voucher whose balance changed before printing is skipped too** (point 6). A part payment leaves it `issued`.
- **Recording a payment and requesting a refund get their record scope too** (point 13). Both had the same gap: an accountant of one campus could act on another's invoice or payment.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-28
- **Verdict:** REVISE — right approach; the voucher decision table, per-invoice failures, the download hook and the period choices had to be settled first
- **Findings addressed:** all. The decision table and expiry (point 5), a skip per bad invoice (5), the hook and the lifted watch (12), the period list (2), both keys' scope and the re-check in the job (3, 8), limits and queue (4, 8), the second read (6), the download as `POST` (9), what a skipped entry carries (10), the audit helper (11), an ADR (14), and the test gaps. `campus_id` is dropped from the body.
- **Unresolved:** none. One-off invoices are included under their title; a reprint keeps its last day; single issue's missing scope is fixed here; the limit comes from a measured render.

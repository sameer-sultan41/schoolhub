# Only finance can open the fees files

**Work tier:** 2

**Goal:** A staff member without a fees key can no longer list or download receipts, vouchers, finance report exports or bank settlement files. This is the rest of finding B4 of the [Phase 2 exit audit](../../07-quality/2026-12-phase-2-exit-audit.md) and the open point of [ADR-0060](../../decisions/0060-file-purposes-closed-by-default.md).

## What is wrong today (origin/main `0e6851ead`)

- `fees_finance/uploads.py` declares `fees.receipt`, `fees.voucher`, `fees.report-export` and `fees.settlement-file` without `module_gated=True`, so `GET /files` lists them and `POST /files/{id}:download` signs them for every holder of `platform.file.view`, which is every staff role.
- Receipts and vouchers already have their own routes (`GET /receipts/{id}/download`, `GET /vouchers/{id}/download`), which render the PDF and never use `/files`. No code writes a `fees.voucher` file.
- A report export has no route of its own. The dashboard's finance reports use the generic file link.
- A settlement file has no route of its own. `VoucherCollectionImport.file` returns the id, and the generic route is the only way to open it. No screen does.
- An expense's receipt must be a file `/files` would sign (`serializers.py` `validate_receipt_file`). With the four purposes gated, only a school logo or a syllabus would qualify.

## Design

1. **Gate the four purposes** with `module_gated=True`, and take them off the pinned open list in `core/files/tests/test_upload_purposes.py`.
2. **`POST /finance-report-exports/{job_id}:download`**, a subclass of `JobFileDownloadViewSet` with `fees.report.view`, as attendance, examinations and HR have. It serves only the requester's own finished job and asks again for the key the job was queued under.
3. **No route for the settlement file in this change.** It lists every campus's payments, while `/payments` is narrowed by campus, so it needs its own access rule. No screen opens it today. `deferred-work.md` records it.
4. **A purpose for expense receipts:** `fees.expense-receipt` (PDF, JPEG, PNG, WebP, 10 MB), gated. `validate_receipt_file` accepts only a finished file with this purpose that the caller uploaded, or the file the expense already has. A refusal keeps today's 400 in the words of an unknown id, so it does not reveal that a file exists; `assert_file_usable` names the file's purpose, so it is not used here. `signable_receipt` accepts the purpose too, so `GET /expenses/{id}/receipt` serves it under the expense's scope.
5. **Receipts attached before this change keep opening.** The four purposes join `RECEIPT_PURPOSES_BEFORE_GATING`, since they were open until now, and a stored receipt with an open purpose still opens.
6. **Dashboard:** `Services.financeReports.fetchExportUrl(jobId)` through the endpoint registry, passed to `ReportExportButtons` as `fetchDownloadUrl`. The Jest mock and the E2E stub (`downloadRoute`) follow.
7. **Docs:** `fees-finance.md` §9, §16 and §20, a dated Amendment section in ADR-0060, `deferred-work.md`, the audit's B4.

## Alternatives considered (why not)

- **Gate the purposes and add no routes.** The dashboard's finance exports would stop downloading.
- **Return the export's bytes from the finance route.** The other modules answer a short-lived link; two shapes for one action would need a second dashboard hook.
- **Leave expense receipts on "any open file".** The field would accept only logos and syllabi, so the documented upload could not work.
- **Accept a receipt with any fees purpose.** A person could attach, and so open, a colleague's export (L29, L142).

## Out of scope

- An upload control on the expense form, a settlement file download and a route for the stored receipt PDF. None exists today; all go to `deferred-work.md`.
- Removing the generic fallback from `useJobFileDownload`, which has no working use after this.
- Moving the library, admissions, certificates, inventory and transport job downloads onto the shared base.

## Tests

| Lane | Proves |
| ---- | ------ |
| Backend | The pinned open list no longer has a `fees.*` purpose |
| Backend | `ReportFileDownloadTests` for the finance route (its "file of another kind" case moves to a syllabus): requester only, key, other school, flag, portal user, generic route refuses |
| Backend | An expense takes the caller's own `fees.expense-receipt` upload, which then opens from the expense and not from `/files`; it refuses a colleague's, another purpose and an unfinished upload |
| Backend | A receipt stored with a `fees.*` or an open purpose before the change still opens |
| Jest | The finance export asks the finance route with the job id, never the generic one |
| E2E mocked | The finance export downloads while `/files` refuses its file |
| E2E live | A finished finance export opens for its requester, and `/files` refuses it for the same person |

## Steps

- [x] Backend: purposes, export route, receipt check, contract, tests.
- [x] Dashboard: endpoint, service, export buttons, Jest, E2E.
- [x] Docs.
- [x] `change-reviewer`, then the PR.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-28
- **Verdict:** REVISE. Right approach, but new expense receipts would 404 on their own download route, and the shared job-download test could not pass for finance as written.
- **Findings addressed:** `signable_receipt` accepts the new purpose, with a test that attaches and then opens; the shared test's other-kind case uses a syllabus; the settlement route is dropped and recorded; ADR-0060 gets a dated Amendment; the stored receipt PDF and the unused `/files` fallback are recorded; the affected tests and mocks are named.
- **Unresolved:** none.

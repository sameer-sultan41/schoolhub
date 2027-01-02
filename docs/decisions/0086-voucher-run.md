# 0086. A voucher run prints again, issues or skips, and never voids

- **Status:** Proposed
- **Date:** 2026-12-28
- **Enforced by:** `fees_finance/tests/test_voucher_runs.py`, `test_voucher_run_commit.py`

## Context

A school whose families pay at a bank opened every invoice, every month, to issue its voucher. One
run now issues a billing period's vouchers. Some of those invoices already have an open voucher,
which a family may be holding and a bank will still take.

## Decision

1. An invoice with no open voucher from the chosen provider gets one.
2. An open voucher for today's balance is printed again, with its own last day. So a second run
   issues nothing new, and is also how a run that stopped is finished.
3. An open voucher for another amount is left alone. The invoice is skipped and named with that
   voucher's number, and staff decide.
4. A voucher past its date is marked expired, as the nightly sweep does, and does not count as open.
5. Another provider's voucher does not matter: a family may choose where to pay.
6. Each invoice is decided under its own lock and committed on its own. A failure skips that invoice.
7. The chosen vouchers are read once more before printing. One paid or voided since, whose invoice
   was canceled, or whose balance changed, is counted as skipped.
8. The invoices Bill now made (ADR-0052) are one choice, `charges_only`, and one run covers them.
   Each is labeled `Charges <invoice number>`, so by label they would be a period, and a run, each.
   They are found by having no fee structure and that exact label, compared in the database. A
   one-off invoice titled "Charges for the trip" stays its own entry.
9. A run covers at most 500 invoices. 500 pages took 10 seconds and 364 MB to render.

## Alternatives considered

- **Void the old voucher and issue one for the new amount.** The bank would refuse a slip the family
  already holds, or the settlement import would flag money that did arrive.
- **Issue a second voucher beside the old one.** The family could pay both.
- **Issue inside `:generate`.** It ties a bank to billing and does nothing for invoices already issued.
- **One fixed label for every Bill now invoice.** The duplicate guard would refuse a student's
  second one in a session.
- **A reserved label text for the Bill now choice.** A period's label is free text, so a school could
  type the same words. The request names one of `period_label` and `charges_only`, never both.
- **One transaction for the run.** One bad invoice, or a failed render, would undo hundreds.

## Consequences

- After a part payment or a late fine, staff void the old voucher before the run replaces it.
- A one-off invoice (ADR-0072) is part of a run under its own title.
- The job's result and the audit row hold ids and counts, never a name or the period's title, which
  can be about one child. The job's payload holds the title, since the worker needs it.

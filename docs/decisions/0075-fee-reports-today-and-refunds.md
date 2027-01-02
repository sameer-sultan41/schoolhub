# 0075. The aging report is for today only, and refunds count where they were paid out

- **Status:** Accepted
- **Date:** 2026-12-28
- **Enforced by:** `fees_finance/tests/test_reports.py` (`TodayOnlyReportTests`, `CollectionRefundTests`), `fees_finance/tests/test_refunds_processed_by.py`, `reporting_analytics/tests/test_stored_period.py`

## Context

Two fee reports gave figures that were not true.

- **Outstanding and aging** offered any date, but an invoice stores only its balance as it is now. A
  report "as of 31 March" was today's balances sorted into March's buckets.
- **Collection** counted confirmed payments and never took refunds off. A refund leaves its payment
  `confirmed`, so money the school had given back still looked collected, on the report, the home
  page and the AI summary.

## Decision

1. The aging report takes no date. In the reporting catalog its period is `none`, as
   `library.overdue`'s is. `GET` and `POST /reports/finance-summary` and `:summarize` refuse a
   `date_to` that is not the school's own today, rather than ignore it: a caller who asked for March
   must not get December without knowing.
2. The check is in the request serializers, not where rows are built. An export queued at 23:59 still
   runs after midnight.
3. A saved report, schedule, queued export or delivery may hold a date from before this change. The
   stored period is dropped when it is read (`parse_stored_config`), so all of them keep running. **A
   saved aging report fixed to a past date now shows today.** A new request that sends a period is
   still refused.
4. Each collection row, and the grand total, has `total` (confirmed payments, as before), `refunded`
   and `net`. The home page figure is the net.
5. A refund counts on the day it was paid out, in the school's zone, under the method it was paid out
   by and the person who paid it out. A day, method or person with only a refund has a row with a
   negative net.
6. `refunds.processed_by` records who paid a refund out. Older rows take `updated_by`, because paying
   out is the last write a refund gets.

## Alternatives considered

- **Work out past balances from payments and refunds.** Cancelled invoices and waived fines keep no
  dated history, so the result would still be wrong for some families. The trial balance reads dated
  ledger entries and serves the year end.
- **Set the payment to `reversed` when it is refunded.** It would change the figures of a day already
  closed and reconciled, and it cannot express a partial refund.
- **Count a refund on its payment's day, method and cashier.** The cash drawer is short on the day the
  money leaves it, and for the person who paid it out.

## Consequences

- A past day's collection no longer changes when one of its payments is refunded later.
- Opening an old saved aging report on the dashboard names the period as a setting the report no
  longer has. Running it from a schedule needs no change.
- The ledger dates a refund in UTC, so one paid out before 05:00 in Karachi is a day earlier in the
  trial balance than here ([`../deferred-work.md`](../deferred-work.md)).
- **Known defect, not fixed here:** `process_refund` posts to the account of the original payment,
  whatever method the refund was paid out by. A bank payment refunded in cash is taken off the bank
  account in the ledger, while the collection report shows it under cash.
  [`../deferred-work.md`](../deferred-work.md) records it.

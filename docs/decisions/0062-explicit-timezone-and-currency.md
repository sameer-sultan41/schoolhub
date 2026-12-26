# 0062. A school's timezone and currency are stated when it is created, and the currency is fixed once an amount is recorded

- **Status:** Accepted
- **Date:** 2026-12-26
- **Enforced by:** `platform_admin/tests/test_tenants_api.py` (creating a school without a timezone or a currency is a 400), `school_organization/school_settings/tests/test_currency.py` (a change is refused for the main tables that record money, and a new money table that nobody classified fails the test)

## Context

`POST /platform/tenants` did not ask for a timezone or a currency, so every new school silently
started on the columns' defaults, UTC and USD, and the console could not correct them. A school in
Karachi got the wrong "today" until 05:00, and its first invoices read as dollars.

Correcting them later is not equally safe:

- **Timezone.** Timestamps are stored in UTC and dates are plain dates. A new timezone changes what
  "today" means and how times are shown. It moves no recorded date.
- **Currency.** An amount is a bare `numeric(12,2)`; the school's `currency` is its only label. A new
  currency relabels every past amount without converting it, the append-only ledger (invariant 4)
  included.

## Decision

1. **Both are required when a school is created**, with no default offered (no country is assumed).
   A timezone must be a known IANA name, and a currency a circulating ISO 4217 code.
2. **The timezone can change at any time**, from the console and the school's own settings. The form
   says what will change.
3. **The currency can change only while the school holds no recorded amount.** After that the change
   is a 422 on `currency`, for the operator and for the school alike. `RECORDED_MONEY`
   (`school_settings/currency.py`) lists the tables that count: ledger entries, invoices, payments,
   fines, student charges, expenses, purchases, and stock, asset and vehicle costs. Prices that are
   only setup (fee schedules, discounts, budgets, route fares) do not count, and are not converted; the form says so.

## Alternatives considered

- **Warn, and let the operator go ahead.** The damage is silent and cannot be undone in an
  append-only ledger, so a warning is not enough.
- **Convert past amounts at a rate.** It would rewrite the ledger, and no single rate is right for
  amounts recorded on different days.
- **A currency on every money row.** The right design for a school that bills in two currencies. No
  school needs that yet, and it touches every money table.
- **Ask for the country and derive both.** The model has no country column, and a country does not
  always settle either value (several have more than one timezone).
- **Change the column defaults.** Any default is one country's; the mistake would only move.

## Consequences

- A school that has already recorded amounts in the wrong currency has no way out in the product. It
  would need a data migration written for it. This is acceptable before the beta, while no school has
  real money recorded.
- An amount in a transaction that is still open when the currency changes is not seen by the check, so
  it does not block the change, and reads in the new currency once it commits.
- Amounts have two decimals. The dinars and the Omani rial have three (KWD, BHD, OMR, JOD, TND, IQD,
  LYD): the code is accepted, but the third decimal cannot be recorded.
- A new table with a money column has to be classified in `RECORDED_MONEY` or in the test's
  `NOT_RECORDED`.

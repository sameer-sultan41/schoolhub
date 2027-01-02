# 0076. An expense is approved only with a payment method

- **Status:** Accepted
- **Date:** 2026-12-28
- **Enforced by:** `fees_finance/tests/test_spend.py` (`ApprovalPaymentMethodTests`), `fees_finance/tests/test_module_expenses.py` (`RecordModuleExpenseTests`)

Amends [ADR-0046](0046-module-expenses.md), point 4 and its consequence on a missing method.

## Context

Approving an expense posts it to the ledger, and the payment method decides which account is
credited: cash, or the bank for everything else. The method is optional, because a store keeper or
a finance clerk may not know how a bill will be paid. When it was missing, approval credited the
bank. A bill paid from the cash box then left the books with too much cash and too little in the
bank, and nobody was told.

## Decision

1. Approving an expense that has no payment method needs `payment_method` in the `:approve` request.
   Without it the API answers 422 on that field. The method is saved on the expense, and there is no
   default account.
2. The approver cannot change a method that is already recorded. A wrong one is corrected as any
   other wrong figure is: finance rejects the expense, and it is recorded again where it came from:
   by hand in finance, or in inventory by correcting the bill or repair and calling `:post-expense`.
   Transport cannot send a completed vehicle job again, so finance enters that cost by hand after
   rejecting it. The audit entry of an approval holds the method before and after, so it shows
   whether the approver chose it.
3. The rule on who may approve is checked first, so a person who may not approve is told that, and is
   not asked for a method. The fee gateway is refused, as it is everywhere on an expense.
4. Rejecting needs no method.
5. A module's repeat call to `record_module_expense` **without** a method matches any recorded one,
   since the approver may have chosen it after the module sent the cost. A call that names a method
   is still refused when the recorded one is missing or different.

## Alternatives considered

- **Make the method required when the cost is recorded.** The store keeper often does not decide how
  a bill is paid, so they would guess, and the guess would look like a fact to the approver.
- **Ask for it when the expense is marked paid.** The ledger is posted at approval, so the account has
  to be known then. Moving the posting would change the period every expense counts in.
- **Post to a "to be paid" account until the method is known.** That is an accounts-payable ledger,
  which the module does not have.

## Consequences

- Expenses already waiting for approval need no migration. The approver is asked for each one.
- Expenses approved earlier without a method stay credited to the bank. Finance can reverse one that
  was paid in cash. A hand-entered one is then recorded again in finance; one that a module sent is
  sent again from that module with `:post-expense`, never recorded by hand, or the bill would count
  twice. [`../deferred-work.md`](../deferred-work.md) records the follow-up.
- The bill or the maintenance record in the other module keeps an empty method. The expense holds
  what the approver chose.

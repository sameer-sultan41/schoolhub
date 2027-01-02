# 0048. One writer keeps the stock balance, and its ledger is append-only

- **Status:** Accepted
- **Date:** 2026-12-22
- **Enforced by:** the CHECK constraints `stock_items_amounts_not_negative`, `stock_movements_quantity_positive`, `stock_movements_delta_matches_type` and `stock_movements_opening_type`; the partial unique index `stock_movements_request_key_unique`; the append-only grants on `stock_movements` (`apps/api/tests/test_append_only_coverage.py`); `inventory_assets/stock_movements/tests/`

## Context

A school issues, returns, buys, transfers and counts consumables. Several people and several
modules change one balance: the store keeper, stock requests, purchase receipts, stock audits and
transport's vehicle spares. Four things can go wrong: two simultaneous issues take more than there
is, a repeated request posts twice, a balance no longer matches its history, or nobody can say what
the stock was worth on a past date.

## Decision

1. **One writer.** `post_movement` in `inventory_assets.services` is the only code that changes
   `stock_items.current_quantity` and `unit_cost`. `issue_stock` and `transfer_stock` go through
   the same code. Another module calls one of these three, or `record_posting` and
   `record_transfer`, which also say whether the movement is new. The API shows both columns
   read-only.
2. **Append-only movements.** Each change is one row of `stock_movements`, with a signed
   `quantity_delta`. The application role may only insert and read rows. A correction is another
   movement. A row that points at one (`stock_adjustments.movement_id`) has no database foreign
   key: PostgreSQL checks one with `SELECT … FOR KEY SHARE`, which needs the revoked UPDATE grant
   (as in ADR-0035). The movement is written in the same transaction and never deleted, so the
   reference cannot dangle.
3. **A stored balance, checked by the database.** The balance is on the item and equals the sum of
   its deltas. A CHECK refuses a negative one. Opening stock is a movement too.
4. **Moving average cost.** A purchase, an incoming transfer (at the source's average) and opening
   stock change the average: `(old quantity × old cost + quantity × price) / (old quantity +
   quantity)`, to two decimals, half up. With no stock or no cost before, the new price is the
   average. Without a price the average stays. Every other movement uses the current average.
5. **A past value needs one row.** Each movement keeps `balance_after` and `average_cost_after`.
   The value on a date is their product in the last movement at or before it. `moved_at` is read
   from the clock after the item is locked, so its order is the order of the balances.
6. **One row per item per campus.** A transfer writes `transfer_out` and `transfer_in` on two stock
   items with the same SKU and unit, joined by `transfer_id`.
7. **A repeated request posts once.** `Idempotency-Key` is required on both write routes. The
   lookup runs after the item is locked, and a partial unique index on tenant, key, item and type
   backs it up. The same key with other values is refused with 422, and so is a key that any other
   movement of the school holds, whatever its item, type or route. Two requests that share no
   item, sent with one key at the same instant, are both accepted: neither sees the other.
8. **A count reaches the ledger as a difference.** A stock audit never sets a balance. Each count
   is stored with the balance at the moment it was entered, and closing the audit requests an
   adjustment of counted minus expected. Another user approves it, and only then is a movement
   posted, so stock issued after the count stays issued.
9. **One lock order.** Staff → stock request → stock audit → stock adjustment → purchase order →
   invoice → asset → maintenance → stock items by id → number counters. Asset categories are locked
   alone, all of the school's by id, never with another row. Parent rows are locked
   `FOR NO KEY UPDATE` (`select_for_update(no_key=True)`), because a plain `FOR UPDATE` blocks the
   foreign-key checks of inserts. Status is read again after the lock. No advisory locks.
10. **A wrong opening cost is corrected by two movements** (added 2026-12-28). The opening stock is
    posted out at the wrong cost and in at the right one, so the average becomes exactly the right
    cost. It is allowed while every movement has `is_opening`: the opening balance and earlier
    corrections. These movements send no reorder notice.

## Alternatives considered

- **One table for assets and stock** — why not: half of the columns would be null on every row, and
  an asset has custody while stock has a balance.
- **One item master with a balance row per campus** — why not now: balance, shelf and reorder level
  belong to a campus, and most schools have one. Moving to it later splits one table.
- **Compute the balance from the movements on each read** — why not: a filter such as "below
  reorder level" would aggregate the whole ledger. A stored balance with one writer and a CHECK
  gives the same guarantee.
- **The shared idempotency replay (`replay_or_execute`) alone** — why not: two simultaneous
  requests both find no stored response, so both would post.
- **Recognise opening stock by its reason, or by being the only movement** — why not: a user can type
  the same reason on an adjustment, and the first correction would close the second. Opening balances
  recorded before the column were marked once, by a migration.
- **Set the balance to the counted quantity when an audit closes** — why not: it would erase every
  movement posted between the count and the close.

## Consequences

- Stock moved between counting a shelf and entering the count shows as a difference, so a count
  should be entered straight after counting.

- A module that uses stock calls `issue_stock` with its own record's id as the `reference`.
- The caller audits the movements it posts, not the service. A caller that may retry passes a
  `request_key` to `record_posting` or `record_transfer` and audits only when the result is new;
  the other three functions do not tell a replay from a new movement.
- A movement does not store whether a price was given. A retry that drops the price is refused,
  unless that price equals the average the movement left; then the first movement is returned.
- A transfer reads the destination campus without locking it, so a campus deactivated at the same
  moment can still receive that one transfer. This is accepted.
- Code that locks several of these rows follows the order in point 9, or two requests can
  deadlock.
- Rounding the average to two decimals means the value of stock can differ from what was paid by a
  few hundredths per unit.
- `moved_at` comes from the application server's clock. Servers whose clocks differ could record
  two movements of one item out of order; the balances stay right.

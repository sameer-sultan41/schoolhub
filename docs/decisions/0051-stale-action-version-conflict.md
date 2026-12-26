# 0051. An action on a record that moves through steps sends the version the user saw, and a stale one gets 409

- **Status:** Accepted
- **Date:** 2026-12-25
- **Enforced by:** `hr_leave/leave_requests/tests/test_endpoints.py` (a stale `level` on `:approve`, `:decide-as-admin`, `:reassign` and `:bulk-approve` is refused with 409 and changes nothing), `attendance/tests/test_leave_api.py` (a stale `level` on student `:approve` and `:reject` is refused with 409 and changes nothing), `certificates_documents/approvals/tests/` (the same for `:approve`, `:reject`, `:reassign` and `:bulk-approve` on a certificate), `inventory_assets/stock_requests/tests/test_endpoints.py` (a stale `updated_at` on a stock request's `:issue` is refused with 409 and changes nothing), `inventory_assets/purchase_orders/tests/` (the same on a purchase order's `:submit`, `:approve`, `:reject` and `:receive`)

## Context

A staff leave request stays `pending` while it moves from one approval step to the next. The
decision endpoints (`:approve`, `:reject`, `:decide-as-admin`, `:reassign`, `:bulk-approve`)
acted on whichever step was current when the call arrived. An approver whose queue still showed
step 1 could therefore decide step 2, including the final approval, without any error: the
existing refusal (`Conflict("This request was already …")`) checks the status, and the status
had not changed. Found in review of PR #224. Plan:
[`2026-12-25-hr-review-followups.md`](../superpowers/plans/2026-12-25-hr-review-followups.md).

## Decision

1. **The client sends the version of the record it showed the user, in the request body.** For a
   leave decision that is `level`, the request's `current_approval_level` as the user saw it. It
   is required, so a client that forgets it is refused instead of acting on whatever is current.
2. **The server compares it after locking the row** (`select_for_update`) and answers **409** when
   it no longer matches, before any other rule runs. The record is unchanged. The client reloads
   and shows the user the current state.
3. **A domain field is the version when one exists** (a step level, a status). Otherwise
   `updated_at` is the version. A batch action carries one version per item; a stale item is
   refused on its own, and the rest of the batch goes ahead.

## Alternatives considered

- **`If-Match` with an `ETag`, answered with 412 (RFC 9110).** This is the standard HTTP form of
  the same check. No endpoint in this API sends ETags yet, and a batch action needs one version
  per item, which a single header cannot carry. A body field also works the same way for the
  future mobile clients (invariant 7).
- **Refetching the queue more often (on window focus, on an interval).** It shortens the window
  in which the race can happen, but two people can still act within seconds of each other.
- **An optional version field.** A client that leaves it out silently gets the unsafe behaviour.

## Consequences

- A stock request's `:issue` sends `updated_at`, because its status stays `partially_issued` from one
  partial issue to the next. An `Idempotency-Key` that already succeeded is answered first, so a
  true retry still gets its first answer.
- Student leave sends `level` too: its `:approve` and `:reject` pass it to the same step engine
  (`attendance.services.decide_leave_step`, as `expected_level`).
- Certificate approvals keep their own steps, and send `level` the same way.
- `docs/deferred-work.md` already proposes `If-Match` / `expected_updated_at` for concurrent
  settings saves; that work should follow this ADR (a body version, 409).

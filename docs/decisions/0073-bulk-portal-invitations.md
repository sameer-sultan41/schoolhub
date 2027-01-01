# 0073. Parents are invited in bulk only from a reviewed list

- **Status:** Accepted
- **Date:** 2026-12-28
- **Enforced by:** `apps/api/apps/student_management/portal_invitations/tests/`: `test_review.py` (decisions 1 and 3), `test_send.py` (decisions 2 to 5), `test_concurrency.py` (decisions 4 and 6); `core/rbac/tests/test_invitations.py` (decisions 6 and 7); `tests/test_throttle_rates.py` (decision 8)

## Context

A school that imports 500 students had to invite each parent from the parent's own page. An
invitation opens a child's record to whoever reads the email, so a wrong address in an imported
register must not be mailed without somebody having looked at it.

## Decision

1. **Nothing is sent automatically.** Staff review a list that shows each parent, the address and
   the children the account opens, then choose who to invite.
2. **The approval covers what was shown.** Each row has a version made from the address and the
   children. The job skips a parent whose version differs when their turn comes.
3. **Only parents who are ready are sent to.** Two parents sharing an address are both held back.
   A live invitation is not replaced, and an account that was ever used is not invited again.
4. **Each parent is one transaction.** One refusal does not undo the others, and sending the same
   list again invites only those still left.
5. **The sender is checked again for each parent**: account, modules, key and record scope.
6. **An email the queue refuses is marked not delivered, and the error is raised.** The job stops
   there. A single invitation answers with a server error instead of "sent".
7. **Bulk emails use the `bulk` queue.** Password resets keep the `transactional` one to themselves
   and single invitations.
8. **The accept limit is 600 requests an hour for each network address.** One acceptance takes two
   requests, and many parents share a school's or a mobile carrier's address. This replaces the 60
   in [ADR-0033](0033-account-invitations-and-auth-email.md), decision 8. Links stay at 72 hours.

## Alternatives considered

| Decision | Rejected | Why |
| --- | --- | --- |
| 1 | Send after an import | A mistyped address would open a child's record to a stranger. |
| 2 | Send by filter, "all ready parents" | Parents added or changed after the review would be mailed unseen. |
| 2 | Compare `updated_at` | It changes with an unrelated edit, and not when a child is linked. |
| 3 | Pick one of two parents who share an address | The account opens one parent's children, and nothing says which parent reads that inbox. |
| 4 | One transaction for the batch | One refusal would undo it, and its locks would block staff for minutes. |
| 7 | Lower the priority inside one queue | The workers consume named queues and set no priorities. |

## Consequences

- The job result and its payload hold record ids and codes, never a name or an address.
- A parent edited between the review and the send is skipped, and has to be selected again.
- Parents without an email are counted but not reached. That needs SMS.

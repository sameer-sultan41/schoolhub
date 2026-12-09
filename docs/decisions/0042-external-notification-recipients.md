# 0042. `notify()` delivers to external email recipients through the same rows

- **Status:** Accepted
- **Date:** 2026-12-10
- **Enforced by:** `core/notifications/tests/test_external_recipients.py` (`test_external_recipient_gets_email_delivery_log`, `test_external_recipient_skips_in_app_and_preferences`, `test_external_rows_never_in_any_users_inbox`, `test_recipient_requires_exactly_one_target`, `test_school_override_template_used_for_external`, `test_db_check_rejects_row_with_neither_and_with_both`); the `notifications_one_recipient` CHECK constraint

## Context

Admissions emails applicants: "application received", "offer made", the tracking link. An
applicant has no user account. `notify()` reached only users: `Recipient` carried only a
`user_id`, and `notifications.user_id` was NOT NULL. The only path that sent to a raw
address was `send_auth_email` ([ADR-0033](0033-account-invitations-and-auth-email.md)),
which uses platform-only templates on purpose. Schools need to word their own applicant
emails, the same way they override every other notification.

## Decision

1. **`Recipient(user_id=None, email=None)`.** Exactly one is set; `__post_init__` raises
   `ValueError` otherwise, and an empty address counts as unset.
2. **The same `notifications` row, with a new target column.** `user_id` becomes nullable,
   `recipient_email varchar(254)` is added, and the CHECK `notifications_one_recipient`
   requires exactly one of them, so the database refuses what `Recipient` refuses.
3. **Email only.** `EXTERNAL_CHANNELS = {email}`. Every other channel the trigger declares,
   in-app included, gets a `skipped` delivery row with the reason "External recipient has
   no <channel> channel." (notifications.md §6: a send that did not happen is recorded).
4. **No preference lookup.** There is no user to hold a preference, and an applicant email
   is transactional, so external recipients never reach the preference resolver.
5. **Templates resolve exactly as for users**, through `templates.resolve()`, so a school's
   `notification_templates` override applies.
6. **The address is read from the row on every attempt.** The task payload carries only
   notification ids; `deliver_notifications` reads `recipient_email` from the row, retries
   included (notifications.md §3.4: the database is the source of truth).
   `delivery_logs.recipient_address` stays masked.
7. **The inbox is unchanged.** Every inbox read filters `user_id = <caller>`, which a NULL
   never matches, so an external row reaches no one's inbox, unread count or notice view.
8. **PII retention follows the source row.** `recipient_email` is personal data with no
   account behind it. Its lifetime is that of the row that caused the send (an application):
   when the producing module soft-deletes or purges that source row, it soft-deletes or
   purges the external notifications that carry its `source_type`/`source_id` with it. The
   communications retention class (12 months, `database-architecture.md` §5) still applies
   on top.

## Alternatives considered

- **Applicant emails via `send_auth_email`** — why not: its templates are platform-only and
  cannot be overridden by a school, and it writes no `notifications` record, which breaks
  notifications.md §3.4 (the database is the source of truth) and leaves no delivery log to
  answer "the applicant says they never got it".
- **A separate `external_notifications` table** — why not: it duplicates the dispatcher, the
  retries and the delivery logs. A nullable `user_id` plus `recipient_email` with a CHECK
  reuses all of it.
- **Creating a placeholder user per applicant** — why not: an account nobody signs in to,
  in a table every permission and audience query reads.

## Consequences

- A producer sending to an applicant passes `Recipient(email=...)`, and its trigger still
  needs an in-app template: the row's `title`/`body` are rendered from it.
- A trigger aimed at applicants must not also target staff: one `notify()` call renders one
  context for every recipient, so applicant and staff messages use separate triggers.
- `Recipient` strips the address and refuses a malformed one or one over 254 characters with
  `ValueError`, before anything is persisted.
- A phone-only applicant gets nothing until an SMS adapter exists and SMS joins
  `EXTERNAL_CHANNELS`.
- A new query that reads notifications for a person must filter on `user_id`, never assume
  it is set.

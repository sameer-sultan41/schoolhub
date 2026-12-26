# 0069. Changing a verified or rejected qualification returns it to pending

- **Status:** Accepted
- **Date:** 2026-12-27
- **Enforced by:** `staff_management/staff_qualifications/tests/test_endpoints.py`
  (`QualificationDecisionTests`)

## Context

HR can edit a qualification, and there is no way to delete one. An edit used to leave the decision
as it was, so a verified degree could be renamed, or lose its certificate, and still read "verified".
A rejected one could be corrected but never decided again.

## Decision

1. An edit that changes any stored value sets the record back to `pending` and clears who decided it
   and when. The audit row keeps the earlier decision.
2. A save that changes nothing keeps the decision, because a client may send values that did not change.
3. The edit locks the row and reads it again, so a decision made meanwhile is reset like any
   other and the audit row records it. The form warns as soon as it learns of one.
4. A record can now change while it stays `pending`, so `:verify` sends the `updated_at` the verifier
   saw and a changed record is refused with 409 ([ADR-0051](0051-stale-action-version-conflict.md)).

## Alternatives considered

- **Refuse edits once decided.** A wrong year on a verified record could then never be corrected.
- **Reset only for some fields.** Every field is something the verifier compared with the certificate.
- **A separate "reopen" action.** One more step and permission for the same result.

## Consequences

- Correcting a spelling mistake on a verified record means verifying it again.
- Staff documents are unaffected: they cannot be edited.

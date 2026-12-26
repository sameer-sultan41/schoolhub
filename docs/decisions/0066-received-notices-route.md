# 0066. A recipient reads the notices sent to them on their own route

- **Status:** Accepted
- **Date:** 2026-12-26
- **Enforced by:** `communication/my_notices/tests/test_endpoints.py`, and `DefaultRoleReadKeyTests`
  in `apps/api/tests/test_endpoint_contracts.py`

## Context

A notice can go to every member of staff, and can ask each of them to acknowledge it. Most staff roles
could do neither: `communication.notice.view` is the authors' and approvers' list, and shows drafts and
notices waiting for approval.

## Decision

1. `GET /my-notices` and `GET /my-notices/{id}` return the published notices that reached the caller,
   under `communication.received-notice.view`. Every tenant role holds it.
2. The answer is the `PortalNotice` shape for everyone, an author included.
3. The route ignores the role's record scope. `all` would add notices sent to others, and `assigned`,
   which teachers have, would hide the caller's own.
4. `POST /notices/{id}:acknowledge` keeps its URL and finds the notice the same way, so someone who was
   not sent it gets a 404.
5. `communication.notice.view` stays the authoring view. The parent portal still reads `GET /notices`,
   which narrows families to the same rows.

## Alternatives considered

- **Give `communication.notice.view` to all staff.** Every draft would be visible to the whole school.
- **Narrow `communication.notice.view` by role for staff.** One key would mean three things, and
  teachers and reception would lose what the module doc gives them.
- **Read under `communication.notice.acknowledge`.** A read gated on a write verb.

## Consequences

- Existing schools get the key with the next migrate (ADR-0036). A school's custom roles do not; an
  administrator adds it.
- Acknowledging a draft is now a 404 for staff, where it was a 422.

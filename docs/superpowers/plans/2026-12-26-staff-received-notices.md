# Staff can open and acknowledge the notices sent to them

**Work tier:** 2

**Goal:** Every staff member can read and acknowledge a published notice that was sent to them, and still cannot see drafts. Finding M20 of the Phase 2 exit audit (#277).

## What is wrong today (origin/main `e9c44fad3`)

- `communication/audience.py` `_resolve_staff` sends a notice to every staff role.
- `communication.notice.acknowledge` goes to the school admin, principal, teacher, reception and the portal roles only (the school owner holds every tenant key). `communication.md` §4 says "staff roles".
- `:acknowledge` finds the notice through the scope of `communication.notice.view`, so the acknowledge key alone would answer 404.
- `communication.notice.view` shows a staff caller every notice, drafts and those pending approval included. Giving it to all staff would show drafts to the whole school.
- No staff screen has an Acknowledge button. Only the parent portal does.

## Design

1. **Keys.** New read key `communication.received-notice.view`, for `ALL_TENANT_ROLES`. `communication.notice.acknowledge` goes to `ALL_TENANT_ROLES` too. `communication.notice.view` does not change.
2. **API.** `GET /api/v1/my-notices` and `GET /api/v1/my-notices/{id}`, in a new package `communication/my_notices/`, named like `/my-assets` and `/my-certificates`. Always the `PortalNotice` shape and `PortalNoticeFilterSet`.
3. **Record scope.** `MyNoticeViewSet.get_queryset` does not call the mixin's scoping: `Notice` has no `assigned` rule, so a teacher at that scope would get nothing. It starts from the helper in point 5, as `MyAssetViewSet` does.
4. **`POST /notices/{id}:acknowledge`** keeps its URL and moves to `MyNoticeViewSet`, with its own key. The viewset's read key is held by the same roles, which `DefaultRoleReadKeyTests` requires. A caller who was not a recipient gets 404 instead of a success that recorded nothing. Acknowledging a draft changes from 422 to 404 for staff.
5. **One helper** (`notices/services/received.py`, `received_notices(user)`): alive, published, `Notice.filter_owned_by_user`, with the caller's own `acknowledged_at`. The portal branch of `GET /notices` uses it too.
6. **Dashboard.** A "My notices" tab after "Notices" (`/communication/my-notices` and `/communication/my-notices/[noticeId]`), gated on the new read key. The portal's two components move to `features/received-notices/` and take their paths, readers and empty text as props. The portal stays on `GET /notices`.
7. **Text.** Shared strings stay under `portal.notices`; the staff title and empty state are new, in both languages.
8. **ADR-0067:** a recipient reads received notices on their own route; `notice.view` stays the authoring view.
9. **Docs.** `communication.md` §4, §16 and §20, `project-status.md`, the expired-notices entry in `deferred-work.md` (now staff too), and the comments in `permissions.py` and `notices/viewset.py`.

## Alternatives considered (why not)

- **Give `communication.notice.view` to every staff role.** Shows drafts and unapproved notices to all staff.
- **Narrow `communication.notice.view` by role for staff.** Teachers and reception would lose what §4 gives them, and one key would mean three things.
- **Read under the acknowledge key.** A read gated on a write verb (L55), and a custom role without it could not read its own notices.
- **Stop sending notices to roles that cannot open them.** The school chose "all staff"; dropping people silently defeats an acknowledgement.
- **Acknowledge from the notification inbox.** The inbox row does not say whether a notice asks for it.
- **Move the portal to `/my-notices` as well.** Same rows and shape for families, so no benefit, and #270 and #285 edit the same mocks.

## Out of scope

- Announcements: staff get the full text in their inbox and nothing asks them to confirm it.
- The acknowledgement reminder, already in `docs/deferred-work.md`.
- Custom roles: they do not get the new key by themselves. The PR says so.

## Tests

| Lane | Proves |
| ---- | ------ |
| Backend | Each role in `ALL_TENANT_ROLES`, with default grants, lists, opens and acknowledges a notice it received |
| Backend | The same for teacher and class_teacher at scope `assigned`, and one role at `campus`; fails on a return to `super().get_queryset()` |
| Backend | With a delivery row planted for the caller: a draft, a pending notice and another tenant's published notice are missing from the list and 404 on detail and `:acknowledge` |
| Backend | A holder of `notice.view` at `all` gets only their own from `/my-notices`, in the portal shape |
| Backend | A non-recipient's `:acknowledge` is 404 and writes nothing; a second one changes nothing |
| Backend | The list's query count does not grow with rows |
| Jest | Tab order and sidebar include My notices; an owner still lands on Notices; an accountant lands on My notices; Acknowledge goes after success and stays after a failure |
| E2E mocked | An accountant with only the real role's keys opens My notices and acknowledges one; the stub refuses `/notices` without `notice.view` |

## Steps

- [x] Backend: keys, helper, viewset, routes, contract, tests.
- [x] Dashboard: services, moved components, tab, pages, both languages, Jest.
- [x] E2E mock and journey, ADR, docs.
- [ ] `change-reviewer`, then the PR.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-26
- **Verdict:** REVISE — right approach; the grant fails `DefaultRoleReadKeyTests`, and scope `assigned` would still get 404 unless the new reads bypass the mixin's scoping
- **Findings addressed:** all. New read key and viewset (contract test, L55); scoping bypass stated, with tests at `assigned` and `campus`; planted delivery rows in the negative tests; `/my-notices`; the portal stays on `GET /notices`; tab after "Notices" with the pinned tests updated; ADR-0067; docs, strings and mock keys listed
- **Unresolved:** none

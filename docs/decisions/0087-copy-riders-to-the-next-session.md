# 0087. Riders are copied to the next session by a person, one route at a time

- **Status:** Accepted
- **Date:** 2026-12-28
- **Enforced by:** `transport/assignments/tests/test_session_copy.py`, `transport/tests/test_concurrency.py`, `apps/dashboard/src/features/transport/assignments/__tests__/copy-riders-dialog.test.tsx`

## Context

A ride belongs to one academic session and ends with it. Nothing carried it over, so on the first
day of a new year every driver's list was empty, and every rider had to be entered again.

## Decision

1. A transport manager copies one route at a time. The request names the session to copy from and the
   one to copy to. The riders are those still riding on the old session's last day, so it also works
   after that session has ended or closed.
2. `GET /student-transport-assignments:copy-riders` checks each rider and `POST` copies the ones
   chosen, at most 100. Both ask the same function. The copy asks it again under the locks of every
   other new ride, so the copy decides.
3. A copied ride keeps its route and stops. It follows every rule of a new one: enrollment, campus,
   seats, approval and the confirmation notice. A rider whose stop was deleted is refused.
4. The first day is the later of the new session's first day and today, and can be changed.
5. A student with any ride or request in the new session, even an ended one, is reported as
   `already_assigned`. A second run is safe, and does not put back a student who left the bus. A
   rejected or deleted ride does not count.
6. The check looks at each rider alone. Who gets the last seats depends on who is ticked, so the
   dialog shows the free seats and warns when more riders are ticked.

## Alternatives considered

- **Copy silently at promotion.** Routes and addresses change over the year, and a full bus needs a
  person to choose.
- **Copy every route at once.** The list would be too long to review, and one request would hold many
  routes' locks.
- **Let a ride run across sessions.** Enrollment, billing and seats are all counted by session.

## Consequences

- Students must be promoted first. The rest are refused, and a later run picks them up.
- Once the session has started the default first day is today, so days already ridden are not charged.
  The dialog says so and asks for an earlier day if the students have been riding.
- A rider moving to another route is unticked and assigned there by hand.
- Riders for a school's first set-up still have to be entered: see `docs/deferred-work.md`.

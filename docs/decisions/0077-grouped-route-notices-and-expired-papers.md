# 0077. A route's changes are told once, after a quiet period, and expired vehicle papers only warn

- **Status:** Accepted
- **Date:** 2026-12-28
- **Enforced by:** `transport/tests/test_notifications.py`, `test_reminders.py`, `test_concurrency.py`,
  `transport/routes/tests/test_allocation.py`

## Context

The stop editor saves one stop at a time, and every save told the whole route. A manager who moved
ten stops for Ramadan sent each family ten identical emails that did not give the new time. Families
who learn to ignore transport messages also miss a delay alert.

Two staff notices could go quiet. A vehicle's insurance or fitness was last mentioned 7 days before it
expired. The daily notices went out in one hour only, so a worker that was down for that hour, or
leave approved after it, meant no notice that day.

## Decision

1. A change to a route's stops, times or shift sets `routes.families_notice_due_at` 15 minutes ahead,
   in the same transaction. Each further change moves it.
2. Each change also queues a task for that moment. The task claims the mark with one conditional
   update (`families_notice_due_at <= now`), so a task from an earlier change does nothing, and of two
   workers only one sends. The claim and the notices commit together, so a failure leaves the mark.
3. The hourly transport sweep sends the marks whose task was lost, at any hour.
4. Each person gets one notice per route. It lists only their own riding children, each with the
   pickup and drop stop and time.
5. A vehicle's expired insurance or fitness is a warning on the route, kept apart from
   `uncovered_reasons`, because those say the route cannot run. The vehicle can still be allocated.
6. Insurance and fitness are told again on the day they expire, then weekly until renewed.
7. Staff notices go out in every hourly pass from 05:00 to 17:59 school time. The claims that already
   exist keep a later pass from repeating one. Passes that overlap take turns on a lock per school,
   because the uncovered-route notice has no claim, only a check that it was not sent today.

## Alternatives considered

- **A "Tell families" button.** It can be forgotten, and then a child waits at the wrong time.
- **Only the sweep, with no task.** Families would wait up to an hour more, and the sweep would have to
  run every few minutes for every school.
- **Only the task, with no mark.** A task held in the broker can be lost, and nothing would know.
- **Cancelling the earlier task on each change.** Celery's revoke is held in the workers' memory, so it
  can be lost too. A task that checks the mark needs no cancelling.
- **Refusing a vehicle with expired papers.** A renewal is often in hand while the date in the system
  is old, and a refusal would leave the route with no bus. A driver's expired licence still refuses.

## Consequences

- News of a stop change arrives 15 minutes later. Trouble on the day uses the delay alert, which is
  sent at once.
- Someone who keeps editing holds the notice back until they stop.
- The 15 minutes stay below the Redis broker's one-hour visibility timeout. A longer quiet period than
  that would deliver each task more than once.

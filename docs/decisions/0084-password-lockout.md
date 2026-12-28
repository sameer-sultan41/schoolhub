# 0084. Wrong passwords lock an account for a while, never for good, and no answer says so

- **Status:** Proposed. It waits for the user to confirm two risks: a persistent stranger can keep an
  account locked, and failures in a row are not capped at 100 (decision 4 and the
  first consequence)
- **Date:** 2026-12-28
- **Enforced by:** `core/rbac/tests/test_password_lockout.py`, `tests/test_throttle_rates.py`

## Context

Sign-in was limited per IP address only, so an attacker with many addresses could guess one
person's password without limit. [auth-and-rbac §1](../02-architecture/auth-and-rbac.md) and SEC-01
ask for a limit per account with a growing delay. Unlike a second-factor failure, a password failure
needs no secret: anyone who knows an email address can cause it.

## Decision

1. **A temporary lock.** Ten wrong passwords in a row lock the account for 60 seconds. Each further
   one after a lock ends doubles it, up to 15 minutes. Tries during a lock are refused and not
   counted. After 24 hours without a failure the count starts again. The numbers are the
   `PASSWORD_*` constants in `config/settings/base.py`.
2. **Kept on the `users` row** (`password_failed_attempts`, `password_last_failed_at`) and counted
   under its row lock, because production Redis evicts keys. The end of a lock is worked out from
   the two.
3. **A sign-in, a password reset, an accepted invitation or a password change ends it.** A platform
   operator has no reset by email, so `create_platform_admin --unlock-password` does it for them.
4. **No permanent lock.** At the longest lock one account gets at most 96 guesses a day. This passes
   the 100 failures in a row of NIST SP 800-63B §5.2.2 on purpose: at that limit a stranger could
   shut a principal out until someone at SchoolHub acts. The second factor, whose failures need the
   password first, keeps its permanent lock.
5. **The answer never says so.** A locked account gets the 401 of a wrong password or an unknown
   address, even for the right password. The sign-in page says after every refusal that several
   wrong tries pause sign-in for up to 15 minutes.
6. **A refusal costs the same number of password hashes** for a locked account, an open one and an
   unknown address: one. The password is checked before any row is locked; the count, the lock and
   the stored hash are then read again on the rows, locked in one order. A stored hash that needs
   Django's upgrade gets it only then, at a successful sign-in.
7. **A signed-in person's current password has its own limit,** `PasswordCheckThrottle`, 10 an hour
   per user, on `change-password`, `/auth/mfa:enroll` and `/auth/mfa:disable`. A stranger's guesses at sign-in must not
   stop the holder from changing the password.

## Alternatives considered

- **`django-axes`.** It counts by username, address or both. One address here can belong to accounts
  at several schools, which it cannot tell apart.
- **Count in Redis,** as a throttle on the typed address would. A lock could be evicted early, and a
  password reset could not end it.
- **Answer 429 with the wait during a lock.** Clearer for the person, but it tells anyone which
  addresses have an account.
- **A permanent lock lifted by an administrator.** See point 4.
- **Device cookies (OWASP) now.** They stop a stranger from locking out a browser that has signed in
  before, but need a second signed cookie through the dashboard's proxy and an answer for clients
  that keep no cookies. Deferred.
- **A captcha after several failures.** It needs an outside provider and does not work for the
  future mobile apps.

## Consequences

- A stranger who keeps trying can keep an account locked. The holder can end the lock with a password
  reset, but it can start again, until device cookies exist (`docs/deferred-work.md`).
- An address with accounts at several schools costs one hash for each when the school is not named,
  so its answer is slower than an unknown address's.
- Refusals still differ in their queries. An unknown address costs one lookup; a real account adds a
  savepoint and a locking read, a counted failure adds an update, and the failure that starts a lock
  adds the event's insert. These are far shorter than a hash, but not nothing.
- The failure that starts a lock writes one `auth.password.locked` security event. Nobody is told.
- The sign-in page names the 15 minutes, so a change of `PASSWORD_LOCKOUT_MAX_SECONDS` changes
  `auth.login.pauseHint` in both languages.

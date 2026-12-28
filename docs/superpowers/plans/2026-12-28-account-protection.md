# Wrong passwords lock an account for a while, and a school keeps its last owner

**Work tier:** 2

**Goal:** Someone guessing one account's password is slowed down whatever address they come from, and no staff exit or delete can leave a school without an owner. Closes two gaps the [Phase 2 exit audit](../../07-quality/2026-12-phase-2-exit-audit.md) and `deferred-work.md` list: "Password attempts have no per-account lockout" and "An exit does not protect the last owner".

## What is wrong today (origin/main `9e21ac0c5`)

- `POST /auth/login` is limited only per IP address (`AuthEndpointThrottle`, 10 a minute). An attacker with many addresses can guess one owner's password without limit. `auth-and-rbac.md` §1 promises "rate-limited login (per-account and per-IP); lockout with exponential backoff".
- `change-password` and `/auth/mfa:enroll` check the current password with the same per-IP limit only, so a stolen access token can be used to guess it.
- `role_assignments._assert_owner_remains` guards role changes only. `end_staff_access` (used by staff `:exit` and `DELETE`) deletes the role rows itself, so a school's only owner can be exited or deleted. Nobody in the school could then give the role back.

## Design

### Password lockout (`core/rbac/password_lockout.py`, new)

1. **Two columns on `users`**: `password_failed_attempts` (smallint, database default 0) and `password_last_failed_at`. Migration `0009`. They are in the row because production Redis evicts keys. The end of a lock is worked out from the two, so no third value can disagree with them.
2. **Rule.** Ten wrong passwords in a row lock the account for 60 seconds. Each further wrong password after a lock ends doubles it, up to 900 seconds. Attempts during a lock are refused and not counted. After 24 hours without a failure the count starts again, so one typo a week after an attack does not cost 15 minutes. A right password, a password reset, an accepted invitation or a password change sets the count to 0. The four numbers are plain constants in `config/settings/base.py`, not environment variables.
3. **Bounded arithmetic.** The exponent is capped before it is applied, and the stored count stops at a ceiling. The existing second-factor formula overflows after about 50 doublings; it is safe there only because a permanent lock comes first.
4. **No permanent lock.** Anyone who knows an email address can cause these failures, unlike second-factor failures, which need the password first. At the longest lock an attacker gets at most 96 guesses a day on one account, about 35,000 a year. This goes past NIST SP 800-63B's limit of 100 failures in a row, on purpose: that limit would let a stranger shut a principal out until someone at SchoolHub acts. Two-factor sign-in, which a parallel change opens to school staff, is the protection for an account that needs more.
5. **What stays possible (this and the missing cap in point 4 wait for the user to confirm them; ADR-0084 is Proposed until then).** A stranger who keeps trying can keep an account locked for as long as they try. The holder can reset the password, which ends the lock, but it can start again. OWASP's answer is a device cookie, which gives a browser that has signed in before its own count. It is not built now and goes to `deferred-work.md`.
6. **The answer never says so.** A locked account gets the same 401 `invalid_credentials` as a wrong password or an unknown address, even for the right password; otherwise the lock would reveal which addresses exist. The sign-in page adds one sentence after its current text, for every refusal: after several wrong tries sign-in pauses for up to 15 minutes; wait, or reset the password.
7. **One hash per account, none under a lock.** Today a wrong password for a real address costs two hashes and an unknown address one, so the time differs. `IdentifierBackend.authenticate` changes to:
   - read the candidates and run one `check_password` for each, locked or not, with no row lock; run the dummy hash only when there is no candidate;
   - then lock the rows in primary-key order (`select_for_update(of=("self",), no_key=True)`) and look again: the password hash is unchanged, the account is active, and it is not locked. Only then count, clear or accept.

   *Amended after the change review:* `User.check_password` saves an upgraded hash, which locks the row early and can deadlock for an address at several schools. The check uses `verify_password`, and a successful sign-in upgrades the hash once the rows are locked.

   Guesses are still counted one by one, a right guess is refused once a lock has started, and no request holds a lock while it checks a password. An address with accounts at several schools still costs one hash for each; the ADR records it.
8. **One address at several schools:**

   | The password matches | Result | Counted |
   | -------------------- | ------ | ------- |
   | No candidate | 401 | Every active candidate that is not locked |
   | One active, unlocked account | Signed in | That account goes to 0; the others are untouched |
   | One active, locked account | 401 | Nothing |
   | Several active accounts, locked or not | "Which school" refusal, as today | Nothing |
   | Only inactive accounts (a deleted one is never a candidate) | 401 | Nothing |

   `AmbiguousPrincipal` is raised outside the transaction block.
9. **The signed-in password check is separate.** `change-password` and `/auth/mfa:enroll` do not use this count: a stranger's guesses at the sign-in page must not stop a signed-in person from changing their password. They get a throttle per user instead, `PasswordCheckThrottle` (10 an hour, keyed on the user), beside the one per address. It answers the usual 429.
10. **Platform operators** cannot reset a password by email, so `create_platform_admin --unlock-password` clears the count, with an audit event, as `--unlock-mfa` does.
11. **Audit.** The failure that starts a lock records `auth.password.locked` with the user id, once per lock, besides the existing `auth.login.failed`.
12. `seed_e2e_data` clears both columns when it re-seeds an account.

### The last owner

1. `role_assignments` gets a public `assert_owner_remains_without(user)`: nothing when the user is not a school-wide owner; otherwise it locks the owner rows in primary-key order, as the role check does, returns if the user is not active, and raises `LastSchoolOwner` (409 `last_school_owner`) when no other active owner is left. `_assert_owner_remains` and it share one query.
2. `end_staff_access` calls it before it changes anything. That is the one function both `:exit` and `DELETE` use, and it covers the branch for a login shared with a guardian or student.
3. The staff exit dialog shows the API's English text for every refusal. It changes to use the translation for the role refusals (`roleRefusal`, whose `errors.last_school_owner` exists in both languages), as the staff role dialog does, and keeps the API's text for the rest. *Amended while building: translating every code would replace the clearance refusals, which name what to settle first, with a general sentence.*

## Alternatives considered (why not)

- **`django-axes`.** It counts failures by username, address or both and adds its own tables, middleware and backend. Our backend matches one address to several schools' accounts, which it cannot tell apart, and the row-lock pattern is already here for the second factor.
- **Count in Redis.** Production Redis evicts keys, so a lock could disappear early.
- **A throttle keyed on the typed address.** It limits guesses without a column, but it cannot be cleared by a password reset, it is lost on eviction, and it would treat an unknown address and a real one differently once tuned.
- **Answer 429 with a wait time during a lock.** Clearer for the person, but it tells anyone which addresses have accounts.
- **OWASP device cookies now.** They stop a stranger from locking a known browser out. They need a second signed cookie through the dashboard's proxy and an answer for JSON clients. Worth it once a school reports the problem.
- **Share the count with the signed-in password check.** See point 9.
- **A captcha after several failures.** It needs an outside provider and does not work for the future mobile apps.
- **A permanent lock lifted by an administrator.** See point 4.
- **Block the exit of an owner always.** A school must be able to let one of two owners go.

## Out of scope

- An email to the account holder when a lock starts, and device cookies. Both go to `deferred-work.md`.
- Binding the second-factor challenge to the password, and paging someone on a lock (both already deferred).

## Tests

| Lane | Proves |
| ---- | ------ |
| Backend | Ten wrong passwords lock the account; the right one is then refused with a body identical to an unknown address's; it works after the lock ends and sets the count to 0 |
| Backend | Each later failure doubles the lock up to the cap; tries during a lock change nothing; the 60th failure and a count at the ceiling still answer 401; 24 quiet hours start the count again |
| Backend | The number of hashes is 1 for an unknown address, a wrong password and a locked account |
| Backend | Every row of the several-schools table |
| Backend | A reset, an accepted invitation, a password change and `--unlock-password` clear a lock |
| Backend | A locked account's holder who is signed in can still change the password; the 11th password check in an hour gets 429 for that user only |
| Backend | A lock writes one `auth.password.locked` event, which is kept although the sign-in is refused |
| Backend (concurrency) | Two wrong guesses at once count as two; a right password checked before a lock began is refused once it has |
| Backend | `:exit` and `DELETE` of the only owner answer 409 and change nothing; with a second active owner both work; an invited, not yet active second owner does not count; a campus-scoped owner does not count; an owner whose login is shared with a guardian is protected too |
| Backend (concurrency) | Two owners exited at once: one succeeds, the other gets the 409 |
| Jest | The sign-in page's error names the pause and the reset; the exit dialog shows the last-owner refusal in Urdu and stays open |

## Steps

- [x] Lockout module, migration, settings, backend, throttle, command, clears, seed, tests; the `AuthEndpointThrottle` docstring.
- [x] Owner guard and tests; `:exit` and `DELETE` document the 409, and the contract and client are regenerated.
- [x] Sign-in text in both languages, exit dialog, Jest.
- [x] Docs: `auth-and-rbac.md` §1, `security.md`, `tenancy.md`, `staff-management.md`, ADR-0084 (lockout without a permanent lock or a visible answer), `deferred-work.md`.
- [ ] The audit's rows (the main session).
- [x] `change-reviewer`, and its findings fixed.
- [ ] The PR.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-28
- **Verdict:** REVISE. Right approach; fix the two timing leaks, the overflow at 51 failures, the stranger lockout and the missing operator unlock.
- **Findings addressed:** all. Hashing moved out of the lock and to one per account, the arithmetic is bounded, the count expires after a quiet day, operators get `--unlock-password`, the several-schools outcomes are a table, the signed-in check has its own limit, and the exit dialog's text is translated.
- **Unresolved:** the user has not yet confirmed two accepted risks: a persistent stranger can keep an account locked until device cookies exist, and guesses are not capped at 100 in a row.

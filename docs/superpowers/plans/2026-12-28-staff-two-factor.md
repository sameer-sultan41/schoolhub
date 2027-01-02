# School staff can turn on two-factor sign-in

**Work tier:** 2

**Goal:** A school owner, principal or any other staff member can protect their account with an authenticator app, turn it off again, and get back in when they lose their phone. This is the rest of finding M29 of the [Phase 2 exit audit](../../07-quality/2026-12-phase-2-exit-audit.md) (SEC-06).

## What is there today (origin/main `9e21ac0c5`)

- `core/rbac/mfa.py` has the whole mechanism: encrypted secret, recovery codes, replay check, lockout. Sign-in already asks any user with `mfa_enabled` for a code, and the dashboard has `/mfa/verify`.
- `/auth/mfa:enroll`, `:confirm` and `:disable` answer 404 to a school's user. `:disable` never succeeds for anyone.
- `/mfa/enroll` in the dashboard is written for a platform operator. The account page (`features/account`) has no security section for this.

## Design

### API

1. **Who.** A new permission class `IsStaffOrPlatformUser` replaces `IsPlatformUser` on `:enroll` and `:confirm`. A guardian or student (restricted principal) still gets 404. `:disable` is open to any school user whose factor is on, so a login that is also a parent's can always turn off what it turned on. Impersonation is refused with 403 on all of them.
2. **A half-finished enrolment ends with the password.** `confirm_password_reset` and `accept_invitation` call `mfa.drop_pending_enrolment`, as a password change does. Otherwise someone who knew the old password could start enrolling, wait for the owner's reset, and confirm with an access token that is still valid.
3. **`POST /auth/mfa:disable`** takes `current_password` and `{code | recovery_code}`. The password is checked first, so a stolen session cannot use up the attempts and lock the owner out at sign-in. The code goes through `mfa.verify` or `mfa.use_recovery_code` and shares the per-account limit. `mfa_enabled` is read under the row lock; 409 `mfa_not_enabled` when it is off. A platform user is refused with 403 before the body is validated.
4. **Refusals are returned, never raised** (`refusal_response`), on every route here that counts attempts: a raised error rolls back the count under `ATOMIC_REQUESTS`.
5. **Turning it on ends the person's other sessions.** After `:confirm`, every refresh token except the new one is revoked, so a stolen password-only session does not outlive it.
6. **`POST /staff/{id}:reset-mfa`**, key `staff.staff.update`: for a colleague who lost both the phone and the codes.
   - It takes the staff row lock and re-reads the caller's scope, as the role routes do, and runs the same checks as `account_for_role_change`: an exited staff member, no login, and a login shared with a guardian or student are refused as there.
   - `assert_covers_held_roles` applies, with a message the caller supplies: nobody resets an account holding a role beyond their own. In practice an owner can reset everyone, and HR or an administrator can reset teachers.
   - Not on oneself (409 `own_mfa_reset`). Refused under impersonation (403), which amends ADR-0037.
   - It turns the factor off, ends every session of the person and is audited.
7. **`GET /staff/{id}`** gains `can_reset_mfa` (true or false), computed only on the detail: the factor is on, and this caller may reset it by the rule in point 6. It is not a plain `mfa_enabled`, which would tell HR which owners have no second factor. It stays out of the list and out of audit rows.
8. **`manage.py reset_school_user_mfa --school <slug> --email <email>`**, with `--unlock` to lift only the second-factor lock and keep the factor: for a school whose only owner lost everything. The part it shares with `create_platform_admin` moves into one helper.
9. **An email to the account holder** when two-factor is turned on, turned off or reset, sent by a new task on commit. "Turned on" and "reset" say what to do if it wasn't them: reset the password, then ask another owner or SchoolHub support to reset two-factor. Platform operators get none, as today.
10. **The authenticator entry names the school.** The issuer is the school's name (without colons) for a school user and stays "SchoolHub" for an operator, so one address at two schools gives two entries a person can tell apart.
11. **Security events carry the school**: `tenant=request.user.tenant` on `auth.mfa.*`, because these views run before a tenant is bound.
12. **No migration.** The parallel lockout branch owns `core/rbac` 0009. Whichever merges second regenerates the contract.
13. **Optional for everyone.** No school policy that requires it yet: a school that locks its staff out in week one is worse off.

### Dashboard

1. **Account page, "Two-factor sign-in" card** for staff: on or off, with one button.
   - Turning on uses the existing steps (password, QR code and key, first code, ten recovery codes, a tick to confirm they are saved), moved out of `mfa-enroll-form.tsx` into a component both places use.
   - That component never clears the query cache. The operator page keeps its own `clear()`. The account page refreshes the current user only after the tick, and the open steps are held above the on/off branch, so the codes, which are shown once, cannot vanish when the user record reloads.
   - It says that other devices are signed out.
   - Turning off asks for the password and a code or a recovery code.
2. **Staff sheet:** "Reset two-factor sign-in" when `can_reset_mfa` is true, hidden in a support session. The confirm dialog says to have the person change their password too if someone else may know it.
3. **Texts** that say "operator" or "console" to a school user are changed: the lock message, the enrolment subtitle and button, and the API's `permanent_detail`. A school user is told to ask a colleague who manages staff, or SchoolHub support.

### Changed while building

- **The screens and emails say "two-step sign-in"**, the name the dashboard already used at sign-in, not "two-factor sign-in".
- **The card is hidden in a support session.** The password form above it already shows a notice that covers both.
- **The lock message is the same for everyone.** `/mfa/verify` can't tell an operator from a school user before the code is accepted.

## Alternatives considered (why not)

- **Owners only.** A principal, accountant or HR officer can read as much as an owner. The code is the same for all staff, and opting in is each person's choice.
- **Guardians and students too.** They sign in rarely, often on shared phones, and a lost phone would send every parent to the school office.
- **`:disable` with only a password, or only a code.** With only a password, whoever stole it could remove the protection against exactly that. With only a code, a stolen session could lock the owner out by guessing.
- **A new permission key for the reset.** It would need a grant in every existing school; the role-coverage rule already decides who may act on whose account.
- **SMS codes.** No SMS provider is chosen (M2), and app codes cost nothing per sign-in.
- **Require it for owners from day one.** See point 13.

## Out of scope

- The per-school policy; new recovery codes without turning it off and on; "remember this device"; a reminder for owners on the dashboard home. All go to `deferred-work.md`.

## Tests

| Lane | Proves |
| ---- | ------ |
| Backend | A staff member enrols, confirms, signs in with a code, and turns it off with the password and a code, and with a recovery code; a wrong password or code leaves it on; a wrong code is counted although the request is refused |
| Backend | An enrolment started before a password reset cannot be confirmed after it |
| Backend | A guardian and a student get 404 on `:enroll` and `:confirm` (replacing `test_tenant_user_cannot_enroll`); a shared login can turn it off; impersonation 403; a platform user still cannot turn it off, also with an empty body; an operator still enrols |
| Backend | `:confirm` ends the person's other sessions and keeps the new one |
| Backend | Reset: an owner resets a teacher (sessions ended, next sign-in needs only the password); HR cannot reset an owner; not oneself; not under impersonation; another school's staff 404; a campus-scoped caller cannot reach other campuses; no login and a guardian's login refused |
| Backend | `can_reset_mfa` agrees with what `:reset-mfa` answers for each of those callers, and is absent from the list |
| Backend | The command resets and unlocks the right school's account when two schools share the address |
| Backend | Each change sends the holder one email, and an audit event that names the school (with a real bearer token) |
| Backend | The issuer for a school user and for an operator |
| Jest | The card's states; inside `AudienceGate` with a real `QueryClient`, the recovery codes stay on screen while the current user reloads as enabled; turning off with a wrong code keeps the dialog open; the reset button's conditions |
| E2E mocked | A staff member turns it on from the account page, then off |
| E2E live | A dedicated seeded owner, whose factor the seed clears, turns it on, signs in with the next step's code, and turns it off with a recovery code (each code works once per 30 seconds). Leftovers of a failed attempt are cleared through `:reset-mfa` first |

## Steps

- [x] Backend, contract, tests.
- [x] Dashboard, Jest, E2E.
- [x] Docs: `auth-and-rbac.md` §1, `staff-management.md` (§4, §16), ADR-0085 with the sole-owner recovery route, an ADR-0037 amendment, `security.md` SEC-06, `e2e/AGENTS.md`'s sign-in count, `deferred-work.md`, `project-status.md`. The audit's M29 is updated by whoever edits that report.
- [x] `change-reviewer`, and its findings fixed.
- [ ] The PR.

## Independent review

- **Reviewer:** plan-reviewer agent, 2026-12-28
- **Verdict:** REVISE. Right approach; an unconfirmed enrolment must die with a password reset, the colleague reset must refuse impersonation, the recovery codes must survive on the account page, and the live test needs its own owner and code plan.
- **Findings addressed:** all. The four High ones are points 2 and 6 of the API design, point 1 of the dashboard design and the live test row. Turning it off asks for the password and a code, turning it on ends other sessions, and the home reminder is deferred.
- **Unresolved:** the user has not yet confirmed offering it to all staff instead of owners only. It is optional, and narrowing it later is one permission class.

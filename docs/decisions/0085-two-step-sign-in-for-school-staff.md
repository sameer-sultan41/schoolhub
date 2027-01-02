# 0085. Any staff member can turn on two-step sign-in, and only someone who covers their roles, or SchoolHub, can reset it

- **Status:** Proposed. It waits for the user to confirm offering it to all staff instead of owners only
- **Date:** 2026-12-28
- **Enforced by:** `apps/api/core/rbac/tests/test_school_mfa.py`, `apps/api/apps/staff_management/staff/tests/test_reset_mfa.py`, `apps/api/apps/platform_admin/tests/test_impersonation.py` (`test_impersonated_reset_of_a_colleagues_mfa_forbidden`), `e2e/tests/live/two-step-sign-in.spec.ts`

## Context

The second factor (TOTP, `core/rbac/mfa.py`) was built for platform operators. SEC-06 asks for it
for a school's owners and administrators too. Those accounts read every child's record and the
school's money, and a stolen password was enough to open one. Opening enrolment also needs a way
back in: an operator's lost factor is reset from the server, but a school has many more people who
lose phones, and most of them have a colleague who can vouch for them.

## Decision

1. **Every staff member may turn it on; nobody has to.** `/auth/mfa:enroll` and `:confirm` take
   any school user who is not a guardian or student (they get 404), and platform operators as
   before. No school policy requires it yet.
2. **Turning it on ends the person's other sessions**, so a stolen password-only session does not
   outlive it. An enrolment left unconfirmed is dropped by a password change, a reset and an
   accepted invitation.
3. **Turning it off takes the password and a factor.** `:disable` asks for the current password and
   a code or a recovery code. An operator still can't (403).
4. **A colleague resets it with `POST /staff/{id}:reset-mfa`**, under `staff.staff.update` and the
   role rule of [ADR-0061](0061-staff-role-assignment.md): nobody resets an account that holds a
   role beyond their own. Not one's own (409 `own_mfa_reset`), and not under impersonation. It ends
   every session of the person.
5. **A school whose only owner lost both the phone and the codes asks SchoolHub support.** Support
   confirms who is asking outside the product, then runs
   `manage.py reset_school_user_mfa --school <slug> --email <email>`, or adds `--unlock` to lift
   only the lockout.
6. **The holder is told.** Turning it on, turning it off and a reset each email the account holder,
   and are security events that name the school.
7. **`GET /staff/{id}` says `can_reset_mfa`, not `mfa_enabled`.** A plain flag would tell HR which
   owners have no second factor. The role rule is checked before the factor for the same reason.

## Alternatives considered

- **Owners only** — why not: a principal, an accountant or an HR officer can read as much. The code
  is the same, and opting in is each person's choice.
- **Guardians and students too** — why not: they sign in rarely, often on a shared phone, and every
  lost phone would become a visit to the school office.
- **Turning it off with only the password, or only a code** — why not: a stolen password would
  remove the protection against stolen passwords; with only a code, a stolen session could guess
  until the owner is locked out.
- **A new permission key for the reset** — why not: it needs a grant in every existing school, and
  the role rule already decides who may act on whose account.
- **Require it for owners from day one** — why not: a school that locks its staff out in its first
  week is worse off. The per-school policy is in [`deferred-work.md`](../deferred-work.md).

## Consequences

- Someone who already has a password can turn it on with their own phone before the owner of the
  account does. The owner is emailed and signed out, and a new password alone does not get them
  back in: they need a colleague's reset or SchoolHub support.
- A colleague who may reset an account can bring it back to password-only. They still need its
  password, the holder is emailed, and the reset is audited.
- After a reset the password alone signs in, so the person should change it if someone else may know
  it. The confirm dialog says so.
- A login that later becomes a guardian's or student's too keeps its factor. It can turn it off
  through the API, but no portal screen offers it.

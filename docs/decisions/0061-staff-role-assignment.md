# 0061. A staff role is given with a record scope, by someone who could hold it themselves

- **Status:** Accepted
- **Date:** 2026-12-26
- **Enforced by:** `staff_management/staff_roles/tests/` (scope required, the escalation rule on give, change and remove, the last-owner and own-last-role refusals, audit), `staff_management/staff/tests/test_invite_exit.py` (the same rule on `:invite`), `staff_management/staff/tests/test_privacy.py` (personal fields)

## Context

A school could not manage its staff's access. `:invite` accepted roles, but always assigned them
at scope `all`, and the dashboard sent none. No endpoint changed a role afterwards, so someone
invited without a role had no way to get one. Separately, `staff.staff.view` is every staff
member's key, and the staff record it opens carried national IDs, birth dates, home addresses and
exit reasons.

## Decision

1. **Every assignment names its scope:** `all`, `campus` (with a campus) or `assigned`. The API has
   no default. `own` belongs to the portal roles and is not offered.
2. **Nobody gives, changes or removes more than they hold.** The caller must hold every key of the
   role at `all`, or, for a `campus` assignment, at that campus. `assigned` needs `all`, because
   what is assigned to the holder can be at any campus. Changing an assignment checks the old scope
   and the new one, so HR staff cannot strip an owner.
   The same rule covers sending a pending account's invitation to a corrected address: the new
   inbox gets whatever the account holds, so the caller must be able to give all of it (403).
   A role given later goes to whoever signs in to the account, whose address does not follow the
   staff record's email. So the staff record shows `login_email` to whoever manages it, and the
   dashboard warns when the two differ. Refusing the role instead would lock out everyone whose
   contact address changed after they joined, as nothing changes a login address yet.
3. **There is no exception for ordinary roles such as `teacher`.** `:invite` already refused them
   under this rule, so an exception would widen access. With the default grants, only
   `school_owner` can give `teacher` or `class_teacher`: `school_admin` lacks 8 and 3 of their keys
   (for example `attendance.student-attendance.mark`), `hr_staff` 24 and 16.
4. **No scope is suggested for a role.** `assigned` fits a teacher, but the class, section, subject,
   campus and session lists, and others, are empty at that scope today (`docs/deferred-work.md`).
   The dashboard pre-selects `all` and says what `assigned` leaves out.
5. **A school keeps an owner.** Removing or narrowing the last active, school-wide `school_owner`
   is a 409, decided with the school's owner assignments locked. Nobody removes their own last role.
6. **Giving yourself another role is allowed,** within rule 2. In a small school the owner also
   teaches. It is audited like any other change.
7. **The key is `staff.staff.update`,** which already guards `:invite`. The routes sit under the
   staff record, so its campus scope decides whose roles a caller can reach.
8. **Personal fields need a key that manages staff records** (`staff.staff.create`, `.update` or
   `.delete`) reaching that row, or being that person. Otherwise they are `null` and
   `sensitive_fields_visible` is `false`, so a client can tell hidden from empty. The staff history
   and its report hide the reason someone left by the same rule. The audit rows of a create and an
   invite name the personal fields given, never their values.

## Alternatives considered

- **A new key, `staff.role.assign`.** `:invite` already gives roles under `staff.staff.update`. Two
  keys for one power would let a school grant one and forget the other.
- **A list of ordinary roles exempt from rule 2.** It would let a school admin hire teachers alone,
  but it lets a holder of `staff.staff.update` create a login that enters marks they cannot enter
  themselves. That is a product decision and has not been made.
- **`PUT` of the whole role set.** A stale screen would drop a role someone else had just added.
- **Routes keyed by user (`/users/{id}/roles`).** They would bypass the staff record's campus scope.
- **Leaving personal fields out of the response.** It breaks the generated type, and a client could
  not tell hidden from empty.

## Consequences

- `role_ids` on `:invite` is replaced by `roles`; sending the old field is a 400, not ignored.
- Assignments made before this keep scope `all`. A school narrows them itself.
- Someone who manages one campus and names another campus's id gets 403, and an unknown id 400, so
  the two can be told apart. Campus ids are random UUIDs and the campus list is not confidential
  within a school, so this is accepted.
- A role with no permissions can be given by anyone who manages the staff member, at any scope. If
  permissions are added to it later, those assignments already stand.
- A role change takes effect on the holder's next request: row saves and deletes evict the caches.

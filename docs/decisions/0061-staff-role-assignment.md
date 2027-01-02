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
2. **Nobody gives, changes or removes more than they hold,** apart from rule 3. The caller must
   hold every key of the role at `all`, or, for a `campus` assignment, at that campus. `assigned`
   needs `all`, because what is assigned to the holder can be at any campus. Changing an assignment checks the old scope
   and the new one, so HR staff cannot strip an owner.
   The same rule covers sending a pending account's invitation to a corrected address: the new
   inbox gets whatever the account holds, so the caller must be able to give all of it (403).
   A role given later goes to whoever signs in to the account, whose address does not follow the
   staff record's email. So the staff record shows `login_email` to whoever manages it, and the
   dashboard warns when the two differ. Refusing the role instead would lock out everyone whose
   contact address changed after they joined, as nothing changes a login address yet.
3. **One exception: `school_admin` and `hr_staff` may give, change and remove `teacher` and
   `class_teacher`** without holding their keys (they lack 8 and 3, and 24 and 16). Schools hire
   teachers through the office, and otherwise only the owner could. The user decided this on
   2026-12-26. `DELEGATED_ROLES` and `DELEGATING_ROLES` in `core/rbac/role_assignments.py` name the
   roles, and the exception is limited:
   - only between the shared default roles, whose keys no school can change. A school's own role
     with the same slug is not matched, on either side;
   - never for oneself, which would raise one's own access. Someone who already holds the keys
     falls under rule 2, for themselves too;
   - only as far as the office role itself reaches: at one campus, that campus only, and at
     `assigned`, nothing;
   - the same rule decides whether a pending account's invitation may go to a corrected address.
4. **No scope is suggested for a role.** `assigned` fits a teacher, but the class, section, subject,
   campus and session lists, and others, are empty at that scope today (`docs/deferred-work.md`).
   The dashboard pre-selects `all` and says what `assigned` leaves out.
5. **A school keeps an owner.** Removing or narrowing the last active, school-wide `school_owner`
   is a 409, decided with the school's owner assignments locked. Nobody removes their own last role.
   *Added 2026-12-28:* exiting or deleting the staff record of that owner is refused the same way.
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
- **Giving `school_admin` and `hr_staff` the missing keys.** They could then mark registers and
  enter marks themselves, which nobody asked for.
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
- An admin or HR user can create a login that marks registers and enters marks. Every give, change
  and removal is audited with who did it.
- The limit on oneself stops a direct change, not two accounts working together: an HR user can
  give a colleague `hr_staff`, who can then give them `teacher`. Both steps are audited.
- The seeded demo and E2E schools hold their own copies of the default roles, so the exception
  does not apply to their office logins, and giving `teacher` there is a 403.
- A role with no permissions can be given by anyone who manages the staff member, at any scope. If
  permissions are added to it later, those assignments already stand.
- A role change takes effect on the holder's next request: row saves and deletes evict the caches.

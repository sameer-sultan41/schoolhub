import type { AssignableScope } from "./staff-roles-type";

/** The staff-roles module's constants. */

export const STAFF_ROLES_QUERY_MODULE = "staff-roles";
export const HELD_ROLES_RESOURCE = "held";
export const ASSIGNABLE_ROLES_RESOURCE = "assignable";

/** The key every role route needs, the same one `:invite` gives roles under (ADR-0061). */
export const STAFF_ROLES_PERMISSION = "staff.staff.update";

/** The scopes a school may give a staff role at, widest first: the order they are offered in. */
export const ASSIGNABLE_SCOPES = [
  "all",
  "campus",
  "assigned",
] as const satisfies readonly AssignableScope[];

/** Refusals `errors.*` words for the reader; the API's own detail for them is English only. */
export const ROLE_REFUSALS = [
  "role_already_assigned",
  "own_last_role",
  "last_school_owner",
] as const;

/** The role form's inputs, for server errors to land under. */
export const ROLE_FORM_FIELDS = ["role_id", "scope", "campus_id"] as const;

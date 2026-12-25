import { ASSIGNABLE_SCOPES } from "./staff-roles-constant";
import type {
  AssignableRole,
  AssignableScope,
  RoleScopeInput,
  StaffRole,
} from "./staff-roles-type";
import type { RoleFormValues } from "./staff-roles.schema";

/** The staff-roles module's pure helpers. */

/** The scope to pre-select for a role: the widest the caller may give it at. */
export function defaultScope(role: AssignableRole | undefined): AssignableScope {
  const scopes = role?.grantable_scopes ?? [];
  return ASSIGNABLE_SCOPES.find((scope) => scopes.includes(scope)) ?? "all";
}

export function emptyRoleFormValues(): RoleFormValues {
  return { role_id: "", scope: "all", campus_id: "" };
}

/** An assignment as the change form starts from it. */
export function roleToFormValues(held: StaffRole): RoleFormValues {
  return {
    role_id: held.role_id,
    scope: ASSIGNABLE_SCOPES.find((scope) => scope === held.scope) ?? "all",
    campus_id: held.campus_id ?? "",
  };
}

/** The scope as the API takes it: a campus goes with `campus` only, and is refused otherwise. */
export function buildRoleScopeInput({ scope, campus_id }: RoleFormValues): RoleScopeInput {
  return scope === "campus" ? { scope, campus_id } : { scope };
}

import { ASSIGNABLE_SCOPES, ROLE_REFUSALS } from "./staff-roles-constant";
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

/** The `errors.*` key for a refusal whose translation says more than the API's detail. */
export function roleRefusal(code: string): (typeof ROLE_REFUSALS)[number] | null {
  return ROLE_REFUSALS.find((refusal) => refusal === code) ?? null;
}

/** The account's address when it isn't the one on the staff record, which a role would go to. */
export function differingLoginEmail(staff: {
  email: string | null;
  login_email: string | null;
}): string | null {
  const isSame = staff.login_email?.toLowerCase() === staff.email?.trim().toLowerCase();
  return isSame ? null : staff.login_email;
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

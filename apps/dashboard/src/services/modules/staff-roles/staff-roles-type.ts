import type { ApiSchemas } from "@schoolhub/api-client";

/** The generated wire shapes (ADR-0017) of a staff member's roles (ADR-0061). */
export type AssignableScope = ApiSchemas["AssignableScopeEnum"];
/** A role the school may give, with the scopes this caller may give it at. */
export type AssignableRole = ApiSchemas["AssignableRole"];
/** A role one staff member holds. */
export type StaffRole = ApiSchemas["StaffRole"];
export type StaffRoleGrantInput = ApiSchemas["StaffRoleGrant"];
export type RoleScopeInput = Omit<StaffRoleGrantInput, "role_id">;

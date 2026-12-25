import {
  buildRoleScopeInput,
  defaultScope,
  differingLoginEmail,
  emptyRoleFormValues,
  roleToFormValues,
} from "../staff-roles-helper";
import { createRoleFormSchema } from "../staff-roles.schema";
import type { AssignableRole, StaffRole } from "../staff-roles-type";

const role = (grantable_scopes: AssignableRole["grantable_scopes"]): AssignableRole => ({
  id: "r-1",
  slug: "hr_staff",
  name: "HR staff",
  description: "",
  grantable_scopes,
});

describe("defaultScope", () => {
  it.each([
    [["assigned", "all", "campus"] as const, "all"],
    [["campus"] as const, "campus"],
  ])("pre-selects the widest of %j", (scopes, expected) => {
    expect(defaultScope(role([...scopes]))).toBe(expected);
  });
});

describe("differingLoginEmail", () => {
  it.each([
    ["other@example.com", "on.file@example.com", "other@example.com"],
    ["other@example.com", null, "other@example.com"],
    ["On.File@example.com", " on.file@example.com ", null],
    [null, "on.file@example.com", null],
  ])("signs in as %s, on file %s: %s", (login_email, email, expected) => {
    expect(differingLoginEmail({ login_email, email })).toBe(expected);
  });
});

describe("buildRoleScopeInput", () => {
  it("sends a campus only with the campus scope, which the API refuses otherwise", () => {
    const values = { ...emptyRoleFormValues(), role_id: "r-1", campus_id: "c-1" };

    expect(buildRoleScopeInput({ ...values, scope: "campus" })).toEqual({
      scope: "campus",
      campus_id: "c-1",
    });
    expect(buildRoleScopeInput({ ...values, scope: "all" })).toEqual({ scope: "all" });
  });
});

describe("roleToFormValues", () => {
  it("starts from what is held", () => {
    const held = { role_id: "r-1", scope: "campus", campus_id: "c-1" } as StaffRole;

    expect(roleToFormValues(held)).toEqual({ role_id: "r-1", scope: "campus", campus_id: "c-1" });
  });
});

describe("createRoleFormSchema", () => {
  const empty = emptyRoleFormValues();

  it("requires a role, unless it is an invite's", () => {
    expect(createRoleFormSchema("Required").safeParse(empty).success).toBe(false);
    expect(
      createRoleFormSchema("Required", { isRoleOptional: true }).safeParse(empty).success,
    ).toBe(true);
  });

  it("requires a campus for the campus scope", () => {
    const parsed = createRoleFormSchema("Required").safeParse({
      ...empty,
      role_id: "r-1",
      scope: "campus",
    });

    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["campus_id"]]);
  });
});

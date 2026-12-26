import {
  buildSettingsChanges,
  settingsErrorFields,
  settingsToFormValues,
  toApprovalTiers,
} from "../inventory-settings-helper";
import { inventorySettingsFormSchema } from "../inventory-settings.schema";
import { inventorySettings, OWNER_ROLE, PRINCIPAL_ROLE } from "./inventory-settings-fixtures";

const tier = (up_to: string, ...role_ids: string[]) => ({ up_to, role_ids });

describe("buildSettingsChanges", () => {
  it("sends nothing for an untouched form, and a changed key alone", () => {
    const current = inventorySettings();
    const values = settingsToFormValues(current);

    expect(buildSettingsChanges(values, current)).toEqual({});
    expect(buildSettingsChanges({ ...values, po_auto_approve_limit: "100" }, current)).toEqual({
      po_auto_approve_limit: "100",
    });
  });

  it("clears the default expense category as null", () => {
    const current = inventorySettings({ default_expense_category_id: OWNER_ROLE.id });
    const values = { ...settingsToFormValues(current), default_expense_category_id: "" };

    expect(buildSettingsChanges(values, current)).toEqual({ default_expense_category_id: null });
  });

  it("replaces malformed tiers with none only when confirmed", () => {
    const current = inventorySettings({ po_approval_tiers: [], po_approval_tiers_malformed: true });
    const values = { ...settingsToFormValues(current), po_no_pattern: "PO-{seq}" };

    expect(buildSettingsChanges(values, current)).toEqual({ po_no_pattern: "PO-{seq}" });
    expect(buildSettingsChanges({ ...values, drop_malformed_tiers: true }, current)).toEqual({
      po_no_pattern: "PO-{seq}",
      po_approval_tiers: [],
    });
  });
});

describe("toApprovalTiers", () => {
  it("gives the last tier no limit, whatever its hidden input held", () => {
    expect(toApprovalTiers([tier("100", "a"), tier("200", "b")])).toEqual([
      { up_to: "100", role_ids: ["a"] },
      { up_to: null, role_ids: ["b"] },
    ]);
  });
});

describe("settingsErrorFields", () => {
  it("names each tier's inputs, and no limit for the last", () => {
    expect(settingsErrorFields(2).filter((field) => field.includes("."))).toEqual([
      "po_approval_tiers.0.up_to",
      "po_approval_tiers.0.role_ids",
      "po_approval_tiers.1.role_ids",
    ]);
  });
});

describe("inventory settings form schema", () => {
  /** The `[path, message]` of every issue the settings with these changes raise. */
  function issues(changes: object) {
    const result = inventorySettingsFormSchema.safeParse({
      ...settingsToFormValues(inventorySettings()),
      ...changes,
    });
    return (result.error?.issues ?? []).map((issue) => [issue.path.join("."), issue.message]);
  }
  const last = tier("", OWNER_ROLE.id);

  it("takes the stored settings, and limits that ascend by one cent", () => {
    expect(issues({})).toEqual([]);
    expect(
      issues({
        po_approval_tiers: [
          tier("5000.01", PRINCIPAL_ROLE.id),
          tier("5000.02", PRINCIPAL_ROLE.id),
          last,
        ],
      }),
    ).toEqual([]);
  });

  it("compares limits as amounts, not as text", () => {
    // As text "9000" sorts above "10000".
    expect(
      issues({
        po_approval_tiers: [tier("9000", PRINCIPAL_ROLE.id), tier("10000", OWNER_ROLE.id), last],
      }),
    ).toEqual([]);
  });

  it("refuses a limit equal to the one before it", () => {
    expect(
      issues({
        po_approval_tiers: [tier("6000", PRINCIPAL_ROLE.id), tier("6000.00", OWNER_ROLE.id), last],
      }),
    ).toEqual([["po_approval_tiers.1.up_to", "notAscending"]]);
  });

  it("refuses a first limit equal to the auto-approve limit", () => {
    expect(issues({ po_approval_tiers: [tier("5000", PRINCIPAL_ROLE.id), last] })).toEqual([
      ["po_approval_tiers.0.up_to", "belowAutoApprove"],
    ]);
  });

  it("needs a limit on every tier but the last, and a role on each", () => {
    expect(issues({ po_approval_tiers: [tier("", PRINCIPAL_ROLE.id), tier("")] })).toEqual([
      ["po_approval_tiers.1.role_ids", "rolesRequired"],
      ["po_approval_tiers.0.up_to", "amountInvalid"],
    ]);
  });

  it("takes 20 roles in a tier and refuses 21", () => {
    const roles = (count: number) => Array.from({ length: count }, (_, index) => `role-${index}`);

    expect(issues({ po_approval_tiers: [tier("", ...roles(20))] })).toEqual([]);
    expect(issues({ po_approval_tiers: [tier("", ...roles(21))] })).toEqual([
      ["po_approval_tiers.0.role_ids", "tooManyRoles"],
    ]);
  });

  it.each([
    ["", [["asset_tag_pattern", "required"]]],
    ["AST-{year}", [["asset_tag_pattern", "sequenceMissing"]]],
    ["AST-{seq}", []],
    ["AST-{seq:05d}", []],
  ])("checks the pattern %p for its running number", (pattern, expected) => {
    expect(issues({ asset_tag_pattern: pattern })).toEqual(expected);
  });
});

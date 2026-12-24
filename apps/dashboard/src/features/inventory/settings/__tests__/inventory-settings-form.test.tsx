import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { Services, type InventorySettings } from "@/services";
import {
  EXPENSE_CATEGORY_ID,
  inventorySettings,
  OWNER_ROLE,
  PRINCIPAL_ROLE,
  REMOVED_ROLE_ID,
} from "@/services/modules/inventory/inventory-settings/__tests__/inventory-settings-fixtures";
import { buildUser, renderWithClient, renderWithProviders, setUrl } from "@/test-utils";

import { InventorySettingsForm } from "../inventory-settings-form";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ inventoryServicesMock: () => unknown }>(
      "@/features/inventory/__tests__/inventory-services-mock",
    )
    .inventoryServicesMock(),
);

const service = jest.mocked(Services.inventorySettings);
const mockFetchExpenseCategories = jest.mocked(
  Services.expenseCategories.fetchExpenseCategoryOptions,
);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

const ADMIN: PermissionKey[] = [
  "inventory.setting.view",
  "inventory.setting.update",
  "fees.expense.view",
];
const NOT_ASCENDING = "This limit must be above the tier before it.";
const BELOW_AUTO_APPROVE = "This limit must be above the auto-approve limit.";
const MALFORMED =
  "The saved approval tiers cannot be used. Orders above the auto-approve limit are refused until you save valid tiers.";
const OUTDATED =
  "The approval tiers were changed while you were editing. Load the new tiers to save; your other changes are kept.";
const NO_ACCESS =
  "You do not have access to finance's expense categories, so this cannot be changed here. The saved choice is kept.";

/** What the server holds; a save merges into it, as the API does. */
let stored: InventorySettings;

function expenseCategory(id: string, name: string, isActive = true) {
  return {
    id,
    name,
    code: "5100",
    ledger_account: "30000000-0000-4000-8000-0000000000aa",
    is_active: isActive,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
  };
}

function refusal(code: string, field?: string, message = "Refused.") {
  return new ApiError({
    code,
    message,
    status: field ? 422 : 403,
    url: "/inventory/settings",
    details: field ? [{ field, issue: message }] : [],
  });
}

const tier = (index: number) => within(screen.getByRole("group", { name: `Tier ${index} roles` }));
const limit = (index: number) =>
  screen.getByRole("textbox", { name: `Orders up to, tier ${index}` });
const saveButton = () => screen.getByRole("button", { name: "Save" });

/** Renders the form once the settings, the roles and the viewer have loaded. */
async function renderForm() {
  renderWithProviders(<InventorySettingsForm />);
  await screen.findByRole("button", { name: "Save" });
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Add tier" })).toBeEnabled();
  });
  return userEvent.setup();
}

async function retype(user: ReturnType<typeof userEvent.setup>, input: HTMLElement, text: string) {
  await user.clear(input);
  await user.type(input, text);
}

beforeEach(() => {
  setUrl("/inventory/settings");
  jest.clearAllMocks();
  stored = inventorySettings();
  mockFetchCurrentUser.mockResolvedValue(buildUser(ADMIN));
  service.fetchSettings.mockImplementation(() => Promise.resolve(stored));
  service.updateSettings.mockImplementation((input) => {
    const isMalformed = stored.po_approval_tiers_malformed && input.po_approval_tiers === undefined;
    stored = { ...stored, ...input, po_approval_tiers_malformed: isMalformed };
    return Promise.resolve(stored);
  });
  service.fetchApproverRoles.mockResolvedValue({
    items: [PRINCIPAL_ROLE, OWNER_ROLE],
    isTruncated: false,
  });
  mockFetchExpenseCategories.mockResolvedValue([expenseCategory(EXPENSE_CATEGORY_ID, "Repairs")]);
});

describe("inventory settings form", () => {
  it("sends only the setting that changed, then starts clean", async () => {
    const user = await renderForm();
    expect(saveButton()).toBeDisabled();

    await retype(user, screen.getByRole("textbox", { name: "Auto-approve limit" }), "2500.50");
    await user.click(saveButton());

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Inventory settings saved.");
    });
    expect(service.updateSettings.mock.calls).toEqual([[{ po_auto_approve_limit: "2500.50" }]]);
    await waitFor(() => {
      expect(saveButton()).toBeDisabled();
    });
  });

  it("sends the approval switch alone", async () => {
    const user = await renderForm();

    await user.click(screen.getByRole("switch", { name: "Stock requests need approval" }));
    await user.click(saveButton());

    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [{ stock_requests_need_approval: false }],
      ]);
    });
  });

  it("puts a refused pattern under its field and keeps the input", async () => {
    const message = "Unknown pattern token(s): month.";
    service.updateSettings.mockRejectedValue(
      refusal("domain_rule_violation", "asset_tag_pattern", message),
    );
    const user = await renderForm();
    const pattern = screen.getByRole("textbox", { name: "Asset tag pattern" });

    // "{{" types one literal brace.
    await retype(user, pattern, "{{month}-{{seq}");
    await user.click(saveButton());

    await waitFor(() => {
      expect(pattern).toHaveAccessibleDescription(message);
    });
    expect(pattern).toHaveValue("{month}-{seq}");
  });

  it("sends one request for a double submit", async () => {
    const user = await renderForm();

    const pattern = screen.getByRole("textbox", { name: "Purchase order number pattern" });
    await user.type(pattern, "X");
    const formElement = pattern.closest("form");
    if (!formElement) throw new Error("the pattern is not in a form");
    fireEvent.submit(formElement);
    fireEvent.submit(formElement);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
    });
    expect(service.updateSettings).toHaveBeenCalledTimes(1);
  });

  it("shows a store keeper the values read-only", async () => {
    mockFetchCurrentUser.mockResolvedValue(
      buildUser(["inventory.setting.view", "fees.expense.view"]),
    );
    renderWithProviders(<InventorySettingsForm />);

    expect(
      await screen.findByText("You can view these settings but not change them."),
    ).toBeInTheDocument();
    await screen.findByRole("group", { name: "Tier 1 roles" });
    await screen.findByRole("combobox", { name: "Default expense category" });
    const controls = [
      ...screen.getAllByRole("textbox"),
      ...screen.getAllByRole("checkbox"),
      ...screen.getAllByRole("switch"),
      ...screen.getAllByRole("combobox"),
    ];
    for (const control of controls) expect(control).toBeDisabled();
    expect(limit(1)).toHaveValue("50000.00");
    for (const name of ["Save", "Add tier", "Remove tier 1"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it.each([
    ["permission_denied", "You do not have permission to do that."],
    ["module_disabled", "This feature is not enabled for your school."],
  ])("says why when the API refuses the settings with %s", async (code, message) => {
    service.fetchSettings.mockRejectedValue(refusal(code));
    renderWithProviders(<InventorySettingsForm />);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("settings another user changes while the form is open", () => {
  const theirs = [{ up_to: null, role_ids: [PRINCIPAL_ROLE.id] }];

  /** Renders the form, and hands back a refetch of `changes` saved by someone else. */
  async function renderOpenForm() {
    const { queryClient } = renderWithClient(<InventorySettingsForm />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Add tier" })).toBeEnabled();
    });
    const refetchWith = async (changes: Partial<InventorySettings>) => {
      stored = { ...stored, ...changes };
      await act(() => queryClient.invalidateQueries());
    };
    return { user: userEvent.setup(), refetchWith };
  }

  it("shows them in an untouched form, and does not undo them", async () => {
    const { user, refetchWith } = await renderOpenForm();
    expect(limit(1)).toHaveValue("50000.00");
    await refetchWith({ po_approval_tiers: theirs, po_auto_approve_limit: "7000.00" });

    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Auto-approve limit" })).toHaveValue("7000.00");
    });
    expect(screen.queryByRole("group", { name: "Tier 2 roles" })).not.toBeInTheDocument();
    expect(screen.queryByText(OUTDATED)).not.toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Stock requests need approval" }));
    await user.click(saveButton());
    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [{ stock_requests_need_approval: false }],
      ]);
    });
  });

  it("holds an edited form until the new tiers are loaded, and keeps the other edits", async () => {
    const { user, refetchWith } = await renderOpenForm();
    await retype(user, limit(1), "60000");
    await user.click(screen.getByRole("switch", { name: "Stock requests need approval" }));
    await refetchWith({ po_approval_tiers: theirs });

    expect(await screen.findByText(OUTDATED)).toBeInTheDocument();
    expect(limit(1)).toHaveValue("60000");
    expect(saveButton()).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Load the new tiers" }));
    expect(screen.queryByText(OUTDATED)).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Tier 2 roles" })).not.toBeInTheDocument();
    await user.click(tier(1).getByRole("checkbox", { name: "School Owner" }));
    await user.click(saveButton());

    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [
          {
            stock_requests_need_approval: false,
            po_approval_tiers: [{ up_to: null, role_ids: [PRINCIPAL_ROLE.id, OWNER_ROLE.id] }],
          },
        ],
      ]);
    });
  });

  it("lets an edited form save when only another setting changed", async () => {
    const { user, refetchWith } = await renderOpenForm();
    await retype(user, limit(1), "60000");
    await refetchWith({ stock_requests_need_approval: false });
    await user.click(saveButton());

    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [
          {
            po_approval_tiers: [
              { up_to: "60000", role_ids: [PRINCIPAL_ROLE.id] },
              { up_to: null, role_ids: [OWNER_ROLE.id] },
            ],
          },
        ],
      ]);
    });
  });
});

describe("tier editor", () => {
  it("refuses descending limits before any request, and saves them once they ascend", async () => {
    stored = inventorySettings({
      po_approval_tiers: [
        { up_to: "50000.00", role_ids: [PRINCIPAL_ROLE.id] },
        { up_to: "90000.00", role_ids: [PRINCIPAL_ROLE.id] },
        { up_to: null, role_ids: [OWNER_ROLE.id] },
      ],
    });
    const user = await renderForm();

    await retype(user, limit(2), "40000");
    await user.click(saveButton());
    expect(await screen.findByText(NOT_ASCENDING)).toBeInTheDocument();
    expect(limit(2)).toHaveAccessibleDescription(NOT_ASCENDING);
    expect(service.updateSettings).not.toHaveBeenCalled();

    await retype(user, limit(2), "50000.01");
    await user.click(saveButton());
    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [
          {
            po_approval_tiers: [
              { up_to: "50000.00", role_ids: [PRINCIPAL_ROLE.id] },
              { up_to: "50000.01", role_ids: [PRINCIPAL_ROLE.id] },
              { up_to: null, role_ids: [OWNER_ROLE.id] },
            ],
          },
        ],
      ]);
    });
  });

  it("clears a limit's error once the limit it was checked against is corrected", async () => {
    stored = inventorySettings({
      po_approval_tiers: [
        { up_to: "50000.00", role_ids: [PRINCIPAL_ROLE.id] },
        { up_to: "90000.00", role_ids: [PRINCIPAL_ROLE.id] },
        { up_to: null, role_ids: [OWNER_ROLE.id] },
      ],
    });
    const user = await renderForm();
    await retype(user, limit(1), "95000");
    await user.click(saveButton());
    expect(await screen.findByText(NOT_ASCENDING)).toBeInTheDocument();

    await retype(user, limit(1), "60000");
    await waitFor(() => {
      expect(screen.queryByText(NOT_ASCENDING)).not.toBeInTheDocument();
    });

    const autoLimit = screen.getByRole("textbox", { name: "Auto-approve limit" });
    await retype(user, autoLimit, "70000");
    await user.click(saveButton());
    expect(await screen.findByText(BELOW_AUTO_APPROVE)).toBeInTheDocument();
    await retype(user, autoLimit, "100");
    await waitFor(() => {
      expect(screen.queryByText(BELOW_AUTO_APPROVE)).not.toBeInTheDocument();
    });
    expect(service.updateSettings).not.toHaveBeenCalled();
  });

  it("reads a role unticked and ticked again as no change", async () => {
    stored = inventorySettings({
      po_approval_tiers: [{ up_to: null, role_ids: [OWNER_ROLE.id, PRINCIPAL_ROLE.id] }],
    });
    const user = await renderForm();
    const owner = () => tier(1).getByRole("checkbox", { name: "School Owner" });

    await user.click(owner());
    expect(saveButton()).toBeEnabled();
    await user.click(owner());

    expect(owner()).toBeChecked();
    expect(saveButton()).toBeDisabled();
  });

  it("gives the last tier no limit input, and asks for one once a tier follows it", async () => {
    const user = await renderForm();
    expect(screen.queryByRole("textbox", { name: "Orders up to, tier 2" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add tier" }));
    await user.click(saveButton());

    expect(limit(2)).toHaveValue("");
    await waitFor(() => {
      expect(limit(2)).toHaveAccessibleDescription(
        "Enter an amount of 0 or more, with up to 2 decimals.",
      );
    });
    expect(screen.getByRole("group", { name: "Tier 3 roles" })).toHaveAccessibleDescription(
      "Choose at least one role.",
    );
    expect(service.updateSettings).not.toHaveBeenCalled();
  });

  it("opens the end of the tiers left after the last is removed", async () => {
    const user = await renderForm();

    await user.click(screen.getByRole("button", { name: "Remove tier 2" }));
    await user.click(saveButton());

    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [{ po_approval_tiers: [{ up_to: null, role_ids: [PRINCIPAL_ROLE.id] }] }],
      ]);
    });
  });

  it("stops at ten tiers", async () => {
    stored = inventorySettings({
      po_approval_tiers: Array.from({ length: 9 }, (_, index) => ({
        up_to: index === 8 ? null : `${index + 1}0000.00`,
        role_ids: [OWNER_ROLE.id],
      })),
    });
    const user = await renderForm();
    const add = screen.getByRole("button", { name: "Add tier" });

    await user.click(add);

    expect(screen.getByRole("group", { name: "Tier 10 roles" })).toBeInTheDocument();
    expect(add).toBeDisabled();
  });

  it("names a role no longer offered as unavailable, and lets it be removed", async () => {
    stored = inventorySettings({
      po_approval_tiers: [{ up_to: null, role_ids: [REMOVED_ROLE_ID, OWNER_ROLE.id] }],
    });
    const user = await renderForm();
    const removed = tier(1).getByRole("checkbox", { name: "Unavailable role" });
    expect(removed).toBeChecked();
    expect(document.body).not.toHaveTextContent(REMOVED_ROLE_ID);

    await user.click(removed);
    await user.click(saveButton());

    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [{ po_approval_tiers: [{ up_to: null, role_ids: [OWNER_ROLE.id] }] }],
      ]);
    });
  });

  it("puts a refused role under its tier without the id the API names", async () => {
    // `settings/services.py::_role_errors`, for a role deleted after the list was read.
    service.updateSettings.mockRejectedValue(
      refusal(
        "domain_rule_violation",
        "po_approval_tiers.1.role_ids",
        `Unknown role: ${PRINCIPAL_ROLE.id}.`,
      ),
    );
    const user = await renderForm();
    service.fetchApproverRoles.mockResolvedValue({ items: [OWNER_ROLE], isTruncated: false });

    await user.click(tier(2).getByRole("checkbox", { name: "Principal" }));
    await user.click(saveButton());

    expect(
      await tier(2).findByText(
        "A role ticked here can no longer approve purchase orders. Untick any unavailable role and save again.",
      ),
    ).toBeInTheDocument();
    expect(await tier(2).findByRole("checkbox", { name: "Unavailable role" })).toBeChecked();
    expect(document.body).not.toHaveTextContent(PRINCIPAL_ROLE.id);
  });

  it("keeps the stored roles out of a save when the role list fails to load", async () => {
    service.fetchApproverRoles.mockRejectedValue(new Error("offline"));
    renderWithProviders(<InventorySettingsForm />);
    const user = userEvent.setup();
    await screen.findByRole("button", { name: "Save" });
    expect(await screen.findByText("The roles could not be loaded.")).toBeInTheDocument();

    await user.type(screen.getByRole("textbox", { name: "Purchase order number pattern" }), "X");
    await user.click(saveButton());

    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [{ po_no_pattern: "PO-{year}-{seq:04d}X" }],
      ]);
    });
  });
});

describe("malformed approval tiers", () => {
  beforeEach(() => {
    stored = inventorySettings({ po_approval_tiers: [], po_approval_tiers_malformed: true });
  });

  it("warns, and leaves them alone when another setting is saved", async () => {
    const user = await renderForm();
    expect(screen.getByText(MALFORMED)).toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Stock requests need approval" }));
    await user.click(saveButton());

    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [{ stock_requests_need_approval: false }],
      ]);
    });
    await waitFor(() => {
      expect(saveButton()).toBeDisabled();
    });
    expect(screen.getByText(MALFORMED)).toBeInTheDocument();
  });

  it("replaces them with none once that is confirmed, and the warning goes", async () => {
    const user = await renderForm();

    await user.click(
      screen.getByRole("checkbox", {
        name: "Use no tiers: anyone who may approve orders can approve any total.",
      }),
    );
    await user.click(saveButton());

    await waitFor(() => {
      expect(screen.queryByText(MALFORMED)).not.toBeInTheDocument();
    });
    expect(service.updateSettings.mock.calls).toEqual([[{ po_approval_tiers: [] }]]);
  });

  it("shows no warning for tiers that can be used", async () => {
    stored = inventorySettings();
    await renderForm();

    expect(screen.queryByText(MALFORMED)).not.toBeInTheDocument();
  });
});

describe("default expense category", () => {
  it("offers finance's active categories, and the stored one when it is inactive", async () => {
    stored = inventorySettings({ default_expense_category_id: OWNER_ROLE.id });
    mockFetchExpenseCategories.mockResolvedValue([
      expenseCategory(EXPENSE_CATEGORY_ID, "Repairs"),
      expenseCategory(OWNER_ROLE.id, "Old stock", false),
      expenseCategory(REMOVED_ROLE_ID, "Closed", false),
    ]);
    const user = await renderForm();
    const picker = await screen.findByRole("combobox", { name: "Default expense category" });
    expect(picker).toHaveTextContent("5100 Old stock");

    await user.click(picker);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "None",
      "5100 Repairs",
      "5100 Old stock",
    ]);
    await user.click(screen.getByRole("option", { name: "5100 Repairs" }));
    await user.click(saveButton());

    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [{ default_expense_category_id: EXPENSE_CATEGORY_ID }],
      ]);
    });
  });

  it("explains the missing picker to a viewer without finance's key and keeps the value", async () => {
    stored = inventorySettings({ default_expense_category_id: EXPENSE_CATEGORY_ID });
    mockFetchCurrentUser.mockResolvedValue(
      buildUser(["inventory.setting.view", "inventory.setting.update"]),
    );
    const user = await renderForm();
    expect(screen.getByText(NO_ACCESS)).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(mockFetchExpenseCategories).not.toHaveBeenCalled();

    await user.click(screen.getByRole("switch", { name: "Stock requests need approval" }));
    await user.click(saveButton());

    await waitFor(() => {
      expect(service.updateSettings.mock.calls).toEqual([
        [{ stock_requests_need_approval: false }],
      ]);
    });
  });

  it("explains the missing picker while finance is off", async () => {
    mockFetchExpenseCategories.mockRejectedValue(refusal("module_disabled"));
    await renderForm();

    expect(
      await screen.findByText(
        "Fees and finance is off for your school, so this cannot be changed. The saved choice is kept.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});

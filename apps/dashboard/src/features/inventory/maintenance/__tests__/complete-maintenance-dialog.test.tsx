import type { PermissionKey } from "@schoolhub/types";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import {
  refusal,
  schoolToday,
  submitTwice,
} from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type AssetMaintenanceRecord } from "@/services";
import {
  MAINTENANCE_ID,
  maintenanceRecord,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { EXPENSE_CATEGORY_ID } from "@/services/modules/inventory/inventory-settings/__tests__/inventory-settings-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { renderWithClient } from "@/test-utils";

import { CompleteMaintenanceDialog } from "../complete-maintenance-dialog";
import {
  codeRefusal,
  inProgressRecord,
  KEEPER,
  KEEPER_WITH_FINANCE,
  stubMaintenanceReads,
} from "./maintenance-support";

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

const maintenance = jest.mocked(Services.assetMaintenance);
const onOpenChange = jest.fn();
const CATEGORY_REQUIRED = "Choose a category: a cost needs one, and the school has no default.";

interface RenderOptions {
  permissions?: PermissionKey[];
  record?: AssetMaintenanceRecord;
  defaultCategoryId?: string | null;
}

/** Renders the dialog once the school's date has filled in. */
async function renderDialog({
  permissions = KEEPER_WITH_FINANCE,
  record = inProgressRecord(),
  defaultCategoryId = null,
}: RenderOptions = {}) {
  stubMaintenanceReads(permissions, record, defaultCategoryId);
  const view = renderWithClient(
    <CompleteMaintenanceDialog record={record} onOpenChange={onOpenChange} />,
  );
  await waitFor(() => {
    expect(screen.getByLabelText("Done on")).toHaveValue(schoolToday());
  });
  return { user: userEvent.setup(), ...view };
}

const cost = () => screen.getByRole("textbox", { name: "Cost" });
const complete = () => screen.getByRole("button", { name: "Complete" });
const category = () => screen.findByRole("combobox", { name: "Expense category" });

beforeEach(() => {
  jest.clearAllMocks();
  maintenance.completeMaintenance.mockResolvedValue(maintenanceRecord({ cost: null }));
});

describe("the cost category", () => {
  it("complete form requires a cost category only when a cost is entered", async () => {
    const { user } = await renderDialog();
    await category();

    await user.type(cost(), "4500");
    await user.click(complete());
    expect(await screen.findByText(CATEGORY_REQUIRED)).toBeInTheDocument();
    expect(maintenance.completeMaintenance).not.toHaveBeenCalled();

    await user.clear(cost());
    await user.click(complete());
    await waitFor(() => {
      expect(maintenance.completeMaintenance).toHaveBeenCalledWith(MAINTENANCE_ID, {
        performed_on: schoolToday(),
      });
    });
  });

  it("sends the category picked for the cost", async () => {
    const { user } = await renderDialog();
    await category();
    await user.type(cost(), "4500");
    await pick(user, "Expense category", "5100 Repairs");
    await pick(user, "Payment method", "Cash");
    await user.click(complete());

    await waitFor(() => {
      expect(maintenance.completeMaintenance).toHaveBeenCalledWith(MAINTENANCE_ID, {
        performed_on: schoolToday(),
        cost: "4500",
        expense_category_id: EXPENSE_CATEGORY_ID,
        payment_method: "cash",
      });
    });
  });

  it("asks for none when the school has a default", async () => {
    const { user } = await renderDialog({ defaultCategoryId: EXPENSE_CATEGORY_ID });
    expect(await category()).toHaveTextContent("The school's default category");
    await user.type(cost(), "4500");
    await user.click(complete());

    await waitFor(() => {
      expect(maintenance.completeMaintenance).toHaveBeenCalledWith(MAINTENANCE_ID, {
        performed_on: schoolToday(),
        cost: "4500",
      });
    });
  });

  it("offers no way to clear the record's own, which the server would keep", async () => {
    const { user } = await renderDialog({
      record: inProgressRecord({ expense_category_id: EXPENSE_CATEGORY_ID }),
    });
    await user.click(await category());

    expect(await screen.findAllByRole("option")).toHaveLength(1);
  });

  it.each([
    ["no default", null, null, /have no default one/],
    ["a default", EXPENSE_CATEGORY_ID, null, /The default one from the inventory settings/],
    ["its own", null, EXPENSE_CATEGORY_ID, /already on this record is used/],
  ])(
    "tells a keeper without finance access what is used with %s",
    async (_name, defaultCategoryId, own, text) => {
      await renderDialog({
        permissions: KEEPER,
        defaultCategoryId,
        record: inProgressRecord({ expense_category_id: own }),
      });

      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.queryByRole("combobox", { name: "Expense category" })).not.toBeInTheDocument();
    },
  );

  it("promises no default to a keeper who cannot read the settings", async () => {
    await renderDialog({
      permissions: KEEPER.filter((key) => key !== "inventory.setting.view"),
      defaultCategoryId: EXPENSE_CATEGORY_ID,
    });

    expect(await screen.findByText(/is used, if there is one/)).toBeInTheDocument();
  });

  it("promises no default in the picker while the settings fail to load", async () => {
    stubMaintenanceReads(KEEPER_WITH_FINANCE);
    jest.mocked(Services.inventorySettings.fetchSettings).mockRejectedValue(new Error("offline"));
    renderWithClient(
      <CompleteMaintenanceDialog record={inProgressRecord()} onOpenChange={onOpenChange} />,
    );

    expect(await category()).toHaveTextContent("No category chosen");
  });

  it("shows a refused category in the form when there is no picker", async () => {
    const { user } = await renderDialog({ permissions: KEEPER });
    maintenance.completeMaintenance.mockRejectedValue(
      refusal("expense_category_id", "Choose an expense category."),
    );
    await user.type(cost(), "4500");
    await user.click(complete());

    expect(await screen.findByRole("alert")).toHaveTextContent("Choose an expense category.");
    expect(cost()).toHaveValue("4500");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("completes with a cost while finance is off, and says it was kept", async () => {
    stubMaintenanceReads(KEEPER_WITH_FINANCE);
    maintenance.completeMaintenance.mockResolvedValue(maintenanceRecord({ cost: "4500.00" }));
    const record = inProgressRecord();
    jest
      .mocked(Services.expenseCategories.fetchExpenseCategoryOptions)
      .mockRejectedValue(codeRefusal("module_disabled", 403));
    renderWithClient(<CompleteMaintenanceDialog record={record} onOpenChange={onOpenChange} />);
    const user = userEvent.setup();

    expect(await screen.findByText(/Fees and finance is off for your school/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText("Done on")).toHaveValue(schoolToday());
    });
    await user.type(cost(), "4500");
    await user.click(complete());

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "Maintenance of AST-2026-00001 completed. The cost was kept, and can be sent to finance later with Post expense.",
      );
    });
  });
});

describe("completing the work", () => {
  it("says the cost went to finance, and closes", async () => {
    const { user, queryClient } = await renderDialog();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    maintenance.completeMaintenance.mockResolvedValue(
      maintenanceRecord({ expense_id: "expense", expense_status: "submitted" }),
    );
    await user.click(complete());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(toast.success).toHaveBeenCalledWith(
      "Maintenance of AST-2026-00001 completed. The cost was sent to finance.",
    );
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(["inventory"]),
        expect.arrayContaining(["expenses"]),
      ]),
    );
  });

  it("reads the record again when the server refuses, and stays open", async () => {
    const { user, queryClient } = await renderDialog();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    maintenance.completeMaintenance.mockRejectedValue(
      refusal("status", "Only a record in progress can be completed."),
    );
    await user.click(complete());

    expect(
      await screen.findByText("Only a record in progress can be completed."),
    ).toBeInTheDocument();
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toContainEqual([
      "inventory",
    ]);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("refuses a future day, and a next due date that is not after it", async () => {
    const { user } = await renderDialog();
    fireEvent.change(screen.getByLabelText("Done on"), { target: { value: "2099-01-01" } });
    await user.click(complete());
    expect(await screen.findByText("This date is in the future.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Done on"), { target: { value: schoolToday() } });
    fireEvent.change(screen.getByLabelText("Next due"), { target: { value: schoolToday() } });
    await user.click(complete());
    expect(
      await screen.findByText("This must be after the day the work was done."),
    ).toBeInTheDocument();
    expect(maintenance.completeMaintenance).not.toHaveBeenCalled();
  });

  it("sends one request for a double submit", async () => {
    let finish: (record: AssetMaintenanceRecord) => void = () => undefined;
    await renderDialog();
    maintenance.completeMaintenance.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    submitTwice(cost());
    await waitFor(() => {
      expect(maintenance.completeMaintenance).toHaveBeenCalled();
    });
    finish(maintenanceRecord());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(maintenance.completeMaintenance).toHaveBeenCalledTimes(1);
  });
});

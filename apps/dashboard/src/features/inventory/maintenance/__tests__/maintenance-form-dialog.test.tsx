import type { PermissionKey } from "@schoolhub/types";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { refusal, submitTwice, VIEWER } from "@/features/inventory/assets/__tests__/assets-support";
import { lostAnswer } from "@/features/inventory/stock/__tests__/stock-support";
import { queryKeys } from "@/lib/query-client";
import { Services, type AssetMaintenanceRecord } from "@/services";
import { ASSET_MAINTENANCE_RESOURCE } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import {
  ASSET_ID,
  assetRecord,
  MAINTENANCE_ID,
  maintenanceRecord,
  onePage,
  OTHER_ASSET_ID,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { SUPPLIER_ID } from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { pick } from "@/test-fixtures/list-screen";
import { renderWithClient } from "@/test-utils";

import { MaintenanceFormDialog } from "../maintenance-form-dialog";
import {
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
const MAY_EXIST = /^No answer came back, so this may already have been added\./;
const UNREACHABLE = "We could not reach the server. Check your connection.";
const MORE_MATCHES = "There may be more matches. Type more to find them.";

function renderDialog(record?: AssetMaintenanceRecord, permissions: PermissionKey[] = KEEPER) {
  stubMaintenanceReads(permissions, record);
  const view = renderWithClient(
    <MaintenanceFormDialog record={record} onOpenChange={onOpenChange} />,
  );
  return { user: userEvent.setup(), ...view };
}

const save = () => screen.getByRole("button", { name: "Save" });
const cost = () => screen.getByRole("textbox", { name: "Cost" });
const supplier = () => screen.findByRole("combobox", { name: "Supplier" });

beforeEach(() => {
  jest.clearAllMocks();
});

describe("scheduling maintenance", () => {
  it("picks an asset the school still has, and sends what was entered", async () => {
    maintenance.createMaintenance.mockResolvedValue(maintenanceRecord({ status: "scheduled" }));
    const { user } = renderDialog();
    jest
      .mocked(Services.assets.fetchAssetPage)
      .mockResolvedValue(
        onePage([
          assetRecord(),
          assetRecord({ id: OTHER_ASSET_ID, name: "Old Printer", status: "lost" }),
        ]),
      );
    await supplier();

    await user.click(screen.getByRole("button", { name: "Choose an asset" }));
    await user.click(await screen.findByRole("button", { name: /Dell Latitude/ }));
    await pick(user, "Type", "Inspection");
    await pick(user, "Supplier", "Paper World");
    fireEvent.change(screen.getByLabelText("Scheduled for"), { target: { value: "2027-01-15" } });
    await user.click(save());

    await waitFor(() => {
      expect(maintenance.createMaintenance).toHaveBeenCalledWith({
        asset_id: ASSET_ID,
        maintenance_type: "inspection",
        description: "",
        scheduled_on: "2027-01-15",
        next_due_on: null,
        supplier_id: SUPPLIER_ID,
        cost: null,
        tax_amount: null,
        expense_category_id: null,
        payment_method: null,
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Maintenance of AST-2026-00001 scheduled.");
  });

  it("says after a lost answer that the record may exist, and reads the list again", async () => {
    maintenance.createMaintenance.mockRejectedValueOnce(lostAnswer());
    const { user, queryClient } = renderDialog();
    const listKey = queryKeys.list(INVENTORY_QUERY_MODULE, ASSET_MAINTENANCE_RESOURCE);
    queryClient.setQueryData(listKey, []);
    await user.click(await screen.findByRole("button", { name: "Choose an asset" }));
    await user.click(await screen.findByRole("button", { name: /Dell Latitude/ }));
    await user.click(save());

    expect(await screen.findByText(MAY_EXIST)).toBeInTheDocument();
    expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("does not say that a refused record may exist", async () => {
    maintenance.createMaintenance.mockRejectedValueOnce(
      refusal("asset_id", "This asset is already under maintenance."),
    );
    const { user } = renderDialog();
    await user.click(await screen.findByRole("button", { name: "Choose an asset" }));
    await user.click(await screen.findByRole("button", { name: /Dell Latitude/ }));
    await user.click(save());

    expect(await screen.findByText("This asset is already under maintenance.")).toBeInTheDocument();
    expect(screen.queryByText(MAY_EXIST)).not.toBeInTheDocument();
  });

  it("leaves a lost asset out of the picker", async () => {
    const { user } = renderDialog();
    jest
      .mocked(Services.assets.fetchAssetPage)
      .mockResolvedValue(
        onePage([assetRecord(), assetRecord({ id: OTHER_ASSET_ID, name: "Old", status: "lost" })]),
      );
    await user.click(await screen.findByRole("button", { name: "Choose an asset" }));

    expect(await screen.findByRole("button", { name: /Dell Latitude/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Old/ })).not.toBeInTheDocument();
  });

  it.each([
    ["no more pages", 1, false],
    ["more pages than it read", 2, true],
  ])("says whether assets may be missing from the list with %s", async (_name, pages, hasMore) => {
    const { user } = renderDialog();
    const page = onePage([assetRecord()]);
    jest.mocked(Services.assets.fetchAssetPage).mockResolvedValue({
      ...page,
      pagination: { page: 1, page_size: 50, total_count: 1, total_pages: pages },
    });
    await user.click(await screen.findByRole("button", { name: "Choose an asset" }));

    expect(await screen.findByRole("button", { name: /Dell Latitude/ })).toBeInTheDocument();
    expect(screen.queryAllByText(MORE_MATCHES)).toHaveLength(hasMore ? 1 : 0);
  });

  it("asks for an asset, and says so when the search fails", async () => {
    const { user } = renderDialog();
    jest.mocked(Services.assets.fetchAssetPage).mockRejectedValue(new Error("offline"));
    await user.click(save());

    expect(await screen.findByRole("group", { name: "Asset" })).toHaveAccessibleDescription(
      "Choose an asset.",
    );
    expect(maintenance.createMaintenance).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Choose an asset" }));
    expect(await screen.findByText("The assets could not be loaded.")).toBeInTheDocument();
  });

  it("explains the pickers a viewer cannot use, and holds the save", async () => {
    renderDialog(undefined, ["inventory.maintenance.create"]);

    expect(
      await screen.findByText("You do not have access to the asset register."),
    ).toBeInTheDocument();
    expect(screen.getByText("You do not have access to suppliers.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Choose an asset" })).not.toBeInTheDocument();
    expect(save()).toBeDisabled();
  });

  it("saves for a given asset without access to the register", async () => {
    stubMaintenanceReads(["inventory.maintenance.create"]);
    renderWithClient(
      <MaintenanceFormDialog
        asset={{ id: ASSET_ID, label: "AST-2026-00001 Dell Latitude" }}
        onOpenChange={onOpenChange}
      />,
    );

    expect(await screen.findByText("You do not have access to suppliers.")).toBeInTheDocument();
    expect(save()).toBeEnabled();
  });
});

describe("editing maintenance", () => {
  it("sends only what was changed", async () => {
    maintenance.updateMaintenance.mockResolvedValue(maintenanceRecord());
    const { user } = renderDialog(inProgressRecord());
    await supplier();
    expect(save()).toBeDisabled();

    await user.type(screen.getByRole("textbox", { name: "Description" }), "New screen");
    await user.click(save());

    await waitFor(() => {
      expect(maintenance.updateMaintenance).toHaveBeenCalledWith(MAINTENANCE_ID, {
        description: "New screen",
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Maintenance of AST-2026-00001 saved.");
  });

  it("does not say after a lost answer that the edited record may exist", async () => {
    maintenance.updateMaintenance.mockRejectedValueOnce(lostAnswer());
    const { user } = renderDialog(inProgressRecord());
    await supplier();
    await user.type(cost(), "10");
    await user.click(save());

    expect(await screen.findByText(UNREACHABLE)).toBeInTheDocument();
    expect(screen.queryByText(MAY_EXIST)).not.toBeInTheDocument();
  });

  it("asks for the day of the work only once it is completed", async () => {
    const { unmount } = renderDialog(inProgressRecord());
    await supplier();
    expect(screen.queryByLabelText("Done on")).not.toBeInTheDocument();
    unmount();

    renderDialog(maintenanceRecord());
    await supplier();
    expect(screen.getByLabelText("Done on")).toHaveValue("2026-12-05");
  });

  it("locks what finance was sent while the expense is live", async () => {
    renderDialog(
      maintenanceRecord({ expense_id: "expense", expense_status: "submitted" }),
      KEEPER_WITH_FINANCE,
    );

    expect(await supplier()).toBeDisabled();
    expect(await screen.findByRole("combobox", { name: "Expense category" })).toBeDisabled();
    expect(screen.getByText(/The cost is with finance/)).toBeInTheDocument();
    expect(cost()).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Tax" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Payment method" })).toBeDisabled();
    expect(screen.getByLabelText("Done on")).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Description" })).toBeEnabled();
  });

  it.each(["rejected", "reversed"] as const)("opens them again once it is %s", async (status) => {
    renderDialog(maintenanceRecord({ expense_id: "expense", expense_status: status }));

    expect(await supplier()).toBeEnabled();
    expect(cost()).toBeEnabled();
    expect(screen.queryByText(/The cost is with finance/)).not.toBeInTheDocument();
  });

  it("shows a refused cost under the cost and keeps what was typed", async () => {
    maintenance.updateMaintenance.mockRejectedValue(refusal("cost", "This cost is with finance."));
    const { user } = renderDialog(maintenanceRecord());
    await supplier();
    await user.clear(cost());
    await user.type(cost(), "5000");
    await user.click(save());

    await waitFor(() => {
      expect(cost()).toHaveAccessibleDescription(/This cost is with finance\./);
    });
    expect(cost()).toHaveValue("5000");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("shows a refused field without an input as the form's message", async () => {
    maintenance.updateMaintenance.mockRejectedValue(
      refusal("supplier_id", "Choose an existing supplier."),
    );
    const { user } = renderDialog(inProgressRecord(), [...VIEWER, "inventory.maintenance.update"]);
    await screen.findByText("You do not have access to suppliers.");
    await user.type(cost(), "5000");
    await user.click(save());

    expect(await screen.findByRole("alert")).toHaveTextContent("Choose an existing supplier.");
  });

  it("takes a refetched record while untouched, and keeps what was typed after", async () => {
    const { user, rerender } = renderDialog(inProgressRecord());
    await supplier();
    const show = (value: string) => {
      rerender(
        <MaintenanceFormDialog
          record={inProgressRecord({ cost: value })}
          onOpenChange={onOpenChange}
        />,
      );
    };
    show("100.00");
    await waitFor(() => {
      expect(cost()).toHaveValue("100.00");
    });

    await user.clear(cost());
    await user.type(cost(), "250");
    show("300.00");
    expect(cost()).toHaveValue("250");
  });

  it("sends one request for a double submit", async () => {
    let finish: (record: AssetMaintenanceRecord) => void = () => undefined;
    maintenance.updateMaintenance.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { user } = renderDialog(inProgressRecord());
    await supplier();
    await user.type(cost(), "10");
    submitTwice(cost());
    await waitFor(() => {
      expect(maintenance.updateMaintenance).toHaveBeenCalled();
    });
    finish(maintenanceRecord());

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(maintenance.updateMaintenance).toHaveBeenCalledTimes(1);
  });
});

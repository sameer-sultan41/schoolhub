import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { refusal, VIEWER } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type AssetMaintenanceRecord } from "@/services";
import {
  ASSET_ID,
  MAINTENANCE_ID,
  maintenanceRecord,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { EXPENSE_CATEGORY_ID } from "@/services/modules/inventory/inventory-settings/__tests__/inventory-settings-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { MaintenancePage } from "../maintenance-page";
import {
  codeRefusal,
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
const NOT_SENT = /This cost was kept but has not been sent to finance/;

const SENT_ON_COMPLETE = /When the work is completed, this cost/;

function renderPage(
  record: AssetMaintenanceRecord = maintenanceRecord(),
  permissions: PermissionKey[] = KEEPER,
) {
  stubMaintenanceReads(permissions, record);
  renderWithProviders(
    <>
      <MaintenancePage recordId={MAINTENANCE_ID} />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

const ACTIONS = ["Edit", "Start", "Complete", "Post expense", "Cancel maintenance"];
const shownActions = () =>
  ACTIONS.filter((name) => screen.queryByRole("button", { name }) !== null);

/** Opens the action's dialog and confirms it with the button of the same name. */
async function act(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name }));
  const dialog = within(await screen.findByRole("alertdialog"));
  await user.click(dialog.getByRole("button", { name }));
  return dialog;
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/maintenance/${MAINTENANCE_ID}`);
});

describe("maintenance actions", () => {
  it.each([
    ["scheduled", {}, ["Edit", "Start", "Cancel maintenance"]],
    ["in_progress", {}, ["Edit", "Complete", "Cancel maintenance"]],
    ["completed", {}, ["Edit", "Post expense"]],
    ["completed", { cost: null }, ["Edit"]],
    ["completed", { expense_id: "expense", expense_status: "submitted" }, ["Edit"]],
    ["completed", { expense_id: "expense", expense_status: "rejected" }, ["Edit", "Post expense"]],
    ["canceled", {}, []],
  ] as const)("offers what a %s record with %j allows", async (status, overrides, expected) => {
    renderPage(maintenanceRecord({ status, ...overrides }));
    await screen.findByRole("heading", { name: "Dell Latitude" });
    await screen.findByText(USER_LOADED);

    await waitFor(() => {
      expect(shownActions()).toEqual(expected);
    });
  });

  it("offers none without the update key", async () => {
    renderPage(maintenanceRecord({ status: "scheduled" }), [
      ...VIEWER,
      "inventory.maintenance.view",
      "inventory.maintenance.create",
    ]);
    await screen.findByRole("heading", { name: "Dell Latitude" });
    await screen.findByText(USER_LOADED);

    expect(shownActions()).toEqual([]);
  });

  it.each([
    ["Start", "scheduled", "startMaintenance", "Maintenance of AST-2026-00001 started."],
    [
      "Cancel maintenance",
      "scheduled",
      "cancelMaintenance",
      "Maintenance of AST-2026-00001 canceled.",
    ],
    [
      "Post expense",
      "completed",
      "postMaintenanceExpense",
      "The cost of AST-2026-00001 was sent to finance.",
    ],
  ] as const)("%s asks first, then says it was done", async (name, status, method, message) => {
    maintenance[method].mockResolvedValue(maintenanceRecord());
    const user = renderPage(maintenanceRecord({ status }));
    await act(user, name);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(message);
    });
    expect(maintenance[method].mock.calls).toEqual([[MAINTENANCE_ID]]);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("shows why the server refuses, and stays open", async () => {
    maintenance.startMaintenance.mockRejectedValue(refusal("status", "This asset is lost."));
    const user = renderPage(maintenanceRecord({ status: "scheduled" }));
    const dialog = await act(user, "Start");

    expect(await dialog.findByText("This asset is lost.")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("no longer offers what the server refused because the record moved on", async () => {
    maintenance.startMaintenance.mockRejectedValue(refusal("status", "This record is canceled."));
    const user = renderPage(maintenanceRecord({ status: "scheduled" }));
    await screen.findByRole("button", { name: "Start" });
    maintenance.fetchMaintenance.mockResolvedValue(maintenanceRecord({ status: "canceled" }));
    const dialog = await act(user, "Start");
    await dialog.findByText("This record is canceled.");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByText("Canceled")).toBeInTheDocument();
    expect(shownActions()).toEqual([]);
  });

  it("says the cost is kept when finance is still off", async () => {
    maintenance.postMaintenanceExpense.mockRejectedValue(codeRefusal("finance_disabled"));
    const user = renderPage();
    const dialog = await act(user, "Post expense");

    expect(
      await dialog.findByText(/The cost is kept here, and you can send it once finance is on/),
    ).toBeInTheDocument();
  });

  it.each([
    ["Edit", "in_progress", "Edit maintenance"],
    ["Complete", "in_progress", "Complete maintenance of AST-2026-00001"],
  ] as const)("%s opens its form, and Cancel closes it", async (name, status, title) => {
    const user = renderPage(maintenanceRecord({ status }));
    await user.click(await screen.findByRole("button", { name }));
    const dialog = within(await screen.findByRole("dialog", { name: title }));
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});

describe("the maintenance record", () => {
  it("shows the reported fault and links to the asset, with no id of who reported it", async () => {
    renderPage(maintenanceRecord({ reported_by: "reporter-id", performed_on: "2026-12-04" }));

    expect(await screen.findByText("Cracked screen")).toBeInTheDocument();
    expect(screen.getByText("Reported fault")).toBeInTheDocument();
    expect(screen.getByText("December 4th, 2026")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "AST-2026-00001" })).toHaveAttribute(
      "href",
      `/inventory/assets/${ASSET_ID}`,
    );
    expect(screen.queryByText(/reporter-id/)).not.toBeInTheDocument();
  });

  it("gives a viewer without the register no link to the asset", async () => {
    renderPage(maintenanceRecord({ fault_description: "" }), ["inventory.maintenance.view"]);
    await screen.findByText(USER_LOADED);

    expect(await screen.findByText("AST-2026-00001")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "AST-2026-00001" })).not.toBeInTheDocument();
    expect(screen.queryByText("Reported fault")).not.toBeInTheDocument();
  });

  it.each([
    ["submitted", "Waiting for finance", /has not decided yet/],
    ["approved", "Approved", /Finance approved the cost\./],
    ["paid", "Paid", /and paid it/],
    ["rejected", "Rejected", /send it again with Post expense/],
    ["reversed", "Reversed", /Finance took the expense back/],
  ] as const)("says what a %s expense means", async (expense_status, label, meaning) => {
    renderPage(maintenanceRecord({ expense_id: "expense", expense_status }));

    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByText(meaning)).toBeInTheDocument();
    expect(screen.queryByText(NOT_SENT)).not.toBeInTheDocument();
  });

  it("says a completed cost was kept until it is sent", async () => {
    renderPage();
    expect(await screen.findByText(NOT_SENT)).toBeInTheDocument();
  });

  it.each(["scheduled", "in_progress"] as const)(
    "says when the cost of a record %s goes to finance",
    async (status) => {
      renderPage(maintenanceRecord({ status }));
      expect(await screen.findByText(SENT_ON_COMPLETE)).toBeInTheDocument();
      expect(screen.queryByText(NOT_SENT)).not.toBeInTheDocument();
    },
  );

  it("says nothing about finance for the cost of a canceled record", async () => {
    renderPage(maintenanceRecord({ status: "canceled" }));

    expect(await screen.findByText("4,500.00")).toBeInTheDocument();
    expect(screen.queryByText(SENT_ON_COMPLETE)).not.toBeInTheDocument();
    expect(screen.queryByText(NOT_SENT)).not.toBeInTheDocument();
  });

  it("names the category to a viewer of finance only", async () => {
    const record = maintenanceRecord({
      expense_category_id: EXPENSE_CATEGORY_ID,
      payment_method: "cash",
    });
    renderPage(record, KEEPER_WITH_FINANCE);
    expect(await screen.findByText("Repairs")).toBeInTheDocument();
    expect(screen.getByText("Cash")).toBeInTheDocument();
  });

  it("does not show the category's id to a viewer who cannot read it", async () => {
    renderPage(maintenanceRecord({ expense_category_id: EXPENSE_CATEGORY_ID }));
    expect(await screen.findByText("Set, but not visible to you")).toBeInTheDocument();
    expect(screen.queryByText(EXPENSE_CATEGORY_ID)).not.toBeInTheDocument();
  });

  it("says an unknown record is not found", async () => {
    stubMaintenanceReads();
    maintenance.fetchMaintenance.mockRejectedValue(codeRefusal("not_found", 404));
    renderWithProviders(<MaintenancePage recordId={MAINTENANCE_ID} />);

    expect(await screen.findByText("Maintenance record not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to maintenance" })).toHaveAttribute(
      "href",
      "/inventory/maintenance",
    );
  });

  it("offers a retry for any other failure", async () => {
    stubMaintenanceReads();
    maintenance.fetchMaintenance
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(maintenanceRecord());
    renderWithProviders(<MaintenancePage recordId={MAINTENANCE_ID} />);

    expect(
      await screen.findByText("The maintenance record could not be loaded."),
    ).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Dell Latitude" })).toBeInTheDocument();
  });
});

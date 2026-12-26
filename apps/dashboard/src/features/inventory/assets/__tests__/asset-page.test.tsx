import { ApiError } from "@schoolhub/api-client";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PermissionKey } from "@schoolhub/types";

import { Services, type AssetRecord } from "@/services";
import {
  ASSET_ID,
  assetRecord,
  ASSIGNMENT_ID,
  assignmentRecord,
  MAINTENANCE_ID,
  maintenanceRecord,
  onePage,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { pick } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl, stubImageLoading } from "@/test-utils";

import { AssetPage } from "../asset-page";
import { MANAGER, refusal, schoolToday, stubAssetReads, VIEWER } from "./assets-support";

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

const assets = jest.mocked(Services.assets);
const custody = jest.mocked(Services.assetAssignments);
const maintenance = jest.mocked(Services.assetMaintenance);

function renderPage(record: AssetRecord, permissions: PermissionKey[] = MANAGER, isHeld = false) {
  stubAssetReads(permissions);
  assets.fetchAsset.mockResolvedValue(record);
  custody.fetchAssignmentPage.mockResolvedValue(onePage(isHeld ? [assignmentRecord()] : []));
  renderWithProviders(
    <>
      <AssetPage assetId={ASSET_ID} />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

const ACTIONS = ["Edit", "Print label", "Assign", "Return", "Recover", "Mark as lost", "Dispose"];
const shownActions = () =>
  ACTIONS.filter((name) => screen.queryByRole("button", { name }) !== null);

const held = assetRecord({ status: "assigned", holder_name: "Ayesha Khan" });

beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/assets/${ASSET_ID}`);
});

describe("asset page actions", () => {
  it.each([
    [
      "in store",
      assetRecord(),
      false,
      ["Edit", "Print label", "Assign", "Mark as lost", "Dispose"],
    ],
    ["assigned", held, true, ["Edit", "Print label", "Return"]],
    [
      "under maintenance",
      assetRecord({ status: "under_maintenance" }),
      false,
      ["Edit", "Print label"],
    ],
    [
      "under maintenance and still held",
      assetRecord({ status: "under_maintenance", holder_name: "Ayesha Khan" }),
      true,
      ["Edit", "Print label", "Return"],
    ],
    ["lost", assetRecord({ status: "lost" }), false, ["Edit", "Print label", "Recover", "Dispose"]],
    ["disposed", assetRecord({ status: "disposed" }), false, ["Edit", "Print label"]],
  ])("offers what an asset %s allows", async (_name, record, isHeld, expected) => {
    renderPage(record, MANAGER, isHeld);
    await screen.findByRole("heading", { name: "Dell Latitude" });
    await screen.findByText(USER_LOADED);

    await waitFor(() => {
      expect(shownActions()).toEqual(expected);
    });
  });

  it.each([
    ["inventory.asset.update", assetRecord(), ["Edit", "Print label"]],
    ["inventory.asset.assign", assetRecord(), ["Assign"]],
    ["inventory.asset.assign", held, ["Return"]],
    ["inventory.asset.dispose", assetRecord(), ["Mark as lost", "Dispose"]],
    ["inventory.asset.dispose", assetRecord({ status: "lost" }), ["Recover", "Dispose"]],
  ] as const)("%s alone opens only its own actions", async (key, record, expected) => {
    renderPage(record, [...VIEWER, key], record.status === "assigned");
    await screen.findByText(USER_LOADED);

    await waitFor(() => {
      expect(shownActions()).toEqual(expected);
    });
  });

  it("dispose is offered only to its key and not for an assigned asset", async () => {
    renderPage(assetRecord());
    expect(await screen.findByRole("button", { name: "Dispose" })).toBeInTheDocument();
    cleanup();

    renderPage(assetRecord(), [...VIEWER, "inventory.asset.assign"]);
    expect(await screen.findByRole("button", { name: "Assign" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dispose" })).not.toBeInTheDocument();
    cleanup();

    renderPage(held, MANAGER, true);
    expect(await screen.findByRole("button", { name: "Return" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dispose" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark as lost" })).not.toBeInTheDocument();
  });

  it("gives a viewer no action", async () => {
    renderPage(assetRecord(), VIEWER);
    await screen.findByRole("heading", { name: "Dell Latitude" });
    await screen.findByText(USER_LOADED);

    expect(shownActions()).toEqual([]);
  });

  it("offers a retry when who holds the asset fails to load, and then the return", async () => {
    stubAssetReads(MANAGER);
    assets.fetchAsset.mockResolvedValue(held);
    custody.fetchAssignmentPage.mockRejectedValue(new Error("offline"));
    renderWithProviders(<AssetPage assetId={ASSET_ID} />);
    const retry = await screen.findByRole("button", {
      name: "Return could not be loaded. Try again",
    });
    expect(screen.queryByRole("button", { name: "Return" })).not.toBeInTheDocument();

    custody.fetchAssignmentPage.mockResolvedValue(onePage([assignmentRecord()]));
    await userEvent.setup().click(retry);

    expect(await screen.findByRole("button", { name: "Return" })).toBeInTheDocument();
    expect(retry).not.toBeInTheDocument();
  });

  it("disposes with a reason, and shows why the server refuses", async () => {
    const issue = "This asset is assigned. Return it first.";
    const user = renderPage(assetRecord());
    assets.disposeAsset.mockRejectedValueOnce(refusal("status", issue)).mockResolvedValue();
    await user.click(await screen.findByRole("button", { name: "Dispose" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Reason" }), "Beyond repair");
    await user.click(dialog.getByRole("button", { name: "Dispose" }));

    expect(await dialog.findByText(issue)).toBeInTheDocument();
    expect(dialog.getByRole("textbox", { name: "Reason" })).toHaveValue("Beyond repair");
    await user.click(dialog.getByRole("button", { name: "Dispose" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(assets.disposeAsset).toHaveBeenLastCalledWith(ASSET_ID, "disposed", "Beyond repair");
  });

  it("records a loss, and a recovery, each through its own call", async () => {
    const user = renderPage(assetRecord());
    assets.disposeAsset.mockResolvedValue();
    assets.recoverAsset.mockResolvedValue();
    await user.click(await screen.findByRole("button", { name: "Mark as lost" }));
    await user.type(await screen.findByRole("textbox", { name: "Reason" }), "Stolen");
    assets.fetchAsset.mockResolvedValue(assetRecord({ status: "lost" }));
    await user.click(screen.getByRole("button", { name: "Mark as lost" }));

    await user.click(await screen.findByRole("button", { name: "Recover" }));
    await user.type(await screen.findByRole("textbox", { name: "Reason" }), "Found");
    await user.click(screen.getByRole("button", { name: "Recover" }));

    await waitFor(() => {
      expect(assets.recoverAsset).toHaveBeenCalledWith(ASSET_ID, "Found");
    });
    expect(assets.disposeAsset).toHaveBeenCalledWith(ASSET_ID, "lost", "Stolen");
  });

  it("returns the held asset with the date and the condition picked", async () => {
    const user = renderPage(held, MANAGER, true);
    custody.returnAsset.mockResolvedValue(assignmentRecord({ status: "returned" }));
    await user.click(await screen.findByRole("button", { name: "Return" }));
    const dialog = within(await screen.findByRole("dialog"));
    await waitFor(() => {
      expect(dialog.getByLabelText("Returned on")).toHaveValue(schoolToday());
    });
    await user.click(dialog.getByRole("button", { name: "Return" }));
    expect(await dialog.findByText("This field is required.")).toBeInTheDocument();
    expect(custody.returnAsset).not.toHaveBeenCalled();

    await pick(user, "Condition on return", "Poor");
    await user.click(dialog.getByRole("button", { name: "Return" }));

    await waitFor(() => {
      expect(custody.returnAsset).toHaveBeenCalledWith(ASSIGNMENT_ID, {
        returned_on: schoolToday(),
        condition: "poor",
      });
    });
  });
});

describe("an asset that changed since it was read", () => {
  const ISSUE = "This asset has changed.";
  const NOW_DISPOSED = ["Edit", "Print label"];

  /** Closes the dialog showing the refusal, and waits for what the page then offers. */
  async function closeAndExpect(user: ReturnType<typeof userEvent.setup>, expected: string[]) {
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByText(ISSUE)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(shownActions()).toEqual(expected);
    });
  }

  it.each([
    ["Dispose", assetRecord()],
    ["Mark as lost", assetRecord()],
    ["Recover", assetRecord({ status: "lost" })],
  ])("offers what it now allows after a refused %s", async (name, record) => {
    const user = renderPage(record);
    assets.disposeAsset.mockRejectedValue(refusal("status", ISSUE));
    assets.recoverAsset.mockRejectedValue(refusal("status", ISSUE));
    await user.click(await screen.findByRole("button", { name }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.type(dialog.getByRole("textbox", { name: "Reason" }), "Beyond repair");
    assets.fetchAsset.mockResolvedValue(assetRecord({ status: "disposed" }));
    await user.click(dialog.getByRole("button", { name }));

    await closeAndExpect(user, NOW_DISPOSED);
  });

  it("offers no second assignment after a refused one", async () => {
    const user = renderPage(assetRecord());
    assets.assignAsset.mockRejectedValue(refusal("status", ISSUE));
    await user.click(await screen.findByRole("button", { name: "Assign" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(await dialog.findByRole("button", { name: "Choose a staff member" }));
    await user.click(await screen.findByRole("button", { name: /Ayesha Khan/ }));
    assets.fetchAsset.mockResolvedValue(assetRecord({ status: "disposed" }));
    await user.click(dialog.getByRole("button", { name: "Assign" }));

    await closeAndExpect(user, NOW_DISPOSED);
  });

  it("keeps a refused return open to show why, then offers no return", async () => {
    const user = renderPage(held, MANAGER, true);
    custody.returnAsset.mockRejectedValue(refusal("status", ISSUE));
    await user.click(await screen.findByRole("button", { name: "Return" }));
    const dialog = within(await screen.findByRole("dialog"));
    await pick(user, "Condition on return", "Poor");
    assets.fetchAsset.mockResolvedValue(assetRecord());
    custody.fetchAssignmentPage.mockResolvedValue(onePage([]));
    await user.click(dialog.getByRole("button", { name: "Return" }));

    await closeAndExpect(user, ["Edit", "Print label", "Assign", "Mark as lost", "Dispose"]);
  });
});

describe("asset page facts", () => {
  it("shows the holder, the purchase and who held it before", async () => {
    renderPage(
      assetRecord({ purchase_order_id: "order-1", holder_name: "Computer Lab" }),
      MANAGER,
      true,
    );

    expect(await screen.findByText("150,000.00")).toBeInTheDocument();
    expect(screen.getByText("Computer Lab")).toBeInTheDocument();
    expect(screen.getByText("Received on a purchase order.")).toBeInTheDocument();
    const history = within(await screen.findByRole("table", { name: "Custody history" }));
    expect(history.getByText("Ayesha Khan")).toBeInTheDocument();
    expect(history.getByText("Held now")).toBeInTheDocument();
  });

  it("links to the purchase order only for a viewer who can open it", async () => {
    const record = assetRecord({ purchase_order_id: "order-1" });
    renderPage(record, [...VIEWER, "inventory.purchase-order.view"]);
    expect(
      await screen.findByRole("link", { name: "Received on a purchase order." }),
    ).toHaveAttribute("href", "/inventory/purchase-orders/order-1");
    cleanup();

    renderPage(record, VIEWER);
    await screen.findByText(USER_LOADED);
    expect(await screen.findByText("Received on a purchase order.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Received on a purchase order." })).toBeNull();
  });

  it("asks for a serial number while there is none", async () => {
    renderPage(assetRecord({ serial_no: "" }));
    expect(await screen.findByText(/Serial number missing/)).toBeInTheDocument();
  });

  it("shows the photo from the asset's own route", async () => {
    const restore = stubImageLoading();
    stubAssetReads(VIEWER);
    assets.fetchAsset.mockResolvedValue(assetRecord({ photo_file_id: "file-1" }));
    assets.fetchAssetPhotoUrl.mockResolvedValue("https://files.example/laptop.png");
    renderWithProviders(<AssetPage assetId={ASSET_ID} />);

    expect(await screen.findByRole("img", { name: "Photo of Dell Latitude" })).toHaveAttribute(
      "src",
      "https://files.example/laptop.png",
    );
    expect(assets.fetchAssetPhotoUrl).toHaveBeenCalledWith(ASSET_ID);
    restore();
  });

  it("lists the repairs only for the maintenance key", async () => {
    renderPage(assetRecord(), VIEWER);
    await screen.findByText("No one has held this asset yet.");
    await screen.findByText(USER_LOADED);

    expect(screen.queryByText("Repairs and services")).not.toBeInTheDocument();
    expect(maintenance.fetchMaintenancePage).not.toHaveBeenCalled();
  });

  it("shows a repair with its cost, and a retry when the repairs fail to load", async () => {
    stubAssetReads(MANAGER);
    maintenance.fetchMaintenancePage
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(onePage([maintenanceRecord()]));
    renderWithProviders(<AssetPage assetId={ASSET_ID} />);
    const user = userEvent.setup();

    expect(await screen.findByText("The repairs could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    const repairs = within(await screen.findByRole("table", { name: "Repairs and services" }));
    expect(repairs.getByText("Cracked screen")).toBeInTheDocument();
    expect(repairs.getByText("4,500.00")).toBeInTheDocument();
    expect(repairs.getByRole("link", { name: "Repair" })).toHaveAttribute(
      "href",
      `/inventory/maintenance/${MAINTENANCE_ID}`,
    );
  });

  it("schedules maintenance of this asset", async () => {
    maintenance.createMaintenance.mockResolvedValue(maintenanceRecord({ status: "scheduled" }));
    const user = renderPage(assetRecord(), [...MANAGER, "inventory.maintenance.create"]);

    await user.click(await screen.findByRole("button", { name: "Schedule maintenance" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("AST-2026-00001 Dell Latitude")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(maintenance.createMaintenance).toHaveBeenCalledWith(
        expect.objectContaining({ asset_id: ASSET_ID, maintenance_type: "service" }),
      );
    });
  });

  it.each([
    ["without the create key", assetRecord(), MANAGER],
    [
      "for a lost asset",
      assetRecord({ status: "lost" }),
      [...MANAGER, "inventory.maintenance.create"] as PermissionKey[],
    ],
  ])("offers no scheduling %s", async (_name, record, permissions) => {
    renderPage(record, permissions);
    await screen.findByText("No repairs or services recorded.");
    await screen.findByText(USER_LOADED);

    expect(screen.queryByRole("button", { name: "Schedule maintenance" })).not.toBeInTheDocument();
  });

  it("pages through a long custody history", async () => {
    const user = renderPage(assetRecord(), VIEWER);
    custody.fetchAssignmentPage.mockImplementation((query) =>
      Promise.resolve({
        items: [assignmentRecord({ holder_name: `Holder ${String(query?.page)}` })],
        pagination: { page: query?.page ?? 1, page_size: 10, total_count: 11, total_pages: 2 },
      }),
    );

    expect(await screen.findByText("Holder 1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("Holder 2")).toBeInTheDocument();
  });

  it("says an unknown asset is not found, and offers a retry for any other failure", async () => {
    stubAssetReads(VIEWER);
    assets.fetchAsset.mockRejectedValueOnce(
      new ApiError({ code: "not_found", message: "Not found.", status: 404, url: "/assets" }),
    );
    const { unmount } = renderWithProviders(<AssetPage assetId={ASSET_ID} />);
    expect(await screen.findByText("Asset not found")).toBeInTheDocument();
    unmount();

    assets.fetchAsset.mockRejectedValueOnce(new Error("offline"));
    renderWithProviders(<AssetPage assetId={ASSET_ID} />);
    expect(await screen.findByText("The asset could not be loaded.")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Dell Latitude" })).toBeInTheDocument();
  });
});

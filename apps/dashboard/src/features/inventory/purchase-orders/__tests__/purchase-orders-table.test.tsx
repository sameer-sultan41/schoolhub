import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PermissionKey } from "@schoolhub/types";

import { Services } from "@/services";
import { CAMPUS_ID, onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  ORDER_ID,
  orderListRecord,
  orderRecord,
} from "@/services/modules/inventory/purchase-orders/__tests__/purchase-orders-fixtures";
import {
  SUPPLIER_ID,
  supplierRecord,
} from "@/services/modules/inventory/suppliers/__tests__/suppliers-fixtures";
import { lastArg, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { PurchaseOrdersTable } from "../purchase-orders-table";
import { PurchaseApprovalsToolbar, PurchaseOrdersToolbar } from "../purchase-orders-toolbar";
import { APPROVER, ORDER_VIEWER, PURCHASER, stubOrderReads } from "./purchase-orders-support";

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

const orders = jest.mocked(Services.purchaseOrders);

/** The mocked router: one object for the whole file. */
function router() {
  const navigation = jest.requireMock<{ useRouter: () => { push: jest.Mock } }>("next/navigation");
  return navigation.useRouter();
}

/** `stub` changes the reads before the first request goes out. */
function renderList(permissions: PermissionKey[] = PURCHASER, stub?: () => void) {
  stubOrderReads(permissions);
  stub?.();
  renderWithProviders(
    <>
      <PurchaseOrdersToolbar />
      <PurchaseOrdersTable />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

function renderQueue(stub?: () => void) {
  stubOrderReads(APPROVER);
  stub?.();
  renderWithProviders(
    <>
      <PurchaseApprovalsToolbar />
      <PurchaseOrdersTable isApprovalQueue />
    </>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/purchase-orders");
});

describe("the purchase orders list", () => {
  it("asks for the view the URL holds and links each order", async () => {
    setUrl(
      `/inventory/purchase-orders?status=ordered&supplier=${SUPPLIER_ID}&campus=${CAMPUS_ID}` +
        "&sort=-total_amount&search=paper",
    );
    renderList();

    expect(await screen.findByRole("link", { name: "PO-2026-00001" })).toHaveAttribute(
      "href",
      `/inventory/purchase-orders/${ORDER_ID}`,
    );
    expect(lastArg(orders.fetchPurchaseOrderPage)).toEqual(
      expect.objectContaining({
        status: "ordered",
        supplierId: SUPPLIER_ID,
        campusId: CAMPUS_ID,
        ordering: "-total_amount",
        search: "paper",
      }),
    );
  });

  it("names the status and the amount, and a dash for no expected date", async () => {
    renderList(PURCHASER, () => {
      orders.fetchPurchaseOrderPage.mockResolvedValue(
        onePage([orderListRecord({ status: "partially_received", expected_date: null })]),
      );
    });

    const row = (await screen.findByRole("link", { name: "PO-2026-00001" })).closest("tr");
    expect(row).toHaveTextContent("Partly received");
    expect(row).toHaveTextContent("455,000.00");
    expect(row).toHaveTextContent("—");
  });

  it("filters by status, supplier and campus through the URL", async () => {
    const user = renderList();
    await screen.findByRole("link", { name: "PO-2026-00001" });
    await screen.findByRole("combobox", { name: "Supplier" });
    await screen.findByRole("combobox", { name: "Campus" });

    await pick(user, "Status", "Closed short");
    await pick(user, "Supplier", "Paper World");
    await pick(user, "Campus", "Main Campus");

    expect(urlParam("status")).toBe("closed_short");
    expect(urlParam("supplier")).toBe(SUPPLIER_ID);
    expect(urlParam("campus")).toBe(CAMPUS_ID);
    await waitFor(() => {
      expect(lastArg(orders.fetchPurchaseOrderPage)).toEqual(
        expect.objectContaining({
          status: "closed_short",
          supplierId: SUPPLIER_ID,
          campusId: CAMPUS_ID,
        }),
      );
    });
  });

  it("says when the supplier filter is cut short", async () => {
    renderList(PURCHASER, () => {
      jest.mocked(Services.suppliers.fetchAllSuppliers).mockResolvedValue({
        items: [supplierRecord()],
        isTruncated: true,
      });
    });

    expect(await screen.findByText("Only the first 1 suppliers are listed.")).toBeInTheDocument();
  });

  it("tells an empty list from a search that finds nothing", async () => {
    renderList(PURCHASER, () => {
      orders.fetchPurchaseOrderPage.mockResolvedValue(onePage([]));
    });
    expect(await screen.findByText("No purchase orders yet")).toBeInTheDocument();

    setUrl("/inventory/purchase-orders?status=canceled");
    expect(await screen.findByText("No matching purchase orders")).toBeInTheDocument();
  });

  it("offers a retry when the list fails", async () => {
    const user = renderList(PURCHASER, () => {
      orders.fetchPurchaseOrderPage
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(onePage([orderListRecord()]));
    });
    expect(await screen.findByText("The purchase orders could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("link", { name: "PO-2026-00001" })).toBeInTheDocument();
  });

  it("offers a new order only to the create key", async () => {
    renderList(ORDER_VIEWER);
    await screen.findByText(USER_LOADED);

    expect(screen.queryByRole("button", { name: "New order" })).not.toBeInTheDocument();
  });

  it("opens the form of a new order", async () => {
    const user = renderList();
    await user.click(await screen.findByRole("button", { name: "New order" }));

    expect(await screen.findByRole("dialog", { name: "New purchase order" })).toBeInTheDocument();
  });

  it("opens a saved draft on its own page", async () => {
    orders.createPurchaseOrder.mockResolvedValue(orderRecord());
    const user = renderList();
    await user.click(await screen.findByRole("button", { name: "New order" }));
    const form = within(await screen.findByRole("dialog", { name: "New purchase order" }));
    await user.click(await form.findByRole("combobox", { name: "Supplier" }));
    await user.click(await screen.findByRole("option", { name: "Paper World" }));
    await user.click(await form.findByRole("combobox", { name: "Campus" }));
    await user.click(await screen.findByRole("option", { name: "Main Campus" }));
    await user.click(form.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(router().push).toHaveBeenCalledWith(`/inventory/purchase-orders/${ORDER_ID}`);
    });
  });
});

describe("the approval queue", () => {
  it("asks for the waiting orders alone, whatever status the URL names", async () => {
    setUrl("/inventory/purchase-orders/approvals?status=received");
    renderQueue();

    expect(await screen.findByRole("link", { name: "PO-2026-00001" })).toBeInTheDocument();
    expect(lastArg(orders.fetchPurchaseOrderPage)).toEqual(
      expect.objectContaining({ status: "pending_approval" }),
    );
    expect(screen.queryByRole("combobox", { name: "Status" })).not.toBeInTheDocument();
  });

  it("says when nothing waits", async () => {
    renderQueue(() => {
      orders.fetchPurchaseOrderPage.mockResolvedValue(onePage([]));
    });

    expect(await screen.findByText("Nothing is waiting for approval")).toBeInTheDocument();
  });
});

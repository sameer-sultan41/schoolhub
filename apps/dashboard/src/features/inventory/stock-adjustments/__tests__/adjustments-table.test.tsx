import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import { APPROVER, KEEPER, stubStockReads } from "@/features/inventory/__tests__/stock-support";
import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockAdjustmentRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  ADJUSTED_CAMPUS_ID,
  ADJUSTED_ITEM_ID,
  ADJUSTMENT_ID,
  adjustmentRecord,
  OTHER_ADJUSTMENT_ID,
} from "@/services/modules/inventory/stock-adjustments/__tests__/stock-adjustments-fixtures";
import { AUDIT_ID } from "@/services/modules/inventory/stock-audits/__tests__/stock-audits-fixtures";
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { lastArg, numberedPage, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { AdjustmentsTable } from "../adjustments-table";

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

const adjustments = jest.mocked(Services.stockAdjustments);
type User = ReturnType<typeof userEvent.setup>;
const REVIEW = "Review the adjustment to Chalk";
const VIEW = "View the adjustment to Chalk";
/** `buildUser`'s id. */
const SIGNED_IN = "user-1";
const other = adjustmentRecord({
  id: OTHER_ADJUSTMENT_ID,
  quantity_delta: "-20.00",
  reason: "Term sale",
});

/** The list answers `record`; the review's read of the item answers `pending`. */
function renderScreen(
  permissions: PermissionKey[],
  record: StockAdjustmentRecord = adjustmentRecord(),
  pending: StockAdjustmentRecord[] = [record],
) {
  stubStockReads(permissions);
  adjustments.fetchAdjustmentPage.mockImplementation((query) =>
    Promise.resolve(onePage(query?.stockItemId === undefined ? [record] : pending)),
  );
  renderWithProviders(
    <>
      <AdjustmentsTable />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

const press = async (user: User, name: string) => {
  await user.click(await screen.findByRole("button", { name }));
};
/** The value under a fact's label. */
const fact = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling;

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/adjustments");
});

describe("adjustment list", () => {
  it("shows each change with its sign", async () => {
    renderScreen(KEEPER, adjustmentRecord({ quantity_delta: "3.50", kind: "adjustment" }));

    const row = await screen.findByRole("row", { name: /^Chalk Main Campus Adjustment/ });
    expect(row).toHaveTextContent("+3.5 box");
    expect(row).toHaveTextContent("Water damage");
    expect(row).toHaveTextContent("Waiting for approval");
  });

  it("asks the API for the page and filters the URL holds", async () => {
    setUrl(
      `/inventory/adjustments?status=pending&kind=write_off&campus=${ADJUSTED_CAMPUS_ID}` +
        `&audit=${AUDIT_ID}&search=chalk&sort=decided_at&page=2`,
    );
    stubStockReads(KEEPER);
    adjustments.fetchAdjustmentPage.mockResolvedValue(
      numberedPage([adjustmentRecord()], { page: 2, totalPages: 2 }),
    );
    renderWithProviders(<AdjustmentsTable />);
    await screen.findByText("Chalk");

    expect(lastArg(adjustments.fetchAdjustmentPage)).toEqual(
      expect.objectContaining({
        page: 2,
        status: "pending",
        kind: "write_off",
        campusId: ADJUSTED_CAMPUS_ID,
        stockAuditId: AUDIT_ID,
        search: "chalk",
        ordering: "decided_at",
      }),
    );
  });

  it("keeps the filters in the URL and lets one stock count's filter go", async () => {
    setUrl(`/inventory/adjustments?audit=${AUDIT_ID}`);
    const user = renderScreen(KEEPER);
    await screen.findByRole("combobox", { name: "Campus" });

    await pick(user, "Status", "Approved");
    await pick(user, "Type", "Write-off");
    await pick(user, "Campus", "Main Campus");
    await press(user, "From one stock count");

    expect(urlParam("status")).toBe("approved");
    expect(urlParam("kind")).toBe("write_off");
    expect(urlParam("campus")).toBe(ADJUSTED_CAMPUS_ID);
    expect(urlParam("audit")).toBeNull();
    expect(screen.queryByRole("button", { name: "From one stock count" })).not.toBeInTheDocument();
  });

  it("tells an empty list from a filter with no match, and offers a retry", async () => {
    stubStockReads(KEEPER);
    adjustments.fetchAdjustmentPage
      .mockReset()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(onePage([]));
    renderWithProviders(<AdjustmentsTable />);
    const user = userEvent.setup();
    expect(await screen.findByText("The adjustments could not be loaded.")).toBeInTheDocument();
    await press(user, "Try again");
    expect(await screen.findByText("No adjustments yet")).toBeInTheDocument();

    await pick(user, "Status", "Rejected");
    expect(await screen.findByText("No matching adjustments")).toBeInTheDocument();
  });
});

describe("adjustment review", () => {
  it("keeper cannot approve own adjustment in the UI", async () => {
    // Both keys, so only the rule on one's own adjustments can hide the decision.
    const user = renderScreen(
      [...KEEPER, "inventory.stock-adjustment.approve"],
      adjustmentRecord({ requested_by: SIGNED_IN }),
    );
    await screen.findByText(USER_LOADED);
    await press(user, VIEW);

    expect(
      await screen.findByText("You asked for this adjustment, so another person has to decide it."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reject" })).not.toBeInTheDocument();
  });

  it("shows no decision and no such note without the approve key", async () => {
    const user = renderScreen(KEEPER);
    await screen.findByText(USER_LOADED);
    await press(user, VIEW);

    expect(await screen.findByText("There are no others.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.queryByText(/You asked for this adjustment/)).not.toBeInTheDocument();
  });

  it("shows the balance now, after this one and after every pending one", async () => {
    // The list's row is older than the read the review makes: 20 there, 24 now.
    const user = renderScreen(APPROVER, adjustmentRecord(), [
      adjustmentRecord({ current_quantity: "24.00" }),
      other,
    ]);
    await press(user, REVIEW);

    expect(await screen.findByText("Term sale")).toBeInTheDocument();
    expect(fact("Campus")).toHaveTextContent("Main Campus");
    expect(fact("In stock now")).toHaveTextContent("24 box");
    expect(fact("After this adjustment")).toHaveTextContent("20.5 box");
    expect(fact("After all pending adjustments")).toHaveTextContent("0.5 box");
    expect(screen.queryByText(/There is not enough stock/)).not.toBeInTheDocument();
    expect(lastArg(adjustments.fetchAdjustmentPage)).toEqual(
      expect.objectContaining({ stockItemId: ADJUSTED_ITEM_ID, status: "pending" }),
    );
  });

  it("warns when the stock is too short for it", async () => {
    const user = renderScreen(APPROVER, adjustmentRecord({ quantity_delta: "-20.01" }));
    await press(user, REVIEW);

    expect(await screen.findByText(/There is not enough stock/)).toBeInTheDocument();
    expect(fact("After this adjustment")).toHaveTextContent("-0.01 box");
  });

  it("does not add up pending adjustments it has not read", async () => {
    const user = renderScreen(APPROVER);
    await screen.findByRole("button", { name: REVIEW });
    adjustments.fetchAdjustmentPage.mockResolvedValue(
      numberedPage([adjustmentRecord(), other], { totalPages: 2 }),
    );
    await press(user, REVIEW);

    expect(
      await screen.findByText("More adjustments are waiting than are listed here."),
    ).toBeInTheDocument();
    expect(screen.queryByText("After all pending adjustments")).not.toBeInTheDocument();
  });

  it("says when the others could not be loaded, and tries again", async () => {
    const user = renderScreen(APPROVER);
    await screen.findByRole("button", { name: REVIEW });
    adjustments.fetchAdjustmentPage
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(onePage([adjustmentRecord(), other]));
    await press(user, REVIEW);
    expect(
      await screen.findByText("The other pending adjustments could not be loaded."),
    ).toBeInTheDocument();
    // Not the list's balance, which may be old.
    expect(fact("In stock now")).toHaveTextContent("Could not be checked");
    expect(screen.queryByText("After this adjustment")).not.toBeInTheDocument();

    await press(user, "Try again");
    expect(await screen.findByText("Term sale")).toBeInTheDocument();
    expect(fact("In stock now")).toHaveTextContent("20 box");
  });

  it("approves, and stays open with the reason when the server refuses", async () => {
    const user = renderScreen(APPROVER);
    adjustments.approveAdjustment
      .mockRejectedValueOnce(refusal("quantity_delta", "Only 2.00 in stock."))
      .mockResolvedValue(adjustmentRecord({ status: "approved" }));
    await press(user, REVIEW);
    await press(user, "Approve");
    expect(await screen.findByText("Only 2.00 in stock.")).toBeInTheDocument();

    await press(user, "Approve");
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Adjustment approved.");
    });
    expect(adjustments.approveAdjustment).toHaveBeenLastCalledWith(ADJUSTMENT_ID);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("rejects with a note", async () => {
    const user = renderScreen(APPROVER);
    adjustments.rejectAdjustment.mockResolvedValue(adjustmentRecord({ status: "rejected" }));
    await press(user, REVIEW);
    await press(user, "Reject");
    await user.type(await screen.findByRole("textbox", { name: "Reason" }), "Count again");
    await press(user, "Reject");

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Adjustment rejected.");
    });
    expect(adjustments.rejectAdjustment).toHaveBeenCalledWith(ADJUSTMENT_ID, "Count again");
  });

  it("reads the list again when the answer to a rejection is lost", async () => {
    const user = renderScreen(APPROVER);
    adjustments.rejectAdjustment.mockRejectedValue(new Error("connection lost"));
    await press(user, REVIEW);
    await press(user, "Reject");
    await user.type(await screen.findByRole("textbox", { name: "Reason" }), "Count again");
    adjustments.fetchAdjustmentPage.mockResolvedValue(
      onePage([adjustmentRecord({ status: "rejected" })]),
    );
    await press(user, "Reject");
    await screen.findByText("Something went wrong. Please try again.");
    await press(user, "Cancel");

    expect(await screen.findByRole("button", { name: VIEW })).toBeInTheDocument();
  });

  it.each(["approved", "rejected"] as const)("offers no decision on an %s one", async (status) => {
    const user = renderScreen(
      APPROVER,
      adjustmentRecord({ status, decision_note: "Seen", decided_at: "2026-12-21T09:00:00Z" }),
    );
    await screen.findByText(USER_LOADED);
    await press(user, VIEW);

    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Seen")).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(dialog.queryByText("In stock now")).not.toBeInTheDocument();
  });

  it("leaves a review opened since on screen when an approval is answered late", async () => {
    const answer = deferred<StockAdjustmentRecord>();
    const user = renderScreen(APPROVER);
    adjustments.approveAdjustment.mockReturnValue(answer.promise);
    await press(user, REVIEW);
    await press(user, "Approve");
    await waitFor(() => {
      expect(adjustments.approveAdjustment).toHaveBeenCalled();
    });
    const first = await screen.findByRole("dialog");
    await user.click(within(first).getAllByRole("button", { name: "Close" })[0] ?? first);
    await press(user, REVIEW);
    await screen.findByRole("dialog");
    answer.resolve(adjustmentRecord({ status: "approved" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Adjustment approved.");
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes without a decision", async () => {
    const user = renderScreen(APPROVER);
    await press(user, REVIEW);
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getAllByRole("button", { name: "Close" })[0] ?? dialog);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(adjustments.approveAdjustment).not.toHaveBeenCalled();
  });
});

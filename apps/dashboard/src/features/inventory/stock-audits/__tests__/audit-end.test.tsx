import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";

import { KEEPER, stubStockReads } from "@/features/inventory/__tests__/stock-support";
import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services } from "@/services";
import {
  AUDIT_ID,
  auditRecord,
} from "@/services/modules/inventory/stock-audits/__tests__/stock-audits-fixtures";
import { renderWithProviders, setUrl } from "@/test-utils";

import { AuditPage } from "../audit-page";
import { button, count, press, renderSheet, type User } from "./audit-support";

const mockPush = jest.fn();
const mockRouter = { push: mockPush };
jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return { ...testUtils.createNavigationMock(), useRouter: () => mockRouter };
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

const audits = jest.mocked(Services.inventoryStockAudits);

/** The close dialog, once it has read the count again. */
async function openClose(user: User) {
  await press(user, "Close count");
  const dialog = within(await screen.findByRole("alertdialog"));
  const confirm = dialog.getByRole("button", { name: "Close count" });
  await waitFor(() => {
    expect(confirm).toBeEnabled();
  });
  return { dialog, confirm };
}

beforeEach(() => {
  jest.clearAllMocks();
  window.sessionStorage.clear();
  setUrl(`/inventory/stock-counts/${AUDIT_ID}`);
});

describe("ending a count", () => {
  it("close warns about uncounted items", async () => {
    const user = await renderSheet({ audit: auditRecord({ item_count: 9, counted_count: 6 }) });
    audits.closeAudit.mockResolvedValue(auditRecord({ status: "closed" }));
    const { dialog, confirm } = await openClose(user);
    expect(
      dialog.getByText("3 items have not been counted and stay as they are."),
    ).toBeInTheDocument();
    expect(
      dialog.getByText(/^Each difference becomes an adjustment that another person has to approve/),
    ).toBeInTheDocument();
    await user.click(confirm);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Stock count closed.");
    });
    expect(audits.closeAudit).toHaveBeenCalledWith(AUDIT_ID);
  });

  it("gives no such warning when everything is counted, and shows why a close is refused", async () => {
    const user = await renderSheet({ audit: auditRecord({ counted_count: 2 }) });
    audits.closeAudit.mockRejectedValue(
      refusal("items", "Count at least one item, or cancel the audit."),
    );
    const { dialog, confirm } = await openClose(user);
    expect(dialog.queryByText(/not been counted/)).not.toBeInTheDocument();
    await user.click(confirm);

    expect(
      await dialog.findByText("Count at least one item, or cancel the audit."),
    ).toBeInTheDocument();
  });

  it("counts again what is uncounted when the close opens", async () => {
    const user = await renderSheet({ audit: auditRecord({ item_count: 9, counted_count: 6 }) });
    // Another counter has stored two more since the page was read.
    audits.fetchAudit.mockResolvedValue(auditRecord({ item_count: 9, counted_count: 8 }));
    const { dialog } = await openClose(user);

    expect(dialog.getByText("1 item has not been counted and stays as it is.")).toBeInTheDocument();
  });

  it("can be left while it still reads the count again", async () => {
    const user = await renderSheet();
    audits.fetchAudit.mockReturnValue(new Promise(() => undefined));
    await press(user, "Close count");
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Checking what has been counted.")).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Close count" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  it("says when what was counted could not be checked again", async () => {
    const user = await renderSheet();
    audits.fetchAudit.mockRejectedValue(new Error("offline"));
    const { dialog } = await openClose(user);

    expect(dialog.getByText(/^What has been counted could not be checked/)).toBeInTheDocument();
  });

  it("holds the close until every count is saved", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");

    expect(button("Close count")).toBeDisabled();
    expect(button("Close count")).toHaveAccessibleDescription(
      "Save your counts before you close the count.",
    );
    await press(user, "Save counts");
    await screen.findByText("All counts are saved");
    expect(button("Close count")).toBeEnabled();
  });

  it("cancels a count", async () => {
    const user = await renderSheet();
    audits.cancelAudit.mockResolvedValue(auditRecord({ status: "canceled" }));
    await press(user, "Cancel count");
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Cancel count" }));

    await waitFor(() => {
      expect(audits.cancelAudit).toHaveBeenCalledWith(AUDIT_ID);
    });
    expect(audits.closeAudit).not.toHaveBeenCalled();
  });

  it("shows a close whose answer was lost, once the count is read again", async () => {
    const user = await renderSheet();
    audits.closeAudit.mockImplementation(() => {
      audits.fetchAudit.mockResolvedValue(auditRecord({ status: "closed" }));
      return Promise.reject(new Error("connection lost"));
    });
    const { dialog, confirm } = await openClose(user);
    await user.click(confirm);
    await dialog.findByText("Something went wrong. Please try again.");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByRole("link", { name: "See its adjustments" })).toBeInTheDocument();
  });

  it("leads a closed count to its adjustments, and changes nothing more", async () => {
    await renderSheet({ audit: auditRecord({ status: "closed", asset_category_name: "Paper" }) });

    expect(screen.getByRole("link", { name: "See its adjustments" })).toHaveAttribute(
      "href",
      `/inventory/adjustments?audit=${AUDIT_ID}`,
    );
    expect(screen.getByText("Paper")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close count" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Chalk/ })).not.toBeInTheDocument();
  });

  it.each([
    ["a canceled count", { audit: auditRecord({ status: "canceled" }) }],
    [
      "a viewer without the adjustment key",
      {
        audit: auditRecord({ status: "closed" }),
        permissions: ["inventory.stock-audit.view"] as PermissionKey[],
      },
    ],
  ])("shows no adjustments link for %s", async (_name, sheet) => {
    await renderSheet(sheet);

    expect(screen.queryByRole("link", { name: "See its adjustments" })).not.toBeInTheDocument();
  });
});

describe("count page", () => {
  it("says an unknown count is not found", async () => {
    stubStockReads(KEEPER);
    const missing = new ApiError({
      code: "not_found",
      message: "Not found.",
      status: 404,
      url: "/inventory-stock-audits",
    });
    audits.fetchAudit.mockRejectedValue(missing);
    audits.fetchAuditItems.mockRejectedValue(missing);
    renderWithProviders(<AuditPage auditId={AUDIT_ID} />);

    expect(await screen.findByText("Stock count not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All stock counts" })).toHaveAttribute(
      "href",
      "/inventory/stock-counts",
    );
  });

  it.each(["fetchAudit", "fetchAuditItems"] as const)(
    "offers a retry when %s fails",
    async (read) => {
      stubStockReads(KEEPER);
      audits[read].mockRejectedValueOnce(new Error("offline"));
      renderWithProviders(<AuditPage auditId={AUDIT_ID} />);
      const user = userEvent.setup();
      expect(await screen.findByText("The stock count could not be loaded.")).toBeInTheDocument();
      await press(user, "Try again");

      expect(await screen.findByRole("list", { name: "Items to count" })).toBeInTheDocument();
    },
  );
});

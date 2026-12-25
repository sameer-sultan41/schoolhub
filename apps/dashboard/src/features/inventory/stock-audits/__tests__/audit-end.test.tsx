import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { ApiError } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";

import { KEEPER, stubStockReads } from "@/features/inventory/__tests__/stock-support";
import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockAuditItemRecord, type StockAuditRecord } from "@/services";
import {
  AUDIT_ID,
  auditItem,
  auditRecord,
  countedItem,
} from "@/services/modules/inventory/stock-audits/__tests__/stock-audits-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { AuditPage } from "../audit-page";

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

const audits = jest.mocked(Services.stockAudits);
type User = ReturnType<typeof userEvent.setup>;

interface Sheet {
  permissions?: PermissionKey[];
  audit?: StockAuditRecord;
  items?: StockAuditItemRecord[];
  isTruncated?: boolean;
}

/** The server of the sheet: a stored count is in the next read of it. */
async function renderSheet({
  permissions = KEEPER,
  audit = auditRecord(),
  items = [countedItem(), auditItem()],
  isTruncated = false,
}: Sheet = {}) {
  stubStockReads(permissions);
  let stored = items;
  audits.fetchAudit.mockResolvedValue(audit);
  audits.fetchAuditItems.mockImplementation(() => Promise.resolve({ items: stored, isTruncated }));
  audits.saveCounts.mockImplementation((_id, lines) => {
    stored = stored.map((item) => {
      const line = lines.find((one) => one.stock_item_id === item.stock_item_id);
      return line ? { ...item, counted_quantity: line.counted_quantity } : item;
    });
    return Promise.resolve(audit);
  });
  renderWithProviders(
    <>
      <AuditPage auditId={AUDIT_ID} />
      <a href="/help?page=2">Elsewhere</a>
      <UserLoaded />
    </>,
  );
  await screen.findByText(USER_LOADED);
  await screen.findByRole("list", { name: "Items to count" });
  return userEvent.setup();
}

const count = (name: string | RegExp) => screen.getByRole("textbox", { name });
const button = (name: string) => screen.getByRole("button", { name });
const press = async (user: User, name: string) => {
  await user.click(await screen.findByRole("button", { name }));
};
beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/stock-counts/${AUDIT_ID}`);
});

describe("ending a count", () => {
  it("close warns about uncounted items", async () => {
    const user = await renderSheet({ audit: auditRecord({ item_count: 9, counted_count: 6 }) });
    audits.closeAudit.mockResolvedValue(auditRecord({ status: "closed" }));
    await press(user, "Close count");

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(
      dialog.getByText("3 items have not been counted and stay as they are."),
    ).toBeInTheDocument();
    expect(
      dialog.getByText(/^Each difference becomes an adjustment that another person has to approve/),
    ).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Close count" }));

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
    await press(user, "Close count");
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.queryByText(/not been counted/)).not.toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Close count" }));

    expect(
      await dialog.findByText("Count at least one item, or cancel the audit."),
    ).toBeInTheDocument();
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
    await press(user, "Close count");
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Close count" }));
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
      url: "/stock-audits",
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

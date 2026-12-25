import { cleanup, screen, waitFor, within } from "@testing-library/react";

import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services } from "@/services";
import {
  AUDIT_ID,
  auditItem,
  auditRecord,
  COUNTED_ITEM_ID,
  countedItem,
  UNCOUNTED_ITEM_ID,
} from "@/services/modules/inventory/stock-audits/__tests__/stock-audits-fixtures";
import { setUrl } from "@/test-utils";

import { count, press, renderSheet, storeCount } from "./audit-support";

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

const audits = jest.mocked(Services.inventoryStockAudits);
const RESTORED = "The counts you had not saved are back. Check them, then save.";
const lastLines = () => audits.saveCounts.mock.lastCall?.[1];

beforeEach(() => {
  jest.clearAllMocks();
  window.sessionStorage.clear();
  setUrl(`/inventory/stock-counts/${AUDIT_ID}`);
});

describe("a count someone else ends", () => {
  it("keeps the typed counts in view, with the reason", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    audits.saveCounts.mockImplementation(() => {
      audits.fetchAudit.mockResolvedValue(auditRecord({ status: "closed" }));
      return Promise.reject(refusal("status", "This audit is already closed."));
    });
    await press(user, "Save counts");

    const lost = within(await screen.findByRole("list", { name: "Counts not saved" }));
    expect(lost.getByRole("listitem")).toHaveTextContent("Marker: 7 piece");
    expect(
      screen.getByText(/^This count was closed before these counts were saved/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Marker/ })).not.toBeInTheDocument();
  });

  it("does not list what the viewer gave up by canceling", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    audits.cancelAudit.mockImplementation(() => {
      const canceled = auditRecord({ status: "canceled" });
      audits.fetchAudit.mockResolvedValue(canceled);
      return Promise.resolve(canceled);
    });
    await press(user, "Cancel count");
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Cancel count" }));

    expect(await screen.findByText("Canceled")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Counts not saved" })).not.toBeInTheDocument();
    expect(window.sessionStorage).toHaveLength(0);
  });
});

describe("two people on one count", () => {
  /** Types 7 markers over a count of 5 that someone else stored after the sheet was read. */
  async function conflict() {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    storeCount(UNCOUNTED_ITEM_ID, "5.00");
    await press(user, "Save counts");
    await screen.findByText("A different count, 5 piece, is stored.");
    return user;
  }

  it("asks before it replaces the other count, and saves the rest", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    await user.clear(count(/^Chalk/));
    await user.type(count(/^Chalk/), "19");
    storeCount(UNCOUNTED_ITEM_ID, "5.00");
    await press(user, "Save counts");

    expect(
      await screen.findByText(/^A different count is stored for: Marker\./),
    ).toBeInTheDocument();
    expect(audits.saveCounts).toHaveBeenCalledTimes(1);
    expect(lastLines()?.map((line) => line.counted_quantity)).toEqual(["19"]);
    expect(count(/^Marker/)).toHaveValue("7");
    expect(count(/^Marker/)).toHaveAccessibleDescription(/A different count, 5 piece, is stored/);
  });

  it("replaces it once the viewer keeps their own", async () => {
    const user = await conflict();
    expect(audits.saveCounts).not.toHaveBeenCalled();
    await press(user, "Keep my count of Marker");
    await press(user, "Save counts");

    expect(await screen.findByText("All counts are saved")).toBeInTheDocument();
    expect(lastLines()).toEqual([{ stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: "7" }]);
  });

  it("stops asking once the viewer has chosen, before the next save", async () => {
    const user = await conflict();
    expect(screen.getByText(/^A different count is stored for: Marker\./)).toBeInTheDocument();
    await press(user, "Keep my count of Marker");

    expect(screen.queryByText(/different count/)).not.toBeInTheDocument();
    expect(screen.getByText("1 count not saved")).toBeInTheDocument();
  });

  it("does not hold on to a count typed back, nor put it over a newer one", async () => {
    const user = await renderSheet();
    await user.type(count(/^Chalk/), "5");
    await user.clear(count(/^Chalk/));
    await user.type(count(/^Chalk/), "18");
    await user.type(count(/^Marker/), "7");
    storeCount(COUNTED_ITEM_ID, "20.00");
    await press(user, "Save counts");

    expect(await screen.findByText("All counts are saved")).toBeInTheDocument();
    expect(lastLines()).toEqual([{ stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: "7" }]);
    expect(count(/^Chalk/)).toHaveValue("20");
    expect(screen.queryByText(/different count/)).not.toBeInTheDocument();
  });

  it("takes the other count instead", async () => {
    const user = await conflict();
    await press(user, "Use the stored count of Marker");

    expect(count(/^Marker/)).toHaveValue("5");
    expect(screen.getByText("All counts are saved")).toBeInTheDocument();
    expect(audits.saveCounts).not.toHaveBeenCalled();
  });

  it("does not ask when both counted the same", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    storeCount(UNCOUNTED_ITEM_ID, "7.00");
    await press(user, "Save counts");

    expect(await screen.findByText("All counts are saved")).toBeInTheDocument();
    expect(audits.saveCounts).not.toHaveBeenCalled();
    expect(screen.queryByText(/different count/)).not.toBeInTheDocument();
  });

  it("undoes a refused count so that the others can be saved", async () => {
    const user = await renderSheet();
    audits.saveCounts.mockRejectedValueOnce(
      refusal("items.0.counted_quantity", "This item has a pending adjustment."),
    );
    await user.type(count(/^Chalk/), "5");
    await user.type(count(/^Marker/), "7");
    await press(user, "Save counts");
    expect(
      await screen.findByText("These counts were refused: Chalk. Undo them to save the others."),
    ).toBeInTheDocument();
    await press(user, "Undo my count of Chalk");
    expect(count(/^Chalk/)).toHaveValue("18");
    await press(user, "Save counts");

    expect(await screen.findByText("All counts are saved")).toBeInTheDocument();
    expect(lastLines()).toEqual([{ stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: "7" }]);
  });
});

describe("the draft of unsaved counts", () => {
  it("puts them back after Back, and drops them once saved", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    cleanup();
    await renderSheet();

    expect(count(/^Marker/)).toHaveValue("7");
    expect(screen.getByText(RESTORED)).toBeInTheDocument();
    expect(screen.getByText("1 count not saved")).toBeInTheDocument();
    await press(user, "Save counts");
    await screen.findByText("All counts are saved");
    expect(screen.queryByText(RESTORED)).not.toBeInTheDocument();
    expect(window.sessionStorage).toHaveLength(0);

    // A count typed after that is new, not one put back.
    await user.type(count(/^Marker/), "5");
    expect(screen.queryByText(RESTORED)).not.toBeInTheDocument();
  });

  it("still asks about a count stored by someone else while the sheet was closed", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    cleanup();
    await renderSheet({
      items: [countedItem(), auditItem({ counted_quantity: "5.00" })],
    });

    expect(screen.getByText("A different count, 5 piece, is stored.")).toBeInTheDocument();
  });

  it("shows them once more when the count was closed meanwhile, then forgets them", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    cleanup();
    await renderSheet({ audit: auditRecord({ status: "closed" }) });

    expect(screen.getByRole("list", { name: "Counts not saved" })).toBeInTheDocument();
    await waitFor(() => {
      expect(window.sessionStorage).toHaveLength(0);
    });
  });

  it("starts empty when the draft cannot be read", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    const [key] = Object.keys(window.sessionStorage);
    cleanup();
    window.sessionStorage.setItem(key ?? "", "{broken");
    await renderSheet();

    expect(count(/^Marker/)).toHaveValue("");
    expect(screen.queryByText(RESTORED)).not.toBeInTheDocument();
  });
});

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import { APPROVER, KEEPER, stubStockReads } from "@/features/inventory/__tests__/stock-support";
import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockAuditItemRecord, type StockAuditRecord } from "@/services";
import {
  AUDIT_ID,
  auditItem,
  auditRecord,
  countedItem,
  COUNTED_ITEM_ID,
  UNCOUNTED_ITEM_ID,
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

/** Two counts to a batch, as typing past the real 200 takes too long. */
jest.mock("@/services/modules/inventory/stock-audits/stock-audits-constant", () => ({
  ...jest.requireActual<object>("@/services/modules/inventory/stock-audits/stock-audits-constant"),
  COUNT_LINES_MAX: 2,
}));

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
/** `size` lines nobody counted: "Item 0", "Item 1", and so on. */
const manyItems = (size: number) =>
  Array.from({ length: size }, (_, index) =>
    auditItem({
      stock_item_id: `item-${String(index)}`,
      stock_item_name: `Item ${String(index)}`,
      sku: `SKU-${String(index)}`,
    }),
  );

beforeEach(() => {
  jest.clearAllMocks();
  setUrl(`/inventory/stock-counts/${AUDIT_ID}`);
});

describe("count sheet", () => {
  it("shows what was expected only for a stored count", async () => {
    await renderSheet();

    expect(count(/^Chalk/)).toHaveValue("18");
    expect(count(/^Chalk/)).toHaveAccessibleDescription("box Expected 20 box · Difference -2 box");
    expect(count(/^Marker/)).toHaveValue("");
    expect(count(/^Marker/)).toHaveAccessibleDescription("piece Not counted");
    expect(count(/^Marker/)).toHaveAttribute("inputmode", "decimal");
  });

  it("hides the expected quantity again while a count is changed", async () => {
    const user = await renderSheet();
    await user.type(count(/^Chalk/), "5");

    expect(count(/^Chalk/)).toHaveAccessibleDescription("box Not saved yet");
    expect(screen.queryByText(/Expected/)).not.toBeInTheDocument();
  });

  it("saves only the changed counts, zero as zero and a cleared one as not counted", async () => {
    const user = await renderSheet();
    await user.clear(count(/^Chalk/));
    expect(screen.getByText("Count cleared, not saved yet")).toBeInTheDocument();
    await user.type(count(/^Marker/), "0");
    expect(screen.getByText("2 counts not saved")).toBeInTheDocument();
    await press(user, "Save counts");

    expect(await screen.findByText("All counts are saved")).toBeInTheDocument();
    expect(audits.saveCounts).toHaveBeenCalledTimes(1);
    expect(audits.saveCounts).toHaveBeenCalledWith(AUDIT_ID, [
      { stock_item_id: COUNTED_ITEM_ID, counted_quantity: null },
      { stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: "0" },
    ]);
    expect(toast.success).toHaveBeenCalledWith("Counts saved.");
    expect(count(/^Marker/)).toHaveValue("0");
    expect(button("Save counts")).toBeDisabled();
  });

  it("does not count the same quantity written another way as a change", async () => {
    const user = await renderSheet();
    await user.type(count(/^Chalk/), ".00");

    expect(count(/^Chalk/)).toHaveValue("18.00");
    expect(button("Save counts")).toBeDisabled();
  });

  it("count sheet keeps unsaved counts after a failed save", async () => {
    const user = await renderSheet();
    audits.saveCounts.mockRejectedValueOnce(new Error("connection lost"));
    await user.type(count(/^Marker/), "7");
    await press(user, "Save counts");

    expect(await screen.findByText("Something went wrong. Please try again.")).toBeInTheDocument();
    expect(count(/^Marker/)).toHaveValue("7");
    expect(screen.getByText("1 count not saved")).toBeInTheDocument();

    await press(user, "Save counts");
    expect(await screen.findByText("All counts are saved")).toBeInTheDocument();
    expect(audits.saveCounts).toHaveBeenLastCalledWith(AUDIT_ID, [
      { stock_item_id: UNCOUNTED_ITEM_ID, counted_quantity: "7" },
    ]);
    expect(screen.queryByText("Something went wrong. Please try again.")).not.toBeInTheDocument();
  });

  it("puts a refused count's reason under its own item and names it", async () => {
    const user = await renderSheet();
    audits.saveCounts.mockRejectedValueOnce(
      refusal(
        "items.1.counted_quantity",
        "This item has a pending adjustment. Have it approved or rejected first.",
      ),
    );
    await user.type(count(/^Chalk/), "5");
    await user.type(count(/^Marker/), "7");
    await press(user, "Save counts");

    expect(await screen.findByText(/^These counts were refused: Marker\./)).toBeInTheDocument();
    expect(count(/^Marker/)).toHaveAccessibleDescription(/This item has a pending adjustment\..*$/);
    expect(count(/^Chalk/)).not.toHaveAccessibleDescription(/pending/);

    await user.type(count(/^Marker/), "0");
    expect(
      screen.queryByText("This item has a pending adjustment. Have it approved or rejected first."),
    ).not.toBeInTheDocument();
  });

  it("shows a refusal of the whole count as it came", async () => {
    const user = await renderSheet();
    audits.saveCounts.mockRejectedValueOnce(refusal("status", "This audit is already closed."));
    await user.type(count(/^Marker/), "7");
    await press(user, "Save counts");

    expect(await screen.findByText("This audit is already closed.")).toBeInTheDocument();
  });

  it("sends nothing while a count is malformed", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7x");
    expect(count(/^Marker/)).toBeInvalid();
    expect(screen.getByText("Enter 0 or more, with up to 2 decimals.")).toBeInTheDocument();
    await press(user, "Save counts");

    expect(
      await screen.findByText("Correct these counts, then save again: Marker."),
    ).toBeInTheDocument();
    expect(audits.saveCounts).not.toHaveBeenCalled();
  });

  it("saves once for a double click", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    const save = button("Save counts");
    act(() => {
      save.click();
      save.click();
    });

    await screen.findByText("All counts are saved");
    expect(audits.saveCounts).toHaveBeenCalledTimes(1);
  });

  it("keeps a count typed while the save is under way", async () => {
    const user = await renderSheet();
    let answer: () => void = () => undefined;
    audits.saveCounts.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => {
            resolve(auditRecord());
          };
        }),
    );
    await user.type(count(/^Marker/), "7");
    await press(user, "Save counts");
    await user.type(count(/^Marker/), "5");
    answer();

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Counts saved.");
    });
    expect(count(/^Marker/)).toHaveValue("75");
    expect(screen.getByText("1 count not saved")).toBeInTheDocument();
  });

  it("saves in batches and keeps only what was not stored", async () => {
    const user = await renderSheet({ items: manyItems(3) });
    for (const name of [/^Item 0/, /^Item 1/, /^Item 2/]) await user.type(count(name), "1");
    audits.saveCounts
      .mockResolvedValueOnce(auditRecord({ item_count: 3, counted_count: 2 }))
      .mockRejectedValueOnce(new Error("connection lost"));
    await press(user, "Save counts");

    expect(await screen.findByText("1 count not saved")).toBeInTheDocument();
    expect(audits.saveCounts.mock.calls.map(([, lines]) => lines.length)).toEqual([2, 1]);
    expect(count(/^Item 2/)).toHaveValue("1");
  });

  it("searches by name or code and narrows to what nobody counted", async () => {
    const user = await renderSheet();
    await user.type(screen.getByRole("textbox", { name: "Search the count sheet" }), "chk");
    expect(count(/^Chalk/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Marker/ })).not.toBeInTheDocument();

    await press(user, "Only uncounted");
    expect(screen.getByText("No items match.")).toBeInTheDocument();
    await press(user, "Clear search");
    expect(count(/^Marker/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Chalk/ })).not.toBeInTheDocument();
    expect(button("Only uncounted")).toHaveAttribute("aria-pressed", "true");
  });

  it("pages a long sheet and says when the list is cut short", async () => {
    const user = await renderSheet({ items: manyItems(51), isTruncated: true });
    expect(screen.getByText("Only the first 51 items are listed.")).toBeInTheDocument();
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
    expect(button("Previous")).toBeDisabled();
    await press(user, "Next");

    expect(count(/^Item 50/)).toBeInTheDocument();
    expect(button("Next")).toBeDisabled();
    await press(user, "Previous");
    expect(count(/^Item 0/)).toBeInTheDocument();
  });

  it("is read-only without the update key", async () => {
    await renderSheet({ permissions: APPROVER });

    expect(screen.getByText("18 box")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: /^Chalk/ })).not.toBeInTheDocument();
    for (const name of ["Save counts", "Close count", "Cancel count"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });
});

describe("leaving the sheet", () => {
  it("asks before a link loses unsaved counts", async () => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    await user.click(screen.getByRole("link", { name: "Elsewhere" }));

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Leave without saving?")).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(mockPush).not.toHaveBeenCalled();
    expect(count(/^Marker/)).toHaveValue("7");

    await user.click(screen.getByRole("link", { name: "Elsewhere" }));
    await press(user, "Leave");
    expect(mockPush).toHaveBeenCalledWith("/help?page=2");
  });

  it("asks on a reload only while a count is not saved", async () => {
    const user = await renderSheet();
    const reload = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(reload()).toBe(false);
    await user.type(count(/^Marker/), "7");
    expect(reload()).toBe(true);
    await press(user, "Save counts");
    await screen.findByText("All counts are saved");
    expect(reload()).toBe(false);
  });

  it.each([
    ["a new-tab click", { ctrlKey: true }, {}],
    ["a new-tab link", {}, { target: "_blank" }],
    ["a download", {}, { download: "" }],
    ["another site", {}, { href: "https://example.com/" }],
    ["the same page", {}, { href: `/inventory/stock-counts/${AUDIT_ID}#top` }],
  ])("lets %s through", async (_name, click, attributes) => {
    const user = await renderSheet();
    await user.type(count(/^Marker/), "7");
    const link = screen.getByRole("link", { name: "Elsewhere" });
    for (const [key, value] of Object.entries(attributes)) link.setAttribute(key, value);
    // jsdom cannot navigate; this stands in for the browser, after the guard has run.
    link.addEventListener("click", (event) => {
      event.preventDefault();
    });
    fireEvent.click(link, click);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

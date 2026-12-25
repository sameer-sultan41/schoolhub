import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import { stubStockReads, TEACHER } from "@/features/inventory/__tests__/stock-support";
import { refusal, submitTwice } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockRequestRecord } from "@/services";
import {
  onePage,
  OTHER_CAMPUS_ID,
} from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  CATALOG,
  CHALK_ID,
  REQUEST_CAMPUS_ID,
  REQUEST_ID,
  requestRecord,
} from "@/services/modules/inventory/stock-requests/__tests__/stock-requests-fixtures";
import { lastArg, numberedPage, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { MyRequestsTable } from "../my-requests-table";
import { MyRequestsToolbar } from "../my-requests-toolbar";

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

// Two lines instead of 100, so a test can reach the limit.
jest.mock("@/services/modules/inventory/stock-requests/stock-requests-constant", () => ({
  ...jest.requireActual<object>(
    "@/services/modules/inventory/stock-requests/stock-requests-constant",
  ),
  STOCK_REQUEST_LINES_MAX: 2,
}));

const requests = jest.mocked(Services.stockRequests);
type User = ReturnType<typeof userEvent.setup>;

function renderScreen(
  permissions: PermissionKey[] = TEACHER,
  record: StockRequestRecord = requestRecord(),
  stub?: () => void,
) {
  stubStockReads(permissions);
  requests.fetchRequestPage.mockResolvedValue(onePage([record]));
  stub?.();
  renderWithProviders(
    <>
      <MyRequestsToolbar />
      <MyRequestsTable />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

const press = async (user: User, name: string | RegExp) => {
  await user.click(await screen.findByRole("button", { name }));
};
const CANCEL = /^Cancel the request of/;

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/my-requests");
});

describe("my requests", () => {
  it("asks only for the viewer's own requests, whatever the filter", async () => {
    const user = renderScreen();
    expect(await screen.findByText("Chalk, Marker")).toBeInTheDocument();
    expect(lastArg(requests.fetchRequestPage)).toEqual(expect.objectContaining({ mine: true }));

    await pick(user, "Status", "Issued");
    expect(urlParam("status")).toBe("issued");
    await waitFor(() => {
      expect(lastArg(requests.fetchRequestPage)).toEqual(
        expect.objectContaining({ mine: true, status: "issued" }),
      );
    });
  });

  it("tells an empty list from a filter with no match, and offers a retry", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.fetchRequestPage
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(onePage([]));
    });
    expect(await screen.findByText("Your requests could not be loaded.")).toBeInTheDocument();
    await press(user, "Try again");
    expect(await screen.findByText("You have not asked for anything yet")).toBeInTheDocument();

    await pick(user, "Status", "Issued");
    expect(await screen.findByText("No matching requests")).toBeInTheDocument();
  });

  it("shows the note of a rejected request", async () => {
    const user = renderScreen(
      TEACHER,
      requestRecord({ status: "rejected", decision_note: "Over budget" }),
    );
    await press(user, /^View the request of/);

    expect(within(await screen.findByRole("dialog")).getByText("Over budget")).toBeInTheDocument();
  });

  it.each([
    ["submitted", true],
    ["approved", true],
    ["rejected", false],
    ["partially_issued", false],
    ["issued", false],
    ["canceled", false],
  ] as const)("a %s request can be canceled: %s", async (status, expected) => {
    renderScreen(TEACHER, requestRecord({ status }));
    await screen.findByText(USER_LOADED);
    await screen.findByText("Chalk, Marker");

    if (expected) await screen.findByRole("button", { name: CANCEL });
    expect(screen.queryByRole("button", { name: CANCEL }) !== null).toBe(expected);
  });

  it("cancels a request, and shows why the server refuses", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.cancelRequest
        .mockRejectedValueOnce(refusal("status", "This request is already issued."))
        .mockResolvedValue(requestRecord({ status: "canceled" }));
    });
    await press(user, CANCEL);
    await press(user, "Cancel request");
    expect(await screen.findByText("This request is already issued.")).toBeInTheDocument();

    await press(user, "Cancel request");
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Request canceled.");
    });
    expect(requests.cancelRequest).toHaveBeenLastCalledWith(REQUEST_ID);
  });

  it("offers neither a new request nor a cancel without the create key", async () => {
    renderScreen(["inventory.stock-request.view"]);
    await screen.findByText(USER_LOADED);
    await screen.findByText("Chalk, Marker");

    expect(screen.queryByRole("button", { name: "New request" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: CANCEL })).not.toBeInTheDocument();
  });
});

describe("request form", () => {
  async function openForm(user: User) {
    // The button is disabled until the viewer's permissions are known.
    await screen.findByText(USER_LOADED);
    await press(user, "New request");
    await screen.findByRole("combobox", { name: "Campus" });
  }
  async function addChalk(user: User) {
    await pick(user, "Campus", "Main Campus");
    await press(user, "Add an item");
    await press(user, /^Chalk/);
    return screen.findByRole("textbox", { name: "Chalk (box)" });
  }

  it("request form catalog shows no quantity", async () => {
    const user = renderScreen();
    await openForm(user);
    expect(screen.getByText("Choose a campus to see its items.")).toBeInTheDocument();
    expect(requests.fetchCatalogPage).not.toHaveBeenCalled();
    await pick(user, "Campus", "Main Campus");
    await press(user, "Add an item");

    const chalk = await screen.findByRole("button", { name: /^Chalk/ });
    expect(chalk).toHaveTextContent(/^Chalk\s*box$/);
    expect(lastArg(requests.fetchCatalogPage)).toEqual(
      expect.objectContaining({ campusId: REQUEST_CAMPUS_ID }),
    );
    expect(Services.stockItems.fetchStockItemPage).not.toHaveBeenCalled();
  });

  it("says when the catalog holds more, and when all that was found is chosen", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.fetchCatalogPage.mockResolvedValue(
        numberedPage(CATALOG.slice(0, 1), { totalPages: 2 }),
      );
    });
    await openForm(user);
    await pick(user, "Campus", "Main Campus");
    await press(user, "Add an item");
    const more = "There may be more matches. Type more to find them.";
    expect(await screen.findByText(more)).toBeInTheDocument();
    await press(user, /^Chalk/);
    await press(user, "Add an item");

    expect(await screen.findByText("Every item found is already chosen.")).toBeInTheDocument();
    expect(screen.getByText(more)).toBeInTheDocument();
  });

  it("sends each picked item once, with the date and the purpose", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.createRequest.mockResolvedValue(requestRecord());
    });
    await openForm(user);
    await user.type(await addChalk(user), "2.5");
    await press(user, "Add an item");
    expect(await screen.findByRole("button", { name: /^Marker/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Chalk/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.type(screen.getByLabelText("Needed by"), "2027-02-01");
    await user.type(screen.getByRole("textbox", { name: "What it is for" }), " Exams ");
    await press(user, "Send request");

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Request sent.");
    });
    expect(requests.createRequest).toHaveBeenCalledWith({
      campus_id: REQUEST_CAMPUS_ID,
      needed_by: "2027-02-01",
      purpose: "Exams",
      items: [{ item_id: CHALK_ID, quantity: "2.5" }],
    });
  });

  it("needs a campus, an item and a quantity above zero", async () => {
    const user = renderScreen();
    await openForm(user);
    await press(user, "Send request");
    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(await screen.findByText("Add at least one item.")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Items" })).toHaveAccessibleDescription(
      "Add at least one item.",
    );

    await user.type(await addChalk(user), "0");
    await press(user, "Send request");
    expect(
      await screen.findByText("Enter a quantity above 0, with up to 2 decimals."),
    ).toBeInTheDocument();
    expect(requests.createRequest).not.toHaveBeenCalled();
  });

  it("drops the items of the campus left behind, and lets one be removed", async () => {
    const user = renderScreen();
    await openForm(user);
    await addChalk(user);
    await pick(user, "Campus", "City Campus");
    expect(screen.queryByRole("textbox", { name: "Chalk (box)" })).not.toBeInTheDocument();

    await press(user, "Add an item");
    await waitFor(() => {
      expect(lastArg(requests.fetchCatalogPage)).toEqual(
        expect.objectContaining({ campusId: OTHER_CAMPUS_ID }),
      );
    });
    await press(user, /^Chalk/);
    await press(user, "Remove Chalk");
    expect(screen.queryByRole("textbox", { name: "Chalk (box)" })).not.toBeInTheDocument();
  });

  it("stops offering items at the most lines a request takes", async () => {
    const user = renderScreen();
    await openForm(user);
    await addChalk(user);
    await press(user, "Add an item");
    await press(user, /^Marker/);

    expect(await screen.findByText("A request can have at most 2 items.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add an item" })).not.toBeInTheDocument();
  });

  it("keeps what was typed when the save is refused, the reason under its line", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.createRequest.mockRejectedValue(
        refusal("items.0.item_id", "This item is no longer stocked."),
      );
    });
    await openForm(user);
    const chalk = await addChalk(user);
    await user.type(chalk, "2");
    await press(user, "Send request");

    await screen.findByText("This item is no longer stocked.");
    expect(chalk).toHaveAccessibleDescription("This item is no longer stocked.");
    expect(chalk).toHaveValue("2");
  });

  it("shows a refusal that names no input as the form's own", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.createRequest.mockRejectedValue(
        refusal("requested_by_staff_id", "Only staff can ask for stock."),
      );
    });
    await openForm(user);
    await user.type(await addChalk(user), "2");
    await press(user, "Send request");

    expect(await screen.findByText("Only staff can ask for stock.")).toBeInTheDocument();
  });

  it("sends one request for a double submit", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.createRequest.mockResolvedValue(requestRecord());
    });
    await openForm(user);
    const chalk = await addChalk(user);
    await user.type(chalk, "2");
    submitTwice(chalk);

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
    });
    expect(requests.createRequest).toHaveBeenCalledTimes(1);
  });

  it("lets a teacher ask at the one campus they work at, chosen already", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      jest.mocked(Services.dashboard.fetchCampuses).mockResolvedValue([]);
      requests.fetchCatalogCampuses.mockResolvedValue([
        { id: REQUEST_CAMPUS_ID, name: "Main Campus" },
      ]);
      requests.createRequest.mockResolvedValue(requestRecord());
    });
    await openForm(user);
    expect(await screen.findByRole("combobox", { name: "Campus" })).toHaveTextContent(
      "Main Campus",
    );
    await press(user, "Add an item");
    await press(user, /^Chalk/);
    await user.type(await screen.findByRole("textbox", { name: "Chalk (box)" }), "2");
    await press(user, "Send request");

    await waitFor(() => {
      expect(requests.createRequest).toHaveBeenCalledWith(
        expect.objectContaining({ campus_id: REQUEST_CAMPUS_ID }),
      );
    });
  });

  it("says what to do when there is no campus to ask at", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.fetchCatalogCampuses.mockResolvedValue([]);
    });
    await screen.findByText(USER_LOADED);
    await press(user, "New request");

    expect(await screen.findByText(/^There is no campus you can ask at\./)).toBeInTheDocument();
    expect(screen.queryByText("Choose a campus to see its items.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send request" })).toBeDisabled();
  });

  it("offers a retry when the campuses could not be loaded", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.fetchCatalogCampuses.mockRejectedValueOnce(new Error("offline"));
    });
    await screen.findByText(USER_LOADED);
    await press(user, "New request");
    expect(await screen.findByText("The campuses could not be loaded.")).toBeInTheDocument();
    await press(user, "Try again");

    expect(await screen.findByRole("combobox", { name: "Campus" })).toBeInTheDocument();
  });

  it("says when the items could not be loaded", async () => {
    const user = renderScreen(TEACHER, requestRecord(), () => {
      requests.fetchCatalogPage.mockRejectedValue(new Error("offline"));
    });
    await openForm(user);
    await pick(user, "Campus", "Main Campus");
    await press(user, "Add an item");

    expect(await screen.findByText("The items could not be loaded.")).toBeInTheDocument();
  });
});

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import { APPROVER, KEEPER, stubStockReads } from "@/features/inventory/__tests__/stock-support";
import { refusal, submitTwice } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockRequestRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import { inventorySettings } from "@/services/modules/inventory/inventory-settings/__tests__/inventory-settings-fixtures";
import {
  CHALK_ID,
  MARKER_ID,
  partlyIssuedRequest,
  REQUEST_ID,
  requestRecord,
} from "@/services/modules/inventory/stock-requests/__tests__/stock-requests-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { RequestsTable } from "../requests-table";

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

const requests = jest.mocked(Services.stockRequests);
const NAME = "Ayesha Khan";
const ISSUE = `Issue items to ${NAME}`;

/** `stub` changes the reads before the first request goes out. */
function renderScreen(
  permissions: PermissionKey[],
  record: StockRequestRecord = requestRecord(),
  stub?: () => void,
) {
  stubStockReads(permissions);
  requests.fetchRequestPage.mockResolvedValue(onePage([record]));
  stub?.();
  renderWithProviders(
    <>
      <RequestsTable />
      <UserLoaded />
    </>,
  );
  return userEvent.setup();
}

const open = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(await screen.findByRole("button", { name }));
};
const action = (name: string) => screen.queryByRole("button", { name });

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/requests");
});

describe("issuing", () => {
  it.each([
    ["submitted", false],
    ["approved", true],
    ["rejected", false],
    ["partially_issued", true],
    ["issued", false],
    ["canceled", false],
  ] as const)("a %s request can be issued: %s", async (status, expected) => {
    renderScreen(KEEPER, requestRecord({ status }));
    await screen.findByText(USER_LOADED);
    await screen.findByText(NAME);
    await waitFor(() => {
      expect(Services.inventorySettings.fetchSettings).toHaveBeenCalled();
    });

    if (expected) await screen.findByRole("button", { name: ISSUE });
    expect(action(ISSUE) !== null).toBe(expected);
  });

  it("does not offer an approver to issue", async () => {
    renderScreen(APPROVER, requestRecord({ status: "approved" }));
    await screen.findByText(USER_LOADED);
    await screen.findByText(NAME);

    expect(action(ISSUE)).not.toBeInTheDocument();
  });

  it("issues a submitted request where the school needs no approval", async () => {
    renderScreen(KEEPER, requestRecord(), () => {
      jest
        .mocked(Services.inventorySettings.fetchSettings)
        .mockResolvedValue(inventorySettings({ stock_requests_need_approval: false }));
    });

    expect(await screen.findByRole("button", { name: ISSUE })).toBeInTheDocument();
  });

  it("offers a submitted request to a keeper who cannot read the setting", async () => {
    renderScreen(["inventory.stock-request.fulfil"]);

    expect(await screen.findByRole("button", { name: ISSUE })).toBeInTheDocument();
    expect(Services.inventorySettings.fetchSettings).not.toHaveBeenCalled();
  });

  it("starts from what is still owed and issues part of it", async () => {
    const user = renderScreen(KEEPER, partlyIssuedRequest(), () => {
      requests.issueRequest.mockResolvedValue(partlyIssuedRequest());
    });
    await open(user, ISSUE);

    const marker = await screen.findByRole("textbox", { name: "Marker" });
    expect(marker).toHaveValue("3.25");
    expect(marker).toHaveAccessibleDescription("Still owed: 3.25 piece");
    expect(screen.queryByRole("textbox", { name: "Chalk" })).not.toBeInTheDocument();

    await user.clear(marker);
    await user.type(marker, "1.5");
    await open(user, "Issue");
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Items issued. The rest is still owed.");
    });
    expect(requests.issueRequest).toHaveBeenCalledWith(
      REQUEST_ID,
      { items: [{ item_id: MARKER_ID, quantity: "1.5" }] },
      expect.any(String),
    );
  });

  it("says when everything is issued", async () => {
    const user = renderScreen(KEEPER, requestRecord({ status: "approved" }), () => {
      requests.issueRequest.mockResolvedValue(requestRecord({ status: "issued" }));
    });
    await open(user, ISSUE);
    await open(user, "Issue");

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("All items issued.");
    });
  });

  it("refuses more than is owed, a malformed quantity and an empty issue", async () => {
    const user = renderScreen(KEEPER, partlyIssuedRequest());
    await open(user, ISSUE);
    const marker = await screen.findByRole("textbox", { name: "Marker" });

    await user.clear(marker);
    await user.type(marker, "3.26");
    await open(user, "Issue");
    expect(await screen.findByText("This is more than is still owed.")).toBeInTheDocument();

    await user.clear(marker);
    await user.type(marker, "two");
    expect(
      await screen.findByText("Enter a quantity above 0, with up to 2 decimals."),
    ).toBeInTheDocument();

    await user.clear(marker);
    await open(user, "Issue");
    const message = await screen.findByText("Enter a quantity for at least one item.");
    expect(message).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Requested items" })).toHaveAccessibleDescription(
      "Enter a quantity for at least one item.",
    );
    expect(requests.issueRequest).not.toHaveBeenCalled();
  });

  it("reuses the key for a retry and takes a new one for a changed quantity", async () => {
    const user = renderScreen(KEEPER, requestRecord({ status: "approved" }), () => {
      requests.issueRequest.mockRejectedValue(new Error("connection lost"));
    });
    const keys = () => requests.issueRequest.mock.calls.map((call) => call[2]);
    await open(user, ISSUE);
    await open(user, "Issue");
    expect(await screen.findByText("Something went wrong. Please try again.")).toBeInTheDocument();
    await open(user, "Issue");
    await waitFor(() => {
      expect(keys()).toHaveLength(2);
    });
    await user.clear(screen.getByRole("textbox", { name: "Marker" }));
    await open(user, "Issue");
    await waitFor(() => {
      expect(keys()).toHaveLength(3);
    });

    expect(keys()[1]).toBe(keys()[0]);
    expect(keys()[2]).not.toBe(keys()[0]);
  });

  it("reads again what is owed when the dialog closes after a lost answer", async () => {
    const user = renderScreen(KEEPER, partlyIssuedRequest(), () => {
      requests.issueRequest.mockRejectedValue(new Error("connection lost"));
    });
    await open(user, ISSUE);
    await open(user, "Issue");
    await screen.findByText("Something went wrong. Please try again.");
    // The server did store it: the marker's last 3.25 are handed over.
    requests.fetchRequestPage.mockResolvedValue(onePage([requestRecord({ status: "issued" })]));
    await open(user, "Cancel");

    expect(await screen.findByText("Issued")).toBeInTheDocument();
    expect(action(ISSUE)).not.toBeInTheDocument();
  });

  it("reads again what is owed when the answer is lost after the dialog closed", async () => {
    let lose: (reason: Error) => void = () => undefined;
    const user = renderScreen(KEEPER, partlyIssuedRequest(), () => {
      requests.issueRequest.mockImplementation(
        () =>
          new Promise((_resolve, reject) => {
            lose = reject;
          }),
      );
    });
    await open(user, ISSUE);
    await open(user, "Issue");
    await waitFor(() => {
      expect(requests.issueRequest).toHaveBeenCalled();
    });
    await open(user, "Cancel");
    requests.fetchRequestPage.mockResolvedValue(onePage([requestRecord({ status: "issued" })]));
    lose(new Error("connection lost"));

    expect(await screen.findByText("Issued")).toBeInTheDocument();
  });

  it("does not read the list again when the dialog closes untried", async () => {
    const user = renderScreen(KEEPER, partlyIssuedRequest());
    await open(user, ISSUE);
    const reads = requests.fetchRequestPage.mock.calls.length;
    await open(user, "Cancel");

    expect(await screen.findByRole("button", { name: ISSUE })).toBeInTheDocument();
    expect(requests.fetchRequestPage).toHaveBeenCalledTimes(reads);
  });

  it("shows a refused line under its own item, though blank lines were left out", async () => {
    const user = renderScreen(KEEPER, requestRecord({ status: "approved" }), () => {
      requests.issueRequest.mockRejectedValue(refusal("items.0.quantity", "Only 2.00 in stock."));
    });
    await open(user, ISSUE);
    await user.clear(await screen.findByRole("textbox", { name: "Chalk" }));
    await open(user, "Issue");

    await screen.findByText("Only 2.00 in stock.");
    expect(screen.getByRole("textbox", { name: "Marker" })).toHaveAccessibleDescription(
      /Only 2\.00 in stock\./,
    );
    expect(screen.getByRole("textbox", { name: "Marker" })).toHaveValue("4.5");
  });

  it("sends one issue for a double submit", async () => {
    const user = renderScreen(KEEPER, requestRecord({ status: "approved" }), () => {
      requests.issueRequest.mockResolvedValue(requestRecord({ status: "issued" }));
    });
    await open(user, ISSUE);
    submitTwice(await screen.findByRole("textbox", { name: "Chalk" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
    });
    expect(requests.issueRequest).toHaveBeenCalledTimes(1);
    expect(requests.issueRequest).toHaveBeenCalledWith(
      REQUEST_ID,
      {
        items: [
          { item_id: CHALK_ID, quantity: "10" },
          { item_id: MARKER_ID, quantity: "4.5" },
        ],
      },
      expect.any(String),
    );
  });
});

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { ApiError } from "@schoolhub/api-client";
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
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { refetchAll, renderWithClient, setUrl } from "@/test-utils";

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
function renderScreen(...args: Parameters<typeof renderWithCache>) {
  return renderWithCache(...args).user;
}

function renderWithCache(
  permissions: PermissionKey[],
  record: StockRequestRecord = requestRecord(),
  stub?: () => void,
) {
  stubStockReads(permissions);
  requests.fetchRequestPage.mockResolvedValue(onePage([record]));
  requests.fetchRequest.mockResolvedValue(record);
  stub?.();
  const { queryClient } = renderWithClient(
    <>
      <RequestsTable />
      <UserLoaded />
    </>,
  );
  return { user: userEvent.setup(), queryClient };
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

  it("takes no edit while it is out, and is retried as it was sent", async () => {
    let lose: (error: Error) => void = () => undefined;
    const user = renderScreen(KEEPER, partlyIssuedRequest(), () => {
      requests.issueRequest
        .mockReturnValueOnce(
          new Promise((_resolve, reject) => {
            lose = reject;
          }),
        )
        .mockResolvedValue(requestRecord({ status: "issued" }));
    });
    await open(user, ISSUE);
    await open(user, "Issue");
    await waitFor(() => {
      expect(requests.issueRequest).toHaveBeenCalled();
    });
    const marker = screen.getByRole("textbox", { name: "Marker" });
    await user.type(marker, "1");
    expect(marker).toHaveValue("3.25");
    lose(new Error("connection lost"));
    await open(user, "Try again");

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("All items issued.");
    });
    const [first, second] = requests.issueRequest.mock.calls;
    expect(second).toEqual(first);
  });

  it("retries a lost answer as it was sent, with the same key", async () => {
    const user = renderScreen(KEEPER, requestRecord({ status: "approved" }), () => {
      requests.issueRequest
        .mockRejectedValueOnce(new Error("connection lost"))
        .mockResolvedValue(requestRecord({ status: "issued" }));
    });
    await open(user, ISSUE);
    await open(user, "Issue");
    expect(await screen.findByText(/^No answer came back, so this stock may/)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Marker" })).toHaveAttribute("readonly");
    await open(user, "Try again");

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("All items issued.");
    });
    const [first, second] = requests.issueRequest.mock.calls;
    expect(second).toEqual(first);
  });

  it("closes on the retry's answer, though a refetch showed nothing owed meanwhile", async () => {
    const answer = deferred<StockRequestRecord>();
    const { user, queryClient } = renderWithCache(KEEPER, partlyIssuedRequest(), () => {
      requests.issueRequest
        .mockRejectedValueOnce(new Error("connection lost"))
        .mockReturnValue(answer.promise);
    });
    await open(user, ISSUE);
    await open(user, "Issue");
    await open(user, "Try again");
    await waitFor(() => {
      expect(requests.issueRequest).toHaveBeenCalledTimes(2);
    });
    const issued = requestRecord({ status: "issued", items: [] });
    requests.fetchRequest.mockResolvedValue(issued);
    // What a reconnect does.
    await refetchAll(queryClient);
    expect(screen.getByRole("textbox", { name: "Marker" })).toHaveValue("3.25");
    answer.resolve(issued);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(toast.success).toHaveBeenCalledWith("All items issued.");
  });

  it("lets a refused issue be changed, under a new key", async () => {
    const user = renderScreen(KEEPER, requestRecord({ status: "approved" }), () => {
      requests.issueRequest.mockRejectedValue(refusal("items.0.quantity", "Only 2.00 in stock."));
    });
    await open(user, ISSUE);
    await open(user, "Issue");
    await screen.findByText("Only 2.00 in stock.");
    const chalk = screen.getByRole("textbox", { name: "Chalk" });
    await user.clear(chalk);
    await user.type(chalk, "2");
    await open(user, "Issue");

    await waitFor(() => {
      expect(requests.issueRequest).toHaveBeenCalledTimes(2);
    });
    const keys = requests.issueRequest.mock.calls.map((call) => call[2]);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it("keeps the quantities held when the retry is only turned away", async () => {
    const user = renderScreen(KEEPER, requestRecord({ status: "approved" }), () => {
      requests.issueRequest
        .mockRejectedValueOnce(new Error("connection lost"))
        .mockRejectedValueOnce(
          new ApiError({ code: "rate_limited", message: "", status: 429, url: "/stock-requests" }),
        );
    });
    await open(user, ISSUE);
    await open(user, "Issue");
    await open(user, "Try again");
    await waitFor(() => {
      expect(requests.issueRequest).toHaveBeenCalledTimes(2);
    });

    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Marker" })).toHaveAttribute("readonly");
  });

  it("starts the next issue from what the server owes, not from the old row", async () => {
    const user = renderScreen(KEEPER, partlyIssuedRequest(), () => {
      requests.issueRequest.mockRejectedValue(new Error("connection lost"));
    });
    await open(user, ISSUE);
    await screen.findByRole("textbox", { name: "Marker" });
    // Slow from here on, so the re-read after the failure is still out when it is opened again.
    let answer: (record: StockRequestRecord) => void = () => undefined;
    requests.fetchRequest.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await open(user, "Issue");
    await screen.findByText(/^No answer came back/);
    await open(user, "Cancel");
    // The list still shows the old row, so Issue is offered; the server did store the first one.
    await open(user, ISSUE);
    expect(await screen.findByRole("dialog", { name: ISSUE })).toBeInTheDocument();
    expect(action("Issue")).not.toBeInTheDocument();
    answer(requestRecord({ status: "issued", items: [] }));

    expect(await screen.findByText(/^Nothing is still owed on this request/)).toBeInTheDocument();
    expect(requests.issueRequest).toHaveBeenCalledTimes(1);
  });

  it("offers a retry when what is owed could not be read", async () => {
    const user = renderScreen(KEEPER, partlyIssuedRequest(), () => {
      requests.fetchRequest.mockRejectedValueOnce(new Error("offline"));
    });
    await open(user, ISSUE);
    expect(await screen.findByText("What is still owed could not be loaded.")).toBeInTheDocument();
    await open(user, "Try again");

    expect(await screen.findByRole("textbox", { name: "Marker" })).toHaveValue("3.25");
  });

  it("stays open until the answer is in", async () => {
    let finish: (record: StockRequestRecord) => void = () => undefined;
    const user = renderScreen(KEEPER, partlyIssuedRequest(), () => {
      requests.issueRequest.mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    });
    await open(user, ISSUE);
    await open(user, "Issue");
    await waitFor(() => {
      expect(requests.issueRequest).toHaveBeenCalled();
    });
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: ISSUE })).toBeInTheDocument();
    finish(requestRecord({ status: "issued" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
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

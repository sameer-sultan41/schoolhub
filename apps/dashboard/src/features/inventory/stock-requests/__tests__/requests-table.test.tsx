import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { PermissionKey } from "@schoolhub/types";

import { APPROVER, KEEPER, stubStockReads } from "@/features/inventory/__tests__/stock-support";
import { refusal } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type StockRequestRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  partlyIssuedRequest,
  REQUEST_CAMPUS_ID,
  REQUEST_ID,
  REQUESTER_STAFF_ID,
  requestRecord,
} from "@/services/modules/inventory/stock-requests/__tests__/stock-requests-fixtures";
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { lastArg, numberedPage, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { RequestsTable } from "../requests-table";
import { RequestsToolbar } from "../requests-toolbar";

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
const APPROVE = `Approve the request from ${NAME}`;
const REJECT = `Reject the request from ${NAME}`;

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
      <RequestsToolbar />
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

describe("request list", () => {
  it("shows who asked, for what and where, without narrowing to the viewer's own", async () => {
    renderScreen(KEEPER);

    expect(await screen.findByText(NAME)).toBeInTheDocument();
    expect(screen.getByText("Chalk, Marker")).toBeInTheDocument();
    expect(screen.getByText("Waiting for approval")).toBeInTheDocument();
    expect(requests.fetchRequestPage).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ mine: true }),
    );
  });

  it("asks the API for the page, filters and order the URL holds", async () => {
    setUrl(`/inventory/requests?status=approved&campus=${REQUEST_CAMPUS_ID}&sort=needed_by&page=2`);
    renderScreen(KEEPER, requestRecord(), () => {
      requests.fetchRequestPage.mockResolvedValue(
        numberedPage([requestRecord()], { page: 2, totalPages: 2 }),
      );
    });
    await screen.findByText(NAME);

    expect(lastArg(requests.fetchRequestPage)).toEqual(
      expect.objectContaining({
        page: 2,
        status: "approved",
        campusId: REQUEST_CAMPUS_ID,
        ordering: "needed_by",
      }),
    );
  });

  it("keeps the filters in the URL", async () => {
    const user = renderScreen(KEEPER);
    await screen.findByRole("combobox", { name: "Campus" });

    await pick(user, "Status", "Partly issued");
    await pick(user, "Campus", "Main Campus");

    expect(urlParam("status")).toBe("partially_issued");
    expect(urlParam("campus")).toBe(REQUEST_CAMPUS_ID);
    await pick(user, "Status", "All statuses");
    expect(urlParam("status")).toBeNull();
  });

  it("explains the campus filter to a viewer who may not read campuses", async () => {
    renderScreen(["inventory.stock-request.fulfil"]);

    expect(await screen.findByText("You do not have access to campuses.")).toBeInTheDocument();
  });

  it("tells an empty list from a filter with no match", async () => {
    const user = renderScreen(KEEPER, requestRecord(), () => {
      requests.fetchRequestPage.mockResolvedValue(onePage([]));
    });
    expect(await screen.findByText("No requests yet")).toBeInTheDocument();

    await pick(user, "Status", "Rejected");
    expect(await screen.findByText("No matching requests")).toBeInTheDocument();
  });

  it("offers a retry when the list fails to load", async () => {
    const user = renderScreen(KEEPER, requestRecord(), () => {
      requests.fetchRequestPage
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(onePage([requestRecord()]));
    });
    expect(await screen.findByText("The requests could not be loaded.")).toBeInTheDocument();

    await open(user, "Try again");
    expect(await screen.findByText(NAME)).toBeInTheDocument();
  });

  it("shows one request in full", async () => {
    const user = renderScreen(
      KEEPER,
      partlyIssuedRequest({ decision_note: "Half now", needed_by: null }),
    );
    await open(user, `View the request from ${NAME}`);

    const sheet = within(await screen.findByRole("dialog"));
    expect(sheet.getByRole("heading", { name: `Request from ${NAME}` })).toBeInTheDocument();
    expect(sheet.getByText("Term start")).toBeInTheDocument();
    expect(sheet.getByText("Half now")).toBeInTheDocument();
    expect(sheet.getByRole("row", { name: "Marker 4.5 piece 1.25 piece" })).toBeInTheDocument();
  });
});

describe("request decisions", () => {
  it.each([
    ["submitted", true],
    ["approved", false],
    ["rejected", false],
    ["partially_issued", false],
    ["issued", false],
    ["canceled", false],
  ] as const)("a %s request can be decided: %s", async (status, expected) => {
    renderScreen(APPROVER, requestRecord({ status }));
    await screen.findByText(USER_LOADED);
    await screen.findByText(NAME);

    if (expected) await screen.findByRole("button", { name: APPROVE });
    await waitFor(() => {
      expect(requests.fetchOwnRequesterId).toHaveBeenCalled();
    });
    expect(action(APPROVE) !== null).toBe(expected);
    expect(action(REJECT) !== null).toBe(expected);
  });

  it("does not offer an approver their own request", async () => {
    renderScreen(APPROVER, requestRecord(), () => {
      requests.fetchOwnRequesterId.mockResolvedValue(REQUESTER_STAFF_ID);
      requests.fetchRequestPage.mockResolvedValue(
        onePage([
          requestRecord(),
          requestRecord({
            id: "2f0a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c",
            requested_by_staff_id: "8c3f2e4a-8d5f-4c7a-9e32-4f5a6b7c8d92",
            requested_by_staff_name: "Bilal Ahmed",
          }),
        ]),
      );
    });

    expect(
      await screen.findByRole("button", { name: "Approve the request from Bilal Ahmed" }),
    ).toBeInTheDocument();
    expect(action(APPROVE)).not.toBeInTheDocument();
    expect(action(REJECT)).not.toBeInTheDocument();
  });

  it("leaves the own-request rule to the server when it cannot tell", async () => {
    const user = renderScreen(APPROVER, requestRecord(), () => {
      requests.fetchOwnRequesterId.mockRejectedValue(new Error("offline"));
      requests.approveRequest.mockRejectedValue(
        refusal("decided_by", "The requester cannot decide their own request."),
      );
    });
    await open(user, APPROVE);
    await open(user, "Approve");

    expect(
      await screen.findByText("The requester cannot decide their own request."),
    ).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("approves a request after showing what it asks for", async () => {
    const user = renderScreen(APPROVER, requestRecord(), () => {
      requests.approveRequest.mockResolvedValue(requestRecord({ status: "approved" }));
    });
    await open(user, APPROVE);
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByRole("row", { name: "Chalk 10 box 0 box" })).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Request approved.");
    });
    expect(requests.approveRequest).toHaveBeenCalledWith(REQUEST_ID);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(requests.fetchRequestPage).toHaveBeenCalledTimes(2);
    });
  });

  it("rejects only with a note, and shows a refused note under it", async () => {
    const user = renderScreen(APPROVER, requestRecord(), () => {
      requests.rejectRequest
        .mockRejectedValueOnce(refusal("decision_note", "Say more."))
        .mockResolvedValue(requestRecord({ status: "rejected" }));
    });
    await open(user, REJECT);
    await open(user, "Reject");
    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(requests.rejectRequest).not.toHaveBeenCalled();

    const note = screen.getByRole("textbox", { name: "Reason" });
    await user.type(note, "Over budget");
    await open(user, "Reject");
    expect(await screen.findByText("Say more.")).toBeInTheDocument();
    expect(note).toHaveAccessibleDescription("Say more.");
    expect(note).toHaveValue("Over budget");

    await open(user, "Reject");
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Request rejected.");
    });
    expect(requests.rejectRequest).toHaveBeenLastCalledWith(REQUEST_ID, "Over budget");
  });

  it("leaves a dialog opened since on screen when a rejection is answered late", async () => {
    const answer = deferred<StockRequestRecord>();
    const user = renderScreen(APPROVER, requestRecord(), () => {
      requests.rejectRequest.mockReturnValue(answer.promise);
    });
    await open(user, REJECT);
    await user.type(await screen.findByRole("textbox", { name: "Reason" }), "Over budget");
    await open(user, "Reject");
    await waitFor(() => {
      expect(requests.rejectRequest).toHaveBeenCalled();
    });
    await open(user, "Cancel");
    await open(user, APPROVE);
    await screen.findByRole("alertdialog");
    answer.resolve(requestRecord({ status: "rejected" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Request rejected.");
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("gives a keeper no decision", async () => {
    renderScreen(KEEPER);
    await screen.findByText(USER_LOADED);
    await screen.findByText(NAME);

    expect(action(APPROVE)).not.toBeInTheDocument();
    expect(action(REJECT)).not.toBeInTheDocument();
    expect(requests.fetchOwnRequesterId).not.toHaveBeenCalled();
  });
});

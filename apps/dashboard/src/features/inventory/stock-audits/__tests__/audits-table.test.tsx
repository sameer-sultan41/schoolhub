import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PermissionKey } from "@schoolhub/types";

import { KEEPER, stubStockReads } from "@/features/inventory/__tests__/stock-support";
import { refusal, submitTwice } from "@/features/inventory/assets/__tests__/assets-support";
import { Services, type AssetCategoryRecord } from "@/services";
import { onePage } from "@/services/modules/inventory/assets/__tests__/assets-fixtures";
import {
  AUDIT_CAMPUS_ID,
  AUDIT_ID,
  auditRecord,
} from "@/services/modules/inventory/stock-audits/__tests__/stock-audits-fixtures";
import { lastArg, numberedPage, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { AuditsTable } from "../audits-table";
import { AuditsToolbar } from "../audits-toolbar";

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
const CATEGORY_ID = "5d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

async function renderScreen(permissions: PermissionKey[] = KEEPER, stub?: () => void) {
  stubStockReads(permissions);
  stub?.();
  renderWithProviders(
    <>
      <AuditsToolbar />
      <AuditsTable />
      <UserLoaded />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}

beforeEach(() => {
  jest.clearAllMocks();
  setUrl("/inventory/stock-counts");
});

describe("stock count list", () => {
  it("links each count by campus and date, with how far it is", async () => {
    await renderScreen(KEEPER, () => {
      audits.fetchAuditPage.mockResolvedValue(
        onePage([
          auditRecord(),
          auditRecord({
            id: "8c1d2e3f-5a6b-4c7d-8e8f-0a1b2c3d4e5f",
            campus_name: "City Campus",
            asset_category_name: "Paper",
            status: "closed",
            closed_at: "2026-12-21T09:00:00Z",
          }),
        ]),
      );
    });

    expect(
      await screen.findByRole("link", { name: /^Main Campus, count started December \d+/ }),
    ).toHaveAttribute("href", `/inventory/stock-counts/${AUDIT_ID}`);
    expect(
      screen.getByRole("row", { name: /Every category Counting 1 of 2 counted 1/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Paper Closed/ })).toBeInTheDocument();
  });

  it("asks the API for the page and filters the URL holds, and keeps new ones there", async () => {
    setUrl(`/inventory/stock-counts?status=counting&sort=closed_at&page=2`);
    const user = await renderScreen(KEEPER, () => {
      audits.fetchAuditPage.mockResolvedValue(
        numberedPage([auditRecord()], { page: 2, totalPages: 2 }),
      );
    });
    await screen.findByRole("link", { name: /^Main Campus/ });
    expect(lastArg(audits.fetchAuditPage)).toEqual(
      expect.objectContaining({ page: 2, status: "counting", ordering: "closed_at" }),
    );

    await pick(user, "Status", "Closed");
    await pick(user, "Campus", "Main Campus");
    expect(urlParam("status")).toBe("closed");
    expect(urlParam("campus")).toBe(AUDIT_CAMPUS_ID);
    await waitFor(() => {
      expect(lastArg(audits.fetchAuditPage)).toEqual(
        expect.objectContaining({ status: "closed", campusId: AUDIT_CAMPUS_ID }),
      );
    });
  });

  it("tells an empty list from a filter with no match, and offers a retry", async () => {
    const user = await renderScreen(KEEPER, () => {
      audits.fetchAuditPage
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(onePage([]));
    });
    expect(await screen.findByText("The stock counts could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No stock counts yet")).toBeInTheDocument();

    await pick(user, "Status", "Closed");
    expect(await screen.findByText("No matching stock counts")).toBeInTheDocument();
  });

  it.each<[string, PermissionKey[], () => void]>([
    ["is not in the viewer's list", KEEPER, () => undefined],
    ["cannot be looked up by the viewer", ["inventory.stock-audit.view"], () => undefined],
    [
      "is in a list that fails to load",
      KEEPER,
      () => {
        jest.mocked(Services.dashboard.fetchCampuses).mockRejectedValue(new Error("offline"));
      },
    ],
  ])("shows a campus from the link that %s, and lets it be cleared", async (_why, keys, stub) => {
    // Any id that is no campus here.
    setUrl(`/inventory/stock-counts?campus=${CATEGORY_ID}`);
    const user = await renderScreen(keys, stub);

    expect(await screen.findByRole("combobox", { name: "Campus" })).toHaveTextContent(
      "Unavailable",
    );
    await pick(user, "Campus", "All campuses");

    expect(urlParam("campus")).toBeNull();
    await waitFor(() => {
      expect(lastArg(audits.fetchAuditPage)).toEqual(
        expect.objectContaining({ campusId: undefined }),
      );
    });
  });

  it("offers no start without its key", async () => {
    await renderScreen(["inventory.stock-audit.view"]);

    expect(screen.queryByRole("button", { name: "Start a count" })).not.toBeInTheDocument();
  });
});

describe("starting a count", () => {
  async function openDialog(permissions?: PermissionKey[], isTruncated = false) {
    const user = await renderScreen(permissions, () => {
      jest.mocked(Services.assetCategories.fetchAssetCategories).mockResolvedValue({
        items: [{ id: CATEGORY_ID, name: "Paper", parent_id: null } as AssetCategoryRecord],
        isTruncated,
      });
      audits.startAudit.mockResolvedValue(auditRecord());
    });
    await user.click(screen.getByRole("button", { name: "Start a count" }));
    await screen.findByRole("dialog");
    return user;
  }

  it("counts every category unless one is picked, then opens the sheet", async () => {
    const user = await openDialog();
    await screen.findByRole("combobox", { name: "Campus" });
    await pick(user, "Campus", "Main Campus");
    await user.click(screen.getByRole("button", { name: "Start counting" }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/inventory/stock-counts/${AUDIT_ID}`);
    });
    expect(audits.startAudit).toHaveBeenCalledWith({
      campus_id: AUDIT_CAMPUS_ID,
      asset_category_id: null,
    });
  });

  it("sends the category picked, once for a double submit", async () => {
    const user = await openDialog();
    await screen.findByRole("combobox", { name: "Campus" });
    await pick(user, "Campus", "Main Campus");
    await screen.findByRole("combobox", { name: "Category" });
    await pick(user, "Category", "Paper");
    submitTwice(screen.getByRole("button", { name: "Start counting" }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalled();
    });
    expect(audits.startAudit).toHaveBeenCalledTimes(1);
    expect(audits.startAudit).toHaveBeenCalledWith({
      campus_id: AUDIT_CAMPUS_ID,
      asset_category_id: CATEGORY_ID,
    });
  });

  it("needs a campus, and shows why the server refuses one", async () => {
    const user = await openDialog(undefined, true);
    audits.startAudit.mockRejectedValue(
      refusal("campus_id", "This campus and category already have an open stock audit."),
    );
    expect(await screen.findByText("Only the first 1 categories are listed.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Start counting" }));
    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(audits.startAudit).not.toHaveBeenCalled();

    await pick(user, "Campus", "Main Campus");
    await user.click(screen.getByRole("button", { name: "Start counting" }));
    expect(
      await screen.findByText("This campus and category already have an open stock audit."),
    ).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("explains a category list the viewer cannot read", async () => {
    await openDialog(["inventory.stock-audit.create", "school.campus.view"]);

    expect(
      await screen.findByText("You do not have access to asset categories."),
    ).toBeInTheDocument();
  });
});

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  STOCK_AUDITOR_KEYS,
  stubOpenAudit,
} from "@/features/library/__tests__/library-operations-support";
import { asUser } from "@/features/library/__tests__/library-test-support";
import { Services, type StockAuditRecord } from "@/services";
import {
  conflictError,
  FICTION_ID,
  fieldError,
  MAIN_CAMPUS_ID,
  serverError,
} from "@/services/modules/library/__tests__/library-fixtures";
import {
  ALREADY_OPEN,
  AUDIT_ID,
  closedAuditRecord,
  stockAuditRecord,
} from "@/services/modules/library/__tests__/stock-audit-fixtures";
import { lastArg, mocked, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { StockAuditsSection } from "../stock-audits-section";

const mockPush = jest.fn();

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return {
    ...testUtils.createNavigationMock(),
    useRouter: () => ({ push: mockPush }),
  };
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => {
  const mocks = jest.requireActual<{ libraryServicesMock: () => unknown }>(
    "@/features/library/__tests__/library-services-mock",
  );
  return mocks.libraryServicesMock();
});

const audits = Services.stockAudits;
const AUDIT_PATH = `/library/stock-audits/${AUDIT_ID}`;

async function renderSection() {
  renderWithProviders(
    <>
      <UserLoaded />
      <StockAuditsSection />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}

async function openStart() {
  const user = await renderSection();
  await user.click(screen.getByRole("button", { name: "Start audit" }));
  return { user, dialog: await screen.findByRole("dialog", { name: "Start audit" }) };
}

describe("stock audits list", () => {
  beforeEach(() => {
    setUrl("/library/stock-audits");
    stubOpenAudit();
    mocked(audits.startAudit).mockReset();
  });

  it("shows open and closed audits, each a link to its own page", async () => {
    mocked(audits.fetchAuditPage).mockResolvedValue(
      numberedPage([
        stockAuditRecord(),
        closedAuditRecord({
          id: "99999999-9999-4999-8999-999999999998",
          campus_id: null,
          campus_name: null,
          book_category_id: null,
          book_category_name: null,
        }),
      ]),
    );
    await renderSection();

    const link = await screen.findByRole("link", { name: "Main Campus" });
    expect(link).toHaveAttribute("href", AUDIT_PATH);
    expect(rowOf("Main Campus").getByText("Open")).toBeInTheDocument();
    const closed = rowOf("Whole school");
    expect(closed.getByText("Every category")).toBeInTheDocument();
    expect(closed.getByText("Closed")).toBeInTheDocument();
    expect(closed.getByText("2")).toBeInTheDocument();
  });

  it("reads its filters from the URL, and writes a change back to page 1", async () => {
    mocked(audits.fetchAuditPage).mockResolvedValue(
      numberedPage([stockAuditRecord()], { page: 2, totalPages: 3 }),
    );
    setUrl(`/library/stock-audits?status=open&campus=${MAIN_CAMPUS_ID}&page=2`);
    const user = await renderSection();
    await waitFor(() => {
      expect(lastArg(mocked(audits.fetchAuditPage))).toMatchObject({
        status: "open",
        campusId: MAIN_CAMPUS_ID,
        ordering: "-started_at",
        page: 2,
      });
    });

    await pick(user, "Status", "Closed");

    expect(urlParam("status")).toBe("closed");
    expect(urlParam("page")).toBeNull();
    await waitFor(() => {
      expect(lastArg(mocked(audits.fetchAuditPage))).toMatchObject({ status: "closed", page: 1 });
    });
  });

  it("tells no audits from a filter with no match, and a failed read from both", async () => {
    mocked(audits.fetchAuditPage).mockResolvedValue(numberedPage([]));
    const user = await renderSection();
    expect(await screen.findByText("No stock audits yet")).toBeInTheDocument();

    mocked(audits.fetchAuditPage).mockRejectedValue(serverError());
    await pick(user, "Status", "Open");

    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByText("No stock audits yet")).not.toBeInTheDocument();
  });

  describe("starting an audit", () => {
    it("covers the campus and category picked, and opens the new audit", async () => {
      mocked(audits.startAudit).mockResolvedValue(stockAuditRecord());
      const { user, dialog } = await openStart();
      await pick(user, "Campus", "Main Campus");
      await pick(user, "Category", "Fiction");
      await user.click(within(dialog).getByRole("button", { name: "Start" }));

      await waitFor(() => {
        expect(mockPush).toHaveBeenCalledWith(AUDIT_PATH);
      });
      expect(mocked(audits.startAudit)).toHaveBeenCalledWith({
        campus_id: MAIN_CAMPUS_ID,
        book_category_id: FICTION_ID,
      });
    });

    it("covers the whole school and every category unless one is picked", async () => {
      mocked(audits.startAudit).mockResolvedValue(stockAuditRecord());
      const { user, dialog } = await openStart();
      await user.click(within(dialog).getByRole("button", { name: "Start" }));

      await waitFor(() => {
        expect(mocked(audits.startAudit)).toHaveBeenCalledWith({
          campus_id: null,
          book_category_id: null,
        });
      });
    });

    it("an audit that is already open is refused in the server's words, and the picks stay", async () => {
      mocked(audits.startAudit).mockRejectedValue(conflictError(ALREADY_OPEN));
      const { user, dialog } = await openStart();
      await pick(user, "Campus", "Main Campus");
      await user.click(within(dialog).getByRole("button", { name: "Start" }));

      expect(await within(dialog).findByText(ALREADY_OPEN)).toBeInTheDocument();
      expect(within(dialog).getByRole("combobox", { name: "Campus" })).toHaveTextContent(
        "Main Campus",
      );
    });

    it("a refused campus is named under its field", async () => {
      const refusal = "Choose a campus. You cannot audit the whole school.";
      mocked(audits.startAudit).mockRejectedValue(fieldError("campus_id", refusal));
      const { user, dialog } = await openStart();
      await user.click(within(dialog).getByRole("button", { name: "Start" }));

      expect(await within(dialog).findByText(refusal)).toBeInTheDocument();
      expect(within(dialog).getByRole("combobox", { name: "Campus" })).toBeInvalid();
    });

    it("a double click starts one audit", async () => {
      let finish: (audit: StockAuditRecord) => void = () => {};
      mocked(audits.startAudit).mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const { user, dialog } = await openStart();
      await user.dblClick(within(dialog).getByRole("button", { name: "Start" }));
      await waitFor(() => {
        expect(mocked(audits.startAudit)).toHaveBeenCalled();
      });
      finish(stockAuditRecord());

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(mocked(audits.startAudit)).toHaveBeenCalledTimes(1);
    });

    it("isn't offered without the create key", async () => {
      asUser(...STOCK_AUDITOR_KEYS.filter((key) => key !== "library.stock-audit.create"));
      await renderSection();

      expect(await screen.findByRole("link", { name: "Main Campus" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Start audit" })).not.toBeInTheDocument();
    });
  });
});

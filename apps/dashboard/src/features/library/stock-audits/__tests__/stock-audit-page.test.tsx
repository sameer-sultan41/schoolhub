import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  STOCK_AUDITOR_KEYS,
  stubOpenAudit,
} from "@/features/library/__tests__/library-operations-support";
import { asUser } from "@/features/library/__tests__/library-test-support";
import { makeQueryClient } from "@/lib/query-client";
import { ApiError } from "@/services";
import { serverError } from "@/services/modules/library/__tests__/library-fixtures";
import {
  AUDIT_ID,
  closedAuditRecord,
  differencesPage,
  secondCopy,
  stockAuditRecord,
} from "@/services/modules/library/__tests__/stock-audit-fixtures";
import { mocked, urlParam } from "@/test-fixtures/list-screen";
import { renderWithProviders, setUrl } from "@/test-utils";

import { StockAuditPage } from "../stock-audit-page";
import {
  AUDIT_URL,
  audits,
  codeField,
  missingList,
  renderAudit,
  scanned,
} from "./stock-audit-page-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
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

describe("one stock audit", () => {
  beforeEach(() => {
    setUrl(AUDIT_URL);
    stubOpenAudit();
    mocked(audits.scanCopy).mockReset();
  });

  describe("resuming", () => {
    it("audit resumes after reload from the server, with nothing kept in the browser", async () => {
      mocked(audits.scanCopy).mockResolvedValue(scanned());
      const { user, view } = await renderAudit();
      await user.keyboard("LIB-1{Enter}");
      await screen.findByText("Recorded");
      view.unmount();
      mocked(audits.fetchDifferences).mockResolvedValue(
        differencesPage("missing", [secondCopy()], { unexpected: 1, on_loan: 4 }),
      );

      await renderAudit();

      expect(await screen.findByRole("tab", { name: "Missing (1)" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Unexpected (1)" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "On loan (4)" })).toBeInTheDocument();
      expect(codeField()).toHaveFocus();
      expect(window.localStorage).toHaveLength(0);
      expect(window.sessionStorage).toHaveLength(0);
    });

    it("an audit opened again is read again, however recent the last read", async () => {
      const client = makeQueryClient();
      const { view } = await renderAudit({ client });
      await missingList();
      view.unmount();
      expect(mocked(audits.fetchAudit)).toHaveBeenCalledTimes(1);
      expect(mocked(audits.fetchDifferences)).toHaveBeenCalledTimes(1);

      await renderAudit({ client });

      await waitFor(() => {
        expect(mocked(audits.fetchAudit)).toHaveBeenCalledTimes(2);
      });
      expect(mocked(audits.fetchDifferences)).toHaveBeenCalledTimes(2);
    });

    it("the list picked is in the URL, and its rows never stand under another tab", async () => {
      setUrl(`${AUDIT_URL}?list=on_loan`);
      mocked(audits.fetchDifferences).mockImplementation((_id, { kind }) =>
        kind === "on_loan"
          ? Promise.resolve(differencesPage("on_loan", [secondCopy()]))
          : new Promise(() => {}),
      );
      const { user } = await renderAudit();
      expect(await screen.findByRole("list", { name: "On loan" })).toBeInTheDocument();

      await user.click(screen.getByRole("tab", { name: /^Unexpected/ }));

      expect(urlParam("list")).toBe("unexpected");
      await waitFor(() => {
        expect(screen.queryByText("ACC-000002")).not.toBeInTheDocument();
      });
      expect(screen.getByText("Loading")).toBeInTheDocument();
    });

    it("tells an empty list from one that failed to load", async () => {
      const { user } = await renderAudit();
      await user.click(screen.getByRole("tab", { name: /^Unexpected/ }));
      expect(await screen.findByText("No copies in this list")).toBeInTheDocument();

      mocked(audits.fetchDifferences).mockRejectedValue(serverError());
      await user.click(screen.getByRole("tab", { name: /^On loan/ }));

      expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
      expect(screen.queryByText("No copies in this list")).not.toBeInTheDocument();
    });
  });

  describe("read-only", () => {
    async function expectNothingToChange() {
      const list = within(await missingList());
      expect(list.getByText("ACC-000001")).toBeInTheDocument();
      expect(list.queryByRole("combobox")).not.toBeInTheDocument();
      expect(screen.queryByLabelText("Barcode or accession number")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Close audit" })).not.toBeInTheDocument();
    }

    it("a closed audit shows its saved result and changes nothing", async () => {
      mocked(audits.fetchAudit).mockResolvedValue(closedAuditRecord());
      await renderAudit();

      const expected = screen.getByText("Expected, loans included").closest("div");
      expect(expected).toHaveTextContent("40");
      await expectNothingToChange();
    });

    it("a closed audit whose totals the viewer may not see says so", async () => {
      mocked(audits.fetchAudit).mockResolvedValue(closedAuditRecord({ summary: null }));
      await renderAudit();

      expect(
        screen.getByText(/Only someone with access to every campus sees the totals/),
      ).toBeInTheDocument();
    });

    it("an open audit can't be changed without the update key", async () => {
      asUser(...STOCK_AUDITOR_KEYS.filter((key) => key !== "library.stock-audit.update"));
      await renderAudit();

      await expectNothingToChange();
    });
  });

  it("offers a retry when the audit fails to load", async () => {
    mocked(audits.fetchAudit).mockRejectedValue(serverError());
    renderWithProviders(<StockAuditPage auditId={AUDIT_ID} />);
    const user = userEvent.setup();
    const retry = await screen.findByRole("button", { name: "Try again" });

    mocked(audits.fetchAudit).mockResolvedValue(stockAuditRecord());
    await user.click(retry);

    expect(
      await screen.findByRole("heading", { name: /Main Campus, Fiction/ }),
    ).toBeInTheDocument();
  });

  it("says when the audit doesn't exist", async () => {
    mocked(audits.fetchAudit).mockRejectedValue(
      new ApiError({ code: "not_found", message: "Not found.", status: 404, url: AUDIT_URL }),
    );
    renderWithProviders(<StockAuditPage auditId={AUDIT_ID} />);

    expect(await screen.findByText("Stock audit not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All stock audits" })).toHaveAttribute(
      "href",
      "/library/stock-audits",
    );
  });
});

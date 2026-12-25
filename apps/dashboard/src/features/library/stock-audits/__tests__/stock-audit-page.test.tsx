import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import {
  STOCK_AUDITOR_KEYS,
  stubOpenAudit,
} from "@/features/library/__tests__/library-operations-support";
import { asUser } from "@/features/library/__tests__/library-test-support";
import { ApiError, Services, type StockAuditRecord, type StockAuditScanResult } from "@/services";
import {
  conflictError,
  COPY_ID,
  fieldError,
  serverError,
} from "@/services/modules/library/__tests__/library-fixtures";
import {
  AUDIT_CLOSED,
  AUDIT_ID,
  auditCopy,
  closedAuditRecord,
  differencesPage,
  NO_LONGER_MISSING,
  scanRecord,
  secondCopy,
  stockAuditRecord,
  UNKNOWN_CODE,
} from "@/services/modules/library/__tests__/stock-audit-fixtures";
import { STOCK_AUDIT_MARKS_MAX } from "@/services/modules/library/stock-audits/stock-audits-constant";
import { mocked, pick, urlParam } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders, setUrl } from "@/test-utils";

import { CloseAuditCard } from "../close-audit-card";
import { StockAuditPage } from "../stock-audit-page";
import { useMissingMarks } from "../use-missing-marks";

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

const audits = Services.stockAudits;
const AUDIT_URL = `/library/stock-audits/${AUDIT_ID}`;

async function renderAudit() {
  const view = renderWithProviders(
    <>
      <UserLoaded />
      <StockAuditPage auditId={AUDIT_ID} />
    </>,
  );
  await screen.findByText(USER_LOADED);
  await screen.findByRole("heading", { name: /Main Campus, Fiction/ });
  return { user: userEvent.setup(), view };
}

const codeField = () => screen.getByLabelText("Barcode or accession number");
const missingList = () => screen.findByRole("list", { name: "Missing" });
const markSelect = (accessionNo: string) => `When the audit closes, copy ${accessionNo}`;

function scanned(isRepeat = false): StockAuditScanResult {
  return { scan: scanRecord(), isRepeat };
}

const MARK_ONE = "Mark one";
const MARK_LIMIT = "Mark the limit";

/** The close card with buttons that mark one copy lost, and as many more as one close takes. */
function LimitHarness() {
  const missingMarks = useMissingMarks();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          missingMarks.setMark(auditCopy(), "lost");
        }}
      >
        {MARK_ONE}
      </button>
      <button
        type="button"
        onClick={() => {
          for (let index = 0; index < STOCK_AUDIT_MARKS_MAX; index += 1) {
            missingMarks.setMark(auditCopy({ id: `copy-${index}` }), "lost");
          }
        }}
      >
        {MARK_LIMIT}
      </button>
      <CloseAuditCard auditId={AUDIT_ID} missingCount={300} missingMarks={missingMarks} />
    </>
  );
}

describe("one stock audit", () => {
  beforeEach(() => {
    setUrl(AUDIT_URL);
    stubOpenAudit();
    mocked(audits.scanCopy).mockReset();
    mocked(audits.closeAudit).mockReset();
  });

  describe("scanning", () => {
    it("the field has the focus, and Enter sends one scan, clears it and keeps the focus", async () => {
      mocked(audits.scanCopy).mockResolvedValue(scanned());
      const { user } = await renderAudit();
      expect(codeField()).toHaveFocus();

      // A scanner that sends its Enter twice.
      await user.keyboard("LIB-1{Enter}{Enter}");

      expect(await screen.findByText("Recorded")).toBeInTheDocument();
      expect(mocked(audits.scanCopy).mock.calls).toEqual([[AUDIT_ID, "LIB-1"]]);
      expect(codeField()).toHaveValue("");
      expect(codeField()).toHaveFocus();
      expect(screen.getByText("1 copy recorded since you opened this page")).toBeInTheDocument();
    });

    it("a copy scanned again is told apart, and not counted twice", async () => {
      mocked(audits.scanCopy).mockResolvedValueOnce(scanned()).mockResolvedValueOnce(scanned(true));
      const { user } = await renderAudit();
      await user.keyboard("LIB-1{Enter}");
      await screen.findByText("Recorded");

      await user.keyboard("LIB-1{Enter}");

      expect(await screen.findByText("Already scanned")).toBeInTheDocument();
      expect(screen.queryByText("Recorded")).not.toBeInTheDocument();
      expect(screen.getByText("1 copy recorded since you opened this page")).toBeInTheDocument();
    });

    it("an unknown code shows the server's reason and is selected, so the next scan replaces it", async () => {
      mocked(audits.scanCopy)
        .mockRejectedValueOnce(fieldError("code", UNKNOWN_CODE))
        .mockResolvedValueOnce(scanned());
      const { user } = await renderAudit();
      await user.keyboard("NOPE{Enter}");

      expect(await screen.findByText(UNKNOWN_CODE)).toBeInTheDocument();
      expect(codeField()).toHaveValue("NOPE");
      expect(codeField()).toBeInvalid();

      await user.keyboard("LIB-1{Enter}");
      expect(await screen.findByText("Recorded")).toBeInTheDocument();
      expect(mocked(audits.scanCopy)).toHaveBeenLastCalledWith(AUDIT_ID, "LIB-1");
    });

    it("a scan that fails to send says to scan again and gives the code back", async () => {
      mocked(audits.scanCopy).mockRejectedValue(new Error("offline"));
      const { user } = await renderAudit();
      await user.keyboard("LIB-1{Enter}");

      expect(
        await screen.findByText("The scan wasn't saved. Scan the copy again."),
      ).toBeInTheDocument();
      expect(codeField()).toHaveValue("LIB-1");
    });

    it("a second book read before the first is saved waits its turn, and both are sent", async () => {
      const finishers: ((result: StockAuditScanResult) => void)[] = [];
      mocked(audits.scanCopy).mockImplementation(
        () =>
          new Promise((resolve) => {
            finishers.push(resolve);
          }),
      );
      const { user } = await renderAudit();
      await user.keyboard("LIB-1{Enter}LIB-2{Enter}");
      await waitFor(() => {
        expect(mocked(audits.scanCopy)).toHaveBeenCalledTimes(1);
      });

      act(() => {
        finishers[0]?.(scanned());
      });

      await waitFor(() => {
        expect(mocked(audits.scanCopy)).toHaveBeenLastCalledWith(AUDIT_ID, "LIB-2");
      });
      expect(mocked(audits.scanCopy)).toHaveBeenCalledTimes(2);
    });

    it("the result is announced in a live region that was there before it", async () => {
      mocked(audits.scanCopy).mockResolvedValue(scanned());
      const { user } = await renderAudit();
      await missingList();
      const region = screen.getByRole("status");
      expect(region).toBeEmptyDOMElement();

      await user.keyboard("LIB-1{Enter}");

      await waitFor(() => {
        expect(region).toHaveTextContent("ACC-000001");
      });
    });

    it("a scanned copy leaves the missing list", async () => {
      mocked(audits.scanCopy).mockImplementation(() => {
        mocked(audits.fetchDifferences).mockResolvedValue(
          differencesPage("missing", [secondCopy()]),
        );
        return Promise.resolve(scanned());
      });
      const { user } = await renderAudit();
      await within(await missingList()).findByText("ACC-000001");
      await user.keyboard("LIB-1{Enter}");

      expect(await screen.findByRole("tab", { name: "Missing (1)" })).toBeInTheDocument();
      expect(within(await missingList()).queryByText("ACC-000001")).not.toBeInTheDocument();
    });

    it("an audit closed elsewhere refuses the scan and turns read-only", async () => {
      mocked(audits.scanCopy).mockImplementation(() => {
        mocked(audits.fetchAudit).mockResolvedValue(closedAuditRecord());
        return Promise.reject(conflictError(AUDIT_CLOSED));
      });
      const { user } = await renderAudit();
      await user.keyboard("LIB-1{Enter}");

      expect(await screen.findByText("Marked lost")).toBeInTheDocument();
      expect(toast.error).toHaveBeenCalledWith(AUDIT_CLOSED);
      expect(screen.queryByLabelText("Barcode or accession number")).not.toBeInTheDocument();
    });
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

  describe("closing", () => {
    /** Marks the first copy lost and opens the confirmation. */
    async function openConfirm() {
      const { user } = await renderAudit();
      await missingList();
      await pick(user, markSelect("ACC-000001"), "Mark lost");
      await user.click(screen.getByRole("button", { name: "Close audit" }));
      return { user, dialog: within(await screen.findByRole("alertdialog")) };
    }

    it("close asks for confirmation with counts, and sends only the copies marked", async () => {
      mocked(audits.closeAudit).mockImplementation(() => {
        mocked(audits.fetchAudit).mockResolvedValue(closedAuditRecord());
        return Promise.resolve(closedAuditRecord());
      });
      const { user, dialog } = await openConfirm();

      expect(dialog.getByText("1 copy is marked lost")).toBeInTheDocument();
      expect(dialog.getByText("0 copies are marked withdrawn")).toBeInTheDocument();
      expect(dialog.getByText("1 copy is left as it is")).toBeInTheDocument();
      expect(mocked(audits.closeAudit)).not.toHaveBeenCalled();

      await user.click(dialog.getByRole("button", { name: "Close audit" }));

      await waitFor(() => {
        expect(mocked(audits.closeAudit)).toHaveBeenCalledWith(AUDIT_ID, {
          mark_lost_ids: [COPY_ID],
          mark_withdrawn_ids: [],
        });
      });
      expect(await screen.findByText("Expected, loans included")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Close audit" })).not.toBeInTheDocument();
    });

    it("every missing copy is left as it is unless marked", async () => {
      const { user } = await renderAudit();
      await missingList();
      expect(screen.getByRole("combobox", { name: markSelect("ACC-000001") })).toHaveTextContent(
        "Leave as it is",
      );

      await user.click(screen.getByRole("button", { name: "Close audit" }));

      const dialog = within(await screen.findByRole("alertdialog"));
      expect(dialog.getByText("2 copies are left as they are")).toBeInTheDocument();
      expect(dialog.getByText("0 copies are marked lost")).toBeInTheDocument();
    });

    it("a refused close shows the server's sentence and keeps the choices", async () => {
      mocked(audits.closeAudit).mockRejectedValue(
        fieldError("mark_lost_ids", NO_LONGER_MISSING, 422),
      );
      const { user, dialog } = await openConfirm();
      await user.click(dialog.getByRole("button", { name: "Close audit" }));

      expect(await dialog.findByText(NO_LONGER_MISSING)).toBeInTheDocument();
      expect(dialog.getByText("1 copy is marked lost")).toBeInTheDocument();
    });

    it("a double click closes once", async () => {
      let finish: (audit: StockAuditRecord) => void = () => {};
      mocked(audits.closeAudit).mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const { user, dialog } = await openConfirm();
      await user.dblClick(dialog.getByRole("button", { name: "Close audit" }));
      await waitFor(() => {
        expect(mocked(audits.closeAudit)).toHaveBeenCalled();
      });
      act(() => {
        finish(closedAuditRecord());
      });

      await waitFor(() => {
        expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      });
      expect(mocked(audits.closeAudit)).toHaveBeenCalledTimes(1);
    });

    it("a copy that turns up is no longer marked", async () => {
      mocked(audits.scanCopy).mockResolvedValue(scanned());
      const { user } = await renderAudit();
      await missingList();
      await pick(user, markSelect("ACC-000001"), "Mark lost");
      await pick(user, markSelect("ACC-000002"), "Mark withdrawn");
      expect(screen.getByText("ACC-000001: Mark lost")).toBeInTheDocument();

      await user.type(codeField(), "LIB-1{Enter}");

      await waitFor(() => {
        expect(screen.queryByText("ACC-000001: Mark lost")).not.toBeInTheDocument();
      });
      expect(screen.getByText("ACC-000002: Mark withdrawn")).toBeInTheDocument();
    });

    it("more marked copies than one close takes is blocked, with what to do", async () => {
      renderWithProviders(<LimitHarness />);
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: MARK_LIMIT }));
      expect(screen.getByRole("button", { name: "Close audit" })).toBeEnabled();

      await user.click(screen.getByRole("button", { name: MARK_ONE }));
      expect(screen.getByRole("button", { name: "Close audit" })).toBeDisabled();
      expect(screen.getByRole("alert")).toHaveTextContent(
        /up to 200 copies as lost\. Set 1 copy back to "Leave as it is"/,
      );
    });

    it("can't close until the missing copies are known", async () => {
      mocked(audits.fetchDifferences).mockRejectedValue(serverError());
      await renderAudit();

      expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Close audit" })).toBeDisabled();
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

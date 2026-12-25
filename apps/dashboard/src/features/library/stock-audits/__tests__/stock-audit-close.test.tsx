import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { stubOpenAudit } from "@/features/library/__tests__/library-operations-support";
import type { StockAuditCopyRecord, StockAuditRecord } from "@/services";
import {
  conflictError,
  COPY_ID,
  fieldError,
  forbiddenError,
  serverError,
} from "@/services/modules/library/__tests__/library-fixtures";
import {
  AUDIT_CLOSED,
  AUDIT_ID,
  auditCopy,
  closedAuditRecord,
  differencesPage,
  NO_LONGER_MISSING,
  SECOND_COPY_ID,
  secondCopy,
  UNKNOWN_CODE,
  WHOLE_SCHOOL_ONLY,
} from "@/services/modules/library/__tests__/stock-audit-fixtures";
import {
  STOCK_AUDIT_CHECK_PAGE_SIZE,
  STOCK_AUDIT_CHECK_TRIES_MAX,
  STOCK_AUDIT_MARKS_MAX,
} from "@/services/modules/library/stock-audits/stock-audits-constant";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { renderWithProviders, setUrl } from "@/test-utils";

import { CloseAuditCard } from "../close-audit-card";
import { useMissingMarks } from "../use-missing-marks";
import {
  AUDIT_URL,
  audits,
  closeButton,
  codeField,
  holdScans,
  markSelect,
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

const MARK_ONE = "Mark one";
const MARK_LIMIT = "Mark the limit";
const FIRST_OUTDATED = /1 choice was removed, because its copy is no longer missing: ACC-000001\./;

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
      <CloseAuditCard
        auditId={AUDIT_ID}
        missingMarks={missingMarks}
        waitingCount={0}
        unrecordedCount={0}
        focusCodeField={jest.fn()}
      />
    </>
  );
}

/** From now on the first copy is no longer missing. */
function findFirstCopy() {
  mocked(audits.fetchDifferences).mockResolvedValue(differencesPage("missing", [secondCopy()]));
}

/** One of the two pages the check before a close reads, while `missing` copies are missing. */
function checkedPage(page: number, copies: StockAuditCopyRecord[], missing: number) {
  return {
    ...differencesPage("missing", copies, { missing }),
    pagination: { page, page_size: 100, total_count: missing, total_pages: 2 },
  };
}

/** The pages that check has asked for, in order. */
const pagesChecked = () =>
  mocked(audits.fetchDifferences)
    .mock.calls.filter(([, query]) => query.pageSize === STOCK_AUDIT_CHECK_PAGE_SIZE)
    .map(([, query]) => query.page);

describe("closing a stock audit", () => {
  beforeEach(() => {
    setUrl(AUDIT_URL);
    stubOpenAudit();
    mocked(audits.scanCopy).mockReset();
    mocked(audits.closeAudit).mockReset();
  });

  /** Marks the first copy lost, and the second withdrawn if asked. */
  async function renderMarked({ both = false } = {}) {
    const { user } = await renderAudit();
    await missingList();
    await pick(user, markSelect("ACC-000001"), "Mark lost");
    if (both) await pick(user, markSelect("ACC-000002"), "Mark withdrawn");
    return user;
  }

  async function openConfirm(user: ReturnType<typeof userEvent.setup>) {
    await user.click(closeButton());
    const dialog = within(await screen.findByRole("alertdialog"));
    return { dialog, confirm: dialog.getByRole("button", { name: "Close audit" }) };
  }

  describe("confirmation", () => {
    it("close asks for confirmation with counts, and sends only the copies marked", async () => {
      mocked(audits.closeAudit).mockImplementation(() => {
        mocked(audits.fetchAudit).mockResolvedValue(closedAuditRecord());
        return Promise.resolve(closedAuditRecord());
      });
      const user = await renderMarked();
      const { dialog, confirm } = await openConfirm(user);

      expect(await dialog.findByText("1 copy is marked lost")).toBeInTheDocument();
      expect(dialog.getByText("0 copies are marked withdrawn")).toBeInTheDocument();
      expect(dialog.getByText("1 copy is left as it is")).toBeInTheDocument();
      expect(mocked(audits.closeAudit)).not.toHaveBeenCalled();

      await user.click(confirm);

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

      const { dialog } = await openConfirm(user);

      expect(await dialog.findByText("2 copies are left as they are")).toBeInTheDocument();
      expect(dialog.getByText("0 copies are marked lost")).toBeInTheDocument();
    });

    it("the counts come from a read made when it opens, not from the page's lists", async () => {
      const user = await renderMarked();
      let answer: () => void = () => {};
      mocked(audits.fetchDifferences).mockImplementation(
        () =>
          new Promise((resolve) => {
            answer = () => {
              resolve(differencesPage("missing", [auditCopy()], { missing: 5 }));
            };
          }),
      );
      const { dialog, confirm } = await openConfirm(user);

      expect(await dialog.findByText("Reading the missing copies…")).toBeInTheDocument();
      expect(dialog.queryByText(/left as/)).not.toBeInTheDocument();
      expect(confirm).toBeDisabled();

      act(() => {
        answer();
      });

      expect(await dialog.findByText("4 copies are left as they are")).toBeInTheDocument();
      expect(confirm).toBeEnabled();
    });

    it("can't be confirmed when that read fails, until a retry succeeds", async () => {
      const user = await renderMarked();
      mocked(audits.fetchDifferences).mockRejectedValueOnce(serverError());
      const { dialog, confirm } = await openConfirm(user);

      expect(
        await dialog.findByText(
          "The missing copies couldn't be read, so the audit can't be closed yet.",
        ),
      ).toBeInTheDocument();
      expect(dialog.queryByText(/marked lost/)).not.toBeInTheDocument();
      expect(confirm).toBeDisabled();

      await user.click(dialog.getByRole("button", { name: "Try again" }));

      expect(await dialog.findByText("1 copy is marked lost")).toBeInTheDocument();
      expect(confirm).toBeEnabled();
    });

    it("a cancel gives the scan field the focus, so the next scan opens nothing", async () => {
      mocked(audits.scanCopy).mockResolvedValue(scanned());
      const { user } = await renderAudit();
      await missingList();
      const { dialog } = await openConfirm(user);
      await user.click(dialog.getByRole("button", { name: "Cancel" }));
      await waitFor(() => {
        expect(codeField()).toHaveFocus();
      });

      await user.keyboard("LIB-1{Enter}");

      expect(await screen.findByText("Recorded")).toBeInTheDocument();
      expect(mocked(audits.scanCopy)).toHaveBeenCalledWith(AUDIT_ID, "LIB-1");
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  describe("held back", () => {
    it("while a scan is waiting, and says so", async () => {
      const held = holdScans();
      const { user } = await renderAudit();
      expect(closeButton()).toBeEnabled();
      await user.keyboard("LIB-1{Enter}");

      await waitFor(() => {
        expect(closeButton()).toBeDisabled();
      });
      expect(closeButton()).toHaveAccessibleDescription(
        "1 scan is waiting to be saved. You can close the audit once none are.",
      );

      act(() => {
        held[0]?.resolve(scanned());
      });
      await waitFor(() => {
        expect(closeButton()).toBeEnabled();
      });
    });

    it("while a scan is listed as not recorded, and says so", async () => {
      mocked(audits.scanCopy).mockRejectedValue(fieldError("code", UNKNOWN_CODE));
      const { user } = await renderAudit();
      await user.keyboard("NOPE{Enter}");
      const dismiss = await screen.findByRole("button", { name: "Dismiss NOPE" });

      expect(closeButton()).toBeDisabled();
      expect(closeButton()).toHaveAccessibleDescription(/^1 scan wasn't recorded/);

      await user.click(dismiss);
      await waitFor(() => {
        expect(closeButton()).toBeEnabled();
      });
    });

    it("more marked copies than one close takes is blocked, with what to do", async () => {
      renderWithProviders(<LimitHarness />);
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: MARK_LIMIT }));
      expect(closeButton()).toBeEnabled();

      await user.click(screen.getByRole("button", { name: MARK_ONE }));
      expect(closeButton()).toBeDisabled();
      expect(screen.getByRole("alert")).toHaveTextContent(
        /up to 200 copies as lost\. Set 1 copy back to "Leave as it is"/,
      );
    });
  });

  describe("choices whose copy is no longer missing", () => {
    it("a copy that turns up in a scan is no longer marked", async () => {
      mocked(audits.scanCopy).mockResolvedValue(scanned());
      const user = await renderMarked({ both: true });
      expect(screen.getByText("ACC-000001: Mark lost")).toBeInTheDocument();

      await user.type(codeField(), "LIB-1{Enter}");

      await waitFor(() => {
        expect(screen.queryByText("ACC-000001: Mark lost")).not.toBeInTheDocument();
      });
      expect(screen.getByText("ACC-000002: Mark withdrawn")).toBeInTheDocument();
    });

    it("one found elsewhere is removed and named, and the others are kept and sent", async () => {
      mocked(audits.closeAudit).mockResolvedValue(closedAuditRecord());
      const user = await renderMarked({ both: true });
      findFirstCopy();
      const { dialog, confirm } = await openConfirm(user);

      expect(await dialog.findByText(FIRST_OUTDATED)).toBeInTheDocument();
      expect(await dialog.findByText("0 copies are marked lost")).toBeInTheDocument();
      expect(dialog.getByText("1 copy is marked withdrawn")).toBeInTheDocument();

      await user.click(confirm);

      await waitFor(() => {
        expect(mocked(audits.closeAudit)).toHaveBeenCalledWith(AUDIT_ID, {
          mark_lost_ids: [],
          mark_withdrawn_ids: [SECOND_COPY_ID],
        });
      });
    });

    it("a marked copy on a later page is still missing, and stays marked", async () => {
      const user = await renderMarked();
      mocked(audits.fetchDifferences).mockImplementation((_id, { page = 1 }) =>
        Promise.resolve(checkedPage(page, page === 1 ? [secondCopy()] : [auditCopy()], 101)),
      );
      const { dialog } = await openConfirm(user);

      expect(await dialog.findByText("1 copy is marked lost")).toBeInTheDocument();
      expect(dialog.getByText("100 copies are left as they are")).toBeInTheDocument();
      expect(dialog.queryByText(/no longer missing/)).not.toBeInTheDocument();
    });

    it("a marked copy that moved to a page already read is found by a second read", async () => {
      const user = await renderMarked();
      // A scan elsewhere, between the two pages, moves the marked copy up to page 1.
      mocked(audits.fetchDifferences)
        .mockResolvedValueOnce(checkedPage(1, [secondCopy()], 102))
        .mockResolvedValueOnce(checkedPage(2, [], 101))
        .mockResolvedValueOnce(checkedPage(1, [auditCopy()], 101));
      const { dialog } = await openConfirm(user);

      expect(await dialog.findByText("1 copy is marked lost")).toBeInTheDocument();
      expect(dialog.getByText("100 copies are left as they are")).toBeInTheDocument();
      expect(dialog.queryByText(/no longer missing/)).not.toBeInTheDocument();
      expect(pagesChecked()).toEqual([1, 2, 1]);
    });

    it("no choice is removed when the lists never stand still, and the reads stop", async () => {
      const user = await renderMarked();
      let missing = 150;
      mocked(audits.fetchDifferences).mockImplementation((_id, { page = 1 }) => {
        missing -= 1;
        return Promise.resolve(checkedPage(page, [secondCopy()], missing));
      });
      const { dialog, confirm } = await openConfirm(user);

      expect(await dialog.findByText("1 copy is marked lost")).toBeInTheDocument();
      expect(confirm).toBeEnabled();
      expect(dialog.queryByText(/no longer missing/)).not.toBeInTheDocument();
      expect(pagesChecked()).toHaveLength(2 * STOCK_AUDIT_CHECK_TRIES_MAX);
    });

    it("a refused close shows the server's sentence, then removes only the outdated choice", async () => {
      mocked(audits.closeAudit).mockImplementation(() => {
        findFirstCopy();
        return Promise.reject(fieldError("mark_lost_ids", NO_LONGER_MISSING, 422));
      });
      const user = await renderMarked({ both: true });
      const { dialog, confirm } = await openConfirm(user);
      await dialog.findByText("1 copy is marked lost");
      await user.click(confirm);

      expect(await dialog.findByText(NO_LONGER_MISSING)).toBeInTheDocument();
      expect(await dialog.findByText(FIRST_OUTDATED)).toBeInTheDocument();
      expect(await dialog.findByText("0 copies are marked lost")).toBeInTheDocument();
      expect(dialog.getByText("1 copy is marked withdrawn")).toBeInTheDocument();
    });
  });

  describe("the answer", () => {
    /** Opens the confirmation with nothing marked, and confirms. */
    async function confirmClose() {
      const { user } = await renderAudit();
      const { dialog, confirm } = await openConfirm(user);
      await waitFor(() => {
        expect(confirm).toBeEnabled();
      });
      return { user, dialog, confirm };
    }

    it("the page turns read-only from the close's own answer, before any read", async () => {
      mocked(audits.closeAudit).mockImplementation(() => {
        mocked(audits.fetchAudit).mockImplementation(() => new Promise(() => {}));
        return Promise.resolve(closedAuditRecord());
      });
      const { user, confirm } = await confirmClose();
      await user.click(confirm);

      expect(await screen.findByText("Expected, loans included")).toBeInTheDocument();
      expect(screen.queryByLabelText("Barcode or accession number")).not.toBeInTheDocument();
      expect(toast.success).toHaveBeenCalledWith("Stock audit closed.");
    });

    it("an audit closed elsewhere says why in a toast, and turns read-only", async () => {
      mocked(audits.closeAudit).mockImplementation(() => {
        mocked(audits.fetchAudit).mockResolvedValue(closedAuditRecord());
        return Promise.reject(conflictError(AUDIT_CLOSED));
      });
      const { user, confirm } = await confirmClose();
      await user.click(confirm);

      expect(await screen.findByText("Expected, loans included")).toBeInTheDocument();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(toast.error).toHaveBeenCalledWith(AUDIT_CLOSED);
    });

    it("a viewer who may not close a whole-school audit sees the server's reason", async () => {
      mocked(audits.closeAudit).mockRejectedValue(forbiddenError(WHOLE_SCHOOL_ONLY));
      const { user, dialog, confirm } = await confirmClose();
      await user.click(confirm);

      expect(await dialog.findByText(WHOLE_SCHOOL_ONLY)).toBeInTheDocument();
    });

    it("a double click closes once", async () => {
      let finish: (audit: StockAuditRecord) => void = () => {};
      mocked(audits.closeAudit).mockImplementation(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const { user, confirm } = await confirmClose();
      await user.dblClick(confirm);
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
  });
});

import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { stubOpenAudit } from "@/features/library/__tests__/library-operations-support";
import { makeQueryClient } from "@/lib/query-client";
import {
  conflictError,
  fieldError,
  forbiddenError,
} from "@/services/modules/library/__tests__/library-fixtures";
import {
  AUDIT_CLOSED,
  AUDIT_ID,
  closedAuditRecord,
  differencesPage,
  secondCopy,
  UNKNOWN_CODE,
  WHOLE_SCHOOL_ONLY,
} from "@/services/modules/library/__tests__/stock-audit-fixtures";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { setUrl } from "@/test-utils";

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
  secondScanned,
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

const NOT_SENT = "The scan wasn't saved. Scan the copy again.";
/** Longer than TanStack Query keeps an unused result by default (five minutes). */
const LONG_AWAY_MS = 6 * 60_000;
/** The scans that were not recorded. */
const unrecorded = () => within(screen.getByRole("log", { name: "Not recorded" }));

describe("scanning a stock audit", () => {
  beforeEach(() => {
    setUrl(AUDIT_URL);
    stubOpenAudit();
    mocked(audits.scanCopy).mockReset();
  });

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
      mocked(audits.fetchDifferences).mockResolvedValue(differencesPage("missing", [secondCopy()]));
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

  describe("scans that are not recorded", () => {
    it("an unknown code shows the server's reason and is selected, so the next scan replaces it", async () => {
      mocked(audits.scanCopy)
        .mockRejectedValueOnce(fieldError("code", UNKNOWN_CODE))
        .mockResolvedValueOnce(scanned());
      const { user } = await renderAudit();
      const log = screen.getByRole("log", { name: "Not recorded" });
      expect(log).toBeEmptyDOMElement();
      await user.keyboard("NOPE{Enter}");

      expect(await within(log).findByText(UNKNOWN_CODE)).toBeInTheDocument();
      expect(codeField()).toHaveValue("NOPE");
      expect(codeField()).toBeInvalid();

      await user.keyboard("LIB-1{Enter}");
      expect(await screen.findByText("Recorded")).toBeInTheDocument();
      expect(mocked(audits.scanCopy)).toHaveBeenLastCalledWith(AUDIT_ID, "LIB-1");
      expect(within(log).getByText("NOPE")).toBeInTheDocument();
    });

    it("the first of two fast scans fails and stays listed after the second succeeds", async () => {
      const held = holdScans();
      const { user } = await renderAudit();
      await user.keyboard("LIB-1{Enter}LIB-2{Enter}");
      await waitFor(() => {
        expect(held).toHaveLength(1);
      });

      act(() => {
        held[0]?.reject(new Error("dropped"));
      });
      await waitFor(() => {
        expect(held).toHaveLength(2);
      });
      act(() => {
        held[1]?.resolve(secondScanned());
      });

      expect(await screen.findByText("Recorded")).toBeInTheDocument();
      expect(mocked(audits.scanCopy).mock.calls).toEqual([
        [AUDIT_ID, "LIB-1"],
        [AUDIT_ID, "LIB-2"],
      ]);
      expect(unrecorded().getByText("LIB-1")).toBeInTheDocument();
      expect(unrecorded().getByText(NOT_SENT)).toBeInTheDocument();
      expect(unrecorded().queryByText("LIB-2")).not.toBeInTheDocument();
    });

    it("a code that fails twice is listed once, and goes when it is recorded", async () => {
      mocked(audits.scanCopy)
        .mockRejectedValueOnce(new Error("dropped"))
        .mockRejectedValueOnce(fieldError("code", UNKNOWN_CODE))
        .mockResolvedValueOnce(scanned());
      const { user } = await renderAudit();
      await user.keyboard("LIB-1{Enter}");
      expect(await unrecorded().findByText(NOT_SENT)).toBeInTheDocument();
      // The failed code came back to the field.
      expect(codeField()).toHaveValue("LIB-1");

      await user.keyboard("{Enter}");
      expect(await unrecorded().findByText(UNKNOWN_CODE)).toBeInTheDocument();
      expect(unrecorded().getAllByRole("listitem")).toHaveLength(1);

      await user.keyboard("{Enter}");
      expect(await screen.findByText("Recorded")).toBeInTheDocument();
      await waitFor(() => {
        expect(unrecorded().queryByText("LIB-1")).not.toBeInTheDocument();
      });
    });

    it("dismissing one takes only that one off, and gives the field the focus", async () => {
      mocked(audits.scanCopy).mockRejectedValue(fieldError("code", UNKNOWN_CODE));
      const { user } = await renderAudit();
      await user.keyboard("NOPE{Enter}");
      await unrecorded().findByText("NOPE");
      await user.keyboard("WRONG{Enter}");
      await unrecorded().findByText("WRONG");

      await user.click(unrecorded().getByRole("button", { name: "Dismiss NOPE" }));

      await waitFor(() => {
        expect(unrecorded().queryByText("NOPE")).not.toBeInTheDocument();
      });
      expect(unrecorded().getByText("WRONG")).toBeInTheDocument();
      expect(codeField()).toHaveFocus();
    });

    it("a viewer who may not change a whole-school audit sees the server's reason", async () => {
      mocked(audits.scanCopy).mockRejectedValue(forbiddenError(WHOLE_SCHOOL_ONLY));
      const { user } = await renderAudit();
      await user.keyboard("LIB-1{Enter}");

      expect(await unrecorded().findByText(WHOLE_SCHOOL_ONLY)).toBeInTheDocument();
    });
  });

  describe("scans that are waiting", () => {
    afterEach(() => {
      onlineManager.setOnline(true);
    });

    it("a second book read before the first is saved waits its turn, and both are counted", async () => {
      const held = holdScans();
      const { user } = await renderAudit();
      await user.keyboard("LIB-1{Enter}LIB-2{Enter}");

      expect(
        await screen.findByText("2 scans are waiting to be saved. Keep this page open."),
      ).toBeInTheDocument();
      expect(mocked(audits.scanCopy)).toHaveBeenCalledTimes(1);

      act(() => {
        held[0]?.resolve(scanned());
      });

      expect(
        await screen.findByText("1 scan is waiting to be saved. Keep this page open."),
      ).toBeInTheDocument();
      expect(mocked(audits.scanCopy)).toHaveBeenLastCalledWith(AUDIT_ID, "LIB-2");
      expect(mocked(audits.scanCopy)).toHaveBeenCalledTimes(2);
    });

    it("a scan read offline is counted, holds the close back, and is sent once online", async () => {
      mocked(audits.scanCopy).mockResolvedValue(scanned());
      const { user } = await renderAudit();
      act(() => {
        onlineManager.setOnline(false);
      });
      await user.keyboard("LIB-1{Enter}");

      expect(
        await screen.findByText("1 scan is waiting to be saved. Keep this page open."),
      ).toBeInTheDocument();
      expect(mocked(audits.scanCopy)).not.toHaveBeenCalled();
      expect(closeButton()).toBeDisabled();

      act(() => {
        onlineManager.setOnline(true);
      });

      expect(await screen.findByText("Recorded")).toBeInTheDocument();
      expect(mocked(audits.scanCopy)).toHaveBeenCalledTimes(1);
    });
  });

  describe("after a long time on another page", () => {
    beforeEach(() => {
      jest.useFakeTimers({ advanceTimers: true });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    /** Types `keys`, waits for `settled`, leaves for longer than results are kept, and returns. */
    async function scanLeaveAndReturn(keys: string, settled: () => Promise<unknown>) {
      const client = makeQueryClient();
      const { user, view } = await renderAudit({ client });
      await user.keyboard(keys);
      await settled();
      view.unmount();
      act(() => {
        jest.advanceTimersByTime(LONG_AWAY_MS);
      });
      await renderAudit({ client });
    }

    it("a failed scan is still listed", async () => {
      mocked(audits.scanCopy).mockRejectedValue(new Error("dropped"));

      await scanLeaveAndReturn("LIB-1{Enter}", () => unrecorded().findByText("LIB-1"));

      expect(unrecorded().getByText("LIB-1")).toBeInTheDocument();
    });

    it("the scans still waiting are counted, and hold the close back", async () => {
      const held = holdScans();
      const waiting = "2 scans are waiting to be saved. Keep this page open.";

      await scanLeaveAndReturn("LIB-1{Enter}LIB-2{Enter}", () => screen.findByText(waiting));

      expect(screen.getByText(waiting)).toBeInTheDocument();
      expect(closeButton()).toBeDisabled();

      act(() => {
        held[0]?.resolve(scanned());
      });
      expect(
        await screen.findByText("1 scan is waiting to be saved. Keep this page open."),
      ).toBeInTheDocument();
    });
  });

  describe("the field's focus", () => {
    it("a scan straight after a pick is sent, and leaves the choice alone", async () => {
      mocked(audits.scanCopy).mockResolvedValue(secondScanned());
      const { user } = await renderAudit();
      await missingList();
      await pick(user, markSelect("ACC-000001"), "Mark lost");
      await waitFor(() => {
        expect(codeField()).toHaveFocus();
      });

      // On the select, the "L" would pick "Leave as it is".
      await user.keyboard("LIB-2{Enter}");

      expect(await screen.findByText("Recorded")).toBeInTheDocument();
      expect(mocked(audits.scanCopy).mock.calls).toEqual([[AUDIT_ID, "LIB-2"]]);
      expect(screen.getByRole("combobox", { name: markSelect("ACC-000001") })).toHaveTextContent(
        "Mark lost",
      );
    });

    it("the panel says when the field is not the one typed into, and lets the focus go", async () => {
      const { user } = await renderAudit();
      expect(screen.getByText("Ready to scan")).toBeInTheDocument();

      await user.tab();

      expect(screen.getByRole("button", { name: "Record" })).toHaveFocus();
      expect(screen.getByText("Not ready to scan")).toBeInTheDocument();

      await user.click(codeField());
      expect(screen.getByText("Ready to scan")).toBeInTheDocument();
    });
  });
});

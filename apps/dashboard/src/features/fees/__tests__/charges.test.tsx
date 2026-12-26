import type * as ReactModule from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { ChargesHome } from "@/features/fees/charges/charges-home";
import { todayIsoDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type StudentChargeRecord } from "@/services";
import { TRANSPORT_REPORTS_QUERY_MODULE } from "@/services/modules/transport/reports/transport-reports-constant";
import { cursorPages, heldReply, lastArg } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";
import {
  asUser,
  cursorPage,
  fetchAcademicSessions,
  HEAD_ID,
  invoiceRecord,
  mocked,
  pick,
  rowOf,
  ruleViolation,
  SESSION_ID,
  STUDENT_ID,
  stubFeesServices,
  urlParam,
} from "./fees-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ feesServicesMock: () => unknown }>("./fees-services-mock")
    .feesServicesMock(),
);

// A stand-in that picks one student keeps this file on the form.
jest.mock("@/components/student-picker", () => {
  const react = jest.requireActual<typeof ReactModule>("react");
  return {
    StudentPicker: ({ onChange }: { onChange: (value: { id: string; name: string }) => void }) =>
      react.createElement(
        "button",
        {
          type: "button",
          onClick: () => {
            onChange({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "Ayesha Khan" });
          },
        },
        "Choose a student",
      ),
  };
});

const listStudentCharges = mocked(Services.studentCharges.listStudentCharges);
const waiveStudentCharge = mocked(Services.studentCharges.waiveStudentCharge);
const invoiceStudentCharges = mocked(Services.studentCharges.invoiceStudentCharges);

const CHARGE_ID = "f0000000-0000-4000-8000-000000000001";
const STAMP = "2026-10-01T00:00:00Z";
const ACCOUNTANT_KEYS = [
  "fees.charge.view",
  "fees.charge.waive",
  "fees.invoice.create",
  "students.student.view",
  "school.academic-session.view",
] as const;

/** October's pending transport charge of 3,000.00. */
function chargeRecord(overrides: Partial<StudentChargeRecord> = {}): StudentChargeRecord {
  return {
    id: CHARGE_ID,
    student: STUDENT_ID,
    student_name: "Ayesha Khan",
    academic_session: SESSION_ID,
    fee_head: HEAD_ID,
    fee_head_code: "TRN",
    description: "Transport: Gulberg",
    unit_amount: "3000.00",
    amount: "3000.00",
    period_start: "2026-10-01",
    period_end: "2026-10-31",
    source_module: "transport",
    source_reference: "ride-1",
    status: "pending",
    waived_by: null,
    waived_reason: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

const readReport = jest.fn(() => Promise.resolve("report"));

/** A transport report read before, as the reports screen leaves it in the cache. */
function CachedReport() {
  useQuery({
    queryKey: queryKeys.list(TRANSPORT_REPORTS_QUERY_MODULE, "report"),
    queryFn: readReport,
  });
  return null;
}

async function openCharges() {
  renderWithProviders(
    <>
      <UserLoaded />
      <CachedReport />
      <ChargesHome />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}

const WAIVE = "Waive Transport: Gulberg for Ayesha Khan";
const BILL_ROW = "Bill Ayesha Khan now";

async function openWaive() {
  const user = await openCharges();
  await user.click(await screen.findByRole("button", { name: WAIVE }));
  const dialog = await screen.findByRole("dialog", { name: "Waive a charge for Ayesha Khan" });
  return { user, dialog, submit: within(dialog).getByRole("button", { name: "Waive charge" }) };
}

async function openBill() {
  const user = await openCharges();
  await user.click(await screen.findByRole("button", { name: BILL_ROW }));
  const dialog = await screen.findByRole("dialog", { name: "Bill Ayesha Khan now" });
  return { user, dialog, submit: within(dialog).getByRole("button", { name: "Issue invoice" }) };
}

describe("student charges", () => {
  beforeEach(() => {
    stubFeesServices("/fees/charges");
    asUser(...ACCOUNTANT_KEYS);
    listStudentCharges.mockResolvedValue(cursorPage([chargeRecord()]));
    readReport.mockClear();
  });

  it("opens on the pending charges, each with its month and two-decimal amount", async () => {
    await openCharges();

    await screen.findByText("Transport: Gulberg");
    const row = rowOf("Transport: Gulberg");
    expect(row.getByText("Ayesha Khan")).toBeInTheDocument();
    expect(row.getByText("October 2026")).toBeInTheDocument();
    expect(row.getByText("3,000.00")).toBeInTheDocument();
    expect(row.getByText("Pending")).toBeInTheDocument();
    expect(lastArg(listStudentCharges)).toMatchObject({
      status: "pending",
      ordering: "-period_start",
    });
  });

  it("reads every status when asked, and keeps the choice in the URL", async () => {
    const user = await openCharges();
    await screen.findByText("Transport: Gulberg");

    await pick(user, "Status", "All statuses");

    await waitFor(() => {
      expect(lastArg(listStudentCharges)).toMatchObject({ status: undefined });
    });
    expect(urlParam("status")).toBe("all");
  });

  it("reads the next page with its cursor", async () => {
    listStudentCharges.mockImplementation(
      cursorPages(
        cursorPage([chargeRecord()], "c2"),
        cursorPage([chargeRecord({ description: "Transport: Johar Town" })]),
      ),
    );
    const user = await openCharges();
    await screen.findByText("Transport: Gulberg");

    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("Transport: Johar Town")).toBeInTheDocument();
  });

  it("offers nothing on a charge that is not pending, and says why it is zero or waived", async () => {
    listStudentCharges.mockResolvedValue(
      cursorPage([
        chargeRecord({ id: "c1", description: "Covered one", status: "covered", amount: "0.00" }),
        chargeRecord({
          id: "c2",
          description: "Waived one",
          status: "waived",
          waived_reason: "Bus was off the road",
        }),
        chargeRecord({ id: "c3", description: "Invoiced one", status: "invoiced" }),
      ]),
    );
    await openCharges();

    await screen.findByText("Covered one");
    const covered = rowOf("Covered one");
    expect(covered.getByText("Covered")).toBeInTheDocument();
    expect(covered.getByText("Another charge already pays for this month.")).toBeInTheDocument();
    expect(rowOf("Waived one").getByText("Bus was off the road")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Waive / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: BILL_ROW })).not.toBeInTheDocument();
  });

  it.each([
    [["fees.charge.view"], []],
    [["fees.charge.view", "fees.charge.waive"], [WAIVE]],
    [["fees.charge.view", "fees.invoice.create"], [BILL_ROW]],
    [[...ACCOUNTANT_KEYS], ["Bill now", BILL_ROW, WAIVE]],
  ] as const)("shows a holder of %j the buttons %j", async (keys, names) => {
    asUser(...keys);
    await openCharges();
    await screen.findByText("Transport: Gulberg");

    expect(
      screen
        .queryAllByRole("button", { name: /^(Bill|Waive)/ })
        .map((button) => button.getAttribute("aria-label") ?? button.textContent),
    ).toEqual(names);
  });

  it("says when nothing is pending, and when a filter matches nothing", async () => {
    listStudentCharges.mockResolvedValue(cursorPage([]));
    const user = await openCharges();
    expect(await screen.findByText("No pending charges")).toBeInTheDocument();

    await pick(user, "Status", "Waived");

    expect(await screen.findByText("No charges match")).toBeInTheDocument();
  });

  it("explains a failed read and retries", async () => {
    listStudentCharges.mockRejectedValueOnce(new Error("down"));
    const user = await openCharges();

    expect(await screen.findByText("The charges could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Transport: Gulberg")).toBeInTheDocument();
  });

  describe("waiving", () => {
    it("waives with the reason typed and reads again", async () => {
      waiveStudentCharge.mockResolvedValue(chargeRecord({ status: "waived" }));
      const { user, dialog, submit } = await openWaive();
      const reads = listStudentCharges.mock.calls.length;

      await user.type(within(dialog).getByLabelText("Reason"), "Bus was off the road");
      await user.click(submit);

      await waitFor(() => {
        expect(waiveStudentCharge).toHaveBeenCalledWith(CHARGE_ID, "Bus was off the road");
      });
      await waitFor(() => {
        expect(listStudentCharges.mock.calls.length).toBeGreaterThan(reads);
      });
      expect(toast.success).toHaveBeenCalledWith("Charge waived");
      await waitFor(() => {
        expect(readReport).toHaveBeenCalledTimes(2);
      });
    });

    it("shows a refusal, stays open and reads again, as the charge was billed meanwhile", async () => {
      const issue = "This charge is invoiced. Only a pending charge can be waived.";
      waiveStudentCharge.mockRejectedValue(ruleViolation("status", issue));
      const { user, dialog, submit } = await openWaive();
      const reads = listStudentCharges.mock.calls.length;

      await user.type(within(dialog).getByLabelText("Reason"), "Hardship");
      await user.click(submit);

      expect(await within(dialog).findByText(issue)).toBeInTheDocument();
      await waitFor(() => {
        expect(listStudentCharges.mock.calls.length).toBeGreaterThan(reads);
      });
    });
  });

  describe("billing now", () => {
    it("issues one invoice for a double click, for the row's student, session and month", async () => {
      const reply = heldReply(invoiceRecord({ invoice_no: "INV-2026-0042" }));
      invoiceStudentCharges.mockReturnValue(reply.pending);
      const { user, submit } = await openBill();
      const reads = listStudentCharges.mock.calls.length;

      await user.dblClick(submit);
      reply.finish();

      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith("Invoice INV-2026-0042 issued.");
      });
      expect(invoiceStudentCharges.mock.calls).toEqual([
        [STUDENT_ID, { academic_session: SESSION_ID, through: "2026-10-01" }, expect.any(String)],
      ]);
      await waitFor(() => {
        expect(readReport).toHaveBeenCalledTimes(2);
      });
      await waitFor(() => {
        expect(listStudentCharges.mock.calls.length).toBeGreaterThan(reads);
      });
    });

    it("names the month when it has nothing to bill", async () => {
      invoiceStudentCharges.mockResolvedValue(null);
      const { user, submit } = await openBill();

      await user.click(submit);

      await waitFor(() => {
        expect(toast.warning).toHaveBeenCalledWith(
          "There is nothing to bill for October 2026, so no invoice was issued. Bill any other month separately.",
        );
      });
      expect(toast.success).not.toHaveBeenCalled();
    });

    it("says that it bills one month and the earlier invoiced ones that missed a charge", async () => {
      const { dialog } = await openBill();

      expect(
        within(dialog).getByText(/the month you choose, plus earlier invoiced months that missed/),
      ).toBeInTheDocument();
      expect(within(dialog).getByLabelText("Month to bill")).toHaveAccessibleDescription(
        "Bill any other month separately.",
      );
    });

    it("retries with the same key", async () => {
      invoiceStudentCharges.mockRejectedValue(new Error("offline"));
      const { user, submit } = await openBill();

      for (const times of [1, 2]) {
        await user.click(submit);
        await waitFor(() => {
          expect(invoiceStudentCharges).toHaveBeenCalledTimes(times);
        });
        await waitFor(() => {
          expect(submit).toBeEnabled();
        });
      }

      const [first, second] = invoiceStudentCharges.mock.calls.map(([, , key]) => key);
      expect(second).toBe(first);
    });

    it("shows a month outside the session under the month, and reads again", async () => {
      const issue = "2026-10-01 falls outside 2026-27.";
      invoiceStudentCharges.mockRejectedValue(ruleViolation("through", issue));
      const { user, dialog, submit } = await openBill();
      const reads = listStudentCharges.mock.calls.length;

      await user.click(submit);

      expect(await within(dialog).findByText(issue)).toBeInTheDocument();
      expect(within(dialog).getByLabelText("Month to bill")).toHaveAccessibleDescription(
        expect.stringContaining(issue),
      );
      await waitFor(() => {
        expect(listStudentCharges.mock.calls.length).toBeGreaterThan(reads);
      });
    });

    it("bills a picked student with no row, in the current session", async () => {
      listStudentCharges.mockResolvedValue(cursorPage([]));
      invoiceStudentCharges.mockResolvedValue(invoiceRecord());
      const user = await openCharges();

      await user.click(await screen.findByRole("button", { name: "Bill now" }));
      const dialog = await screen.findByRole("dialog", { name: "Bill a student now" });
      const session = within(dialog).getByRole("combobox", { name: "Academic session" });
      await waitFor(() => {
        expect(session).toHaveTextContent("2026-27");
      });
      await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));
      expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
      expect(invoiceStudentCharges).not.toHaveBeenCalled();

      await user.click(within(dialog).getByRole("button", { name: "Choose a student" }));
      await user.click(within(dialog).getByRole("button", { name: "Issue invoice" }));

      await waitFor(() => {
        expect(invoiceStudentCharges).toHaveBeenCalledWith(
          STUDENT_ID,
          { academic_session: SESSION_ID, through: `${todayIsoDate().slice(0, 7)}-01` },
          expect.any(String),
        );
      });
    });

    it("says when the sessions could not be loaded", async () => {
      fetchAcademicSessions.mockRejectedValue(new Error("down"));
      const user = await openCharges();

      await user.click(await screen.findByRole("button", { name: "Bill now" }));

      expect(
        await screen.findByText("The sessions could not be loaded. Close this and try again."),
      ).toBeInTheDocument();
    });
  });
});

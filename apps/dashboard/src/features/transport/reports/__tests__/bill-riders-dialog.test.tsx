import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import { Services } from "@/services";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { mocked } from "@/test-fixtures/list-screen";
import { CAMPUS_ID, reconciliationRow } from "@/test-fixtures/transport";

import { refusal, renderTransport, stubTransport } from "../../__tests__/transport-test-support";
import { TransportReportsScreen } from "../transport-reports-screen";

jest.mock("next/navigation", () =>
  jest
    .requireActual<{ createNavigationMock: () => unknown }>("@/test-utils")
    .createNavigationMock(),
);

jest.mock("@/services", () =>
  jest
    .requireActual<{
      transportServicesMock: () => unknown;
    }>("../../__tests__/transport-services-mock")
    .transportServicesMock(),
);

const fetchRidersToBill = mocked(Services.transportReports.fetchRidersToBill);
const billRiders = mocked(Services.transportReports.billRiders);
const runReport = mocked(Services.transportReports.runTransportReport);
const fetchJob = mocked(Services.jobs.fetchJob);

const JOB_ID = "77777777-0000-4000-8000-000000000002";
const ACTION = "Bill a month now";

function job(overrides: Partial<BackgroundJobRecord>): BackgroundJobRecord {
  return {
    id: JOB_ID,
    job_type: "transport.bill-riders",
    created_at: "2026-12-20T09:00:00Z",
    started_at: "2026-12-20T09:00:01Z",
    status: "succeeded",
    progress: 100,
    result: { billed: 2, nothing_owed: 0, refused: [] },
    error: null,
    ...overrides,
  };
}

function stubReport(...keys: "fees.invoice.create"[]) {
  stubTransport(
    `/transport/reports/billing-reconciliation?from=2026-09-10&to=2026-10-20&campus=${CAMPUS_ID}`,
    "transport.report.view",
    ...keys,
  );
  runReport.mockResolvedValue({ kind: "billing-reconciliation", rows: [reconciliationRow()] });
  fetchRidersToBill.mockResolvedValue({ riders: 2, no_fee_structure: 0, no_price: 0 });
  billRiders.mockResolvedValue({ jobId: JOB_ID });
  fetchJob.mockResolvedValue(job({}));
}

async function openDialog() {
  const user = await renderTransport(<TransportReportsScreen kind="billing-reconciliation" />);
  await user.click(await screen.findByRole("button", { name: ACTION }));
  return { user, dialog: await screen.findByRole("dialog") };
}

describe("Bill now for a month's riders", () => {
  beforeEach(() => {
    stubReport("fees.invoice.create");
  });

  it("is offered only to someone who may issue invoices", async () => {
    stubReport();
    await renderTransport(<TransportReportsScreen kind="billing-reconciliation" />);
    await screen.findByText("Ayesha Khan");

    expect(screen.queryByRole("button", { name: ACTION })).not.toBeInTheDocument();
  });

  it("counts the report's first month and campus, then bills them once confirmed", async () => {
    const { user, dialog } = await openDialog();
    const asked = { month: "2026-09-01", campus: CAMPUS_ID };

    expect(
      await within(dialog).findByText("2 students will be billed for September 2026."),
    ).toBeInTheDocument();
    expect(fetchRidersToBill).toHaveBeenCalledWith(asked);
    expect(billRiders).not.toHaveBeenCalled();
    const reportRuns = runReport.mock.calls.length;
    await user.click(within(dialog).getByRole("button", { name: "Bill 2 students" }));

    expect(await screen.findByText("2 students were billed.")).toBeInTheDocument();
    expect(billRiders).toHaveBeenCalledTimes(1);
    expect(billRiders).toHaveBeenCalledWith(asked, expect.any(String));
    await waitFor(() => {
      expect(runReport.mock.calls.length).toBeGreaterThan(reportRuns);
    });
  });

  it("counts again when the month changes", async () => {
    const { dialog } = await openDialog();
    await within(dialog).findByText("2 students will be billed for September 2026.");
    fetchRidersToBill.mockResolvedValue({ riders: 0, no_fee_structure: 0, no_price: 0 });

    fireEvent.change(within(dialog).getByLabelText("Month to bill"), {
      target: { value: "2026-10" },
    });

    expect(
      await within(dialog).findByText("No student needs Bill now for October 2026."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Bill students" })).toBeDisabled();
  });

  it("says whom it leaves out for having no fee structure", async () => {
    fetchRidersToBill.mockResolvedValue({ riders: 2, no_fee_structure: 3, no_price: 0 });
    const { dialog } = await openDialog();

    expect(
      await within(dialog).findByText(/^3 other students are not billed here/),
    ).toBeInTheDocument();
  });

  it("says whom it leaves out for having no price", async () => {
    fetchRidersToBill.mockResolvedValue({ riders: 0, no_fee_structure: 0, no_price: 1 });
    const { dialog } = await openDialog();

    expect(
      await within(dialog).findByText(/^1 other student is not billed here, because a ride/),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/no active fee structure/)).not.toBeInTheDocument();
  });

  it("shows why a month cannot be billed, and holds the button", async () => {
    const reason = "Transport billing starts in October 2026.";
    fetchRidersToBill.mockRejectedValue(refusal("month", reason));
    const { dialog } = await openDialog();

    expect(await within(dialog).findByText(reason)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Bill students" })).toBeDisabled();
  });

  it("retries a lost answer under the same key", async () => {
    billRiders.mockRejectedValueOnce(new Error("down"));
    const { user, dialog } = await openDialog();
    const submit = await within(dialog).findByRole("button", { name: "Bill 2 students" });

    await user.click(submit);
    await waitFor(() => {
      expect(billRiders).toHaveBeenCalledTimes(1);
      expect(submit).toBeEnabled();
    });
    await user.click(submit);

    await screen.findByText("2 students were billed.");
    const [first, second] = billRiders.mock.calls;
    expect(second?.[1]).toBe(first?.[1]);
  });

  it("shows the progress while the job runs", async () => {
    fetchJob.mockResolvedValue(job({ status: "running", progress: 40, result: null }));
    const { user, dialog } = await openDialog();

    await user.click(await within(dialog).findByRole("button", { name: "Bill 2 students" }));

    expect(await screen.findByText("Issuing the invoices, 40% done")).toBeInTheDocument();
  });

  it("names whoever could not be billed, and why", async () => {
    const refused = {
      student_id: "s1",
      student_name: "Bilal Ahmed",
      admission_number: "A-17",
      session_id: "y1",
      session_name: "2026-27",
      reason: "This one is refused.",
    };
    fetchJob.mockResolvedValue(job({ result: { billed: 1, nothing_owed: 1, refused: [refused] } }));
    const { user, dialog } = await openDialog();

    await user.click(await within(dialog).findByRole("button", { name: "Bill 2 students" }));

    expect(await screen.findByText("1 student was billed.")).toBeInTheDocument();
    expect(screen.getByText("1 student owed nothing.")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Students not billed" });
    expect(within(list).getByText(/Bilal Ahmed/)).toHaveTextContent("Bilal Ahmed (A-17)");
    expect(within(list).getByText("This one is refused.")).toBeInTheDocument();
  });

  it("counts a student refused for two sessions once, and lists both sessions", async () => {
    const errors = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const refused = ["2025-26", "2026-27"].map((session) => ({
      student_id: "s1",
      student_name: "Bilal Ahmed",
      admission_number: "A-17",
      session_id: session,
      session_name: session,
      reason: "This one is refused.",
    }));
    fetchJob.mockResolvedValue(job({ result: { billed: 1, nothing_owed: 0, refused } }));
    const { user, dialog } = await openDialog();

    await user.click(await within(dialog).findByRole("button", { name: "Bill 2 students" }));

    expect(await screen.findByText("1 student could not be billed:")).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Students not billed" });
    expect(within(list).getByText("2025-26")).toBeInTheDocument();
    expect(within(list).getByText("2026-27")).toBeInTheDocument();
    const messages = errors.mock.calls.map(([message]) => String(message));
    expect(messages.filter((message) => message.includes("same key"))).toEqual([]);
    errors.mockRestore();
  });

  it("shows a failed job's reason", async () => {
    fetchJob.mockResolvedValue(job({ status: "failed", result: null, error: "Billing stopped." }));
    const { user, dialog } = await openDialog();

    await user.click(await within(dialog).findByRole("button", { name: "Bill 2 students" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Billing stopped.");
  });
});

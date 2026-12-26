import { act, screen, waitFor, within } from "@testing-library/react";

import { button } from "@/features/certificates/templates/__tests__/certificates-test-support";
import type { Services } from "@/services";
import {
  bulkJob,
  JOB_ID,
  STAFF_ID,
  STUDENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";
import { pick } from "@/test-fixtures/list-screen";

import {
  chooseTemplate,
  failure,
  openBulk,
  runForClass,
  stubBulkPrepare,
  submitForClass,
  type User,
} from "./bulk-prepare-test-support";
import {
  bulkGenerateDocuments,
  fetchDocumentPage,
  fetchJob,
  fetchStaffById,
  fetchStudentById,
} from "./documents-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);

const OTHER_JOB_ID = "10a2b3c4-0000-4000-8000-000000000002";

async function closeDialog(user: User) {
  const [close] = within(screen.getByRole("dialog")).getAllByRole("button", { name: "Close" });
  if (close) await user.click(close);
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
}

beforeEach(() => {
  stubBulkPrepare();
});

function leftOut(ids: string[], message = "Father's name has no value.") {
  const failures = ids.map((id) => ({ subject_id: id, code: "domain_rule_violation", message }));
  return bulkJob({
    result: { total: ids.length + 1, generated: 1, failed: ids.length, failures },
  });
}

it("shows how far it has come and that the dialog can be closed", async () => {
  fetchJob.mockResolvedValue(bulkJob({ status: "running", progress: 40, result: null }));
  await runForClass();

  expect(await screen.findByText("Preparing drafts: 40% done.")).toBeInTheDocument();
  expect(screen.getByText(/You can close this/)).toBeInTheDocument();
});

it("reloads the list once it has ended", async () => {
  fetchJob.mockResolvedValue(bulkJob());
  await runForClass();
  await screen.findByText("2 drafts prepared.");

  await waitFor(() => {
    expect(fetchDocumentPage.mock.calls.length).toBeGreaterThan(1);
  });
});

it("names each student left out, with the reason", async () => {
  fetchJob.mockResolvedValue(leftOut([STUDENT_ID]));
  fetchStudentById.mockResolvedValue({
    id: STUDENT_ID,
    first_name: "Ayesha",
    last_name: "Khan",
  } as Awaited<ReturnType<typeof Services.students.fetchStudentById>>);
  await runForClass();

  const list = within(await screen.findByRole("list", { name: "People left out" }));
  expect(await list.findByText("Ayesha Khan")).toBeInTheDocument();
  expect(list.getByText("Father's name has no value.")).toBeInTheDocument();
  expect(screen.getByText("1 draft prepared.")).toBeInTheDocument();
  expect(screen.getByText("1 person was left out.")).toBeInTheDocument();
});

it("names a person picked one by one without asking for the record", async () => {
  fetchJob.mockResolvedValue(leftOut([STAFF_ID], ""));
  const user = await openBulk("Experience");
  await pick(user, "Prepare for", "Chosen staff");
  await user.click(button("Choose staff member"));
  await user.click(await screen.findByRole("button", { name: /Teacher/ }));
  await user.click(button("Prepare drafts"));

  const list = within(await screen.findByRole("list", { name: "People left out" }));
  expect(list.getByText("Bilal Ahmed")).toBeInTheDocument();
  expect(list.getByText("No reason was given.")).toBeInTheDocument();
  expect(fetchStaffById).not.toHaveBeenCalled();
});

it("says when a name can't be loaded", async () => {
  fetchJob.mockResolvedValue(leftOut([STUDENT_ID]));
  fetchStudentById.mockRejectedValue(failure(403));
  await runForClass();

  expect(await screen.findByText("A student whose name couldn't be loaded")).toBeInTheDocument();
});

it("names a staff member of a department from their record", async () => {
  fetchJob.mockResolvedValue(leftOut([STAFF_ID]));
  fetchStaffById.mockResolvedValue({
    id: STAFF_ID,
    first_name: "Bilal",
    last_name: "Ahmed",
  } as Awaited<ReturnType<typeof Services.staff.fetchStaffById>>);
  const user = await openBulk("Experience");
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "Department" })).toBeEnabled();
  });
  await pick(user, "Department", "Science");
  await user.click(button("Prepare drafts"));

  expect(await screen.findByText("Bilal Ahmed")).toBeInTheDocument();
});

it("shows a long list of people twenty at a time", async () => {
  const ids = Array.from({ length: 21 }, (_, index) => `${STUDENT_ID}-${String(index)}`);
  fetchJob.mockResolvedValue(leftOut(ids));
  fetchStudentById.mockRejectedValue(failure(403));
  const user = await runForClass();
  const list = within(await screen.findByRole("list", { name: "People left out" }));
  expect(list.getAllByRole("listitem")).toHaveLength(20);

  await user.click(button("Show more (1 left)"));

  expect(list.getAllByRole("listitem")).toHaveLength(21);
  expect(screen.queryByRole("button", { name: /Show more/ })).not.toBeInTheDocument();
});

it("shows a fixed message for a failed job, never its own error", async () => {
  fetchJob.mockResolvedValue(
    bulkJob({ status: "failed", result: { total: 9, generated: 4 }, error: "KeyError: 'x'" }),
  );
  await runForClass();

  expect(await screen.findByText(/The drafts couldn't all be prepared/)).toBeInTheDocument();
  expect(screen.getByText("4 drafts were prepared before it stopped.")).toBeInTheDocument();
  expect(screen.queryByText(/KeyError/)).not.toBeInTheDocument();
});

it("counts nothing for a failed job that left no result", async () => {
  fetchJob.mockResolvedValue(bulkJob({ status: "failed", result: null }));
  await runForClass();

  expect(await screen.findByText(/The drafts couldn't all be prepared/)).toBeInTheDocument();
  expect(screen.queryByText(/before it stopped/)).not.toBeInTheDocument();
});

it("offers to check again when the watch was interrupted", async () => {
  fetchJob.mockRejectedValueOnce(failure(503)).mockResolvedValue(bulkJob());
  const user = await runForClass();

  await user.click(await screen.findByRole("button", { name: "Check again" }));

  expect(await screen.findByText("2 drafts prepared.")).toBeInTheDocument();
});

it("is followed after its dialog closes: the list reloads and the result can be read", async () => {
  fetchStudentById.mockRejectedValue(failure(403));
  const job = deferred<BackgroundJobRecord>();
  fetchJob.mockReturnValue(job.promise);
  const user = await runForClass();
  await screen.findByText("Preparing drafts: 0% done.");
  await closeDialog(user);
  expect(screen.getByText("Drafts are being prepared for a group.")).toBeInTheDocument();
  expect(button("Show progress")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Dismiss" })).not.toBeInTheDocument();
  const reads = fetchDocumentPage.mock.calls.length;

  await act(async () => {
    job.resolve(leftOut([STUDENT_ID], "Father's name has no value."));
    await job.promise;
  });

  await user.click(await screen.findByRole("button", { name: "Show result" }));
  expect(fetchDocumentPage.mock.calls.length).toBeGreaterThan(reads);
  const list = within(await screen.findByRole("list", { name: "People left out" }));
  expect(list.getByText("Father's name has no value.")).toBeInTheDocument();
});

it("keeps each group's result until it is dismissed", async () => {
  fetchStudentById.mockRejectedValue(failure(403));
  bulkGenerateDocuments
    .mockResolvedValueOnce({ jobId: JOB_ID })
    .mockResolvedValueOnce({ jobId: OTHER_JOB_ID });
  fetchJob.mockImplementation((id) =>
    Promise.resolve(id === JOB_ID ? leftOut([STUDENT_ID]) : bulkJob({ id })),
  );
  const user = await runForClass();
  await screen.findByText("1 draft prepared.");
  await closeDialog(user);
  await chooseTemplate(user);
  await submitForClass(user);
  await screen.findByText("2 drafts prepared.");
  await closeDialog(user);

  expect(screen.getByText("1 person was left out.")).toBeInTheDocument();
  const [first] = screen.getAllByRole("button", { name: "Dismiss" });
  if (first) await user.click(first);

  expect(screen.queryByText("1 person was left out.")).not.toBeInTheDocument();
  expect(screen.getByText("2 drafts prepared.")).toBeInTheDocument();
});

it.each([
  [
    "failed",
    () => fetchJob.mockResolvedValue(bulkJob({ status: "failed", result: null })),
    /The drafts couldn't all be prepared/,
    "Show result",
  ],
  [
    "can't be followed",
    () => fetchJob.mockRejectedValue(failure(403)),
    /The progress can't be shown/,
    "Show progress",
  ],
  [
    "stopped answering",
    () => fetchJob.mockRejectedValue(failure(503)),
    /This is taking longer than usual/,
    "Show progress",
  ],
])("says above the list that one %s", async (_label, answer, message, action) => {
  answer();
  const user = await runForClass();
  await screen.findByText(message);

  await closeDialog(user);

  expect(screen.getByText(message)).toBeInTheDocument();
  expect(button(action)).toBeInTheDocument();
});

it("points to the list when the progress is refused", async () => {
  fetchJob.mockRejectedValue(failure(403));
  await runForClass();

  expect(await screen.findByText(/The progress can't be shown/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();
});

import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

import {
  button,
  refusal,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { Services } from "@/services";
import {
  bulkJob,
  DOCUMENT_TEMPLATE,
  JOB_ID,
  STAFF_ID,
  STUDENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import {
  certificateTemplateRow,
  OTHER_TEMPLATE_ID,
} from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { mocked, pick } from "@/test-fixtures/list-screen";

import {
  bulkGenerateDocuments,
  fetchActiveTemplates,
  fetchDocumentPage,
  fetchJob,
  fetchStaffById,
  fetchStudentById,
  openDocuments,
  stubDocuments,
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

const CLASS_ID = "c0a2b3c4-0000-4000-8000-000000000001";
const SECTION_ID = "5ea2b3c4-0000-4000-8000-000000000001";
const DEPARTMENT_ID = "dea2b3c4-0000-4000-8000-000000000001";
const STAFF_TEMPLATE = certificateTemplateRow({
  id: OTHER_TEMPLATE_ID,
  name: "Experience",
  subject_type: "staff",
  status: "active",
  merge_fields: [],
});
const fetchClasses = mocked(Services.schoolOrganization.fetchClasses);

type User = ReturnType<typeof userEvent.setup>;

function failure(status: number) {
  return new ApiError({ code: "unknown_code", message: "Refused.", status, url: "/" });
}

async function openBulk(template = "Good character") {
  const user = await openDocuments();
  await user.click(button("Prepare for a group"));
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "Template" })).toBeEnabled();
  });
  await pick(user, "Template", template);
  return user;
}

async function pickClass(user: User) {
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "Class" })).toBeEnabled();
  });
  await pick(user, "Class", "Grade 5");
}

/** Prepares for a whole class and waits for the dialog to leave the form. */
async function runForClass() {
  const user = await openBulk();
  await pick(user, "Prepare for", "A whole class");
  await pickClass(user);
  await user.click(button("Prepare drafts"));
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Prepare drafts" })).not.toBeInTheDocument();
  });
  return user;
}

/** The body of the last request to prepare drafts. */
const sentBody = () => bulkGenerateDocuments.mock.calls.at(-1)?.[0];

beforeEach(() => {
  stubDocuments();
  fetchActiveTemplates.mockResolvedValue([DOCUMENT_TEMPLATE, STAFF_TEMPLATE]);
  bulkGenerateDocuments.mockResolvedValue({ jobId: JOB_ID });
  fetchClasses.mockResolvedValue([{ id: CLASS_ID, name: "Grade 5" }]);
  mocked(Services.schoolOrganization.fetchSections).mockResolvedValue([
    { id: SECTION_ID, name: "Blue", campus_id: "ca000000-0000-4000-8000-000000000001" },
  ]);
  mocked(Services.dashboard.fetchDepartments).mockResolvedValue([
    { id: DEPARTMENT_ID, name: "Science" },
  ]);
  mocked(Services.students.fetchStudentsPage).mockResolvedValue({
    items: [{ id: STUDENT_ID, first_name: "Ayesha", last_name: "Khan", admission_number: "A-1" }],
  } as Awaited<ReturnType<typeof Services.students.fetchStudentsPage>>);
  mocked(Services.staff.fetchStaffPage).mockResolvedValue({
    items: [{ id: STAFF_ID, first_name: "Bilal", last_name: "Ahmed", designation_name: "Teacher" }],
  } as Awaited<ReturnType<typeof Services.staff.fetchStaffPage>>);
});

describe("choosing whom to prepare for", () => {
  it("prepares for a section, with the typed values", async () => {
    const user = await openBulk();
    await pickClass(user);
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Section" })).toBeEnabled();
    });
    await pick(user, "Section", "Blue");
    await user.type(screen.getByLabelText(/^Conduct/), "Good");
    await user.click(button("Prepare drafts"));

    expect(await screen.findByText("2 drafts prepared.")).toBeInTheDocument();
    expect(sentBody()).toEqual({
      document_template_id: DOCUMENT_TEMPLATE.id,
      section_id: SECTION_ID,
      purpose: "",
      manual: { "manual.conduct": "Good", "manual.remarks": "" },
    });
  });

  it("prepares for a whole class", async () => {
    await runForClass();

    expect(sentBody()).toEqual(expect.objectContaining({ class_id: CLASS_ID }));
    expect(sentBody()).not.toHaveProperty("section_id");
  });

  it("prepares for the students picked, leaving out one taken back", async () => {
    const user = await openBulk();
    await pick(user, "Prepare for", "Chosen students");
    const choose = async () => {
      await user.click(button("Choose a student"));
      await user.click(await screen.findByRole("button", { name: /A-1/ }));
    };
    await choose();
    await user.click(await screen.findByRole("button", { name: "Remove Ayesha Khan" }));
    await user.click(button("Prepare drafts"));
    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(bulkGenerateDocuments).not.toHaveBeenCalled();

    await choose();
    await user.click(button("Prepare drafts"));

    await waitFor(() => {
      expect(sentBody()).toEqual(expect.objectContaining({ student_ids: [STUDENT_ID] }));
    });
  });

  it("prepares for a department when the template is about staff", async () => {
    const user = await openBulk("Experience");
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Department" })).toBeEnabled();
    });
    await pick(user, "Department", "Science");
    await user.click(button("Prepare drafts"));

    await waitFor(() => {
      expect(sentBody()).toEqual(expect.objectContaining({ department_id: DEPARTMENT_ID }));
    });
  });

  it("prepares for the staff picked", async () => {
    const user = await openBulk("Experience");
    await pick(user, "Prepare for", "Chosen staff");
    await user.click(button("Choose staff member"));
    await user.click(await screen.findByRole("button", { name: /Teacher/ }));
    await user.click(button("Prepare drafts"));

    await waitFor(() => {
      expect(sentBody()).toEqual(expect.objectContaining({ staff_ids: [STAFF_ID] }));
    });
  });

  it("doesn't offer a template about nobody", async () => {
    fetchActiveTemplates.mockResolvedValue([
      certificateTemplateRow({ subject_type: "other", status: "active" }),
    ]);
    const user = await openDocuments();
    await user.click(button("Prepare for a group"));

    expect(await screen.findByText(/No active template can be used here/)).toBeInTheDocument();
  });

  it("says when the classes can't be read", async () => {
    fetchClasses.mockRejectedValue(new Error("offline"));
    await openBulk();

    expect(await screen.findByText(/This list couldn't be loaded/)).toBeInTheDocument();
  });

  it("shows a refusal on the group it names", async () => {
    bulkGenerateDocuments.mockRejectedValue(refusal("class_id", "This class is closed."));
    const user = await openBulk();
    await pick(user, "Prepare for", "A whole class");
    await pickClass(user);

    await user.click(button("Prepare drafts"));

    expect(await screen.findByText("This class is closed.")).toBeInTheDocument();
  });

  it("explains a group with nobody the viewer can reach", async () => {
    bulkGenerateDocuments.mockRejectedValue(failure(404));
    const user = await openBulk();
    await pick(user, "Prepare for", "A whole class");
    await pickClass(user);

    await user.click(button("Prepare drafts"));

    expect(
      await screen.findByText("There is nobody here you can prepare a document for."),
    ).toBeInTheDocument();
  });

  it("sends the same idempotency key when an unanswered request is tried again", async () => {
    bulkGenerateDocuments
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ jobId: JOB_ID });
    const user = await openBulk();
    await pick(user, "Prepare for", "A whole class");
    await pickClass(user);
    await user.click(button("Prepare drafts"));
    await screen.findByText("Something went wrong. Please try again.");

    await user.click(button("Prepare drafts"));

    await waitFor(() => {
      expect(bulkGenerateDocuments).toHaveBeenCalledTimes(2);
    });
    const [first, second] = bulkGenerateDocuments.mock.calls.map((call) => call[1]);
    expect(second).toBe(first);
  });
});

describe("the background job", () => {
  function leftOut(ids: string[], message = "Father's name has no value.") {
    const failures = ids.map((id) => ({ subject_id: id, code: "validation_error", message }));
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

  it("points to the list when the progress is refused", async () => {
    fetchJob.mockRejectedValue(failure(403));
    await runForClass();

    expect(await screen.findByText(/The progress can't be shown/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();
  });
});

import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

import { button } from "@/features/certificates/templates/__tests__/certificates-test-support";
import { Services } from "@/services";
import {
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
  openDocuments,
  stubDocuments,
} from "./documents-test-support";

/** Shared setup for the group preparation tests; each file keeps its own `jest.mock` calls. */

export const CLASS_ID = "c0a2b3c4-0000-4000-8000-000000000001";
export const SECTION_ID = "5ea2b3c4-0000-4000-8000-000000000001";
export const DEPARTMENT_ID = "dea2b3c4-0000-4000-8000-000000000001";
const STAFF_TEMPLATE = certificateTemplateRow({
  id: OTHER_TEMPLATE_ID,
  name: "Experience",
  subject_type: "staff",
  status: "active",
  merge_fields: [],
});
export const fetchClasses = mocked(Services.schoolOrganization.fetchClasses);

export type User = ReturnType<typeof userEvent.setup>;

export function failure(status: number) {
  return new ApiError({ code: "unknown_code", message: "Refused.", status, url: "/" });
}

export async function chooseTemplate(user: User, template = "Good character") {
  await user.click(button("Prepare for a group"));
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "Template" })).toBeEnabled();
  });
  await pick(user, "Template", template);
}

export async function openBulk(template?: string) {
  const user = await openDocuments();
  await chooseTemplate(user, template);
  return user;
}

/** Fills in what the student template leaves to the office. */
export async function typeValues(user: User) {
  await user.type(screen.getByLabelText(/^Conduct/), "Good");
  await user.type(screen.getByLabelText(/^Purpose/), "Visa");
}

export async function pickClass(user: User) {
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "Class" })).toBeEnabled();
  });
  await pick(user, "Class", "Grade 5");
}

/** Sends the open form for a whole class and waits for the job's dialog to take its place. */
export async function submitForClass(user: User) {
  await pick(user, "Prepare for", "A whole class");
  await pickClass(user);
  await typeValues(user);
  await user.click(button("Prepare drafts"));
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Prepare drafts" })).not.toBeInTheDocument();
  });
}

export async function runForClass() {
  const user = await openBulk();
  await submitForClass(user);
  return user;
}

/** The `beforeEach` of the group preparation tests: the templates and every group to choose. */
export function stubBulkPrepare() {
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
}

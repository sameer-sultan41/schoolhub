import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { JobAccepted } from "@/services/modules/jobs/jobs-service";
import { fetchSignedDownloadUrl } from "@/services/shared/signed-download";
import { RELATION_PAGE_SIZE } from "./students-constant";
import { toStudentBody, toStudentsQueryParams } from "./students-helper";
import type {
  AddEmergencyContactInput,
  ChangeStudentSectionInput,
  CreateStudentInput,
  DocumentVerificationDecision,
  EmergencyContactRecord,
  EnrollStudentInput,
  IdCardGenerateBody,
  PortalInviteResult,
  StudentDocumentRecord,
  StudentEnrollmentRecord,
  StudentHistoryEvent,
  StudentImportOptions,
  StudentRecord,
  StudentsPageQuery,
  UpdateStudentInput,
  UploadDocumentInput,
  WithdrawStudentInput,
} from "./students-type";

/**
 * The students domain's API calls. Every consumer reaches these through
 * `Services.students.*` (see `@/services`) — never by importing this file directly and
 * never by importing `@schoolhub/api-client` directly.
 */

export type {
  AddEmergencyContactInput,
  ChangeStudentSectionInput,
  CreateStudentInput,
  DocumentVerificationDecision,
  EmergencyContactRecord,
  EnrollStudentInput,
  IdCardGenerateBody,
  IdCardJobResult,
  PortalInviteResult,
  PortalStatus,
  StudentDocumentRecord,
  StudentEnrollmentRecord,
  StudentHistoryEvent,
  StudentRecord,
  StudentsPageQuery,
  UpdateStudentInput,
  UploadDocumentInput,
  WithdrawStudentInput,
} from "./students-type";

export async function fetchStudentsPage(query: StudentsPageQuery): Promise<Page<StudentRecord>> {
  return fetchPage<StudentRecord>(apiClient, endpoints.students.list, {
    query: toStudentsQueryParams(query),
  });
}

export async function fetchStudentById(id: string): Promise<StudentRecord> {
  const { data } = await apiClient.get<StudentRecord>(endpoints.students.detail(id));
  return data;
}

export async function createStudent(input: CreateStudentInput): Promise<StudentRecord> {
  const { data } = await apiClient.post<StudentRecord>(
    endpoints.students.list,
    toStudentBody(input),
  );
  return data;
}

export async function updateStudent(id: string, input: UpdateStudentInput): Promise<StudentRecord> {
  const { data } = await apiClient.patch<StudentRecord>(
    endpoints.students.detail(id),
    toStudentBody(input),
  );
  return data;
}

/** `DELETE /students/{id}`: a soft delete. A 409 names what the student still owes. */
export async function deleteStudent(id: string): Promise<void> {
  await apiClient.delete(endpoints.students.detail(id));
}

/** `idempotencyKey`: the caller generates one per student and waiver choice, and resends it on
 * retry. */
export async function withdrawStudent(
  id: string,
  input: WithdrawStudentInput,
  idempotencyKey: string,
): Promise<StudentRecord> {
  const { data } = await apiClient.post<StudentRecord>(
    endpoints.students.withdraw(id),
    {
      reason: input.reason,
      effective_date: input.effectiveDate,
      waive_clearance: input.waiveClearance,
    },
    { idempotencyKey },
  );
  return data;
}

/** `idempotencyKey`: the caller generates one per dialog-open and resends it on retry,
 * same convention as `withdrawStudent` above. Returns the enrollment record, not the
 * student — `enroll`'s real response is `StudentEnrollmentSerializer` data. */
export async function enrollStudent(
  studentId: string,
  input: EnrollStudentInput,
  idempotencyKey: string,
): Promise<StudentEnrollmentRecord> {
  const { data } = await apiClient.post<StudentEnrollmentRecord>(
    endpoints.students.enroll(studentId),
    {
      academic_session_id: input.academicSessionId,
      class_id: input.classId,
      section_id: input.sectionId,
      enrollment_date: input.enrollmentDate,
      ...(input.rollNumber ? { roll_number: input.rollNumber } : {}),
      ...(input.capacityOverrideReason
        ? { capacity_override_reason: input.capacityOverrideReason }
        : {}),
    },
    { idempotencyKey },
  );
  return data;
}

/** No `class_id` in the body — `ChangeSectionRequestSerializer` has none; the class is
 * implied by the chosen section. */
export async function changeStudentSection(
  studentId: string,
  input: ChangeStudentSectionInput,
  idempotencyKey: string,
): Promise<StudentEnrollmentRecord> {
  const { data } = await apiClient.post<StudentEnrollmentRecord>(
    endpoints.students.changeSection(studentId),
    {
      section_id: input.sectionId,
      ...(input.rollNumber ? { roll_number: input.rollNumber } : {}),
      ...(input.capacityOverrideReason
        ? { capacity_override_reason: input.capacityOverrideReason }
        : {}),
    },
    { idempotencyKey },
  );
  return data;
}

export async function fetchStudentHistory(studentId: string): Promise<StudentHistoryEvent[]> {
  const { data } = await apiClient.get<StudentHistoryEvent[]>(
    endpoints.students.history(studentId),
  );
  return data;
}

export async function fetchEmergencyContacts(studentId: string): Promise<EmergencyContactRecord[]> {
  const { items } = await fetchPage<EmergencyContactRecord>(
    apiClient,
    endpoints.students.emergencyContacts(studentId),
    { query: { ordering: "priority", page_size: RELATION_PAGE_SIZE } },
  );
  return items;
}

export async function addEmergencyContact(
  studentId: string,
  input: AddEmergencyContactInput,
): Promise<EmergencyContactRecord> {
  const { data } = await apiClient.post<EmergencyContactRecord>(
    endpoints.students.emergencyContacts(studentId),
    {
      name: input.name,
      relationship: input.relationship,
      phone: input.phone,
      ...(input.altPhone ? { alt_phone: input.altPhone } : {}),
      priority: input.priority,
      ...(input.notes ? { notes: input.notes } : {}),
    },
  );
  return data;
}

export async function fetchDocuments(studentId: string): Promise<StudentDocumentRecord[]> {
  const { items } = await fetchPage<StudentDocumentRecord>(
    apiClient,
    endpoints.students.documents(studentId),
    { query: { page_size: RELATION_PAGE_SIZE } },
  );
  return items;
}

export async function uploadDocumentRecord(
  studentId: string,
  input: UploadDocumentInput,
): Promise<StudentDocumentRecord> {
  const { data } = await apiClient.post<StudentDocumentRecord>(
    endpoints.students.documents(studentId),
    {
      file_id: input.fileId,
      document_type: input.documentType,
      title: input.title,
      ...(input.notes ? { notes: input.notes } : {}),
      ...(input.expiresAt ? { expires_at: input.expiresAt } : {}),
    },
  );
  return data;
}

export async function deleteDocument(documentId: string): Promise<void> {
  await apiClient.delete(endpoints.studentDocuments.detail(documentId));
}

export async function verifyDocument(
  documentId: string,
  decision: DocumentVerificationDecision,
): Promise<StudentDocumentRecord> {
  const { data } = await apiClient.post<StudentDocumentRecord>(
    endpoints.studentDocuments.verify(documentId),
    { decision },
  );
  return data;
}

/** The document's own `students.document.view`-gated action. */
export async function getDocumentDownloadUrl(documentId: string): Promise<string> {
  const { data } = await apiClient.post<{ download_url: string }>(
    endpoints.studentDocuments.download(documentId),
  );
  return data.download_url;
}

/** `POST /student-imports` (multipart) -> `202` + job, whose result is an `ImportJobResult`.
 * `check` changes nothing. A file that can't be read at all is an `ApiError` from this call;
 * bad rows are in the result, and the good ones are saved without them. */
export async function triggerStudentImport(
  file: File,
  { mode, dateFormat, academicSessionId }: StudentImportOptions,
): Promise<{ jobId: string }> {
  const body = new FormData();
  body.append("file", file);
  body.append("mode", mode);
  body.append("date_format", dateFormat);
  body.append("academic_session_id", academicSessionId);
  const { data } = await apiClient.post<JobAccepted>(endpoints.students.imports, body);
  return { jobId: data.job_id };
}

/** `GET /student-imports/template`: the .xlsx to fill in. */
export async function downloadStudentImportTemplate(): Promise<Blob> {
  return apiClient.downloadBlob(endpoints.students.importTemplate);
}

/** `POST /student-exports` -> `202` + job. Pass its id to `fetchExportUrl` once done. */
export async function triggerStudentExport(): Promise<{ jobId: string }> {
  const { data } = await apiClient.post<JobAccepted>(endpoints.students.exports);
  return { jobId: data.job_id };
}

/** The link to a finished roster export, for whoever ran it. */
export async function fetchExportUrl(jobId: string): Promise<string> {
  return fetchSignedDownloadUrl(endpoints.students.exportDownload(jobId));
}

/** `POST /id-cards:generate` -> `202` + job. One merged PDF for `studentIds`; the job's
 * `result` on success is `IdCardJobResult`. */
export async function generateIdCards(studentIds: string[]): Promise<{ jobId: string }> {
  const body: IdCardGenerateBody = { student_ids: studentIds };
  const { data } = await apiClient.post<JobAccepted>(endpoints.idCards.generate, body);
  return { jobId: data.job_id };
}

/** The link to a finished ID-card batch, for whoever generated it. */
export async function fetchIdCardsUrl(jobId: string): Promise<string> {
  return fetchSignedDownloadUrl(endpoints.idCards.batchDownload(jobId));
}

/**
 * `POST /students/{id}:invite` (ADR-0033). A student has no email column, so the address
 * is always sent. A resend to an account nobody has activated goes to it (correcting a typo);
 * an account that was once active keeps its own address.
 * `idempotencyKey`: one per intent, reused on a retry of the same attempt.
 */
export async function inviteStudent(
  id: string,
  email: string,
  idempotencyKey: string,
): Promise<PortalInviteResult> {
  const { data } = await apiClient.post<PortalInviteResult>(
    endpoints.students.invite(id),
    { email },
    { idempotencyKey },
  );
  return data;
}

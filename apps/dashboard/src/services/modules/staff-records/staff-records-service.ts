import { fetchPage } from "@schoolhub/api-client";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { STAFF_RECORDS_PAGE_SIZE } from "./staff-records-constant";
import type {
  StaffDocumentInput,
  StaffDocumentRecord,
  StaffQualificationInput,
  StaffQualificationRecord,
  StaffRecordDecision,
} from "./staff-records-type";

/** A staff member's documents and qualifications, reached through `Services.staffRecords.*`. A
 * colleague's are a 404 unless the caller manages them. */

export async function fetchStaffDocuments(staffId: string): Promise<StaffDocumentRecord[]> {
  const { items } = await fetchPage<StaffDocumentRecord>(
    apiClient,
    endpoints.staffRecords.documents(staffId),
    { query: { page_size: STAFF_RECORDS_PAGE_SIZE, ordering: "-created_at" } },
  );
  return items;
}

export async function addStaffDocument(
  staffId: string,
  input: StaffDocumentInput,
): Promise<StaffDocumentRecord> {
  const { data } = await apiClient.post<StaffDocumentRecord>(
    endpoints.staffRecords.documents(staffId),
    input,
  );
  return data;
}

export async function verifyStaffDocument(
  id: string,
  decision: StaffRecordDecision,
): Promise<StaffDocumentRecord> {
  const { data } = await apiClient.post<StaffDocumentRecord>(
    endpoints.staffRecords.documentVerify(id),
    { decision },
  );
  return data;
}

export async function deleteStaffDocument(id: string): Promise<void> {
  await apiClient.delete(endpoints.staffRecords.document(id));
}

/** A short-lived link to the file. */
export async function getStaffDocumentUrl(id: string): Promise<string> {
  const { data } = await apiClient.post<{ download_url: string }>(
    endpoints.staffRecords.documentDownload(id),
  );
  return data.download_url;
}

export async function fetchStaffQualifications(
  staffId: string,
): Promise<StaffQualificationRecord[]> {
  const { items } = await fetchPage<StaffQualificationRecord>(
    apiClient,
    endpoints.staffRecords.qualifications(staffId),
    { query: { page_size: STAFF_RECORDS_PAGE_SIZE, ordering: "-created_at" } },
  );
  return items;
}

export async function addStaffQualification(
  staffId: string,
  input: StaffQualificationInput,
): Promise<StaffQualificationRecord> {
  const { data } = await apiClient.post<StaffQualificationRecord>(
    endpoints.staffRecords.qualifications(staffId),
    input,
  );
  return data;
}

/** A changed value returns a verified or rejected record to pending (ADR-0069). */
export async function updateStaffQualification(
  id: string,
  changes: Partial<StaffQualificationInput>,
): Promise<StaffQualificationRecord> {
  const { data } = await apiClient.patch<StaffQualificationRecord>(
    endpoints.staffRecords.qualification(id),
    changes,
  );
  return data;
}

/** Refused with a 409 when the record changed since `seen` was read (ADR-0051). */
export async function verifyStaffQualification(
  seen: Pick<StaffQualificationRecord, "id" | "updated_at">,
  decision: StaffRecordDecision,
): Promise<StaffQualificationRecord> {
  const { data } = await apiClient.post<StaffQualificationRecord>(
    endpoints.staffRecords.qualificationVerify(seen.id),
    { decision, updated_at: seen.updated_at },
  );
  return data;
}

/** A short-lived link to the certificate. */
export async function getStaffQualificationUrl(id: string): Promise<string> {
  const { data } = await apiClient.post<{ download_url: string }>(
    endpoints.staffRecords.qualificationDownload(id),
  );
  return data.download_url;
}

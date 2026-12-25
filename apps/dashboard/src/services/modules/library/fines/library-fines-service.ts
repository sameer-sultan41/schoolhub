import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLibraryQueryParams } from "@/services/shared/library";
import { LIBRARY_FINES_QUERY_FIELDS } from "./library-fines-constant";
import type {
  AssessFineInput,
  LibraryFineRecord,
  LibraryFinesQuery,
  StaffLibraryFineRecord,
} from "./library-fines-type";

/** The library fine API calls (`/library-fines`), reached through `Services.libraryFines.*`. */

/** One page of the fines a family or a staff member may see, page-numbered. */
export async function fetchLibraryFinePage(
  query: LibraryFinesQuery,
): Promise<Page<LibraryFineRecord>> {
  return fetchPage<LibraryFineRecord>(apiClient, endpoints.library.fines.list, {
    query: toLibraryQueryParams(query, LIBRARY_FINES_QUERY_FIELDS),
  });
}

/** The same page for the staff directory, where the API answers with the staff fields. */
export async function fetchStaffFinePage(
  query: LibraryFinesQuery,
): Promise<Page<StaffLibraryFineRecord>> {
  return fetchPage<StaffLibraryFineRecord>(apiClient, endpoints.library.fines.list, {
    query: toLibraryQueryParams(query, LIBRARY_FINES_QUERY_FIELDS),
  });
}

export async function assessFine(input: AssessFineInput): Promise<StaffLibraryFineRecord> {
  const { data } = await apiClient.post<StaffLibraryFineRecord>(
    endpoints.library.fines.list,
    input,
  );
  return data;
}

export async function updateFineAmount(
  id: string,
  amount: string,
): Promise<StaffLibraryFineRecord> {
  const { data } = await apiClient.patch<StaffLibraryFineRecord>(
    endpoints.library.fines.detail(id),
    { amount },
  );
  return data;
}

export async function waiveFine(id: string, reason: string): Promise<StaffLibraryFineRecord> {
  const { data } = await apiClient.post<StaffLibraryFineRecord>(endpoints.library.fines.waive(id), {
    reason,
  });
  return data;
}

/** Sends the fine to Fees & Finance. The caller generates `idempotencyKey` and resends the same
 * one only to retry the same post. */
export async function postFine(
  id: string,
  idempotencyKey: string,
): Promise<StaffLibraryFineRecord> {
  const { data } = await apiClient.post<StaffLibraryFineRecord>(
    endpoints.library.fines.post(id),
    undefined,
    { idempotencyKey },
  );
  return data;
}

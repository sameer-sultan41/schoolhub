import { fetchPage } from "@schoolhub/api-client";
import type { Page } from "@schoolhub/types";
import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toLibraryQueryParams } from "@/services/shared/library";
import { MEMBER_QUERY_FIELDS } from "./members-constant";
import type {
  LibraryMemberInput,
  LibraryMemberQuery,
  LibraryMemberRecord,
  LibraryMemberUpdateInput,
} from "./members-type";

/** The library member API calls (`/library-members`), reached through `Services.libraryMembers.*`.
 * A membership is never deleted; it is suspended or closed. */

export async function fetchMemberPage(
  query: LibraryMemberQuery,
): Promise<Page<LibraryMemberRecord>> {
  return fetchPage<LibraryMemberRecord>(apiClient, endpoints.library.members.list, {
    query: toLibraryQueryParams(query, MEMBER_QUERY_FIELDS),
  });
}

/** The member a scanned number names, or `null`. Never pass a blank: the API ignores an empty
 * `member_no` and would answer with the first member of all. */
export async function findMemberByNumber(memberNo: string): Promise<LibraryMemberRecord | null> {
  const { items } = await fetchMemberPage({ memberNo, pageSize: 1 });
  return items[0] ?? null;
}

export async function createMember(input: LibraryMemberInput): Promise<LibraryMemberRecord> {
  const { data } = await apiClient.post<LibraryMemberRecord>(endpoints.library.members.list, input);
  return data;
}

export async function updateMember(
  id: string,
  input: LibraryMemberUpdateInput,
): Promise<LibraryMemberRecord> {
  const { data } = await apiClient.patch<LibraryMemberRecord>(
    endpoints.library.members.detail(id),
    input,
  );
  return data;
}

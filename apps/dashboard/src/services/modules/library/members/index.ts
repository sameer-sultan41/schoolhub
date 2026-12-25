import { createMember, fetchMemberPage, findMemberByNumber, updateMember } from "./members-service";

export const LibraryMembersService = {
  fetchMemberPage,
  findMemberByNumber,
  createMember,
  updateMember,
};
export type {
  LibraryMemberInput,
  LibraryMemberQuery,
  LibraryMemberRecord,
  LibraryMemberStatus,
  LibraryMemberType,
  LibraryMemberUpdateInput,
} from "./members-type";

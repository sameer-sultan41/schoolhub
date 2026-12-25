import { MEMBER_LIMIT_FIELDS, MEMBER_STATUSES, MEMBER_TYPES } from "./members-constant";
import type { MemberFormValues, MemberLimitsFormValues } from "./members.schema";
import type {
  LibraryMemberInput,
  LibraryMemberRecord,
  LibraryMemberStatus,
  LibraryMemberType,
  LibraryMemberUpdateInput,
} from "./members-type";

/** The library members' pure helpers: plain data in, plain data out. */

export function parseMemberStatus(value: string): LibraryMemberStatus | undefined {
  return MEMBER_STATUSES.find((status) => status === value);
}

export function parseMemberType(value: string): LibraryMemberType | undefined {
  return MEMBER_TYPES.find((type) => type === value);
}

export function defaultMemberFormValues(): MemberFormValues {
  return { member_type: "student", student_id: "", user_id: "", max_books: "", max_loan_days: "" };
}

export function recordToLimitsFormValues(record: LibraryMemberRecord): MemberLimitsFormValues {
  return {
    max_books: String(record.max_books ?? ""),
    max_loan_days: String(record.max_loan_days ?? ""),
  };
}

/** A new member's body: only the person its type calls for, and no blank limit, so the API copies
 * the school's own. */
export function buildMemberInput(values: MemberFormValues): LibraryMemberInput {
  return {
    member_type: values.member_type,
    ...(values.member_type === "student"
      ? { student_id: values.student_id }
      : { user_id: values.user_id }),
    ...(values.max_books && { max_books: Number(values.max_books) }),
    ...(values.max_loan_days && { max_loan_days: Number(values.max_loan_days) }),
  };
}

/** An edit's body: only the limits that changed. */
export function buildLimitsUpdate(
  values: MemberLimitsFormValues,
  record: LibraryMemberRecord,
): LibraryMemberUpdateInput {
  const update: LibraryMemberUpdateInput = {};
  for (const field of MEMBER_LIMIT_FIELDS) {
    const limit = Number(values[field]);
    if (limit !== record[field]) update[field] = limit;
  }
  return update;
}

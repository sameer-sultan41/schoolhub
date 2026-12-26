import { z } from "zod";

import {
  createNewLeaveSchema,
  type NewLeaveFormValues,
} from "@/services/modules/leave-requests/leave-requests.schema";
import {
  STAFF_LEAVE_NOTE_MAX_LENGTH,
  STAFF_LEAVE_REASON_MAX_LENGTH,
} from "./staff-leave-requests-constant";

/** The approve and bulk-approve dialogs: an optional comment, `""` for none. */
export function createStaffLeaveNoteSchema(messages: { noteTooLong: string }) {
  return z.object({
    note: z.string().max(STAFF_LEAVE_NOTE_MAX_LENGTH, messages.noteTooLong),
  });
}

/** A rejection and an administrator's decision: the comment says why, so it is required. */
export function createStaffLeaveRequiredNoteSchema(messages: {
  noteTooLong: string;
  noteRequired: string;
}) {
  return z.object({
    note: z
      .string()
      .trim()
      .min(1, messages.noteRequired)
      .max(STAFF_LEAVE_NOTE_MAX_LENGTH, messages.noteTooLong),
  });
}

export type StaffLeaveNoteFormValues = z.infer<ReturnType<typeof createStaffLeaveNoteSchema>>;

/** `:revoke`: why approved leave is taken back, required (the server requires it too). */
export function createStaffLeaveRevokeSchema(messages: {
  noteTooLong: string;
  noteRequired: string;
}) {
  return z.object({
    reason: z
      .string()
      .trim()
      .min(1, messages.noteRequired)
      .max(STAFF_LEAVE_NOTE_MAX_LENGTH, messages.noteTooLong),
  });
}

/** `:reassign`: the new assignee, and a required reason (the server requires it too). */
export function createStaffLeaveReassignSchema(messages: {
  assigneeRequired: string;
  reasonRequired: string;
  reasonTooLong: string;
}) {
  return z.object({
    assignee_user_id: z.string().min(1, messages.assigneeRequired),
    reason: z
      .string()
      .trim()
      .min(1, messages.reasonRequired)
      .max(STAFF_LEAVE_NOTE_MAX_LENGTH, messages.reasonTooLong),
  });
}

export type StaffLeaveReassignFormValues = z.infer<
  ReturnType<typeof createStaffLeaveReassignSchema>
>;

/**
 * A staff member's own request: the same rules as a guardian's (§11), with the staff
 * serializer's longer reason. One schema, so the two forms cannot drift.
 */
export function createStaffLeaveSchema(messages: Parameters<typeof createNewLeaveSchema>[0]) {
  return createNewLeaveSchema(messages, STAFF_LEAVE_REASON_MAX_LENGTH);
}

export type StaffLeaveFormValues = NewLeaveFormValues;

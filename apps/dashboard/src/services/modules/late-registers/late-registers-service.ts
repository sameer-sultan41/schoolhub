import type { Page } from "@schoolhub/types";

import { apiClient } from "@/lib/auth";
import { fetchApprovalPage, postApprovalDecision } from "@/services/approval-queue";
import { endpoints } from "@/services/endpoints";
import { CORRECTION_NOTE_FIELD } from "@/services/modules/attendance-corrections/attendance-corrections-constant";
import { toCorrectionQueryParams } from "@/services/modules/attendance-corrections/attendance-corrections-helper";
import type { CorrectionAction } from "@/services/modules/attendance-corrections/attendance-corrections-type";
import { toBulkMarkBody } from "@/services/modules/student-attendance/student-attendance-helper";
import type {
  LateRegisterDetail,
  LateRegisterPageQuery,
  LateRegisterRecord,
  SendLateRegisterInput,
} from "./late-registers-type";

/** Late registers' API calls (`/late-registers`), reached through `Services.lateRegisters.*`. */

/** Sends a locked day's marks for approval; nothing is saved until someone else approves. A
 * register already waiting, or a student marked meanwhile, is a 409. */
export async function sendLateRegister(
  { reason, ...register }: SendLateRegisterInput,
  idempotencyKey: string,
): Promise<LateRegisterRecord> {
  const { data } = await apiClient.post<LateRegisterRecord>(
    endpoints.lateRegisters.list,
    { ...toBulkMarkBody(register), reason },
    { idempotencyKey },
  );
  return data;
}

/** One cursor page: the caller's own, and those they may approve. */
export async function fetchLateRegisterPage(
  query: LateRegisterPageQuery,
): Promise<Page<LateRegisterRecord>> {
  return fetchApprovalPage<LateRegisterRecord>(
    endpoints.lateRegisters.list,
    toCorrectionQueryParams(query),
  );
}

/** One late register with every student's mark. */
export async function fetchLateRegister(id: string): Promise<LateRegisterDetail> {
  const { data } = await apiClient.get<LateRegisterDetail>(endpoints.lateRegisters.detail(id));
  return data;
}

/** `:approve` saves the marks, `:reject` saves nothing; each takes an optional note. */
export async function decideLateRegister(
  id: string,
  action: CorrectionAction,
  reviewNote?: string,
): Promise<LateRegisterRecord> {
  const { data } = await postApprovalDecision<LateRegisterRecord>(
    endpoints.lateRegisters.action(id, action),
    CORRECTION_NOTE_FIELD,
    reviewNote,
  );
  return data;
}

/** The sender takes a waiting register back. One already decided is a 409. */
export async function cancelLateRegister(id: string): Promise<LateRegisterRecord> {
  const { data } = await apiClient.post<LateRegisterRecord>(
    endpoints.lateRegisters.action(id, "cancel"),
  );
  return data;
}

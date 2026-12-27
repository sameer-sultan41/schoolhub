import { ApiError } from "@schoolhub/api-client";

import { HTTP_STATUS_CONFLICT } from "@/lib/constants";
import { REPORT_ACCESS_CHANGED_CODE } from "./deliveries-constant";
import type { ReportFileState } from "./deliveries-type";

/** What a refused download says about the file, or `null` when it failed for another reason. */
export function refusedFileState(error: unknown): ReportFileState | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === REPORT_ACCESS_CHANGED_CODE) return "access_changed";
  if (error.isNotFound) return "expired";
  return error.status === HTTP_STATUS_CONFLICT ? "none" : null;
}

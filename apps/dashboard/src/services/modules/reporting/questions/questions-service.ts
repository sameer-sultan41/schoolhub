import type { ApiSchemas } from "@schoolhub/api-client";

import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import type { ReportAnswer } from "./questions-type";

/** Plain-language questions (`/reports:query`), called as `Services.reportQuestions.*`. */

/** Asks for a report; a 403 `module_disabled` when the school has the feature off. */
export async function askReport(question: string): Promise<ReportAnswer> {
  const { data, meta } = await apiClient.post<ApiSchemas["ReportAnswer"]>(
    endpoints.reporting.query,
    { question } satisfies ApiSchemas["ReportQuestion"],
  );
  return {
    resolved: data.resolved,
    result: data.result,
    suggestions: data.suggestions,
    isAnswered: typeof meta?.ai_request_id === "string",
    budgetWarning: meta?.budget_warning === true,
  };
}

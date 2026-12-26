import { ApiError, type ApiSchemas } from "@schoolhub/api-client";

/**
 * What a school year still has unfinished, asked before a session closes and before a promotion
 * batch executes. Both steps then need `acknowledge_unfinished`, or the API answers 422.
 */
export type YearEndReadiness = ApiSchemas["YearEndReadiness"];
export type UnfinishedWork = ApiSchemas["UnfinishedWork"];
export type AcknowledgeUnfinishedRequest = ApiSchemas["AcknowledgeUnfinished"];

const ACKNOWLEDGE_FIELD = "acknowledge_unfinished" satisfies keyof AcknowledgeUnfinishedRequest;

/** True for the 422 that asks for the acknowledgement: something is unfinished after all. */
export function isUnacknowledgedRefusal(error: unknown): boolean {
  return (
    error instanceof ApiError && error.details.some((detail) => detail.field === ACKNOWLEDGE_FIELD)
  );
}

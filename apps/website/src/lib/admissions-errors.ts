import { ApiError } from "@schoolhub/api-client";

/** What a failed admissions call means for the form: inputs to flag, and whether a retry may reuse its key. */
export interface FailureView {
  /** Field name → the API's message, for the inputs the API named. */
  fields: Record<string, string>;
  /**
   * True when the API answered with a final refusal (a 4xx): the request will not be stored under
   * its key, so an edited retry needs a fresh one. A network failure or a 5xx may have been stored,
   * so its retry must replay under the same key.
   */
  answered: boolean;
}

const FIRST_SERVER_ERROR = 500;

export function describeFailure(error: unknown): FailureView {
  if (!(error instanceof ApiError)) return { fields: {}, answered: false };
  return {
    fields: error.fieldErrors(),
    answered: error.status > 0 && error.status < FIRST_SERVER_ERROR,
  };
}

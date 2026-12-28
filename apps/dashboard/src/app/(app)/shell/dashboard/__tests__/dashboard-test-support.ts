import { ApiError } from "@schoolhub/api-client";
import en from "../../../../../../messages/en.json";

/** What the client throws for a 500, and the sentence the page shows for it. */
export function serverError(): ApiError {
  return new ApiError({
    code: "server_error",
    message: "Internal server error.",
    status: 500,
    url: "https://api.test.invalid/api/v1/any",
  });
}

export const SERVER_ERROR_TEXT = en.errors.server_error;

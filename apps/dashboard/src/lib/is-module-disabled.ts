import { ApiError } from "@schoolhub/api-client";

import { MODULE_DISABLED_CODE } from "@/lib/constants";

/** Whether a request was refused because the school has the feature off (a 403
 * `module_disabled`): the AI panels hide rather than show it as an error. */
export function isModuleDisabled(error: unknown): boolean {
  return error instanceof ApiError && error.code === MODULE_DISABLED_CODE;
}

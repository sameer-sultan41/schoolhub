import { ApiError } from "@schoolhub/api-client";

import { MODULE_DISABLED_CODE } from "@/lib/constants";

/** Whether a request was refused because the school has the module or feature off (a 403
 * `module_disabled`): what depends on it is hidden rather than shown as an error. */
export function isModuleDisabled(error: unknown): boolean {
  return error instanceof ApiError && error.code === MODULE_DISABLED_CODE;
}

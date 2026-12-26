import { apiClient } from "@/lib/auth";
import { endpoints } from "@/services/endpoints";
import { toExpenseCategories } from "./transport-settings-helper";
import type {
  TransportExpenseCategories,
  TransportExpenseCategory,
  TransportFeeHead,
  TransportSettings,
  TransportSettingsUpdate,
} from "./transport-settings-type";

/** The school's transport settings (`/transport-settings`), reached through
 * `Services.transportSettings.*`. */

export async function fetchTransportSettings(): Promise<TransportSettings> {
  const { data } = await apiClient.get<TransportSettings>(endpoints.transportSettings.detail);
  return data;
}

/** Changing `require_approval` also needs `school.settings.update` (403 without it). */
export async function updateTransportSettings(
  input: TransportSettingsUpdate,
): Promise<TransportSettings> {
  const { data } = await apiClient.patch<TransportSettings>(
    endpoints.transportSettings.detail,
    input,
  );
  return data;
}

/** The active fee heads in the transport category, unpaginated. */
export async function fetchTransportFeeHeads(): Promise<TransportFeeHead[]> {
  const { data } = await apiClient.get<TransportFeeHead[]>(endpoints.transportSettings.feeHeads);
  return data;
}

/** The active expense categories, unpaginated, and whether finance is on. */
export async function fetchSettingsExpenseCategories(): Promise<TransportExpenseCategories> {
  return toExpenseCategories(
    await apiClient.get<TransportExpenseCategory[]>(endpoints.transportSettings.expenseCategories),
  );
}

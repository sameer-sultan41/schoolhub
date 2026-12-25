import {
  fetchSettingsExpenseCategories,
  fetchTransportFeeHeads,
  fetchTransportSettings,
  updateTransportSettings,
} from "./transport-settings-service";

export const TransportSettingsService = {
  fetchTransportSettings,
  updateTransportSettings,
  fetchTransportFeeHeads,
  fetchSettingsExpenseCategories,
};
export type {
  TransportExpenseCategory,
  TransportFeeHead,
  TransportPartMonth,
  TransportSettings,
  TransportSettingsUpdate,
} from "./transport-settings-type";

import {
  fetchTransportFeeHeads,
  fetchTransportSettings,
  updateTransportSettings,
} from "./transport-settings-service";

export const TransportSettingsService = {
  fetchTransportSettings,
  updateTransportSettings,
  fetchTransportFeeHeads,
};
export type {
  TransportFeeHead,
  TransportPartMonth,
  TransportSettings,
  TransportSettingsUpdate,
} from "./transport-settings-type";

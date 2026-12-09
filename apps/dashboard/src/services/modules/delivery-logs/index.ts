import { fetchDeliveryLog, fetchDeliverySummary, listDeliveryLogs } from "./delivery-logs-service";

export const DeliveryLogsService = {
  listDeliveryLogs,
  fetchDeliveryLog,
  fetchDeliverySummary,
};

export type {
  DeliveryChannel,
  DeliveryGroupBy,
  DeliveryLogRecord,
  DeliveryLogRow,
  DeliveryLogsFilters,
  DeliveryLogsQuery,
  DeliveryStatus,
  DeliverySummaryRow,
} from "./delivery-logs-type";

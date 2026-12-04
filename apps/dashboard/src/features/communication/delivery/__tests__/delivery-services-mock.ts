import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the delivery log tests share (see `servicesMock`). */
export function deliveryServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    deliveryLogs: ["listDeliveryLogs", "fetchDeliveryLog", "fetchDeliverySummary"],
    notificationTemplates: ["listPlatformTemplates"],
  });
}

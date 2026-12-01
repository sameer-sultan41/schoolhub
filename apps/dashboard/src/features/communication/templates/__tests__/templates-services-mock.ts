import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the template tests share (see `servicesMock`). */
export function templatesServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    notificationTemplates: [
      "listPlatformTemplates",
      "listTemplateOverrides",
      "createTemplateOverride",
      "updateTemplateOverride",
      "deleteTemplateOverride",
      "previewTemplateOverride",
    ],
  });
}

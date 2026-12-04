import {
  createTemplateOverride,
  deleteTemplateOverride,
  listPlatformTemplates,
  listTemplateOverrides,
  previewTemplateOverride,
  updateTemplateOverride,
} from "./notification-templates-service";

export const NotificationTemplatesService = {
  listTemplateOverrides,
  listPlatformTemplates,
  createTemplateOverride,
  updateTemplateOverride,
  deleteTemplateOverride,
  previewTemplateOverride,
};

export type {
  PlatformTemplate,
  SmsSegments,
  TemplateChannel,
  TemplateOverrideInput,
  TemplateOverrideRecord,
  TemplateOverrideUpdate,
  TemplatePreview,
} from "./notification-templates-type";

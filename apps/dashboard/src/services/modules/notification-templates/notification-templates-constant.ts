import type { TemplateChannel } from "./notification-templates-type";

/** The notification templates module's constants. */

export const NOTIFICATION_TEMPLATES_QUERY_MODULE = "notification-templates";
export const TEMPLATE_OVERRIDES_RESOURCE = "overrides";
export const PLATFORM_TEMPLATES_RESOURCE = "defaults";

/** The list's largest page (`MAX_PAGE_SIZE`). */
export const TEMPLATE_OVERRIDES_PAGE_SIZE = 100;
/**
 * A tenant has at most one live `en` override per registered code x channel, and the registry
 * holds about a hundred of those, so five pages of 100 cover every override with room to grow.
 * Past this, `listTemplateOverrides` throws rather than show a partial catalog.
 */
export const TEMPLATE_OVERRIDES_MAX_PAGES = 5;

/** Overrides are edited in English only; locale variants are deferred (G13). */
export const TEMPLATE_LOCALE = "en";

/** The model's limits (`NotificationTemplateOverride.name`, `.subject`). */
export const TEMPLATE_NAME_MAX = 150;
export const TEMPLATE_SUBJECT_MAX = 200;

/** Channels with no subject (`core/notifications/templates.py`'s `SUBJECTLESS_CHANNELS`). */
export const SUBJECTLESS_CHANNELS: readonly TemplateChannel[] = ["sms", "whatsapp"];

/**
 * `{{ variable }}`, as the server matches it (`core/notifications/templates.py`'s
 * `_PLACEHOLDER`): dots allowed, case-insensitive, spaces optional inside the braces.
 */
export const PLACEHOLDER_PATTERN = /\{\{\s*([a-z0-9_.]+)\s*\}\}/gi;

/** SMS part sizes: one part, and each part of a multi-part message (the header takes the rest). */
export const SMS_GSM7_SINGLE = 160;
export const SMS_GSM7_MULTI = 153;
export const SMS_UNICODE_SINGLE = 70;
export const SMS_UNICODE_MULTI = 67;

/** The characters `from`..`to` inclusive. */
function charRange(from: string, to: string): string {
  const start = from.charCodeAt(0);
  return String.fromCharCode(
    ...Array.from({ length: to.charCodeAt(0) - start + 1 }, (_, index) => start + index),
  );
}

/**
 * The GSM 03.38 basic character set, in table order; a body using any character outside it and
 * the extension set is sent as UCS-2. Non-ASCII members are escaped so the table reads exactly.
 */
export const GSM7_BASIC =
  "@\u00a3$\u00a5\u00e8\u00e9\u00f9\u00ec\u00f2\u00c7\n\u00d8\u00f8\r\u00c5\u00e5" +
  "\u0394_\u03a6\u0393\u039b\u03a9\u03a0\u03a8\u03a3\u0398\u039e\u00c6\u00e6\u00df\u00c9" +
  " !\"#\u00a4%&'()*+,-./" +
  charRange("0", "9") +
  ":;<=>?\u00a1" +
  charRange("A", "Z") +
  "\u00c4\u00d6\u00d1\u00dc\u00a7\u00bf" +
  charRange("a", "z") +
  "\u00e4\u00f6\u00f1\u00fc\u00e0";
/** The GSM 03.38 extension characters, each sent as two septets. */
export const GSM7_EXTENSION = "\f^{}\\[~]|\u20ac";

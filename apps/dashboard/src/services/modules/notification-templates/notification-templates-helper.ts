import {
  GSM7_BASIC,
  GSM7_EXTENSION,
  PLACEHOLDER_PATTERN,
  SMS_GSM7_MULTI,
  SMS_GSM7_SINGLE,
  SMS_UNICODE_MULTI,
  SMS_UNICODE_SINGLE,
  SUBJECTLESS_CHANNELS,
} from "./notification-templates-constant";
import type { SmsSegments, TemplateChannel } from "./notification-templates-type";

/** The notification templates module's pure helpers. */

/** Every placeholder name in `text`, in first-use order, each once. */
export function placeholdersIn(text: string): string[] {
  const names = Array.from(text.matchAll(PLACEHOLDER_PATTERN), (match) => match[1] ?? "");
  return Array.from(new Set(names.filter(Boolean)));
}

export function isSubjectless(channel: TemplateChannel): boolean {
  return SUBJECTLESS_CHANNELS.includes(channel);
}

/** The catalog's row key: one platform template, and at most one live `en` override, per pair. */
export function templateKey(code: string, channel: string): string {
  return `${code}:${channel}`;
}

/** How many SMS parts `text` sends as: GSM-7 when every character is in the GSM set. */
export function smsSegments(text: string): SmsSegments {
  let septets = 0;
  for (const char of text) {
    if (GSM7_BASIC.includes(char)) septets += 1;
    else if (GSM7_EXTENSION.includes(char)) septets += 2;
    else {
      // UCS-2 counts UTF-16 code units: an emoji outside the BMP takes two.
      const length = text.length;
      return {
        encoding: "unicode",
        length,
        segments: partsFor(length, SMS_UNICODE_SINGLE, SMS_UNICODE_MULTI),
      };
    }
  }
  return {
    encoding: "gsm7",
    length: septets,
    segments: partsFor(septets, SMS_GSM7_SINGLE, SMS_GSM7_MULTI),
  };
}

function partsFor(length: number, single: number, multi: number): number {
  if (length === 0) return 0;
  return length <= single ? 1 : Math.ceil(length / multi);
}

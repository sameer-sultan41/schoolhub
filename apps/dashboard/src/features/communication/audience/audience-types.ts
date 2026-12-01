import type { CommunicationAudienceType } from "@/services/modules/announcements/announcements-type";

/**
 * The audiences every Communication form offers, declared once (the broadcast wizard aliases
 * it): the six types `audience.py` resolves without a user picker. `custom` has none (D7).
 * `class` and `section` reach the guardians of those students.
 */
export const AUDIENCE_TYPES = [
  "all",
  "staff",
  "students",
  "guardians",
  "class",
  "section",
] as const satisfies readonly CommunicationAudienceType[];

export type AudienceType = (typeof AUDIENCE_TYPES)[number];

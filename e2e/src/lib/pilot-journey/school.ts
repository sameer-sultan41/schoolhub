import { uniqueTag } from "@/data/live-factories";
import { env } from "@/env";
import { today } from "@/lib/live-attendance-register";

/**
 * The pilot journey's school and people. All invented: `.example` addresses can never be real,
 * and the phone numbers are plainly made up, because the user guides show these screens.
 */

/** A live plan decides every `module.*` flag, so a module missing here is off for the school. */
export const PILOT_MODULES = [
  "module.academics",
  "module.attendance",
  "module.examinations",
  "module.fees_finance",
  "module.parent_portal",
  "module.school",
  "module.staff",
  "module.students",
] as const;

export interface PilotPerson {
  firstName: string;
  lastName: string;
  name: string;
  email: string;
}

export interface PilotSchool {
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  plan: { name: string; code: string };
  owner: PilotPerson;
  /** The one date every step uses: the register, the sitting and the working week. */
  today: string;
}

/**
 * A new school per run, so a rerun never meets an earlier one. A capture run has the database to
 * itself and its pictures are for people, so its names carry no tag.
 */
export function pilotSchool(): PilotSchool {
  const tag = env.CAPTURE_GUIDE ? "" : uniqueTag();
  const suffix = tag && `-${tag}`;
  const slug = `greenfield-model${suffix}`;
  const person = (firstName: string, lastName: string): PilotPerson => ({
    firstName,
    lastName,
    name: `${firstName} ${lastName}`,
    email: `${firstName}.${lastName}@${slug}.example`.toLowerCase(),
  });
  return {
    name: `Greenfield Model School${tag && ` ${tag}`}`,
    slug,
    timezone: "Asia/Karachi",
    currency: "PKR",
    plan: { name: `Standard${tag && ` ${tag}`}`, code: `standard${suffix}` },
    owner: person("Nadia", "Rahman"),
    today: today(),
  };
}

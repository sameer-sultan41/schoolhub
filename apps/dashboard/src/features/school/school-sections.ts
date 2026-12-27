import type { ModuleSection } from "@/components/module-sections/module-sections";
import { Paths } from "@/config/paths";
import {
  anyWriteKey,
  CAMPUS_KEYS,
  CLASS_KEYS,
  DEPARTMENT_KEYS,
  DESIGNATION_KEYS,
  HOUSE_KEYS,
  SCHOOL_SETTINGS_UPDATE,
  SECTION_KEYS,
  SESSION_KEYS,
  SUBJECT_KEYS,
} from "./school-permissions";

/**
 * The one list of School sections (permission prefix `school`), in tab order: tabs, the
 * `/school` landing and the sidebar's children all derive from it. These are setup screens,
 * so each is gated on its resource's write keys, not its view key: every staff role holds the
 * `.view` keys, which would put a read-only School module in front of every teacher.
 */
export const SCHOOL_SECTIONS = [
  {
    href: Paths.SCHOOL_PROFILE,
    labelKey: "nav.profile",
    menuTitle: "Profile & settings",
    permission: SCHOOL_SETTINGS_UPDATE,
  },
  {
    href: Paths.SCHOOL_CAMPUSES,
    labelKey: "nav.campuses",
    menuTitle: "Campuses",
    permission: anyWriteKey(CAMPUS_KEYS),
  },
  {
    href: Paths.SCHOOL_SESSIONS,
    labelKey: "nav.sessions",
    menuTitle: "Sessions & terms",
    permission: Object.values(SESSION_KEYS),
  },
  {
    // A class's sections are managed inside its row, so either resource's writer opens it.
    href: Paths.SCHOOL_CLASSES,
    labelKey: "nav.classes",
    menuTitle: "Classes & sections",
    permission: [...anyWriteKey(CLASS_KEYS), ...anyWriteKey(SECTION_KEYS)],
  },
  {
    href: Paths.SCHOOL_SUBJECTS,
    labelKey: "nav.subjects",
    menuTitle: "Subjects",
    permission: anyWriteKey(SUBJECT_KEYS),
  },
  {
    href: Paths.SCHOOL_DEPARTMENTS,
    labelKey: "nav.departments",
    menuTitle: "Departments",
    permission: anyWriteKey(DEPARTMENT_KEYS),
  },
  {
    // The staff module's resource, kept here beside the departments people are placed in.
    href: Paths.SCHOOL_DESIGNATIONS,
    labelKey: "nav.designations",
    menuTitle: "Designations",
    permission: anyWriteKey(DESIGNATION_KEYS),
  },
  {
    href: Paths.SCHOOL_HOUSES,
    labelKey: "nav.houses",
    menuTitle: "Houses",
    permission: anyWriteKey(HOUSE_KEYS),
  },
  {
    href: Paths.SCHOOL_CALENDAR,
    labelKey: "nav.calendar",
    menuTitle: "Calendar",
    permission: SCHOOL_SETTINGS_UPDATE,
  },
] as const satisfies readonly ModuleSection[];

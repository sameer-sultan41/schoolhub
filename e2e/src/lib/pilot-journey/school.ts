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

export interface PilotClass {
  name: string;
  level: string;
  section: string;
}

export interface PilotStudent {
  firstName: string;
  lastName: string;
  name: string;
  schoolClass: PilotClass;
  guardian: PilotPerson;
}

export interface PilotSchool {
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  plan: { name: string; code: string };
  owner: PilotPerson;
  teacher: PilotPerson;
  examOfficer: PilotPerson;
  principal: PilotPerson;
  accountant: PilotPerson;
  /** Ayesha's father, and nobody else's. */
  parent: PilotPerson;
  campus: { name: string; code: string };
  /** One term covers the whole session, which activating it requires. */
  session: { name: string; term: string; start: string; end: string };
  /** `own` is the teacher's class; `other` is the one they may not open. */
  classes: { own: PilotClass; other: PilotClass };
  subject: { name: string; code: string };
  feeHead: { name: string; code: string };
  feeStructure: string;
  monthlyFee: number;
  exam: string;
  students: { child: PilotStudent; classmate: PilotStudent; elsewhere: PilotStudent };
  importFile: { name: string; mimeType: string; buffer: Buffer };
  /** The one date every step uses: the register, the sitting and the working week. */
  today: string;
}

/** A plainly invented number, different per person. */
export function phone(index: number): string {
  return `0300 000000${String(index)}`;
}

const IMPORT_COLUMNS = [
  "first_name",
  "last_name",
  "date_of_birth",
  "gender",
  "campus_code",
  "admission_date",
  "class",
  "section",
  "guardian_relationship",
  "guardian_first_name",
  "guardian_last_name",
  "guardian_phone",
  "guardian_email",
] as const;

/** The session holding `date`: from the 1st of its month, so any run date is inside it. */
function sessionAround(date: string): PilotSchool["session"] {
  const [year = 0, month = 0] = date.split("-").map(Number);
  return {
    name: `${String(year)}-${String(year + 1).slice(-2)}`,
    term: "Term 1",
    start: `${date.slice(0, 7)}-01`,
    // Day 0 of the same month a year on: the last day of the month before it.
    end: new Date(Date.UTC(year + 1, month - 1, 0)).toISOString().slice(0, 10),
  };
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
  const date = today();
  const session = sessionAround(date);
  const campus = { name: "Main Campus", code: "MAIN" };
  const own = { name: "Grade 5", level: "5", section: "A" };
  const other = { name: "Grade 6", level: "6", section: "A" };
  const student = (
    firstName: string,
    lastName: string,
    schoolClass: PilotClass,
    guardian: PilotPerson,
  ): PilotStudent => ({
    firstName,
    lastName,
    name: `${firstName} ${lastName}`,
    schoolClass,
    guardian,
  });
  const parent = person("Kamran", "Ali");
  const students = {
    child: student("Ayesha", "Ali", own, parent),
    classmate: student("Hamza", "Tariq", own, person("Usman", "Tariq")),
    elsewhere: student("Zoya", "Hassan", other, person("Omar", "Hassan")),
  };
  const row = (
    { firstName, lastName, schoolClass, guardian }: PilotStudent,
    index: number,
    born: string,
    gender: string,
  ) =>
    [
      firstName,
      lastName,
      born,
      gender,
      campus.code,
      session.start,
      schoolClass.name,
      schoolClass.section,
      "father",
      guardian.firstName,
      guardian.lastName,
      phone(index),
      guardian.email,
    ].join(",");
  return {
    name: `Greenfield Model School${tag && ` ${tag}`}`,
    slug,
    timezone: "Asia/Karachi",
    currency: "PKR",
    plan: { name: `Standard${tag && ` ${tag}`}`, code: `standard${suffix}` },
    owner: person("Nadia", "Rahman"),
    teacher: person("Sana", "Malik"),
    examOfficer: person("Imran", "Qureshi"),
    principal: person("Farah", "Siddiqui"),
    accountant: person("Bilal", "Ahmed"),
    parent,
    campus,
    session,
    classes: { own, other },
    subject: { name: "Mathematics", code: "MATH" },
    feeHead: { name: "Tuition fee", code: "TUITION" },
    feeStructure: "Monthly fees",
    monthlyFee: 1500,
    exam: "Midterm exam",
    students,
    importFile: {
      name: "students.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        [
          IMPORT_COLUMNS.join(","),
          row(students.child, 1, "2015-02-14", "female"),
          row(students.classmate, 2, "2015-07-09", "male"),
          row(students.elsewhere, 3, "2014-11-21", "female"),
        ].join("\n"),
      ),
    },
    today: date,
  };
}

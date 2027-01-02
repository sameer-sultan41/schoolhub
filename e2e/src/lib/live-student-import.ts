import type { ApiClient } from "@schoolhub/api-client";
import {
  buildLiveCampus,
  buildLiveClass,
  buildLiveSection,
  uniqueTag,
} from "@/data/live-factories";

interface Identified {
  id: string;
}

/** Where an imported row places its student: a run-unique campus, class and section. */
export interface ImportPlacement {
  classId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  campusCode: string;
}

export async function seedImportPlacement(client: ApiClient): Promise<ImportPlacement> {
  const campus = buildLiveCampus();
  const schoolClass = buildLiveClass();
  const section = buildLiveSection();
  const campusId = ((await client.post("/campuses", campus)).data as Identified).id;
  const classId = ((await client.post("/classes", schoolClass)).data as Identified).id;
  const created = await client.post("/sections", {
    ...section,
    class_id: classId,
    campus_id: campusId,
  });
  return {
    classId,
    className: schoolClass.name,
    sectionId: (created.data as Identified).id,
    sectionName: section.name,
    campusCode: campus.code,
  };
}

/** Urdu "Zara", as a school types it. */
const URDU_FIRST_NAME = "\u0632\u0627\u0631\u0627";
/** 31 February: the one row the check refuses. */
const IMPOSSIBLE_DATE = "2015-02-31";
const ADMITTED = "2024-04-01";

export interface ImportFile {
  /** Shared by every student's last name, so a search finds this file's students and no others. */
  familyName: string;
  admissionNumber: string;
  siblings: [string, string];
  urduStudent: string;
  file: { name: string; mimeType: string; buffer: Buffer };
}

type ImportColumn =
  | "admission_number"
  | "first_name"
  | "last_name"
  | "date_of_birth"
  | "gender"
  | "campus_code"
  | "admission_date"
  | "class"
  | "section"
  | "guardian_relationship"
  | "guardian_first_name"
  | "guardian_last_name"
  | "guardian_phone"
  | "guardian_email";

export type ImportRow = Partial<Record<ImportColumn, string>>;

/** The upload holding `rows`, with a column for every value any of them has. */
export function studentsCsv(rows: ImportRow[]): ImportFile["file"] {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row) as ImportColumn[]))];
  const lines = [columns, ...rows.map((row) => columns.map((column) => row[column] ?? ""))];
  return {
    name: "students.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(lines.map((line) => line.join(",")).join("\n")),
  };
}

/**
 * Four rows: two siblings with one mother, a student with an Urdu name and a typed admission
 * number, and one with an impossible birth date. Every name is invented and run-unique.
 */
export function buildImportFile(placement: ImportPlacement): ImportFile {
  const tag = uniqueTag();
  const familyName = `Import ${tag}`;
  const admissionNumber = `IMP-${tag}`.toUpperCase();
  const common = {
    last_name: familyName,
    admission_date: ADMITTED,
    campus_code: placement.campusCode,
    class: placement.className,
    section: placement.sectionName,
    guardian_relationship: "mother",
    guardian_last_name: familyName,
  };
  const mother = { guardian_first_name: "Hina", guardian_phone: "0300 5550101" };
  const otherMother = { guardian_first_name: "Rabia", guardian_phone: "0300 5550102" };
  const rows: ImportRow[] = [
    { ...common, ...mother, first_name: "Amna", date_of_birth: "2014-03-25", gender: "female" },
    { ...common, ...mother, first_name: "Bilal", date_of_birth: "2015-07-09", gender: "male" },
    {
      ...common,
      ...otherMother,
      admission_number: admissionNumber,
      first_name: URDU_FIRST_NAME,
      date_of_birth: "2014-11-02",
      gender: "female",
    },
    {
      ...common,
      ...otherMother,
      first_name: "Danish",
      date_of_birth: IMPOSSIBLE_DATE,
      gender: "male",
    },
  ];
  return {
    familyName,
    admissionNumber,
    siblings: [`Amna ${familyName}`, `Bilal ${familyName}`],
    urduStudent: `${URDU_FIRST_NAME} ${familyName}`,
    file: studentsCsv(rows),
  };
}

export interface ParentsFile {
  /** Shared by every parent's last name. */
  familyName: string;
  /** Two parents were typed with the one address. */
  sharing: [string, string];
  /** A free address to give the second of them. */
  ownEmail: string;
  file: ImportFile["file"];
}

/** Three students with a parent each: one with an email of their own, two sharing one. */
export function buildParentsFile(placement: ImportPlacement): ParentsFile {
  const tag = uniqueTag();
  const familyName = `Parent ${tag}`;
  const address = (name: string) => `${name}.${tag}@example.test`.toLowerCase();
  const rows = [
    { child: "Amna", parent: "Hina", phone: "0300 5550201", email: address("hina") },
    { child: "Bilal", parent: "Rabia", phone: "0300 5550202", email: address("family") },
    { child: "Danish", parent: "Omar", phone: "0300 5550203", email: address("family") },
  ].map(({ child, parent, phone, email }) => ({
    first_name: child,
    last_name: familyName,
    date_of_birth: "2015-07-09",
    gender: "female",
    admission_date: ADMITTED,
    campus_code: placement.campusCode,
    class: placement.className,
    section: placement.sectionName,
    guardian_relationship: "legal_guardian",
    guardian_first_name: parent,
    guardian_last_name: familyName,
    guardian_phone: phone,
    guardian_email: email,
  }));
  return {
    familyName,
    sharing: [`Rabia ${familyName}`, `Omar ${familyName}`],
    ownEmail: address("omar"),
    file: studentsCsv(rows),
  };
}

export interface ImportedStudent extends Identified {
  first_name: string;
  last_name: string;
  admission_number: string;
}

export async function studentsNamed(
  client: ApiClient,
  familyName: string,
): Promise<ImportedStudent[]> {
  const listed = await client.get<ImportedStudent[]>("/students", {
    query: { search: familyName },
  });
  return listed.data;
}

/** Imports `file` without checking it first, and returns the job's id. */
export async function importStudents(
  client: ApiClient,
  file: ImportFile["file"],
  sessionId: string,
): Promise<string> {
  const body = new FormData();
  body.append("file", new File([new Uint8Array(file.buffer)], file.name, { type: file.mimeType }));
  body.append("mode", "save");
  body.append("academic_session_id", sessionId);
  const accepted = await client.post<{ job_id: string }>("/student-imports", body);
  return accepted.data.job_id;
}

/** The ids of a student's guardians. */
export async function guardianIdsOf(client: ApiClient, studentId: string): Promise<string[]> {
  const links = await client.get<{ guardian_id: string }[]>(`/students/${studentId}/guardians`);
  return links.data.map((link) => link.guardian_id);
}

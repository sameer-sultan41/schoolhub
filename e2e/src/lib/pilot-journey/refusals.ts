import { ApiError, type ApiClient } from "@schoolhub/api-client";
import { expect } from "@/fixtures";
import type { PilotSchool, PilotStudent } from "./school";

/** What the journey checks through the API, because no screen offers it. */

/** The refusal `request` must end in. */
export async function refusal(request: Promise<unknown>): Promise<ApiError> {
  const outcome = await request.catch((error: unknown) => error);
  expect(outcome).toBeInstanceOf(ApiError);
  return outcome as ApiError;
}

export function refusedFields(error: ApiError): (string | null | undefined)[] {
  return error.details.map((detail) => detail.field);
}

interface Row {
  id: string;
}
interface StudentRow extends Row {
  first_name: string;
}
interface StudentOwnedRow extends Row {
  student_id: string;
}
/** A fee invoice names its student without the `_id` its siblings use. */
interface InvoiceRow extends Row {
  student: string;
}

/** A student with one row of each kind a parent may read. */
export interface StudentRecords {
  studentId: string;
  attendanceId: string;
  resultId: string;
  invoiceId: string;
}

export async function studentIdOf(client: ApiClient, student: PilotStudent): Promise<string> {
  const { data } = await client.get<StudentRow[]>("/students");
  return only(data.filter((row) => row.first_name === student.firstName)).id;
}

/** Reads them with an account allowed to: a 404 for someone else then means "refused". */
export async function recordsOf(
  client: ApiClient,
  student: PilotStudent,
  examId: string,
): Promise<StudentRecords> {
  const studentId = await studentIdOf(client, student);
  const [attendance, results, invoices] = await Promise.all([
    client.get<StudentOwnedRow[]>("/student-attendance", { query: { student_id: studentId } }),
    client.get<StudentOwnedRow[]>("/results", { query: { exam_id: examId } }),
    client.get<InvoiceRow[]>("/fee-invoices", { query: { student: studentId } }),
  ]);
  return {
    studentId,
    attendanceId: only(attendance.data).id,
    resultId: only(results.data.filter((row) => row.student_id === studentId)).id,
    invoiceId: only(invoices.data).id,
  };
}

export function pathsOf(records: StudentRecords): string[] {
  return [
    `/students/${records.studentId}`,
    `/student-attendance/${records.attendanceId}`,
    `/results/${records.resultId}`,
    `/fee-invoices/${records.invoiceId}`,
  ];
}

/** Whose rows each list a parent can call returns, by student id. */
export async function studentsListedFor(client: ApiClient): Promise<Record<string, string[]>> {
  const [students, attendance, results, invoices] = await Promise.all([
    client.get<StudentRow[]>("/students"),
    client.get<StudentOwnedRow[]>("/student-attendance"),
    client.get<StudentOwnedRow[]>("/results"),
    client.get<InvoiceRow[]>("/fee-invoices"),
  ]);
  return {
    students: students.data.map((row) => row.id),
    attendance: attendance.data.map((row) => row.student_id),
    results: results.data.map((row) => row.student_id),
    invoices: invoices.data.map((row) => row.student),
  };
}

/** The section the teacher does not take, and the session holding it. */
export async function otherSection(
  client: ApiClient,
  school: PilotSchool,
): Promise<{ sectionId: string; sessionId: string }> {
  const classes = await client.get<(Row & { name: string })[]>("/classes");
  const classId = only(classes.data.filter((row) => row.name === school.classes.other.name)).id;
  const sections = await client.get<Row[]>("/sections", { query: { class_id: classId } });
  const sessions = await client.get<Row[]>("/academic-sessions");
  return { sectionId: only(sections.data).id, sessionId: only(sessions.data).id };
}

function only<T>(rows: T[]): T {
  const [row] = rows;
  if (!row || rows.length > 1) throw new Error(`expected one row, got ${String(rows.length)}`);
  return row;
}

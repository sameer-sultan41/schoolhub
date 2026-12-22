import type { QueryParams } from "@schoolhub/api-client";

import { isoToLocalDate, localInputToIso } from "@/lib/helpers";
import { toAdmissionsQueryParams } from "@/services/shared/admissions";
import { INTERVIEW_MODES, INTERVIEW_RECOMMENDATIONS } from "./interviews-constant";
import type {
  RecordResultValues,
  RescheduleInterviewValues,
  ScheduleInterviewValues,
} from "./interviews.schema";
import type {
  InterviewMode,
  InterviewQuery,
  InterviewRow,
  RecordInterviewResultInput,
  RescheduleInterviewInput,
  ScheduleInterviewInput,
} from "./interviews-type";

/** The interviews' pure helpers. */

export function toInterviewQueryParams(query: InterviewQuery): QueryParams {
  return toAdmissionsQueryParams(query, {
    status: query.status,
    application: query.applicationId,
    interviewer: query.interviewerId,
    date: query.date,
  });
}

export type InterviewAction = "recordResult" | "reschedule" | "cancel";

/** The server's `allowed_actions` names as this screen's action names. */
const ACTION_BY_SERVER_NAME: Readonly<Record<string, InterviewAction>> = {
  record_result: "recordResult",
  reschedule: "reschedule",
  cancel: "cancel",
};

/** An interview's `allowed_actions` as action names; a name this client does not know is
 * dropped. */
export function parseInterviewActions(values: readonly string[]): InterviewAction[] {
  return values.flatMap((value) => {
    const action = ACTION_BY_SERVER_NAME[value];
    return action === undefined ? [] : [action];
  });
}

/** One calendar day of interviews. */
export interface InterviewDay {
  /** `YYYY-MM-DD`, the viewer's local day. */
  day: string;
  /** The day's first interview time, for formatting the heading. */
  at: string;
  items: InterviewRow[];
}

/** Interviews grouped by the local day they fall on, days and interviews in time order. */
export function groupInterviewsByDay(items: readonly InterviewRow[]): InterviewDay[] {
  const sorted = [...items].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  const days: InterviewDay[] = [];
  for (const item of sorted) {
    const day = isoToLocalDate(item.scheduled_at);
    const last = days.at(-1);
    if (last?.day === day) last.items.push(item);
    else days.push({ day, at: item.scheduled_at, items: [item] });
  }
  return days;
}

export function buildScheduleInput(values: ScheduleInterviewValues): ScheduleInterviewInput {
  return {
    application_id: values.application_id,
    interviewer_id: values.interviewer_id,
    scheduled_at: localInputToIso(values.scheduled_at) ?? "",
    duration_minutes: Number(values.duration_minutes),
    mode: toMode(values.mode),
    location: values.location,
  };
}

export function buildRescheduleInput(values: RescheduleInterviewValues): RescheduleInterviewInput {
  const input: RescheduleInterviewInput = {
    scheduled_at: localInputToIso(values.scheduled_at) ?? "",
    duration_minutes: Number(values.duration_minutes),
    mode: toMode(values.mode),
    location: values.location,
  };
  if (values.interviewer_id) input.interviewer_id = values.interviewer_id;
  return input;
}

export function buildRecordResultInput(values: RecordResultValues): RecordInterviewResultInput {
  const completed = values.status === "completed";
  const recommendation = INTERVIEW_RECOMMENDATIONS.find((value) => value === values.recommendation);
  return {
    status: completed ? "completed" : "no_show",
    remarks: values.remarks,
    ...(completed && values.score !== "" ? { score: values.score } : {}),
    ...(completed && recommendation ? { recommendation } : {}),
  };
}

function toMode(value: string): InterviewMode {
  return INTERVIEW_MODES.find((mode) => mode === value) ?? "in_person";
}

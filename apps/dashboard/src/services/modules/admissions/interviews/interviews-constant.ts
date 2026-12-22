import { FILTER_ALL } from "@/lib/constants";
import type { InterviewMode, InterviewRecommendation, InterviewStatus } from "./interviews-type";

/** The interviews' constants. Reads live under `ADMISSIONS_QUERY_MODULE`. */
export const INTERVIEWS_RESOURCE = "interviews";

/** Every status, mode and recommendation, keyed so the compiler checks each set against its
 * generated enum. */
const INTERVIEW_STATUS_SET: Record<InterviewStatus, true> = {
  scheduled: true,
  completed: true,
  no_show: true,
  canceled: true,
  rescheduled: true,
};
export const INTERVIEW_STATUSES = Object.keys(INTERVIEW_STATUS_SET) as InterviewStatus[];

const INTERVIEW_MODE_SET: Record<InterviewMode, true> = { in_person: true, online: true };
export const INTERVIEW_MODES = Object.keys(INTERVIEW_MODE_SET) as InterviewMode[];

const RECOMMENDATION_SET: Record<InterviewRecommendation, true> = {
  recommend: true,
  hold: true,
  reject: true,
};
export const INTERVIEW_RECOMMENDATIONS = Object.keys(
  RECOMMENDATION_SET,
) as InterviewRecommendation[];

export const INTERVIEW_REMARKS_MAX = 2000;
export const INTERVIEW_DEFAULT_DURATION = "30";

const INTERVIEW_STATUS_FILTER_VALUES: readonly string[] = [FILTER_ALL, ...INTERVIEW_STATUSES];

/** The list's URL filters (`useDataGridUrlState`). */
export const INTERVIEWS_URL_FILTERS = {
  status: {
    default: FILTER_ALL,
    isValid: (value: string) => INTERVIEW_STATUS_FILTER_VALUES.includes(value),
  },
};

/** Latest interviews first, so the upcoming ones are on page 1 however many have passed. */
export const INTERVIEWS_ORDERING = "-scheduled_at";

import {
  cancelInterview,
  fetchInterview,
  fetchInterviewPage,
  recordInterviewResult,
  rescheduleInterview,
  scheduleInterview,
} from "./interviews-service";

export const InterviewsService = {
  fetchInterviewPage,
  fetchInterview,
  scheduleInterview,
  rescheduleInterview,
  recordInterviewResult,
  cancelInterview,
};
export type {
  InterviewMode,
  InterviewQuery,
  InterviewRecommendation,
  InterviewRecord,
  InterviewStatus,
  RecordInterviewResultInput,
  RescheduleInterviewInput,
  ScheduleInterviewInput,
} from "./interviews-type";

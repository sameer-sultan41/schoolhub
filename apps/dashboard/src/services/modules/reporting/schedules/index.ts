import {
  createSchedule,
  deleteSchedule,
  fetchRecipientOptions,
  fetchRunPage,
  fetchSchedule,
  fetchSchedulePage,
  pauseSchedule,
  resumeSchedule,
  updateSchedule,
} from "./schedules-service";

export const ReportSchedulesService = {
  fetchSchedulePage,
  fetchSchedule,
  createSchedule,
  updateSchedule,
  deleteSchedule,
  pauseSchedule,
  resumeSchedule,
  fetchRunPage,
  fetchRecipientOptions,
};
export type {
  ReportDeliveryStatus,
  ReportResultReason,
  ReportRunQuery,
  ReportRunRecord,
  ReportRunStatus,
  ReportScheduleCreateInput,
  ReportScheduleFrequency,
  ReportSchedulePausedReason,
  ReportScheduleQuery,
  ReportScheduleRecord,
  ReportScheduleUpdateInput,
  ScheduleRecipientOptions,
} from "./schedules-type";

import { fetchStaffHistory } from "./staff-history-service";

export const StaffHistoryService = {
  fetchStaffHistory,
};

export type {
  StaffHistoryEvent,
  StaffHistoryEventKind,
  StaffHistoryReportRow,
} from "./staff-history-type";

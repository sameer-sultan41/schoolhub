import {
  copySavedReport,
  createSavedReport,
  deleteSavedReport,
  fetchSavedReportPage,
  fetchSharingRoles,
  updateSavedReport,
} from "./saved-reports-service";

export const SavedReportsService = {
  fetchSavedReportPage,
  createSavedReport,
  updateSavedReport,
  copySavedReport,
  deleteSavedReport,
  fetchSharingRoles,
};
export type {
  SavedReportCreateInput,
  SavedReportQuery,
  SavedReportRecord,
  SavedReportUpdateInput,
  SavedReportVisibility,
} from "./saved-reports-type";

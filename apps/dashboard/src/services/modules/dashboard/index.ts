import {
  fetchCampuses,
  fetchDashboardOverview,
  fetchDepartments,
  fetchDesignations,
} from "./dashboard-service";

export type { DesignationOption } from "./dashboard-service";

export const DashboardService = {
  fetchDashboardOverview,
  fetchCampuses,
  fetchDepartments,
  fetchDesignations,
};

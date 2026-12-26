/**
 * The reporting module's paths (`apps/api/apps/reporting_analytics/`), read through
 * `endpoints.reporting`; a file of their own keeps `endpoints.ts` under the line cap.
 */

const reports = "/reports";
const report = (key: string) => `${reports}/${encodeURIComponent(key)}`;

const savedReports = "/saved-reports";
const savedReport = (id: string) => `${savedReports}/${id}`;
const schedules = "/report-schedules";
const schedule = (id: string) => `${schedules}/${id}`;
const delivery = (id: string) => `/report-deliveries/${id}`;
const homeTiles = "/dashboards/home";

export const reportingEndpoints = {
  reporting: {
    list: reports,
    detail: report,
    /** A question in everyday words. */
    query: `${reports}:query`,
    filterOptions: (key: string) => `${report(key)}/filter-options`,
    run: (key: string) => `${report(key)}:run`,
    export: (key: string) => `${report(key)}:export`,
    /** The file of a finished export, by its job. */
    exportDownload: (jobId: string) => `/report-exports/${jobId}:download`,
    savedReports: {
      list: savedReports,
      detail: savedReport,
      copy: (id: string) => `${savedReport(id)}:copy`,
      roleOptions: `${savedReports}/role-options`,
    },
    schedules: {
      list: schedules,
      detail: schedule,
      pause: (id: string) => `${schedule(id)}:pause`,
      resume: (id: string) => `${schedule(id)}:resume`,
      runs: (id: string) => `${schedule(id)}/runs`,
      recipientOptions: `${schedules}/recipient-options`,
    },
    deliveries: {
      detail: delivery,
      download: (id: string) => `${delivery(id)}:download`,
    },
    homeTiles: {
      list: homeTiles,
      detail: (key: string) => `${homeTiles}/tiles/${encodeURIComponent(key)}`,
    },
  },
} as const;

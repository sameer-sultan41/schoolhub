/**
 * The reporting module's paths (`apps/api/apps/reporting_analytics/`), read through
 * `endpoints.reporting`; a file of their own keeps `endpoints.ts` under the line cap.
 */

const reports = "/reports";
const report = (key: string) => `${reports}/${encodeURIComponent(key)}`;

export const reportingEndpoints = {
  reporting: {
    list: reports,
    detail: report,
    filterOptions: (key: string) => `${report(key)}/filter-options`,
    run: (key: string) => `${report(key)}:run`,
    export: (key: string) => `${report(key)}:export`,
    /** The file of a finished export, by its job. */
    exportDownload: (jobId: string) => `/report-exports/${jobId}:download`,
  },
} as const;

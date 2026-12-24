/**
 * The admissions staff paths (each resource's `urls.py` under `apps/api/apps/admissions/`,
 * module doc §16), read through `endpoints.admissions`; kept in their own file so `endpoints.ts`
 * stays under the 400-line cap. Colon-actions (`:publish`) are part of the registered route, not
 * nested paths. The reports are one path per kind (`/reports/admissions-<kind>`).
 */

const campaigns = "/admission-campaigns";
const enquiries = "/enquiries";
const leads = "/leads";
const applications = "/applications";
const documents = "/application-documents";
const interviews = "/interviews";
const decisions = "/admission-decisions";

export const admissionsEndpoints = {
  campaigns: {
    list: campaigns,
    detail: (id: string) => `${campaigns}/${id}`,
    publish: (id: string) => `${campaigns}/${id}:publish`,
    close: (id: string) => `${campaigns}/${id}:close`,
    clone: (id: string) => `${campaigns}/${id}:clone`,
  },
  enquiries: {
    list: enquiries,
    detail: (id: string) => `${enquiries}/${id}`,
    convertToLead: (id: string) => `${enquiries}/${id}:convert-to-lead`,
    merge: (id: string) => `${enquiries}/${id}:merge`,
  },
  leads: {
    list: leads,
    detail: (id: string) => `${leads}/${id}`,
    convert: (id: string) => `${leads}/${id}:convert`,
    /** `POST` (multipart) -> `202` + job. */
    import: `${leads}:import`,
  },
  applications: {
    list: applications,
    detail: (id: string) => `${applications}/${id}`,
    submit: (id: string) => `${applications}/${id}:submit`,
    review: (id: string) => `${applications}/${id}:review`,
    withdraw: (id: string) => `${applications}/${id}:withdraw`,
    reissueToken: (id: string) => `${applications}/${id}:reissue-token`,
  },
  applicationDocuments: {
    list: documents,
    detail: (id: string) => `${documents}/${id}`,
    download: (id: string) => `${documents}/${id}:download`,
    verify: (id: string) => `${documents}/${id}:verify`,
    reject: (id: string) => `${documents}/${id}:reject`,
  },
  interviews: {
    list: interviews,
    detail: (id: string) => `${interviews}/${id}`,
    reschedule: (id: string) => `${interviews}/${id}:reschedule`,
    recordResult: (id: string) => `${interviews}/${id}:record-result`,
    cancel: (id: string) => `${interviews}/${id}:cancel`,
  },
  decisions: {
    list: decisions,
    detail: (id: string) => `${decisions}/${id}`,
    approve: (id: string) => `${decisions}/${id}:approve`,
    return: (id: string) => `${decisions}/${id}:return`,
    confirmOffer: (id: string) => `${decisions}/${id}:confirm-offer`,
    enroll: (id: string) => `${decisions}/${id}:enroll`,
    guardianCandidates: (id: string) => `${decisions}/${id}/guardian-candidates`,
  },
  reports: {
    kind: (kind: string) => `/reports/admissions-${kind}`,
    exportDownload: (jobId: string) => `/reports/admissions-exports/${jobId}:download`,
  },
} as const;

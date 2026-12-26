/** The staff module's paths: designations, a staff member's records and roles. Split from
 * `endpoints.ts` for its size. */
export const staffEndpoints = {
  /** The designation catalogue (`staff_management/designations/urls.py`). */
  designations: {
    list: "/designations",
    detail: (id: string) => `/designations/${id}`,
  },
  /** A staff member's roles (`staff_management/staff_roles/urls.py`, ADR-0061). */
  /** A staff member's documents and qualifications: listed and added under the person, everything
   * else by the record's own id. */
  staffRecords: {
    documents: (staffId: string) => `/staff/${staffId}/documents`,
    document: (id: string) => `/staff-documents/${id}`,
    documentVerify: (id: string) => `/staff-documents/${id}:verify`,
    documentDownload: (id: string) => `/staff-documents/${id}:download`,
    qualifications: (staffId: string) => `/staff/${staffId}/qualifications`,
    qualification: (id: string) => `/staff-qualifications/${id}`,
    qualificationVerify: (id: string) => `/staff-qualifications/${id}:verify`,
    qualificationDownload: (id: string) => `/staff-qualifications/${id}:download`,
  },
  staffRoles: {
    assignable: "/staff-assignable-roles",
    list: (staffId: string) => `/staff/${staffId}/roles`,
    detail: (staffId: string, assignmentId: string) => `/staff/${staffId}/roles/${assignmentId}`,
  },
} as const;

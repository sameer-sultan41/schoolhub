"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { APPLICATIONS_RESOURCE } from "@/services/modules/admissions/applications/applications-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

const STAFF_QUERY_MODULE = "staff";
const INTERVIEWER_OPTIONS_RESOURCE = "interviewer-options";
/** Staff who can be booked: the API refuses one without an active portal account. */
const ELIGIBLE_STATUS = "under_review";

/** The staff a picker offers as interviewers (one page of the directory), as `{ id, name }`. */
export function useInterviewerOptions() {
  return useQuery({
    queryKey: queryKeys.list(STAFF_QUERY_MODULE, INTERVIEWER_OPTIONS_RESOURCE),
    queryFn: () => Services.staff.fetchStaffDirectory(),
    select: (staff) =>
      staff.map((member) => ({
        id: member.id,
        name: `${member.first_name} ${member.last_name}`.trim(),
      })),
  });
}

/** The applications an interview can be booked for (those under review), as `{ id, name }`. */
export function useBookableApplications() {
  return useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, APPLICATIONS_RESOURCE, {
      status: ELIGIBLE_STATUS,
    }),
    queryFn: () =>
      Services.applications.fetchApplicationPage({ status: ELIGIBLE_STATUS, pageSize: 100 }),
    select: (page) =>
      page.items.map((application) => ({
        id: application.id,
        name: `${application.applicant_name} (${application.application_no})`,
      })),
  });
}

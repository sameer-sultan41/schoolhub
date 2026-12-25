"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  APPLICATIONS_RESOURCE,
  INTERVIEW_BOOKABLE_STATUS,
} from "@/services/modules/admissions/applications/applications-constant";
import {
  INTERVIEWER_OPTIONS_RESOURCE,
  STAFF_QUERY_MODULE,
} from "@/services/modules/staff/staff-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

/** The staff a picker offers as interviewers, as `{ id, name }`. */
export function useInterviewerOptions() {
  return useQuery({
    queryKey: queryKeys.list(STAFF_QUERY_MODULE, INTERVIEWER_OPTIONS_RESOURCE),
    queryFn: () => Services.staff.fetchInterviewerOptions(),
  });
}

/** The applications an interview can be booked for (those under review), as `{ id, name }`. */
export function useBookableApplications() {
  return useQuery({
    // `all` keeps this whole-list array apart from the list screen's pages.
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, APPLICATIONS_RESOURCE, {
      status: INTERVIEW_BOOKABLE_STATUS,
      all: true,
    }),
    queryFn: () => Services.applications.fetchBookableApplications(),
    select: (applications) =>
      applications.map((application) => ({
        id: application.id,
        name: `${application.applicant_name} (${application.application_no})`,
      })),
  });
}

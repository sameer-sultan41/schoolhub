"use client";

import { useQuery } from "@tanstack/react-query";

import { useCurrentUser } from "@/hooks/use-current-user";
import { useAcademicSessions, useCampuses, useClasses } from "@/hooks/use-reference-data";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  ALL_CAMPAIGNS_QUERY,
  CAMPAIGNS_RESOURCE,
} from "@/services/modules/admissions/campaigns/campaigns-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

/**
 * The campaigns, campuses, sessions and classes the report filters pick from. Each list is read
 * only for a holder of its own view key (L55): without it there is no picker and no request, and
 * a filter a shared link already names still applies.
 */
export function useReportReferences() {
  const { data: user } = useCurrentUser();
  const canReadCampaigns = hasPermission(user, "admissions.campaign.view");
  const canReadCampuses = hasPermission(user, "school.campus.view");
  const canReadSessions = hasPermission(user, "school.academic-session.view");
  const canReadClasses = hasPermission(user, "school.class.view");

  const campaigns = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, CAMPAIGNS_RESOURCE, ALL_CAMPAIGNS_QUERY),
    queryFn: () => Services.admissionCampaigns.fetchCampaignPage(ALL_CAMPAIGNS_QUERY),
    enabled: canReadCampaigns,
  });
  const campuses = useCampuses({ enabled: canReadCampuses });
  const sessions = useAcademicSessions({ enabled: canReadSessions });
  const classes = useClasses({ enabled: canReadClasses });

  return {
    campaigns: canReadCampaigns ? (campaigns.data?.items ?? []) : null,
    campuses: canReadCampuses ? (campuses.data ?? []) : null,
    sessions: canReadSessions ? (sessions.data ?? []) : null,
    classes: canReadClasses ? (classes.data ?? []) : null,
  };
}

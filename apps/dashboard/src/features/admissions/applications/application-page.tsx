"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import {
  Button,
  EmptyState,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@schoolhub/ui";
import { FileX } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { HTTP_STATUS_NOT_FOUND } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { APPLICATION_DOCUMENTS_RESOURCE } from "@/services/modules/admissions/application-documents/application-documents-constant";
import { APPLICATIONS_RESOURCE } from "@/services/modules/admissions/applications/applications-constant";
import { parseMissingItems } from "@/services/modules/admissions/applications/applications-helper";
import { CAMPAIGNS_RESOURCE } from "@/services/modules/admissions/campaigns/campaigns-constant";
import { ADMISSIONS_CHILD_PAGE_SIZE, ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { ApplicationDecisionTab } from "./application-decision-tab";
import { ApplicationDocumentsTab } from "./application-documents-tab";
import { ApplicationHeader } from "./application-header";
import { ApplicationInterviewsTab } from "./application-interviews-tab";
import { ApplicationMissingCard } from "./application-missing-card";
import { ApplicationOverviewTab } from "./application-overview-tab";

/**
 * One application: its header and actions, what is still missing before a decision, and the
 * Overview, Documents, Interviews and Decision tabs. The actions and the checklist come from the
 * application read itself; the campaign only names things.
 */
export function ApplicationPage({ applicationId }: { applicationId: string }) {
  const t = useTranslations("admissions.applications");
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");
  const { data: user } = useCurrentUser();

  const applicationQuery = useQuery({
    queryKey: queryKeys.detail(ADMISSIONS_QUERY_MODULE, APPLICATIONS_RESOURCE, applicationId),
    queryFn: () => Services.applications.fetchApplication(applicationId),
  });
  const application = applicationQuery.data;
  const campaignQuery = useQuery({
    queryKey: queryKeys.detail(
      ADMISSIONS_QUERY_MODULE,
      CAMPAIGNS_RESOURCE,
      application?.admission_campaign_id ?? "",
    ),
    queryFn: () =>
      Services.admissionCampaigns.fetchCampaign(application?.admission_campaign_id ?? ""),
    enabled: application !== undefined,
  });
  const documentParams = { applicationId, pageSize: ADMISSIONS_CHILD_PAGE_SIZE };
  const documentsQuery = useQuery({
    queryKey: queryKeys.list(
      ADMISSIONS_QUERY_MODULE,
      APPLICATION_DOCUMENTS_RESOURCE,
      documentParams,
    ),
    queryFn: () => Services.applicationDocuments.fetchApplicationDocumentPage(documentParams),
    enabled: application !== undefined,
  });

  if (applicationQuery.isError) {
    const error = applicationQuery.error;
    if (error instanceof ApiError && error.status === HTTP_STATUS_NOT_FOUND) {
      return (
        <EmptyState
          icon={FileX}
          title={t("page.notFound")}
          description={t("page.notFoundDescription")}
          action={
            <Button variant="outline" asChild>
              <Link href={Paths.ADMISSIONS_APPLICATIONS}>{t("actions.backToList")}</Link>
            </Button>
          }
        />
      );
    }
    // A later read that fails keeps the page, and so anything typed in its Edit dialog.
    if (!application) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(error, tErrors, t("page.loadError"))}
          onRetry={() => {
            void applicationQuery.refetch();
          }}
        />
      );
    }
  }
  if (!application) {
    return (
      <div role="status" className="space-y-4">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const campaign = campaignQuery.data;
  const documents = documentsQuery.data?.items;
  const missing = parseMissingItems(application.missing, campaign?.form_schema);
  const canViewInterviews = hasPermission(user, "admissions.interview.view");
  const canViewDecisions = hasPermission(user, "admissions.decision.view");

  return (
    <>
      <ApplicationHeader
        application={application}
        campaign={campaign}
        isCampaignPending={campaignQuery.isPending}
      />
      {missing.length > 0 && <ApplicationMissingCard items={missing} />}
      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">{t("tabs.overview")}</TabsTrigger>
          <TabsTrigger value="documents">{t("tabs.documents")}</TabsTrigger>
          {canViewInterviews && (
            <TabsTrigger value="interviews">{t("tabs.interviews")}</TabsTrigger>
          )}
          {canViewDecisions && <TabsTrigger value="decision">{t("tabs.decision")}</TabsTrigger>}
        </TabsList>
        <TabsContent value="overview">
          <ApplicationOverviewTab application={application} campaign={campaign} />
        </TabsContent>
        <TabsContent value="documents">
          <ApplicationDocumentsTab applicationId={application.id} documents={documents ?? []} />
        </TabsContent>
        {canViewInterviews && (
          <TabsContent value="interviews">
            <ApplicationInterviewsTab applicationId={application.id} />
          </TabsContent>
        )}
        {canViewDecisions && (
          <TabsContent value="decision">
            <ApplicationDecisionTab applicationId={application.id} />
          </TabsContent>
        )}
      </Tabs>
    </>
  );
}

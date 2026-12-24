"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@schoolhub/ui";

import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from "@/components/responsive-dialog";
import { Paths } from "@/config/paths";
import { queryKeys } from "@/lib/query-client";
import { Services, type AdmissionDecisionRow } from "@/services";
import { APPLICATIONS_RESOURCE } from "@/services/modules/admissions/applications/applications-constant";
import { CAMPAIGNS_RESOURCE } from "@/services/modules/admissions/campaigns/campaigns-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { GUARDIAN_CANDIDATES_RESOURCE } from "@/services/modules/admissions/decisions/decisions-constant";
import { EnrollForm } from "./enroll-form";

export interface EnrollDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  decision: AdmissionDecisionRow;
}

/**
 * Enrolls an accepted applicant as a student. It loads the application, its campaign (for the
 * campus) and the guardian candidates, then shows the form; once enrolled it links to the
 * student. Mounted only while open.
 */
export function EnrollDialog({ open, onOpenChange, decision }: EnrollDialogProps) {
  const t = useTranslations("admissions.decisions.enroll");
  const tCommon = useTranslations("common");
  const [enrolledName, setEnrolledName] = useState<string | null>(null);

  const applicationQuery = useQuery({
    queryKey: queryKeys.detail(
      ADMISSIONS_QUERY_MODULE,
      APPLICATIONS_RESOURCE,
      decision.application_id,
    ),
    queryFn: () => Services.applications.fetchApplication(decision.application_id),
  });
  const campaignQuery = useQuery({
    queryKey: queryKeys.detail(
      ADMISSIONS_QUERY_MODULE,
      CAMPAIGNS_RESOURCE,
      decision.admission_campaign_id,
    ),
    queryFn: () => Services.admissionCampaigns.fetchCampaign(decision.admission_campaign_id),
  });
  const candidatesQuery = useQuery({
    queryKey: queryKeys.detail(ADMISSIONS_QUERY_MODULE, GUARDIAN_CANDIDATES_RESOURCE, decision.id),
    queryFn: () => Services.admissionDecisions.fetchGuardianCandidates(decision.id),
  });

  const application = applicationQuery.data;
  const campaign = campaignQuery.data;
  const candidates = candidatesQuery.data;

  if (enrolledName !== null) {
    return (
      <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
        <ResponsiveDialogContent className="max-w-lg" closeLabel={tCommon("close")}>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{t("done", { name: enrolledName })}</ResponsiveDialogTitle>
          </ResponsiveDialogHeader>
          <ResponsiveDialogBody>
            <Link
              href={Paths.STUDENT_SEARCH(enrolledName)}
              className="text-sm font-medium text-primary underline"
            >
              {t("viewStudent")}
            </Link>
          </ResponsiveDialogBody>
          <ResponsiveDialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {tCommon("close")}
            </Button>
          </ResponsiveDialogFooter>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    );
  }

  if (application && campaign && candidates) {
    return (
      <EnrollForm
        open={open}
        onOpenChange={onOpenChange}
        decision={decision}
        application={application}
        fixedCampusId={application.campus_id ?? campaign.campus_id ?? ""}
        candidates={candidates}
        onEnrolled={setEnrolledName}
      />
    );
  }

  const failed = applicationQuery.isError || campaignQuery.isError || candidatesQuery.isError;
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="max-w-lg" closeLabel={tCommon("close")}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>
            {t("title", { name: decision.applicant_name })}
          </ResponsiveDialogTitle>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody>
          {failed ? (
            <p className="text-sm text-muted-foreground">{t("loadError")}</p>
          ) : (
            <div role="status">
              <span className="sr-only">{tCommon("loading")}</span>
              <Skeleton className="h-40 w-full" />
            </div>
          )}
        </ResponsiveDialogBody>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

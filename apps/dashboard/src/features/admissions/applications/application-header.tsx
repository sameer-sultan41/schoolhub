"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert, AlertDescription, Button } from "@schoolhub/ui";
import { ArrowLeft } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { Paths } from "@/config/paths";
import { APPLICATION_STATUS_STYLE } from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import {
  Services,
  type AdmissionCampaignRecord,
  type ApplicationDetailRecord,
  type SubmittedApplication,
} from "@/services";
import { parseAllowedActions } from "@/services/modules/admissions/applications/applications-helper";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { ApplicationEditDialog } from "./application-edit-dialog";
import { DraftDecisionDialog } from "./draft-decision-dialog";
import { LateSubmitDialog } from "./late-submit-dialog";
import { ReissueTokenDialogs } from "./reissue-token-dialogs";
import { WithdrawApplicationDialog } from "./withdraw-application-dialog";

type OpenDialog = "edit" | "withdraw" | "late" | "reissue" | "decision" | null;

export interface ApplicationHeaderProps {
  application: ApplicationDetailRecord;
  /** None while it loads or when the viewer may not read campaigns. */
  campaign?: AdmissionCampaignRecord;
  isCampaignPending: boolean;
}

/**
 * The application's title, status and the actions the server lists (`allowed_actions`) that the
 * viewer's keys allow. Edit, submit, withdraw, review and the tracking link need
 * `admissions.application.update`; drafting a decision needs `admissions.decision.create` and
 * nothing missing. A submit the server says is late asks a campaign manager for the override
 * and is blocked, with the reason, for anyone else.
 */
export function ApplicationHeader({
  application,
  campaign,
  isCampaignPending,
}: ApplicationHeaderProps) {
  const t = useTranslations("admissions.applications");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [duplicateIds, setDuplicateIds] = useState<string[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);

  const canUpdate = hasPermission(user, "admissions.application.update");
  const canOverride = hasPermission(user, "admissions.campaign.update");
  const canDecide = hasPermission(user, "admissions.decision.create");
  const isLate = application.submit_requires_override;
  const isComplete = application.missing.length === 0;
  const actions = new Set(parseAllowedActions(application.allowed_actions));

  function handleSubmitted(result: SubmittedApplication) {
    invalidateAdmissions();
    toast.success(t("submit.done"));
    setDuplicateIds(result.duplicateIds);
  }

  const submit = useMutation({
    mutationFn: () => Services.applications.submitApplication(application.id, {}),
    onSuccess: handleSubmitted,
    onError: (error) => {
      setActionError(
        resolveErrorMessage(foldUnknownFieldErrors(error), tErrors, t("submit.failed"), NON_FIELD),
      );
    },
  });
  const review = useMutation({
    mutationFn: () => Services.applications.reviewApplication(application.id, {}),
    onSuccess: () => {
      invalidateAdmissions();
      toast.success(t("review.done"));
    },
    onError: (error) => {
      setActionError(
        resolveErrorMessage(foldUnknownFieldErrors(error), tErrors, t("review.failed"), NON_FIELD),
      );
    },
  });

  function onSubmitClick() {
    setActionError(null);
    if (isLate) setDialog("late");
    else submit.mutate();
  }

  const lateBlocked = isLate && !canOverride;
  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null);
  };

  return (
    <>
      <Toolbar>
        <ToolbarHeading
          title={application.applicant_name}
          description={
            <>
              <span className="tabular-nums">{application.application_no}</span>
              <AdmissionsStatusBadge status={application.status} style={APPLICATION_STATUS_STYLE} />
              {campaign && <span>{campaign.name}</span>}
            </>
          }
        />
        <ToolbarActions>
          <Button variant="outline" asChild>
            <Link href={Paths.ADMISSIONS_APPLICATIONS}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
              {t("actions.backToList")}
            </Link>
          </Button>
          {canUpdate && actions.has("edit") && (
            <Button
              variant="outline"
              onClick={() => {
                // The page may be minutes old; the open form takes, or offers, what this read finds.
                invalidateAdmissions();
                setDialog("edit");
              }}
              disabled={isCampaignPending}
            >
              {tCommon("edit")}
            </Button>
          )}
          {canUpdate && actions.has("submit") && (
            <Button onClick={onSubmitClick} disabled={lateBlocked || submit.isPending}>
              {t("actions.submit")}
            </Button>
          )}
          {canUpdate && actions.has("review") && (
            <Button
              onClick={() => {
                setActionError(null);
                review.mutate();
              }}
              disabled={review.isPending}
            >
              {t("actions.review")}
            </Button>
          )}
          {canDecide && actions.has("draftDecision") && isComplete && (
            <Button
              onClick={() => {
                setDialog("decision");
              }}
            >
              {t("actions.draftDecision")}
            </Button>
          )}
          {canUpdate && actions.has("reissueToken") && (
            <Button
              variant="outline"
              onClick={() => {
                setDialog("reissue");
              }}
            >
              {t("actions.reissue")}
            </Button>
          )}
          {canUpdate && actions.has("withdraw") && (
            <Button
              variant="outline"
              onClick={() => {
                setDialog("withdraw");
              }}
            >
              {t("actions.withdraw")}
            </Button>
          )}
        </ToolbarActions>
      </Toolbar>
      <div className="space-y-4 pb-5">
        {canUpdate && actions.has("submit") && lateBlocked && (
          <Alert variant="warning">
            <AlertDescription>{t("late.blocked")}</AlertDescription>
          </Alert>
        )}
        {actionError && (
          <Alert variant="destructive">
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        )}
        {duplicateIds.length > 0 && (
          <Alert variant="warning">
            <AlertDescription className="space-y-1">
              <p>{t("submit.duplicates")}</p>
              <ul className="list-inside list-disc">
                {duplicateIds.map((id) => (
                  <li key={id}>
                    <Link href={Paths.ADMISSIONS_APPLICATION(id)} className="underline">
                      {t("submit.duplicateLink")}
                    </Link>
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
      </div>
      {dialog === "edit" && (
        <ApplicationEditDialog
          open
          onOpenChange={closeDialog}
          application={application}
          campaign={campaign}
        />
      )}
      {dialog === "withdraw" && (
        <WithdrawApplicationDialog
          open
          onOpenChange={closeDialog}
          applicationId={application.id}
          applicantName={application.applicant_name}
        />
      )}
      {dialog === "late" && (
        <LateSubmitDialog
          open
          onOpenChange={closeDialog}
          applicationId={application.id}
          onSubmitted={handleSubmitted}
        />
      )}
      {dialog === "reissue" && (
        <ReissueTokenDialogs open onOpenChange={closeDialog} applicationId={application.id} />
      )}
      {dialog === "decision" && (
        <DraftDecisionDialog open onOpenChange={closeDialog} applicationId={application.id} />
      )}
    </>
  );
}

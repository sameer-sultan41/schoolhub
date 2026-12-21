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
import { Services, type ApplicationRecord, type SubmittedApplication } from "@/services";
import { availableApplicationActions } from "@/services/modules/admissions/applications/applications-helper";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { DraftDecisionDialog } from "./draft-decision-dialog";
import { LateSubmitDialog } from "./late-submit-dialog";
import { ReissueTokenDialogs } from "./reissue-token-dialogs";
import { WithdrawApplicationDialog } from "./withdraw-application-dialog";

type OpenDialog = "withdraw" | "late" | "reissue" | "decision" | null;

export interface ApplicationHeaderProps {
  application: ApplicationRecord;
  /** The campaign's name; none while it loads or when the viewer may not read campaigns. */
  campaignName?: string;
  /** Whether the actions may render: false until what they depend on has loaded. */
  actionsReady: boolean;
  /** The campaign is closed to applications today. */
  isLate: boolean;
  /** Nothing is missing, so a decision may be drafted. */
  isComplete: boolean;
}

/**
 * The application's title, status and the actions its state and the viewer's keys allow.
 * Submit, withdraw, review and the tracking link need `admissions.application.update`; drafting
 * a decision needs `admissions.decision.create` and a complete application. A late submit asks a
 * campaign manager for the override and is blocked, with the reason, for anyone else.
 */
export function ApplicationHeader({
  application,
  campaignName,
  actionsReady,
  isLate,
  isComplete,
}: ApplicationHeaderProps) {
  const t = useTranslations("admissions.applications");
  const tErrors = useTranslations("errors");
  const { data: user } = useCurrentUser();
  const invalidateAdmissions = useInvalidateModule(ADMISSIONS_QUERY_MODULE);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [duplicateIds, setDuplicateIds] = useState<string[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);

  const canUpdate = hasPermission(user, "admissions.application.update");
  const canOverride = hasPermission(user, "admissions.campaign.update");
  const canDecide = hasPermission(user, "admissions.decision.create");
  const actions = new Set(availableApplicationActions(application.status));

  function handleSubmitted(result: SubmittedApplication) {
    invalidateAdmissions();
    toast.success(t("submit.done"));
    setDuplicateIds(result.duplicateIds);
  }

  const submit = useMutation({
    mutationFn: () => Services.applications.submitApplication(application.id),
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
              {campaignName && <span>{campaignName}</span>}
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
          {actionsReady && canUpdate && actions.has("submit") && (
            <Button onClick={onSubmitClick} disabled={lateBlocked || submit.isPending}>
              {t("actions.submit")}
            </Button>
          )}
          {actionsReady && canUpdate && actions.has("review") && (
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
          {actionsReady && canDecide && actions.has("draftDecision") && isComplete && (
            <Button
              onClick={() => {
                setDialog("decision");
              }}
            >
              {t("actions.draftDecision")}
            </Button>
          )}
          {actionsReady && canUpdate && actions.has("reissueToken") && (
            <Button
              variant="outline"
              onClick={() => {
                setDialog("reissue");
              }}
            >
              {t("actions.reissue")}
            </Button>
          )}
          {actionsReady && canUpdate && actions.has("withdraw") && (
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
        {actionsReady && canUpdate && actions.has("submit") && lateBlocked && (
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

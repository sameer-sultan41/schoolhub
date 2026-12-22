"use client";

import { useState } from "react";
import Link from "next/link";
import type { PermissionKey } from "@schoolhub/types";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import {
  Button,
  Card,
  CardContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import {
  DECISION_OUTCOME_LABEL_KEY,
  DECISION_STATUS_STYLE,
} from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDateTime } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type AdmissionDecisionRow, type AdmissionDecisionStatus } from "@/services";
import {
  DECISION_STATUSES,
  DECISIONS_RESOURCE,
} from "@/services/modules/admissions/decisions/decisions-constant";
import {
  parseDecisionActions,
  type DecisionAction,
} from "@/services/modules/admissions/decisions/decisions-helper";
import { ADMISSIONS_CHILD_PAGE_SIZE, ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { ApproveDecisionDialog } from "./approve-decision-dialog";
import { ConfirmOfferDialog } from "./confirm-offer-dialog";
import { EnrollDialog } from "./enroll-dialog";
import { ReturnDecisionDialog } from "./return-decision-dialog";

/** The permission keys an action needs on top of the server naming it in `allowed_actions`. */
const ACTION_PERMISSIONS: Readonly<Record<DecisionAction, readonly PermissionKey[]>> = {
  approve: ["admissions.decision.approve"],
  return: ["admissions.decision.approve"],
  confirmOffer: ["admissions.application.update"],
  enroll: ["admissions.application.enroll", "students.student.create"],
};

type OpenDialog = { action: DecisionAction; decision: AdmissionDecisionRow } | null;

/** The decision queue. A row's actions come from the server's `allowed_actions` (which already
 * leaves out approving one's own draft) and the viewer's permission keys; the API enforces. */
export function DecisionsList() {
  const t = useTranslations("admissions.decisions");
  const tAdmissions = useTranslations("admissions");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const [status, setStatus] = useState<string>(FILTER_ALL);
  const [dialog, setDialog] = useState<OpenDialog>(null);

  const params = {
    pageSize: ADMISSIONS_CHILD_PAGE_SIZE,
    status: status === FILTER_ALL ? undefined : (status as AdmissionDecisionStatus),
  };
  const query = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, DECISIONS_RESOURCE, params),
    queryFn: () => Services.admissionDecisions.fetchDecisionPage(params),
  });

  const actionLabels: Readonly<Record<DecisionAction, string>> = {
    approve: t("actions.approve"),
    return: t("actions.return"),
    confirmOffer: t("actions.confirmOffer"),
    enroll: t("actions.enroll"),
  };
  const close = () => {
    setDialog(null);
  };

  const body = (() => {
    if (query.isError) {
      return (
        <LoadErrorCard
          message={t("loadError")}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    if (!query.data) {
      return (
        <div role="status">
          <span className="sr-only">{tCommon("loading")}</span>
          <Skeleton className="h-32 w-full" />
        </div>
      );
    }
    if (query.data.items.length === 0) {
      return (
        <Card>
          <CardContent className="space-y-1 p-6">
            <p className="font-medium">{t("empty")}</p>
            <p className="text-sm text-muted-foreground">{t("emptyDescription")}</p>
          </CardContent>
        </Card>
      );
    }
    return (
      <Card>
        <CardContent>
          <ul className="divide-y divide-border">
            {query.data.items.map((decision) => {
              const actions = parseDecisionActions(decision.allowed_actions).filter((action) =>
                ACTION_PERMISSIONS[action].every((key) => hasPermission(user, key)),
              );
              return (
                <li key={decision.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <Link
                      href={Paths.ADMISSIONS_APPLICATION(decision.application_id)}
                      className="font-medium hover:underline"
                    >
                      {decision.applicant_name}
                    </Link>
                    <p className="text-sm text-muted-foreground">
                      {decision.application_no} ·{" "}
                      {enumLabel(tAdmissions, DECISION_OUTCOME_LABEL_KEY, decision.decision)}
                      {decision.offer_expires_at
                        ? ` · ${t("offerExpires", { date: formatDateTime(decision.offer_expires_at, locale) })}`
                        : ""}
                      {decision.offer_confirmed_at
                        ? ` · ${t("offerConfirmed", { date: formatDateTime(decision.offer_confirmed_at, locale) })}`
                        : ""}
                      {decision.enrolled_student_id ? ` · ${t("enrolled")}` : ""}
                    </p>
                    {decision.reason && <p className="text-sm">{decision.reason}</p>}
                  </div>
                  <AdmissionsStatusBadge status={decision.status} style={DECISION_STATUS_STYLE} />
                  {actions.map((action) => (
                    <Button
                      key={action}
                      size="sm"
                      variant={action === "approve" || action === "enroll" ? "primary" : "outline"}
                      onClick={() => {
                        setDialog({ action, decision });
                      }}
                    >
                      {actionLabels[action]}
                    </Button>
                  ))}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    );
  })();

  return (
    <div className="space-y-4">
      <Select value={status} onValueChange={setStatus}>
        <SelectTrigger className="w-full sm:w-48" aria-label={t("filterStatus")}>
          <SelectValue placeholder={t("filterStatus")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("allStatuses")}</SelectItem>
          {DECISION_STATUSES.map((value) => (
            <SelectItem key={value} value={value}>
              {enumLabel(tAdmissions, DECISION_STATUS_STYLE.labels, value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {body}
      {dialog?.action === "approve" && (
        <ApproveDecisionDialog
          open
          onOpenChange={close}
          decisionId={dialog.decision.id}
          applicantName={dialog.decision.applicant_name}
        />
      )}
      {dialog?.action === "return" && (
        <ReturnDecisionDialog open onOpenChange={close} decisionId={dialog.decision.id} />
      )}
      {dialog?.action === "confirmOffer" && (
        <ConfirmOfferDialog open onOpenChange={close} decisionId={dialog.decision.id} />
      )}
      {dialog?.action === "enroll" && (
        <EnrollDialog open onOpenChange={close} decision={dialog.decision} />
      )}
    </div>
  );
}

"use client";

import { useId, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button, Card, CardContent, Skeleton } from "@schoolhub/ui";
import { isOffsetPagination } from "@schoolhub/types";

import { LoadErrorCard } from "@/components/load-error-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { resolveErrorMessage } from "@/lib/error-message";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type AssignmentRecord } from "@/services";
import {
  REQUESTS_LIST_RESOURCE,
  REQUESTS_MAX_SHOWN,
  REQUESTS_ORDERING,
  REQUESTS_PAGE_SIZE,
} from "@/services/modules/transport/assignments/assignments-constant";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import { ApproveRequestDialog } from "./approve-request-dialog";
import { RejectRequestDialog } from "./reject-request-dialog";
import { useApprovalSetting } from "./use-approval-setting";

type Target = { action: "approve" | "reject"; request: AssignmentRecord };

/** The requests waiting for a decision, oldest first. Shown while the school approves rides, and
 * after that is switched off until the last request is decided. Mount it only for a holder of
 * `transport.assignment.approve`. */
export function ApprovalQueue() {
  const t = useTranslations("transport.requests");
  const tErrors = useTranslations("errors");
  const titleId = useId();
  const needsApproval = useApprovalSetting();
  const [pageSize, setPageSize] = useState(REQUESTS_PAGE_SIZE);
  const [target, setTarget] = useState<Target | null>(null);

  const query = {
    status: "pending",
    ordering: REQUESTS_ORDERING,
    page: 1,
    pageSize,
  } as const;
  const requests = useQuery({
    queryKey: queryKeys.list(TRANSPORT_QUERY_MODULE, REQUESTS_LIST_RESOURCE, query),
    queryFn: () => Services.transportAssignments.fetchAssignmentPage(query),
    placeholderData: keepPreviousData,
  });

  if (requests.isError && !requests.data) {
    return (
      <LoadErrorCard
        message={resolveErrorMessage(requests.error, tErrors, t("loadError"))}
        onRetry={() => {
          void requests.refetch();
        }}
      />
    );
  }

  const rows = requests.data?.items ?? [];
  // A dialog stays open over a queue its own refusal has just emptied.
  if (!needsApproval && rows.length === 0 && !target) return null;

  const pagination = requests.data?.pagination;
  const total = pagination && isOffsetPagination(pagination) ? pagination.total_count : rows.length;
  const close = (open: boolean) => {
    if (!open) setTarget(null);
  };

  return (
    <>
      <Card role="region" aria-labelledby={titleId} className="mb-5">
        <CardContent className="space-y-4 p-5">
          <h2 id={titleId} className="text-base font-semibold">
            {t("title")}
          </h2>
          {requests.isPending && (
            <div role="status" aria-busy="true">
              <span className="sr-only">{t("loading")}</span>
              <Skeleton className="h-10 w-full" />
            </div>
          )}
          {requests.data && rows.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("empty")}</p>
          )}
          {rows.length > 0 && (
            <ul className="divide-y divide-border">
              {rows.map((request) => (
                <RequestRow
                  key={request.id}
                  request={request}
                  onDecide={(action) => {
                    setTarget({ action, request });
                  }}
                />
              ))}
            </ul>
          )}
          {total > rows.length && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-muted-foreground">
                {t("shown", { shown: rows.length, total })}
              </p>
              {pageSize < REQUESTS_MAX_SHOWN && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setPageSize(pageSize + REQUESTS_PAGE_SIZE);
                  }}
                >
                  {t("more")}
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>
      {target?.action === "approve" && (
        <ApproveRequestDialog open onOpenChange={close} request={target.request} />
      )}
      {target?.action === "reject" && (
        <RejectRequestDialog open onOpenChange={close} request={target.request} />
      )}
    </>
  );
}

function RequestRow({
  request,
  onDecide,
}: {
  request: AssignmentRecord;
  onDecide: (action: Target["action"]) => void;
}) {
  const t = useTranslations("transport.requests");
  const tAssignments = useTranslations("transport.assignments");
  const locale = useLocale();
  const { data: currentUser } = useCurrentUser();
  const name = request.student_name;
  const isOwn = request.created_by !== null && request.created_by === currentUser?.id;

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0 space-y-1 text-sm">
        <p>
          <span className="font-medium">{name}</span>{" "}
          <span className="text-muted-foreground">{request.admission_number}</span>
        </p>
        <p className="text-muted-foreground">
          {t("from", { route: request.route_name, date: formatDate(request.start_date, locale) })}
        </p>
        {request.replaces_id !== null && (
          <p className="text-muted-foreground">{tAssignments("replaces")}</p>
        )}
      </div>
      {isOwn ? (
        <p className="text-sm text-muted-foreground">{t("own")}</p>
      ) : (
        <div className="flex gap-2">
          <Button
            variant="primary"
            size="sm"
            aria-label={t("approveRow", { name })}
            onClick={() => {
              onDecide("approve");
            }}
          >
            {t("approve")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-label={t("rejectRow", { name })}
            onClick={() => {
              onDecide("reject");
            }}
          >
            {t("reject")}
          </Button>
        </div>
      )}
    </li>
  );
}

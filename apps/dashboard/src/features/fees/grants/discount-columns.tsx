"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import type { DiscountRecord } from "@/services";
import {
  canRevokeDiscount,
  isDiscountUndecided,
} from "@/services/modules/discounts/discounts-helper";
import { isOwnGrant, type GrantDecisionActions } from "@/features/fees/shared/grant-decision";
import {
  DISCOUNT_STATUS_BADGE,
  DISCOUNT_STATUS_LABEL_KEY,
  GRANT_VALUE_TYPE_LABEL_KEY,
} from "@/features/fees/shared/grant-labels";
import { LookedUpName } from "@/features/fees/shared/name-lookup";
import { StatusBadge } from "@/features/fees/shared/status-badge";
import { GrantDecisionButtons } from "./grant-decision-buttons";
import { GrantStatusNote } from "./grant-status-note";
import { discountValidityText, grantValueText } from "./grant-facts";

export interface DiscountRowActions extends GrantDecisionActions<DiscountRecord> {
  canRevoke: boolean;
  onRevoke: (record: DiscountRecord) => void;
}

/**
 * The discounts table's columns; `created_at` and `value` are the sortable ids. Names (fee head,
 * session) arrive through `LookedUpName`, never a dependency of this memo. Revoke shows only to
 * a holder of `fees.discount.waive`, and only on an active discount; Approve and Reject to a
 * holder of `fees.discount.approve`, on a pending discount someone else added.
 */
export function useDiscountColumns({
  canRevoke,
  onRevoke,
  canApprove,
  currentUserId,
  onDecide,
}: DiscountRowActions): ColumnDef<DiscountRecord>[] {
  const t = useTranslations("fees");
  const locale = useLocale();

  return useMemo<ColumnDef<DiscountRecord>[]>(
    () => [
      {
        id: "student",
        enableSorting: false,
        header: () => t("grants.discounts.columns.student"),
        cell: ({ row }) => row.original.student_name,
        meta: {
          headerTitle: t("grants.discounts.columns.student"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "name",
        enableSorting: false,
        header: () => t("grants.discounts.columns.name"),
        cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
        meta: {
          headerTitle: t("grants.discounts.columns.name"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "value",
        accessorKey: "value",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("grants.discounts.columns.value")} />
        ),
        cell: ({ row }) => (
          <span className="tabular-nums">
            {grantValueText(locale, row.original.discount_type, row.original.value)}
            <span className="ms-1.5 text-xs text-muted-foreground">
              {enumLabel(t, GRANT_VALUE_TYPE_LABEL_KEY, row.original.discount_type)}
            </span>
          </span>
        ),
        meta: {
          headerTitle: t("grants.discounts.columns.value"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "head",
        enableSorting: false,
        header: () => t("grants.discounts.columns.head"),
        cell: ({ row }) =>
          row.original.fee_head ? (
            <LookedUpName kind="heads" id={row.original.fee_head} fallback={EMPTY_VALUE} />
          ) : (
            t("grants.discounts.allHeads")
          ),
        meta: {
          headerTitle: t("grants.discounts.columns.head"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "session",
        enableSorting: false,
        header: () => t("grants.discounts.columns.session"),
        cell: ({ row }) => (
          <LookedUpName kind="sessions" id={row.original.academic_session} fallback={EMPTY_VALUE} />
        ),
        meta: {
          headerTitle: t("grants.discounts.columns.session"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "validity",
        enableSorting: false,
        header: () => t("grants.discounts.columns.validity"),
        cell: ({ row }) => discountValidityText(t, locale, row.original),
        meta: {
          headerTitle: t("grants.discounts.columns.validity"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "created_at",
        accessorKey: "created_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("grants.discounts.columns.granted")} />
        ),
        cell: ({ row }) => formatDate(row.original.created_at, locale),
        meta: {
          headerTitle: t("grants.discounts.columns.granted"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("grants.discounts.columns.status"),
        cell: ({ row }) => (
          <div className="flex flex-col items-start gap-1">
            <StatusBadge
              status={row.original.status}
              labels={DISCOUNT_STATUS_LABEL_KEY}
              variants={DISCOUNT_STATUS_BADGE}
            />
            <GrantStatusNote
              grant={row.original}
              isUndecided={isDiscountUndecided(row.original)}
              currentUserId={currentUserId}
            />
          </div>
        ),
        meta: {
          headerTitle: t("grants.discounts.columns.status"),
          skeleton: <Skeleton className="h-5 w-16 rounded-full" />,
        },
      },
      ...(canRevoke || canApprove
        ? [
            {
              id: "actions",
              enableSorting: false,
              enableHiding: false,
              header: () => null,
              cell: ({ row }) => {
                const discount = row.original;
                if (isDiscountUndecided(discount)) {
                  return canApprove && !isOwnGrant(discount, currentUserId) ? (
                    <GrantDecisionButtons
                      name={discount.name}
                      onDecide={(decision) => {
                        onDecide(discount, decision);
                      }}
                    />
                  ) : null;
                }
                return canRevoke && canRevokeDiscount(discount) ? (
                  <Button
                    variant="destructive"
                    appearance="light"
                    size="sm"
                    aria-label={t("grants.discounts.actions.revokeRow", {
                      name: discount.name,
                    })}
                    onClick={() => {
                      onRevoke(discount);
                    }}
                  >
                    {t("grants.discounts.actions.revoke")}
                  </Button>
                ) : null;
              },
              meta: { skeleton: <Skeleton className="h-7 w-16" /> },
            } satisfies ColumnDef<DiscountRecord>,
          ]
        : []),
    ],
    [t, locale, canRevoke, onRevoke, canApprove, currentUserId, onDecide],
  );
}

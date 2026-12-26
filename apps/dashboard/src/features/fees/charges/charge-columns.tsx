"use client";

import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLocale, useTranslations } from "next-intl";
import { Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { CHARGE_STATUS_BADGE, CHARGE_STATUS_LABEL_KEY } from "@/features/fees/shared/charge-labels";
import { StatusBadge } from "@/features/fees/shared/status-badge";
import { formatMoney } from "@/lib/format-decimal";
import { formatMonth } from "@/lib/helpers";
import type { StudentChargeRecord } from "@/services";
import { isPendingCharge } from "@/services/modules/student-charges/student-charges-helper";

export interface ChargeRowActions {
  canBill: boolean;
  canWaive: boolean;
  onBill: (charge: StudentChargeRecord) => void;
  onWaive: (charge: StudentChargeRecord) => void;
}

/** The charges table's columns; `month` and `amount` sort. The buttons show on a pending charge
 * only, so a covered one, which is a zero another charge pays for, has none. */
export function useChargeColumns({
  canBill,
  canWaive,
  onBill,
  onWaive,
}: ChargeRowActions): ColumnDef<StudentChargeRecord>[] {
  const t = useTranslations("fees.charges");
  const locale = useLocale();

  return useMemo<ColumnDef<StudentChargeRecord>[]>(
    () => [
      {
        id: "student",
        enableSorting: false,
        header: () => t("columns.student"),
        cell: ({ row }) => row.original.student_name,
        meta: {
          headerTitle: t("columns.student"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "charge",
        enableSorting: false,
        header: () => t("columns.charge"),
        cell: ({ row }) => (
          <>
            <span className="block">{row.original.description}</span>
            <span className="block text-xs text-muted-foreground">
              {row.original.fee_head_code}
            </span>
          </>
        ),
        meta: {
          headerTitle: t("columns.charge"),
          skeleton: <Skeleton className="h-4 w-40" />,
        },
      },
      {
        id: "month",
        accessorKey: "period_start",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("columns.month")} />,
        cell: ({ row }) => formatMonth(row.original.period_start, locale),
        meta: {
          headerTitle: t("columns.month"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "amount",
        accessorKey: "amount",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.amount")} />
        ),
        cell: ({ row }) => (
          <span className="block text-end tabular-nums">
            {formatMoney(locale, row.original.amount)}
          </span>
        ),
        meta: {
          headerTitle: t("columns.amount"),
          skeleton: <Skeleton className="ms-auto h-4 w-16" />,
        },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("columns.status"),
        cell: ({ row }) => {
          const { status, waived_reason: waivedReason } = row.original;
          const note = status === "covered" ? t("coveredNote") : waivedReason;
          return (
            <>
              <StatusBadge
                status={status}
                labels={CHARGE_STATUS_LABEL_KEY}
                variants={CHARGE_STATUS_BADGE}
              />
              {note && <span className="mt-1 block text-xs text-muted-foreground">{note}</span>}
            </>
          );
        },
        meta: {
          headerTitle: t("columns.status"),
          skeleton: <Skeleton className="h-5 w-16 rounded-full" />,
        },
      },
      ...(canBill || canWaive
        ? [
            {
              id: "actions",
              enableSorting: false,
              enableHiding: false,
              header: () => null,
              cell: ({ row }) => {
                const charge = row.original;
                if (!isPendingCharge(charge)) return null;
                const name = charge.student_name;
                return (
                  <div className="flex gap-2">
                    {canBill && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={t("bill.row", { name })}
                        onClick={() => {
                          onBill(charge);
                        }}
                      >
                        {t("bill.action")}
                      </Button>
                    )}
                    {canWaive && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={t("waive.row", { name, charge: charge.description })}
                        onClick={() => {
                          onWaive(charge);
                        }}
                      >
                        {t("waive.action")}
                      </Button>
                    )}
                  </div>
                );
              },
              meta: { skeleton: <Skeleton className="h-7 w-28" /> },
            } satisfies ColumnDef<StudentChargeRecord>,
          ]
        : []),
    ],
    [t, locale, canBill, canWaive, onBill, onWaive],
  );
}

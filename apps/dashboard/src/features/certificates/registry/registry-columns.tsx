"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import type { AuthenticatedUser } from "@schoolhub/types";
import { Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { RowMenu } from "@/features/certificates/shared/row-menu";
import { useCategoryLabel } from "@/features/certificates/templates/template-labels";
import { useSchoolDate } from "@/hooks/use-school-time-zone";
import { EMPTY_VALUE } from "@/lib/constants";
import type { IssuedCertificate } from "@/services";
import { CERTIFICATE_REGISTRY_ACTIONS_COLUMN_ID } from "@/services/modules/certificate-registry/certificate-registry-constant";
import { CertificateBadges } from "./certificate-badges";
import { CertificatePdfStatus } from "./certificate-pdf-status";
import { allowedCertificateActions, type OnCertificateAction } from "./registry-permissions";

export interface RegistryColumnsOptions {
  user: AuthenticatedUser | undefined;
  /** Opens the certificate's sheet. */
  onOpen: (id: string) => void;
  onAction: OnCertificateAction;
}

/** The registry's columns; sortable ids are the keys of `CERTIFICATE_REGISTRY_SORT_FIELD`. */
export function useRegistryColumns({
  user,
  onOpen,
  onAction,
}: RegistryColumnsOptions): ColumnDef<IssuedCertificate>[] {
  const t = useTranslations("certificates.registry");
  const categoryLabel = useCategoryLabel();
  const schoolDate = useSchoolDate();

  return useMemo<ColumnDef<IssuedCertificate>[]>(
    () => [
      {
        id: "serial",
        accessorKey: "serial_number",
        enableHiding: false,
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.serial")} />,
        cell: ({ row }) => (
          <div>
            <Button
              variant="ghost"
              className="h-auto p-0 text-start font-medium whitespace-normal hover:underline"
              aria-label={t("list.openRow", { serial: row.original.serial_number })}
              onClick={() => {
                onOpen(row.original.id);
              }}
            >
              <span dir="ltr">{row.original.serial_number}</span>
            </Button>
            <p className="text-xs text-muted-foreground">
              {categoryLabel(row.original.certificate_type)}
            </p>
          </div>
        ),
        meta: { headerTitle: t("fields.serial"), skeleton: <Skeleton className="h-8 w-40" /> },
      },
      {
        id: "holder",
        enableSorting: false,
        header: () => t("fields.holder"),
        cell: ({ row }) => row.original.holder_name || EMPTY_VALUE,
        meta: { headerTitle: t("fields.holder"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "issuedAt",
        accessorKey: "issued_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.issuedAt")} />
        ),
        cell: ({ row }) => schoolDate(row.original.issued_at),
        meta: { headerTitle: t("fields.issuedAt"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.status")} />,
        cell: ({ row }) => <CertificateBadges certificate={row.original} />,
        meta: { headerTitle: t("fields.status"), skeleton: <Skeleton className="h-5 w-20" /> },
      },
      {
        id: "pdf",
        enableSorting: false,
        header: () => t("fields.pdf"),
        cell: ({ row }) => <CertificatePdfStatus certificate={row.original} />,
        meta: { headerTitle: t("fields.pdf"), skeleton: <Skeleton className="h-8 w-24" /> },
      },
      {
        id: CERTIFICATE_REGISTRY_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <RowMenu
            label={t("list.rowActions", { serial: row.original.serial_number })}
            actions={allowedCertificateActions(user, row.original)}
            actionLabel={(action) => t(`actions.${action}`)}
            onAction={(action) => {
              onAction(action, row.original);
            }}
          />
        ),
        meta: { skeleton: <Skeleton className="size-8" /> },
      },
    ],
    [t, categoryLabel, schoolDate, user, onOpen, onAction],
  );
}

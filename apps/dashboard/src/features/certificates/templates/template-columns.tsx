"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { certificateTemplatePath } from "@/config/paths";
import { formatDate } from "@/lib/helpers";
import type { CertificateTemplateRow } from "@/services";
import { CERTIFICATE_TEMPLATES_ACTIONS_COLUMN_ID } from "@/services/modules/certificates/certificates-constant";
import { useCategoryLabel, useSubjectLabel, useTemplateLocaleLabel } from "./template-labels";
import { TemplateStatusBadge } from "./template-status-badge";

/** The templates table's columns; sortable ids are the keys of `CERTIFICATE_TEMPLATES_SORT_FIELD`.
 * Only a draft can be edited, so every other row's link says "View". */
export function useTemplateColumns(canUpdate: boolean): ColumnDef<CertificateTemplateRow>[] {
  const t = useTranslations("certificates.templates");
  const locale = useLocale();
  const categoryLabel = useCategoryLabel();
  const subjectLabel = useSubjectLabel();
  const localeLabel = useTemplateLocaleLabel();

  return useMemo<ColumnDef<CertificateTemplateRow>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.name")} />,
        cell: ({ row }) => (
          <div>
            <Link
              href={certificateTemplatePath(row.original.id)}
              className="font-medium hover:underline"
            >
              {row.original.name}
            </Link>
            <p className="text-xs text-muted-foreground">
              {t("list.nameMeta", {
                code: row.original.code,
                version: row.original.version,
                locale: localeLabel(row.original.locale),
              })}
            </p>
          </div>
        ),
        meta: { headerTitle: t("fields.name"), skeleton: <Skeleton className="h-8 w-40" /> },
      },
      {
        id: "category",
        accessorKey: "category",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.category")} />
        ),
        cell: ({ row }) => categoryLabel(row.original.category),
        meta: { headerTitle: t("fields.category"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "subject",
        enableSorting: false,
        header: () => t("fields.subject"),
        cell: ({ row }) => subjectLabel(row.original.subject_type),
        meta: { headerTitle: t("fields.subject"), skeleton: <Skeleton className="h-4 w-16" /> },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.status")} />,
        cell: ({ row }) => <TemplateStatusBadge status={row.original.status} />,
        meta: { headerTitle: t("fields.status"), skeleton: <Skeleton className="h-5 w-16" /> },
      },
      {
        id: "updatedAt",
        accessorKey: "updated_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.updatedAt")} />
        ),
        cell: ({ row }) => formatDate(row.original.updated_at, locale),
        meta: { headerTitle: t("fields.updatedAt"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: CERTIFICATE_TEMPLATES_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const editable = canUpdate && row.original.status === "draft";
          const values = { name: row.original.name, version: row.original.version };
          return (
            <Button variant="ghost" size="sm" asChild>
              <Link
                href={certificateTemplatePath(row.original.id)}
                aria-label={t(editable ? "list.editRow" : "list.viewRow", values)}
              >
                {t(editable ? "actions.edit" : "actions.view")}
              </Link>
            </Button>
          );
        },
        meta: { skeleton: <Skeleton className="h-8 w-14" /> },
      },
    ],
    [t, locale, canUpdate, categoryLabel, subjectLabel, localeLabel],
  );
}

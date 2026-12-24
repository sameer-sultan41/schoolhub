"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import type { AuthenticatedUser } from "@schoolhub/types";
import {
  Button,
  createSelectColumn,
  DataGridColumnHeader,
  DataGridTableRowSelect,
  Skeleton,
} from "@schoolhub/ui";

import { useDocumentName } from "@/features/certificates/shared/use-document-name";
import {
  useCategoryLabel,
  useSubjectLabel,
} from "@/features/certificates/templates/template-labels";
import { formatDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import type { CertificateDocumentRow } from "@/services";
import { CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID } from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  allowedDocumentActions,
  DOCUMENT_GENERATE,
  type OnDocumentAction,
} from "./document-actions";
import { DocumentRowActions } from "./document-row-actions";
import { DocumentStateBadges } from "./document-status-badge";

export interface DocumentColumnsOptions {
  user: AuthenticatedUser | undefined;
  /** Opens the document's sheet. */
  onOpen: (id: string) => void;
  onAction: OnDocumentAction;
}

/** The documents table's columns; sortable ids are the keys of `CERTIFICATE_DOCUMENTS_SORT_FIELD`.
 * A tick box shows only on a row that can be submitted. */
export function useDocumentColumns({
  user,
  onOpen,
  onAction,
}: DocumentColumnsOptions): ColumnDef<CertificateDocumentRow>[] {
  const t = useTranslations("certificates.documents");
  const locale = useLocale();
  const documentName = useDocumentName();
  const categoryLabel = useCategoryLabel();
  const subjectLabel = useSubjectLabel();

  return useMemo<ColumnDef<CertificateDocumentRow>[]>(() => {
    const selectColumn: ColumnDef<CertificateDocumentRow> = {
      ...createSelectColumn<CertificateDocumentRow>({
        selectAll: t("list.selectAll"),
        selectRow: t("list.selectAll"),
        skeleton: <Skeleton className="size-4" />,
      }),
      cell: ({ row }) =>
        row.getCanSelect() ? (
          <DataGridTableRowSelect
            row={row}
            label={t("list.selectRow", { document: documentName(row.original) })}
          />
        ) : null,
    };

    return [
      ...(hasPermission(user, DOCUMENT_GENERATE) ? [selectColumn] : []),
      {
        id: "document",
        enableSorting: false,
        enableHiding: false,
        header: () => t("fields.document"),
        cell: ({ row }) => (
          <div>
            <Button
              variant="ghost"
              className="h-auto p-0 text-start font-medium whitespace-normal hover:underline"
              aria-label={t("list.openRow", { document: documentName(row.original) })}
              onClick={() => {
                onOpen(row.original.id);
              }}
            >
              {row.original.template_name}
            </Button>
            <p className="text-xs text-muted-foreground">{categoryLabel(row.original.category)}</p>
          </div>
        ),
        meta: { headerTitle: t("fields.document"), skeleton: <Skeleton className="h-8 w-40" /> },
      },
      {
        id: "person",
        enableSorting: false,
        header: () => t("fields.person"),
        cell: ({ row }) => (
          <div>
            {row.original.subject_name && <p>{row.original.subject_name}</p>}
            <p className="text-xs text-muted-foreground">
              {subjectLabel(row.original.subject_type)}
            </p>
          </div>
        ),
        meta: { headerTitle: t("fields.person"), skeleton: <Skeleton className="h-8 w-28" /> },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.status")} />,
        cell: ({ row }) => <DocumentStateBadges document={row.original} />,
        meta: { headerTitle: t("fields.status"), skeleton: <Skeleton className="h-5 w-20" /> },
      },
      {
        id: "createdAt",
        accessorKey: "created_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.createdAt")} />
        ),
        cell: ({ row }) => formatDate(row.original.created_at, locale),
        meta: { headerTitle: t("fields.createdAt"), skeleton: <Skeleton className="h-4 w-24" /> },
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
        id: CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <DocumentRowActions
            document={row.original}
            actions={allowedDocumentActions(user, row.original)}
            onAction={onAction}
          />
        ),
        meta: { skeleton: <Skeleton className="size-8" /> },
      },
    ];
  }, [t, locale, user, onOpen, onAction, documentName, categoryLabel, subjectLabel]);
}

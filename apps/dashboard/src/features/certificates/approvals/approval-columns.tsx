"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import {
  createSelectColumn,
  DataGridColumnHeader,
  DataGridTableRowSelect,
  Skeleton,
} from "@schoolhub/ui";

import { decisionActionsColumn, type DecisionAction } from "@/components/decision-actions-column";
import { DocumentCell, PersonCell } from "@/features/certificates/documents/document-cells";
import { useDocumentName } from "@/features/certificates/shared/use-document-name";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { CertificateApprovalRow } from "@/services";
import { CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID } from "@/services/modules/certificate-documents/certificate-documents-constant";

export interface ApprovalColumnsOptions {
  /** Opens the document's sheet. */
  onOpen: (id: string) => void;
  onDecide: (document: CertificateApprovalRow, action: DecisionAction) => void;
}

/** The queue's columns; sortable ids are the keys of `CERTIFICATE_APPROVALS_SORT_FIELD`. Every row
 * can be ticked and decided: the server lists only what waits for the viewer. */
export function useApprovalColumns({
  onOpen,
  onDecide,
}: ApprovalColumnsOptions): ColumnDef<CertificateApprovalRow>[] {
  const t = useTranslations("certificates.approvals");
  const tDocuments = useTranslations("certificates.documents");
  const locale = useLocale();
  const documentName = useDocumentName();

  return useMemo<ColumnDef<CertificateApprovalRow>[]>(
    () => [
      {
        ...createSelectColumn<CertificateApprovalRow>({
          selectAll: t("list.selectAll"),
          selectRow: t("list.selectAll"),
          skeleton: <Skeleton className="size-4" />,
        }),
        cell: ({ row }) => (
          <DataGridTableRowSelect
            row={row}
            label={tDocuments("list.selectRow", { document: documentName(row.original) })}
          />
        ),
      },
      {
        id: "document",
        enableSorting: false,
        enableHiding: false,
        header: () => tDocuments("fields.document"),
        cell: ({ row }) => <DocumentCell document={row.original} onOpen={onOpen} />,
        meta: {
          headerTitle: tDocuments("fields.document"),
          skeleton: <Skeleton className="h-8 w-40" />,
        },
      },
      {
        id: "person",
        enableSorting: false,
        header: () => tDocuments("fields.person"),
        cell: ({ row }) => <PersonCell document={row.original} />,
        meta: {
          headerTitle: tDocuments("fields.person"),
          skeleton: <Skeleton className="h-8 w-28" />,
        },
      },
      {
        id: "step",
        enableSorting: false,
        header: () => t("list.step"),
        cell: ({ row: { original } }) =>
          original.current_level === null
            ? EMPTY_VALUE
            : t("list.stepOf", { level: original.current_level, total: original.level_count }),
        meta: { headerTitle: t("list.step"), skeleton: <Skeleton className="h-4 w-16" /> },
      },
      {
        id: "createdAt",
        accessorKey: "created_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={tDocuments("fields.createdAt")} />
        ),
        cell: ({ row }) => formatDate(row.original.created_at, locale),
        meta: {
          headerTitle: tDocuments("fields.createdAt"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      decisionActionsColumn<CertificateApprovalRow>({
        id: CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID,
        header: t("list.decision"),
        canDecide: () => true,
        labels: (document) => ({
          approve: t("approve.row", { document: documentName(document) }),
          reject: t("reject.row", { document: documentName(document) }),
        }),
        onDecide,
      }),
    ],
    [t, tDocuments, locale, documentName, onOpen, onDecide],
  );
}

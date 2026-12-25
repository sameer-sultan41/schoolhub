"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { CheckCheck, ClipboardCheck } from "lucide-react";

import type { DecisionAction } from "@/components/decision-actions-column";
import { PagedGridCard } from "@/components/paged-grid-card";
import {
  DocumentFilters,
  toDocumentFilterQuery,
  type DocumentFilterValues,
} from "@/features/certificates/documents/document-filters";
import { SelectionBar } from "@/features/certificates/shared/selection-bar";
import { usePagedList } from "@/hooks/use-paged-list";
import {
  Services,
  type CertificateApprovalRow,
  type CertificateDocumentPageQuery,
} from "@/services";
import {
  CERTIFICATE_APPROVALS_DEFAULT_SORTING,
  CERTIFICATE_APPROVALS_RESOURCE,
  CERTIFICATE_APPROVALS_SORT_FIELD,
  CERTIFICATE_APPROVALS_SORTABLE_IDS,
  CERTIFICATE_APPROVALS_URL_FILTERS,
  CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID,
} from "@/services/modules/certificate-documents/certificate-documents-constant";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import { useApprovalColumns } from "./approval-columns";

export interface ApprovalsTableProps {
  onOpen: (id: string) => void;
  onDecide: (document: CertificateApprovalRow, action: DecisionAction) => void;
  /** Approves the ticked documents; `selectRows` ticks others in their place. */
  onApproveSelected: (
    documents: CertificateApprovalRow[],
    selectRows: (ids: readonly string[]) => void,
  ) => void;
}

/** The documents whose current step the viewer can decide, the longest waiting first. */
export function ApprovalsTable({ onOpen, onDecide, onApproveSelected }: ApprovalsTableProps) {
  const t = useTranslations("certificates.approvals");
  const tDocuments = useTranslations("certificates.documents");
  const columns = useApprovalColumns({ onOpen, onDecide });

  const list = usePagedList<
    CertificateApprovalRow,
    keyof DocumentFilterValues,
    CertificateDocumentPageQuery
  >({
    queryModule: CERTIFICATES_QUERY_MODULE,
    resource: CERTIFICATE_APPROVALS_RESOURCE,
    columns,
    urlFilters: CERTIFICATE_APPROVALS_URL_FILTERS,
    sortField: CERTIFICATE_APPROVALS_SORT_FIELD,
    sortableIds: CERTIFICATE_APPROVALS_SORTABLE_IDS,
    defaultSorting: CERTIFICATE_APPROVALS_DEFAULT_SORTING,
    actionsColumnId: CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID,
    showActions: true,
    canSelectRow: () => true,
    toFilterQuery: toDocumentFilterQuery,
    fetchPage: Services.certificateDocuments.fetchWaitingDocumentPage,
  });
  const hasActiveFilter =
    list.search !== "" || Object.values(list.filters).some((value) => value !== "");

  return (
    <PagedGridCard
      table={list.table}
      query={list.query}
      totalCount={list.totalCount}
      isStalePage={list.isStalePage}
      caption={t("list.caption")}
      loadErrorMessage={tDocuments("list.loadError")}
      bulkActions={
        list.selectedRows.length > 0 && (
          <SelectionBar
            count={list.selectedRows.length}
            actions={[
              {
                label: t("bulk.open"),
                icon: <CheckCheck aria-hidden="true" />,
                onAction: () => {
                  onApproveSelected(list.selectedRows, list.selectRows);
                },
              },
            ]}
          />
        )
      }
      filters={
        <DocumentFilters
          searchInput={list.searchInput}
          onSearch={list.setSearchInput}
          filters={list.filters}
          onFilter={list.setFilters}
        />
      }
      emptyState={
        <EmptyState
          icon={ClipboardCheck}
          title={hasActiveFilter ? tDocuments("list.noMatches") : t("list.emptyTitle")}
          description={
            hasActiveFilter ? tDocuments("list.noMatchesDescription") : t("list.emptyDescription")
          }
        />
      }
    />
  );
}

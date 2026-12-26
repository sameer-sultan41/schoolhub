"use client";

import { useMemo, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { EmptyState, Tabs, TabsContent } from "@schoolhub/ui";
import { BadgeCheck, FileText, Send } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { ResponsiveTabsList } from "@/components/responsive-tabs-list";
import { SelectionBar } from "@/features/certificates/shared/selection-bar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import {
  Services,
  type CertificateDocumentPageQuery,
  type CertificateDocumentRow,
} from "@/services";
import {
  CERTIFICATE_DOCUMENT_STATUSES,
  CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID,
  CERTIFICATE_DOCUMENTS_DEFAULT_SORTING,
  CERTIFICATE_DOCUMENTS_RESOURCE,
  CERTIFICATE_DOCUMENTS_SORT_FIELD,
  CERTIFICATE_DOCUMENTS_SORTABLE_IDS,
  CERTIFICATE_DOCUMENTS_URL_FILTERS,
} from "@/services/modules/certificate-documents/certificate-documents-constant";
import { CERTIFICATES_QUERY_MODULE } from "@/services/modules/certificates/certificates-constant";
import {
  allowedDocumentActions,
  BULK_DOCUMENT_ACTIONS,
  type BulkDocumentAction,
  type OnDocumentAction,
} from "./document-actions";
import { useDocumentColumns } from "./document-columns";
import { DocumentFilters, toDocumentFilterQuery } from "./document-filters";
import { useDocumentStatusLabel } from "./document-status-badge";

type FilterKeys = keyof typeof CERTIFICATE_DOCUMENTS_URL_FILTERS;

const BULK_BUTTONS = {
  submit: { labelKey: "bulkSubmit.open", icon: <Send aria-hidden="true" /> },
  issue: { labelKey: "bulkIssue.open", icon: <BadgeCheck aria-hidden="true" /> },
} as const satisfies Record<BulkDocumentAction, { labelKey: string; icon: ReactNode }>;

function toFilterQuery({ status, ...filters }: Record<FilterKeys, string>) {
  return { status, ...toDocumentFilterQuery(filters) };
}

export interface DocumentsTableProps {
  onOpen: (id: string) => void;
  onAction: OnDocumentAction;
  /** Submits or issues the ticked documents that can be; `selectRows` leaves only those of them
   * ticked, beside the ones the action never took. */
  onBulkAction: (
    action: BulkDocumentAction,
    documents: CertificateDocumentRow[],
    selectRows: (ids: readonly string[]) => void,
  ) => void;
}

/** Every prepared document the viewer may see, by status, with drafts to tick and submit and
 * approved ones to tick and issue. */
export function DocumentsTable({ onOpen, onAction, onBulkAction }: DocumentsTableProps) {
  const t = useTranslations("certificates.documents");
  const statusLabel = useDocumentStatusLabel();
  const { data: currentUser } = useCurrentUser();
  const columns = useDocumentColumns({ user: currentUser, onOpen, onAction });

  const canDo = (action: BulkDocumentAction, document: CertificateDocumentRow) =>
    allowedDocumentActions(currentUser, document).includes(action);

  const list = usePagedList<CertificateDocumentRow, FilterKeys, CertificateDocumentPageQuery>({
    queryModule: CERTIFICATES_QUERY_MODULE,
    resource: CERTIFICATE_DOCUMENTS_RESOURCE,
    columns,
    urlFilters: CERTIFICATE_DOCUMENTS_URL_FILTERS,
    sortField: CERTIFICATE_DOCUMENTS_SORT_FIELD,
    sortableIds: CERTIFICATE_DOCUMENTS_SORTABLE_IDS,
    defaultSorting: CERTIFICATE_DOCUMENTS_DEFAULT_SORTING,
    actionsColumnId: CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID,
    showActions: true,
    canSelectRow: (document) => BULK_DOCUMENT_ACTIONS.some((action) => canDo(action, document)),
    toFilterQuery,
    fetchPage: Services.certificateDocuments.fetchDocumentPage,
  });
  const hasActiveFilter =
    list.search !== "" || Object.values(list.filters).some((value) => value !== "");
  // Stable, so the tab list measures itself again only when a label changes.
  const tabs = useMemo(
    () => [
      { value: FILTER_ALL, label: t("list.allStatuses") },
      ...CERTIFICATE_DOCUMENT_STATUSES.map((status) => ({
        value: status,
        label: statusLabel(status),
      })),
    ],
    [t, statusLabel],
  );
  const bulkActions = BULK_DOCUMENT_ACTIONS.flatMap((action) => {
    const taken = list.selectedRows.filter((document) => canDo(action, document));
    if (taken.length === 0) return [];
    const others = list.selectedRows.filter((document) => !taken.includes(document));
    return {
      ...BULK_BUTTONS[action],
      label: t(BULK_BUTTONS[action].labelKey),
      onAction: () => {
        onBulkAction(action, taken, (ids) => {
          list.selectRows([...ids, ...others.map((document) => document.id)]);
        });
      },
    };
  });
  const tab = list.filters.status || FILTER_ALL;
  const selectTab = (value: string) => {
    list.setFilters({ status: value === FILTER_ALL ? "" : value });
  };

  return (
    <Tabs value={tab} onValueChange={selectTab} className="space-y-4">
      <ResponsiveTabsList
        items={tabs}
        value={tab}
        onValueChange={selectTab}
        moreLabel={t("list.moreStatuses")}
        className="relative border-b border-border"
      />
      <TabsContent value={tab}>
        <PagedGridCard
          table={list.table}
          query={list.query}
          totalCount={list.totalCount}
          isStalePage={list.isStalePage}
          caption={t("list.caption")}
          loadErrorMessage={t("list.loadError")}
          bulkActions={
            list.selectedRows.length > 0 && (
              <SelectionBar count={list.selectedRows.length} actions={bulkActions} />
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
              icon={FileText}
              title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
              description={t(
                hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription",
              )}
            />
          }
        />
      </TabsContent>
    </Tabs>
  );
}

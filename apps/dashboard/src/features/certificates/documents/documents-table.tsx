"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { Button, EmptyState, Tabs, TabsContent } from "@schoolhub/ui";
import { FileText, Send } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { ResponsiveTabsList } from "@/components/responsive-tabs-list";
import { SearchInput } from "@/components/search-input";
import {
  useCategoryLabel,
  useSubjectLabel,
} from "@/features/certificates/templates/template-labels";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import {
  Services,
  type CertificateDocumentPageQuery,
  type CertificateDocumentRow,
} from "@/services";
import {
  CERTIFICATE_BULK_MAX,
  CERTIFICATE_DOCUMENT_SOURCES,
  CERTIFICATE_DOCUMENT_STATUSES,
  CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID,
  CERTIFICATE_DOCUMENTS_DEFAULT_SORTING,
  CERTIFICATE_DOCUMENTS_RESOURCE,
  CERTIFICATE_DOCUMENTS_SORT_FIELD,
  CERTIFICATE_DOCUMENTS_SORTABLE_IDS,
  CERTIFICATE_DOCUMENTS_URL_FILTERS,
} from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  CERTIFICATE_CATEGORIES,
  CERTIFICATE_SUBJECT_TYPES,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";
import { allowedDocumentActions, type OnDocumentAction } from "./document-actions";
import { useDocumentColumns } from "./document-columns";
import { useDocumentStatusLabel } from "./document-status-badge";

type DocumentFilters = keyof typeof CERTIFICATE_DOCUMENTS_URL_FILTERS;

function toFilterQuery({ status, category, subject, source }: Record<DocumentFilters, string>) {
  return {
    status,
    category,
    subjectType: subject,
    requestedInPortal: source === "" ? undefined : source === "portal",
  };
}

export interface DocumentsTableProps {
  onOpen: (id: string) => void;
  onAction: OnDocumentAction;
  /** Submits the ticked drafts; `selectRows` ticks others in their place. */
  onSubmitSelected: (
    documents: CertificateDocumentRow[],
    selectRows: (ids: readonly string[]) => void,
  ) => void;
}

/** Every prepared document the viewer may see, by status, with drafts to tick and submit. */
export function DocumentsTable({ onOpen, onAction, onSubmitSelected }: DocumentsTableProps) {
  const t = useTranslations("certificates.documents");
  const categoryLabel = useCategoryLabel();
  const subjectLabel = useSubjectLabel();
  const statusLabel = useDocumentStatusLabel();
  const { data: currentUser } = useCurrentUser();
  const columns = useDocumentColumns({ user: currentUser, onOpen, onAction });

  const list = usePagedList<CertificateDocumentRow, DocumentFilters, CertificateDocumentPageQuery>({
    queryModule: CERTIFICATES_QUERY_MODULE,
    resource: CERTIFICATE_DOCUMENTS_RESOURCE,
    columns,
    urlFilters: CERTIFICATE_DOCUMENTS_URL_FILTERS,
    sortField: CERTIFICATE_DOCUMENTS_SORT_FIELD,
    sortableIds: CERTIFICATE_DOCUMENTS_SORTABLE_IDS,
    defaultSorting: CERTIFICATE_DOCUMENTS_DEFAULT_SORTING,
    actionsColumnId: CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID,
    showActions: true,
    canSelectRow: (document) => allowedDocumentActions(currentUser, document).includes("submit"),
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
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground" role="status">
                  {t("list.selected", {
                    count: list.selectedRows.length,
                    max: CERTIFICATE_BULK_MAX,
                  })}
                </span>
                <Button
                  size="sm"
                  onClick={() => {
                    onSubmitSelected(list.selectedRows, list.selectRows);
                  }}
                >
                  <Send aria-hidden="true" />
                  {t("bulkSubmit.open")}
                </Button>
              </div>
            )
          }
          filters={
            <>
              <SearchInput
                value={list.searchInput}
                onChange={list.setSearchInput}
                ariaLabel={t("list.search")}
                placeholder={t("list.searchPlaceholder")}
                clearLabel={t("list.clearSearch")}
              />
              <FilterSelect
                label={t("fields.category")}
                allLabel={t("list.allCategories")}
                value={list.filters.category}
                onChange={(category) => {
                  list.setFilters({ category });
                }}
                options={CERTIFICATE_CATEGORIES.map((id) => ({ id, name: categoryLabel(id) }))}
              />
              <FilterSelect
                label={t("fields.subject")}
                allLabel={t("list.allSubjects")}
                value={list.filters.subject}
                onChange={(subject) => {
                  list.setFilters({ subject });
                }}
                options={CERTIFICATE_SUBJECT_TYPES.map((id) => ({ id, name: subjectLabel(id) }))}
              />
              <FilterSelect
                label={t("fields.source")}
                allLabel={t("list.allSources")}
                value={list.filters.source}
                onChange={(source) => {
                  list.setFilters({ source });
                }}
                options={CERTIFICATE_DOCUMENT_SOURCES.map((id) => ({
                  id,
                  name: id === "portal" ? t("requestedInPortal") : t("preparedByOffice"),
                }))}
              />
            </>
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

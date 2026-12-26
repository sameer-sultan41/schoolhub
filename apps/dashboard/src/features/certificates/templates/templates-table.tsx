"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { Award } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { hasPermission } from "@/lib/permissions";
import {
  Services,
  type CertificateTemplatePageQuery,
  type CertificateTemplateRow,
} from "@/services";
import {
  CERTIFICATE_CATEGORIES,
  CERTIFICATE_SUBJECT_TYPES,
  CERTIFICATE_TEMPLATE_STATUSES,
  CERTIFICATE_TEMPLATES_ACTIONS_COLUMN_ID,
  CERTIFICATE_TEMPLATES_DEFAULT_SORTING,
  CERTIFICATE_TEMPLATES_RESOURCE,
  CERTIFICATE_TEMPLATES_SORT_FIELD,
  CERTIFICATE_TEMPLATES_SORTABLE_IDS,
  CERTIFICATE_TEMPLATES_URL_FILTERS,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";
import { useTemplateColumns } from "./template-columns";
import { useCategoryLabel, useSubjectLabel } from "./template-labels";
import { TEMPLATE_UPDATE } from "./template-permissions";

type TemplateFilters = "status" | "category" | "subject";

function toFilterQuery({ status, category, subject }: Record<TemplateFilters, string>) {
  return { status, category, subjectType: subject };
}

/** Every version of every template, searched and filtered. A version's actions live on its page. */
export function TemplatesTable() {
  const t = useTranslations("certificates.templates");
  const categoryLabel = useCategoryLabel();
  const subjectLabel = useSubjectLabel();
  const { data: currentUser } = useCurrentUser();
  const columns = useTemplateColumns(hasPermission(currentUser, TEMPLATE_UPDATE));

  const list = usePagedList<CertificateTemplateRow, TemplateFilters, CertificateTemplatePageQuery>({
    queryModule: CERTIFICATES_QUERY_MODULE,
    resource: CERTIFICATE_TEMPLATES_RESOURCE,
    columns,
    urlFilters: CERTIFICATE_TEMPLATES_URL_FILTERS,
    sortField: CERTIFICATE_TEMPLATES_SORT_FIELD,
    sortableIds: CERTIFICATE_TEMPLATES_SORTABLE_IDS,
    defaultSorting: CERTIFICATE_TEMPLATES_DEFAULT_SORTING,
    actionsColumnId: CERTIFICATE_TEMPLATES_ACTIONS_COLUMN_ID,
    showActions: true,
    toFilterQuery,
    fetchPage: Services.certificates.fetchTemplatePage,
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
      loadErrorMessage={t("list.loadError")}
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
            label={t("fields.status")}
            allLabel={t("list.allStatuses")}
            value={list.filters.status}
            onChange={(status) => {
              list.setFilters({ status });
            }}
            options={CERTIFICATE_TEMPLATE_STATUSES.map((id) => ({ id, name: t(`status.${id}`) }))}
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
        </>
      }
      emptyState={
        <EmptyState
          icon={Award}
          title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
          description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
        />
      }
    />
  );
}

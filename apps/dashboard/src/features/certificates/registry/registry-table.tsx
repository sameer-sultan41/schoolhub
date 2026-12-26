"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { Award } from "lucide-react";

import { useAcademicSession } from "@/components/academic-session/use-academic-session";
import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import { useCategoryLabel } from "@/features/certificates/templates/template-labels";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { hasPermission } from "@/lib/permissions";
import { Services, type IssuedCertificate, type IssuedCertificatePageQuery } from "@/services";
import {
  CERTIFICATE_REGISTRY_ACTIONS_COLUMN_ID,
  CERTIFICATE_REGISTRY_DEFAULT_SORTING,
  CERTIFICATE_REGISTRY_RESOURCE,
  CERTIFICATE_REGISTRY_SORT_FIELD,
  CERTIFICATE_REGISTRY_SORTABLE_IDS,
  CERTIFICATE_REGISTRY_URL_FILTERS,
  ISSUED_CERTIFICATE_STATUSES,
} from "@/services/modules/certificate-registry/certificate-registry-constant";
import {
  CERTIFICATE_CATEGORIES,
  CERTIFICATES_QUERY_MODULE,
} from "@/services/modules/certificates/certificates-constant";
import { useRegistryColumns } from "./registry-columns";
import {
  CERTIFICATE_ISSUE,
  CERTIFICATE_REVOKE,
  type OnCertificateAction,
} from "./registry-permissions";

type FilterKeys = keyof typeof CERTIFICATE_REGISTRY_URL_FILTERS;

function toFilterQuery({ session, ...filters }: Record<FilterKeys, string>) {
  return { ...filters, academicSessionId: session };
}

export interface RegistryTableProps {
  onOpen: (id: string) => void;
  onAction: OnCertificateAction;
}

/** Every issued certificate, newest first, found by its number or its holder. */
export function RegistryTable({ onOpen, onAction }: RegistryTableProps) {
  const t = useTranslations("certificates.registry");
  const categoryLabel = useCategoryLabel();
  const { data: currentUser } = useCurrentUser();
  const { sessions = [] } = useAcademicSession("");
  const columns = useRegistryColumns({ user: currentUser, onOpen, onAction });

  const list = usePagedList<IssuedCertificate, FilterKeys, IssuedCertificatePageQuery>({
    queryModule: CERTIFICATES_QUERY_MODULE,
    resource: CERTIFICATE_REGISTRY_RESOURCE,
    columns,
    urlFilters: CERTIFICATE_REGISTRY_URL_FILTERS,
    sortField: CERTIFICATE_REGISTRY_SORT_FIELD,
    sortableIds: CERTIFICATE_REGISTRY_SORTABLE_IDS,
    defaultSorting: CERTIFICATE_REGISTRY_DEFAULT_SORTING,
    actionsColumnId: CERTIFICATE_REGISTRY_ACTIONS_COLUMN_ID,
    showActions:
      hasPermission(currentUser, CERTIFICATE_ISSUE) ||
      hasPermission(currentUser, CERTIFICATE_REVOKE),
    toFilterQuery,
    fetchPage: Services.certificateRegistry.fetchCertificatePage,
  });
  const { filters, searchInput } = list;
  const isFiltered = searchInput !== "" || Object.values(filters).some((value) => value !== "");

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
            value={searchInput}
            onChange={list.setSearchInput}
            ariaLabel={t("list.search")}
            placeholder={t("list.searchPlaceholder")}
            clearLabel={t("list.clearSearch")}
          />
          <FilterSelect
            label={t("fields.status")}
            allLabel={t("list.allStatuses")}
            value={filters.status}
            onChange={(status) => {
              list.setFilters({ status });
            }}
            options={ISSUED_CERTIFICATE_STATUSES.map((id) => ({ id, name: t(`status.${id}`) }))}
          />
          <FilterSelect
            label={t("fields.category")}
            allLabel={t("list.allCategories")}
            value={filters.category}
            onChange={(category) => {
              list.setFilters({ category });
            }}
            options={CERTIFICATE_CATEGORIES.map((id) => ({ id, name: categoryLabel(id) }))}
          />
          <FilterSelect
            label={t("fields.session")}
            allLabel={t("list.allSessions")}
            value={filters.session}
            onChange={(session) => {
              list.setFilters({ session });
            }}
            options={sessions}
          />
        </>
      }
      emptyState={
        <EmptyState
          icon={Award}
          title={t(isFiltered ? "list.noMatches" : "list.emptyTitle")}
          description={t(isFiltered ? "list.noMatchesDescription" : "list.emptyDescription")}
        />
      }
    />
  );
}

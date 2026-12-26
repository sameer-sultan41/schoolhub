"use client";

import { useTranslations } from "next-intl";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import {
  useCategoryLabel,
  useSubjectLabel,
} from "@/features/certificates/templates/template-labels";
import {
  CERTIFICATE_DOCUMENT_SOURCES,
  type CERTIFICATE_APPROVALS_URL_FILTERS,
} from "@/services/modules/certificate-documents/certificate-documents-constant";
import {
  CERTIFICATE_CATEGORIES,
  CERTIFICATE_SUBJECT_TYPES,
} from "@/services/modules/certificates/certificates-constant";

/** The filters every list of prepared documents has. */
export type DocumentFilterValues = Record<keyof typeof CERTIFICATE_APPROVALS_URL_FILTERS, string>;

/** Those filters as the page query's own; a blank one is no filter. */
export function toDocumentFilterQuery({ category, subject, source }: DocumentFilterValues) {
  return {
    category,
    subjectType: subject,
    requestedInPortal: source === "" ? undefined : source === "portal",
  };
}

export interface DocumentFiltersProps {
  searchInput: string;
  onSearch: (value: string) => void;
  filters: DocumentFilterValues;
  onFilter: (filters: Partial<DocumentFilterValues>) => void;
}

/** A documents list's search box and its category, subject and source filters. */
export function DocumentFilters({
  searchInput,
  onSearch,
  filters,
  onFilter,
}: DocumentFiltersProps) {
  const t = useTranslations("certificates.documents");
  const categoryLabel = useCategoryLabel();
  const subjectLabel = useSubjectLabel();

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearch}
        ariaLabel={t("list.search")}
        placeholder={t("list.searchPlaceholder")}
        clearLabel={t("list.clearSearch")}
      />
      <FilterSelect
        label={t("fields.category")}
        allLabel={t("list.allCategories")}
        value={filters.category}
        onChange={(category) => {
          onFilter({ category });
        }}
        options={CERTIFICATE_CATEGORIES.map((id) => ({ id, name: categoryLabel(id) }))}
      />
      <FilterSelect
        label={t("fields.subject")}
        allLabel={t("list.allSubjects")}
        value={filters.subject}
        onChange={(subject) => {
          onFilter({ subject });
        }}
        options={CERTIFICATE_SUBJECT_TYPES.map((id) => ({ id, name: subjectLabel(id) }))}
      />
      <FilterSelect
        label={t("fields.source")}
        allLabel={t("list.allSources")}
        value={filters.source}
        onChange={(source) => {
          onFilter({ source });
        }}
        options={CERTIFICATE_DOCUMENT_SOURCES.map((id) => ({
          id,
          name: id === "portal" ? t("requestedInPortal") : t("preparedByOffice"),
        }))}
      />
    </>
  );
}

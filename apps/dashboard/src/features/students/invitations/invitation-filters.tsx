"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import { useCampuses, useClasses, useSections } from "@/hooks/use-reference-data";
import type { InvitationSummary } from "@/services";
import {
  INVITATION_PROBLEMS,
  type GUARDIAN_INVITATIONS_URL_FILTERS,
} from "@/services/modules/guardian-invitations/guardian-invitations-constant";

export type InvitationFilterValues = Record<keyof typeof GUARDIAN_INVITATIONS_URL_FILTERS, string>;

export interface InvitationFiltersProps {
  searchInput: string;
  onSearch: (value: string) => void;
  filters: InvitationFilterValues;
  /** Stable: the stale-section effect runs again when it changes. */
  onFilter: (filters: Partial<InvitationFilterValues>) => void;
  /** How many have each problem, once it is known. */
  problemCounts: InvitationSummary["problems"] | undefined;
}

/** The search box, where the children are, and, among the problems, which one. */
export function InvitationFilters({
  searchInput,
  onSearch,
  filters,
  onFilter,
  problemCounts,
}: InvitationFiltersProps) {
  const t = useTranslations("students.invitations");
  const campuses = useCampuses();
  const classes = useClasses();
  const { data: sections } = useSections(filters.class);

  // A section from an old link that isn't one of the class's is dropped once the list is known.
  const isSectionStale =
    filters.section !== "" &&
    (filters.class === "" ||
      (sections !== undefined && !sections.some(({ id }) => id === filters.section)));
  useEffect(() => {
    if (isSectionStale) onFilter({ section: "" });
  }, [isSectionStale, onFilter]);

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearch}
        ariaLabel={t("filters.search")}
        placeholder={t("filters.searchPlaceholder")}
        clearLabel={t("filters.clearSearch")}
      />
      {filters.state === "problem" && (
        <FilterSelect
          label={t("filters.problem")}
          allLabel={t("filters.allProblems")}
          value={filters.problem}
          onChange={(problem) => {
            onFilter({ problem });
          }}
          options={INVITATION_PROBLEMS.map((id) => ({
            id,
            name: problemCounts
              ? t("withCount", { label: t(`problems.${id}`), count: problemCounts[id] })
              : t(`problems.${id}`),
          }))}
        />
      )}
      <FilterSelect
        label={t("filters.campus")}
        allLabel={t("filters.allCampuses")}
        value={filters.campus}
        onChange={(campus) => {
          onFilter({ campus });
        }}
        options={campuses.data ?? []}
      />
      <FilterSelect
        label={t("filters.class")}
        allLabel={t("filters.allClasses")}
        value={filters.class}
        onChange={(classId) => {
          onFilter({ class: classId, section: "" });
        }}
        options={classes.data ?? []}
      />
      <FilterSelect
        label={t("filters.section")}
        allLabel={t("filters.allSections")}
        value={filters.section}
        onChange={(section) => {
          onFilter({ section });
        }}
        options={sections ?? []}
        disabled={filters.class === ""}
      />
    </>
  );
}

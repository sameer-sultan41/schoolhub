"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import { SearchInput } from "@/components/search-input";
import { LEAD_STAGE_STYLE } from "@/features/admissions/admissions-labels";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { LEAD_STAGES } from "@/services/modules/admissions/leads/leads-constant";

export interface LeadFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  stage: string;
  onStageChange: (stage: string) => void;
}

/** The lead queue's search box and its stage filter. */
export function LeadFilters({
  searchInput,
  onSearchInputChange,
  stage,
  onStageChange,
}: LeadFiltersProps) {
  const t = useTranslations("admissions");

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("filters.search")}
        placeholder={t("leads.list.searchPlaceholder")}
        clearLabel={t("filters.clearSearch")}
      />
      <Select value={stage} onValueChange={onStageChange}>
        <SelectTrigger className="w-full sm:w-44" aria-label={t("leads.filters.stage")}>
          <SelectValue placeholder={t("leads.filters.stage")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("filters.all")}</SelectItem>
          {LEAD_STAGES.map((value) => (
            <SelectItem key={value} value={value}>
              {enumLabel(t, LEAD_STAGE_STYLE.labels, value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

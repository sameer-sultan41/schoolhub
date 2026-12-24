"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import { useAcademicSessions } from "@/hooks/use-reference-data";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { CAMPAIGN_STATUSES } from "@/services/modules/admissions/campaigns/campaigns-constant";
import { CAMPAIGN_STATUS_STYLE } from "@/features/admissions/admissions-labels";

export interface CampaignFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  status: string;
  onStatusChange: (status: string) => void;
  sessionId: string;
  onSessionIdChange: (sessionId: string) => void;
}

/** The campaigns list's search box and its status and session filters. */
export function CampaignFilters({
  searchInput,
  onSearchInputChange,
  status,
  onStatusChange,
  sessionId,
  onSessionIdChange,
}: CampaignFiltersProps) {
  const t = useTranslations("admissions");
  const sessionsQuery = useAcademicSessions();

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("filters.search")}
        placeholder={t("campaigns.list.searchPlaceholder")}
        clearLabel={t("filters.clearSearch")}
      />
      <Select value={status} onValueChange={onStatusChange}>
        <SelectTrigger className="w-full sm:w-40" aria-label={t("campaigns.filters.status")}>
          <SelectValue placeholder={t("campaigns.filters.status")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("filters.all")}</SelectItem>
          {CAMPAIGN_STATUSES.map((value) => (
            <SelectItem key={value} value={value}>
              {enumLabel(t, CAMPAIGN_STATUS_STYLE.labels, value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FilterSelect
        label={t("campaigns.filters.session")}
        allLabel={t("filters.all")}
        value={sessionId}
        onChange={onSessionIdChange}
        options={sessionsQuery.data ?? []}
      />
    </>
  );
}

"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import { SearchInput } from "@/components/search-input";
import { APPLICATION_STATUS_STYLE } from "@/features/admissions/admissions-labels";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { APPLICATION_STATUSES } from "@/services/modules/admissions/applications/applications-constant";

export interface ApplicationFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  status: string;
  onStatusChange: (status: string) => void;
  campaign: string;
  onCampaignChange: (campaign: string) => void;
  /** The campaigns the viewer may read; none when they hold no campaign key. */
  campaigns: readonly { id: string; name: string }[];
}

/** The applications list's search box and its status and campaign filters. */
export function ApplicationFilters({
  searchInput,
  onSearchInputChange,
  status,
  onStatusChange,
  campaign,
  onCampaignChange,
  campaigns,
}: ApplicationFiltersProps) {
  const t = useTranslations("admissions");

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("filters.search")}
        placeholder={t("applications.list.searchPlaceholder")}
        clearLabel={t("filters.clearSearch")}
      />
      <Select value={status} onValueChange={onStatusChange}>
        <SelectTrigger className="w-full sm:w-48" aria-label={t("applications.filters.status")}>
          <SelectValue placeholder={t("applications.filters.status")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("filters.all")}</SelectItem>
          {APPLICATION_STATUSES.map((value) => (
            <SelectItem key={value} value={value}>
              {enumLabel(t, APPLICATION_STATUS_STYLE.labels, value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {campaigns.length > 0 && (
        <Select value={campaign} onValueChange={onCampaignChange}>
          <SelectTrigger className="w-full sm:w-56" aria-label={t("applications.filters.campaign")}>
            <SelectValue placeholder={t("applications.filters.campaign")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={FILTER_ALL}>{t("filters.all")}</SelectItem>
            {campaigns.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </>
  );
}

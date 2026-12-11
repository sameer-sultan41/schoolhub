"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@schoolhub/ui";

import { SearchInput } from "@/components/search-input";
import {
  ENQUIRY_SOURCE_LABEL_KEY,
  ENQUIRY_STATUS_STYLE,
} from "@/features/admissions/admissions-labels";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import {
  ENQUIRY_SOURCES,
  ENQUIRY_STATUSES,
} from "@/services/modules/admissions/enquiries/enquiries-constant";

export interface EnquiryFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  status: string;
  onStatusChange: (status: string) => void;
  source: string;
  onSourceChange: (source: string) => void;
}

/** The enquiries list's search box and its status and source filters. */
export function EnquiryFilters({
  searchInput,
  onSearchInputChange,
  status,
  onStatusChange,
  source,
  onSourceChange,
}: EnquiryFiltersProps) {
  const t = useTranslations("admissions");

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("filters.search")}
        placeholder={t("enquiries.list.searchPlaceholder")}
        clearLabel={t("filters.clearSearch")}
      />
      <Select value={status} onValueChange={onStatusChange}>
        <SelectTrigger className="w-full sm:w-40" aria-label={t("enquiries.filters.status")}>
          <SelectValue placeholder={t("enquiries.filters.status")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("filters.all")}</SelectItem>
          {ENQUIRY_STATUSES.map((value) => (
            <SelectItem key={value} value={value}>
              {enumLabel(t, ENQUIRY_STATUS_STYLE.labels, value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={source} onValueChange={onSourceChange}>
        <SelectTrigger className="w-full sm:w-40" aria-label={t("enquiries.filters.source")}>
          <SelectValue placeholder={t("enquiries.filters.source")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FILTER_ALL}>{t("filters.all")}</SelectItem>
          {ENQUIRY_SOURCES.map((value) => (
            <SelectItem key={value} value={value}>
              {enumLabel(t, ENQUIRY_SOURCE_LABEL_KEY, value)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

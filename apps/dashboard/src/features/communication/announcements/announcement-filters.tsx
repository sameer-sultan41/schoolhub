"use client";

import { useTranslations } from "next-intl";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import {
  AUDIENCE_FILTER_LABEL_KEY,
  ANNOUNCEMENT_STATUS_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { FILTER_ALL } from "@/lib/constants";
import {
  ANNOUNCEMENT_STATUSES,
  AUDIENCE_FILTER_OPTIONS,
} from "@/services/modules/announcements/announcements-constant";
import { audienceTypeFilter } from "@/services/modules/announcements/announcements-helper";

/** The URL filter keys this component writes (`ANNOUNCEMENTS_URL_FILTERS`). */
export interface AnnouncementFilterValues {
  status: string;
  audience_type: string;
  campus_id: string;
}

export interface AnnouncementFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  values: AnnouncementFilterValues;
  onChange: (updates: Partial<AnnouncementFilterValues>) => void;
  /** The campus options, or `undefined` for a viewer who cannot read campuses (no filter). */
  campuses: readonly { id: string; name: string }[] | undefined;
}

/** The announcements directory's search box and its status, audience and campus filters. */
export function AnnouncementFilters({
  searchInput,
  onSearchInputChange,
  values,
  onChange,
  campuses,
}: AnnouncementFiltersProps) {
  const t = useTranslations("communication");
  const all = t("announcements.filters.all");

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("announcements.filters.search")}
        placeholder={t("announcements.filters.searchPlaceholder")}
        clearLabel={t("announcements.filters.clearSearch")}
      />
      <FilterSelect
        label={t("announcements.filters.status")}
        allLabel={all}
        value={values.status === FILTER_ALL ? "" : values.status}
        options={ANNOUNCEMENT_STATUSES.map((status) => ({
          id: status,
          name: t(ANNOUNCEMENT_STATUS_LABEL_KEY[status]),
        }))}
        onChange={(status) => {
          onChange({ status: status || FILTER_ALL });
        }}
      />
      <FilterSelect
        label={t("announcements.filters.audience")}
        allLabel={all}
        value={values.audience_type}
        options={AUDIENCE_FILTER_OPTIONS.map((value) => ({
          id: value,
          name: t(AUDIENCE_FILTER_LABEL_KEY[audienceTypeFilter(value) ?? "all"]),
        }))}
        onChange={(type) => {
          onChange({ audience_type: type });
        }}
      />
      {campuses && (
        <FilterSelect
          label={t("announcements.filters.campus")}
          allLabel={all}
          value={values.campus_id}
          options={campuses}
          onChange={(campusId) => {
            onChange({ campus_id: campusId });
          }}
        />
      )}
    </>
  );
}

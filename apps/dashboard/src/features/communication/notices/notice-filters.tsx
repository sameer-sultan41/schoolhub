"use client";

import { useTranslations } from "next-intl";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import {
  NOTICE_STATUS_LABEL_KEY,
  NOTICE_TYPE_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { FILTER_ALL } from "@/lib/constants";
import {
  ACKNOWLEDGMENT_NOT_REQUIRED,
  ACKNOWLEDGMENT_REQUIRED,
  NOTICE_STATUSES,
  NOTICE_TYPES,
} from "@/services/modules/notices/notices-constant";

/** The URL filter keys this component writes (`NOTICES_URL_FILTERS`). */
export interface NoticeFilterValues {
  status: string;
  notice_type: string;
  acknowledgment: string;
}

export interface NoticeFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  values: NoticeFilterValues;
  onChange: (updates: Partial<NoticeFilterValues>) => void;
}

/** A select's value for a filter whose "no filter" is `FILTER_ALL`. */
const selected = (value: string) => (value === FILTER_ALL ? "" : value);

/** The notices directory's search box and its status, type and acknowledgment filters. */
export function NoticeFilters({
  searchInput,
  onSearchInputChange,
  values,
  onChange,
}: NoticeFiltersProps) {
  const t = useTranslations("communication");
  const all = t("notices.filters.all");

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("notices.filters.search")}
        placeholder={t("notices.filters.searchPlaceholder")}
        clearLabel={t("notices.filters.clearSearch")}
      />
      <FilterSelect
        label={t("notices.filters.status")}
        allLabel={all}
        value={selected(values.status)}
        options={NOTICE_STATUSES.map((status) => ({
          id: status,
          name: t(NOTICE_STATUS_LABEL_KEY[status]),
        }))}
        onChange={(status) => {
          onChange({ status: status || FILTER_ALL });
        }}
      />
      <FilterSelect
        label={t("notices.filters.type")}
        allLabel={all}
        value={selected(values.notice_type)}
        options={NOTICE_TYPES.map((type) => ({ id: type, name: t(NOTICE_TYPE_LABEL_KEY[type]) }))}
        onChange={(type) => {
          onChange({ notice_type: type || FILTER_ALL });
        }}
      />
      <FilterSelect
        label={t("notices.filters.acknowledgment")}
        allLabel={all}
        value={selected(values.acknowledgment)}
        options={[
          { id: ACKNOWLEDGMENT_REQUIRED, name: t("notices.ack.required") },
          { id: ACKNOWLEDGMENT_NOT_REQUIRED, name: t("notices.ack.notRequired") },
        ]}
        onChange={(value) => {
          onChange({ acknowledgment: value || FILTER_ALL });
        }}
      />
    </>
  );
}

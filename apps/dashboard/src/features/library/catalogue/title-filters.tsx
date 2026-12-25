"use client";

import { useTranslations } from "next-intl";

import { FilterSelect } from "@/components/filter-select";
import { SearchInput } from "@/components/search-input";
import { CategoriesLoadError } from "@/features/library/shared/categories-load-error";
import { FILTER_ALL } from "@/lib/constants";
import { TITLE_AVAILABILITY } from "@/services/modules/library/titles/titles-constant";

export interface TitleFiltersProps {
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  category: string;
  onCategoryChange: (category: string) => void;
  categoryOptions: readonly { id: string; name: string }[];
  /** `FILTER_ALL`, or one of `TITLE_AVAILABILITY`. */
  availability: string;
  onAvailabilityChange: (availability: string) => void;
}

/** The directory's search box and its category and availability filters, with a notice when the
 * categories failed to load. */
export function TitleFilters({
  searchInput,
  onSearchInputChange,
  category,
  onCategoryChange,
  categoryOptions,
  availability,
  onAvailabilityChange,
}: TitleFiltersProps) {
  const t = useTranslations("library");

  return (
    <>
      <SearchInput
        value={searchInput}
        onChange={onSearchInputChange}
        ariaLabel={t("filters.search")}
        placeholder={t("catalogue.list.searchPlaceholder")}
        clearLabel={t("filters.clearSearch")}
      />
      <FilterSelect
        label={t("catalogue.filters.category")}
        allLabel={t("catalogue.filters.allCategories")}
        value={category}
        onChange={onCategoryChange}
        options={categoryOptions}
      />
      <FilterSelect
        label={t("catalogue.filters.availability")}
        allLabel={t("catalogue.filters.anyAvailability")}
        value={availability === FILTER_ALL ? "" : availability}
        onChange={(value) => {
          onAvailabilityChange(value || FILTER_ALL);
        }}
        options={[
          { id: TITLE_AVAILABILITY.available, name: t("catalogue.filters.available") },
          { id: TITLE_AVAILABILITY.none, name: t("catalogue.filters.unavailable") },
        ]}
      />
      <CategoriesLoadError message={t("categories.optionsLoadError")} />
    </>
  );
}

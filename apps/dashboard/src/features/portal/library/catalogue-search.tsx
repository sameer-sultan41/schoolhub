"use client";

import { useQuery } from "@tanstack/react-query";
import { isOffsetPagination } from "@schoolhub/types";
import { Badge, CursorPagination, EmptyState } from "@schoolhub/ui";
import { Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { SearchInput } from "@/components/search-input";
import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { LIBRARY_CATALOGUE_LIST_RESOURCE } from "@/services/modules/library/portal-catalogue/library-catalogue-constant";
import { TITLE_TEXT_MAX } from "@/services/modules/library/titles/titles-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { LibraryQuery } from "./library-query";
import { LibrarySection } from "./library-section";

/** The search and its page are all this list keeps in the URL. */
const URL_STATE = {
  filters: {},
  sortableIds: [],
  defaultSorting: [],
  hideableIds: [],
  trimSearch: true,
};

/** The school's catalogue by title or author. Nothing is asked for until there is a term. */
export function CatalogueSearch() {
  const t = useTranslations("portal.library.search");
  const tCommon = useTranslations("common");
  const { searchInput, setSearchInput, search, pagination, setPageIndex } =
    useDataGridUrlState(URL_STATE);
  const { pageIndex, pageSize } = pagination;
  // A shared link can carry a longer term than the API accepts.
  const term = search.slice(0, TITLE_TEXT_MAX);
  const page = pageIndex + 1;
  const query = useQuery({
    queryKey: queryKeys.list(LIBRARY_QUERY_MODULE, LIBRARY_CATALOGUE_LIST_RESOURCE, {
      search: term,
      page,
      pageSize,
    }),
    queryFn: () =>
      Services.libraryCatalogue.fetchLibraryCataloguePage({ search: term, page, pageSize }),
    enabled: term !== "",
  });
  const { pageCount, isStalePage } = usePageClamp({
    pageMeta: query.data?.pagination,
    isPlaceholderData: query.isPlaceholderData,
    error: query.error,
    pageIndex,
    setPageIndex,
  });

  let announcement = "";
  if (query.isError && !isStalePage) {
    announcement = t("loadError");
  } else if (query.data) {
    const { items, pagination: meta } = query.data;
    const count = meta && isOffsetPagination(meta) ? meta.total_count : items.length;
    announcement = t("found", { count, page, pages: pageCount });
  }

  return (
    <LibrarySection title={t("title")}>
      <SearchInput
        value={searchInput}
        onChange={(value) => {
          setSearchInput(value.slice(0, TITLE_TEXT_MAX));
        }}
        ariaLabel={t("label")}
        placeholder={t("placeholder")}
        clearLabel={t("clear")}
      />
      {/* Always mounted: a screen reader announces only changes to a region it already knows. */}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {term === "" ? (
        <EmptyState icon={Search} title={t("promptTitle")} description={t("promptDescription")} />
      ) : (
        <LibraryQuery
          query={query}
          isLoading={isStalePage}
          loadError={t("loadError")}
          isEmpty={(data) => data.items.length === 0}
          empty={
            <EmptyState icon={Search} title={t("emptyTitle")} description={t("emptyDescription")} />
          }
        >
          {(data) => (
            <>
              <ul aria-label={t("results")} className="divide-y divide-border">
                {data.items.map((title) => (
                  <li key={title.id} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0 space-y-1">
                      <p dir="auto" className="font-medium break-words text-foreground">
                        {title.title}
                      </p>
                      <p dir="auto" className="text-xs break-words text-muted-foreground">
                        {title.authors}
                      </p>
                    </div>
                    <Badge
                      variant={title.available_copies > 0 ? "success" : "secondary"}
                      appearance="light"
                      size="sm"
                      className="shrink-0"
                    >
                      {title.available_copies > 0
                        ? t("available", { count: title.available_copies })
                        : t("unavailable")}
                    </Badge>
                  </li>
                ))}
              </ul>
              {pageCount > 1 ? (
                <CursorPagination
                  label={t("pagination")}
                  previousLabel={tCommon("previous")}
                  nextLabel={tCommon("next")}
                  hasPrevious={pageIndex > 0}
                  hasNext={page < pageCount}
                  onPrevious={() => {
                    setPageIndex(pageIndex - 1);
                  }}
                  onNext={() => {
                    setPageIndex(pageIndex + 1);
                  }}
                />
              ) : null}
            </>
          )}
        </LibraryQuery>
      )}
    </LibrarySection>
  );
}

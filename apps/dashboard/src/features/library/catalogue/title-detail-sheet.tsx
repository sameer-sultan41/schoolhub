"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Button, Skeleton } from "@schoolhub/ui";
import { Merge } from "lucide-react";

import { DetailFact } from "@/components/detail-fact";
import { LoadErrorCard } from "@/components/load-error-card";
import {
  ResponsiveSheet,
  ResponsiveSheetBody,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import { BookCover } from "@/features/library/shared/book-cover";
import { CategoriesLoadError } from "@/features/library/shared/categories-load-error";
import { CategoryName } from "@/features/library/shared/category-name";
import { useBookCategories } from "@/features/library/shared/use-book-categories";
import { useBookPermissions } from "@/features/library/shared/use-book-permissions";
import { EMPTY_VALUE } from "@/lib/constants";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services, type BookTitleRecord } from "@/services";
import { TITLES_RESOURCE } from "@/services/modules/library/titles/titles-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { AvailabilityBadge } from "./availability-badge";
import { CopiesPanel } from "./copies-panel";
import { MergeTitleDialog } from "./merge-title-dialog";
import type { CopyLabels } from "./use-copy-labels";

export interface TitleDetailSheetProps {
  titleId: string;
  /** Category id -> its full path. */
  categoryPaths: ReadonlyMap<string, string>;
  labels: CopyLabels;
  onOpenChange: (open: boolean) => void;
  /** After this title was merged into another: the title that was kept. */
  onMerged: (kept: BookTitleRecord) => void;
}

/** One title, read by id, with its copies: the directory's `?book=` opens it. Mounted by the
 * table only while an id is in the URL. */
export function TitleDetailSheet({
  titleId,
  categoryPaths,
  labels,
  onOpenChange,
  onMerged,
}: TitleDetailSheetProps) {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const { canUpdate } = useBookPermissions();
  const [mergeOpen, setMergeOpen] = useState(false);

  const query = useQuery({
    queryKey: queryKeys.detail(LIBRARY_QUERY_MODULE, TITLES_RESOURCE, titleId),
    queryFn: () => Services.bookTitles.fetchTitle(titleId),
  });
  const record = query.data;
  const isNotFound = query.error instanceof ApiError && query.error.isNotFound;

  function body() {
    if (record) {
      return (
        <>
          <TitleFacts record={record} categoryPaths={categoryPaths} />
          {canUpdate && (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => {
                setMergeOpen(true);
              }}
            >
              <Merge aria-hidden="true" />
              {t("merge.action")}
            </Button>
          )}
          <CopiesPanel titleId={record.id} labels={labels} />
          {mergeOpen && (
            <MergeTitleDialog source={record} onOpenChange={setMergeOpen} onMerged={onMerged} />
          )}
        </>
      );
    }
    if (isNotFound) {
      return <p className="text-sm text-muted-foreground">{t("catalogue.detail.notFound")}</p>;
    }
    if (query.isError) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(query.error, tErrors, t("catalogue.detail.loadError"))}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <ResponsiveSheet open onOpenChange={onOpenChange}>
      <ResponsiveSheetContent
        closeLabel={tCommon("close")}
        className="gap-0 p-0 sm:w-[520px] sm:max-w-none"
      >
        <div className="border-b border-border px-6 py-5 pe-14">
          <ResponsiveSheetTitle className="text-lg font-semibold break-words">
            {record ? <bdi>{record.title}</bdi> : t("catalogue.detail.title")}
          </ResponsiveSheetTitle>
          {record?.subtitle && (
            <p className="text-sm break-words text-muted-foreground">
              <bdi>{record.subtitle}</bdi>
            </p>
          )}
        </div>
        <ResponsiveSheetBody className="flex flex-col gap-6 overflow-y-auto px-6 py-5">
          {body()}
        </ResponsiveSheetBody>
      </ResponsiveSheetContent>
    </ResponsiveSheet>
  );
}

interface TitleFactsProps {
  record: BookTitleRecord;
  categoryPaths: ReadonlyMap<string, string>;
}

function TitleFacts({ record, categoryPaths }: TitleFactsProps) {
  const t = useTranslations("library");
  const { isPending } = useBookCategories();

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-start gap-4">
        <BookCover url={record.cover_url} size="lg" />
        <dl className="grid min-w-0 flex-1 gap-4">
          <DetailFact label={t("catalogue.columns.authors")}>
            <bdi>{record.authors}</bdi>
          </DetailFact>
          <DetailFact label={t("catalogue.columns.availability")}>
            <AvailabilityBadge available={record.available_copies} total={record.total_copies} />
          </DetailFact>
        </dl>
      </div>
      <CategoriesLoadError message={t("categories.optionsLoadError")} />
      <dl className="grid grid-cols-2 gap-x-3 gap-y-4">
        <DetailFact label={t("catalogue.columns.category")}>
          <CategoryName id={record.book_category_id} paths={categoryPaths} isPending={isPending} />
        </DetailFact>
        <DetailFact label={t("catalogue.columns.isbn")}>
          <span dir="ltr">{record.isbn || EMPTY_VALUE}</span>
        </DetailFact>
        <DetailFact label={t("catalogue.form.publisher")}>
          <bdi>{record.publisher || EMPTY_VALUE}</bdi>
        </DetailFact>
        <DetailFact label={t("catalogue.columns.year")}>
          {record.publication_year ?? EMPTY_VALUE}
        </DetailFact>
        <DetailFact label={t("catalogue.form.edition")}>
          <bdi>{record.edition || EMPTY_VALUE}</bdi>
        </DetailFact>
        <DetailFact label={t("catalogue.form.language")}>
          <bdi>{record.language || EMPTY_VALUE}</bdi>
        </DetailFact>
      </dl>
      {record.description && (
        <p dir="auto" className="text-sm break-words whitespace-pre-wrap text-foreground">
          {record.description}
        </p>
      )}
    </section>
  );
}

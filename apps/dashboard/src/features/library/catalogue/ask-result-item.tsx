"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@schoolhub/ui";

import { BookCover } from "@/features/library/shared/book-cover";
import { CategoryName } from "@/features/library/shared/category-name";
import { useBookCategories } from "@/features/library/shared/use-book-categories";
import { queryKeys } from "@/lib/query-client";
import { Services, type BookTitleRecord } from "@/services";
import { TITLES_RESOURCE } from "@/services/modules/library/titles/titles-constant";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { AvailabilityBadge } from "./availability-badge";

export interface AskResultItemProps {
  title: BookTitleRecord;
  categoryPaths: ReadonlyMap<string, string>;
  onOpen: (titleId: string) => void;
}

/** One title of an AI search's answer. It reads the cache the title's sheet and form
 * write to, and never requests the title itself. */
export function AskResultItem({ title, categoryPaths, onOpen }: AskResultItemProps) {
  const { data: record } = useQuery({
    queryKey: queryKeys.detail(LIBRARY_QUERY_MODULE, TITLES_RESOURCE, title.id),
    queryFn: () => Services.bookTitles.fetchTitle(title.id),
    enabled: false,
    initialData: title,
  });
  const { isPending } = useBookCategories();

  return (
    <li className="flex items-start gap-3 rounded-md border border-border p-4">
      <BookCover url={record.cover_url} />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <Button
          mode="link"
          className="max-w-full text-start font-medium break-words whitespace-normal"
          onClick={() => {
            onOpen(record.id);
          }}
        >
          <bdi>{record.title}</bdi>
        </Button>
        <p className="max-w-full text-sm break-words text-muted-foreground">
          <bdi>{record.authors}</bdi>
        </p>
        {record.book_category_id && (
          <div className="max-w-full text-xs break-words text-muted-foreground">
            <CategoryName
              id={record.book_category_id}
              paths={categoryPaths}
              isPending={isPending}
            />
          </div>
        )}
        <AvailabilityBadge available={record.available_copies} total={record.total_copies} />
      </div>
    </li>
  );
}

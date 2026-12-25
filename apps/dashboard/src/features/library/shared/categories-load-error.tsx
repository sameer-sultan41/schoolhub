"use client";

import { useTranslations } from "next-intl";
import { Alert, Button } from "@schoolhub/ui";

import { useBookCategories } from "@/features/library/shared/use-book-categories";

/** Says that the category names failed to load, with a retry; nothing while they are fine. */
export function CategoriesLoadError({ message }: { message: string }) {
  const tCommon = useTranslations("common");
  const { isError, refetch } = useBookCategories();

  if (!isError) return null;
  return (
    <Alert variant="warning" appearance="light" size="sm" className="items-center justify-between">
      <span>{message}</span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          void refetch();
        }}
      >
        {tCommon("retry")}
      </Button>
    </Alert>
  );
}

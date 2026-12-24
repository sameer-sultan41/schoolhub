"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Alert, Card, CardContent, EmptyState, Skeleton } from "@schoolhub/ui";
import { FolderTree } from "lucide-react";

import { LoadErrorCard } from "@/components/load-error-card";
import { SectionToolbar } from "@/components/section-toolbar";
import { useCurrentUser } from "@/hooks/use-current-user";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import type { AssetCategoryRecord, WholeList } from "@/services";
import { buildCategoryTree } from "@/services/modules/inventory/asset-categories/asset-categories-helper";
import { CategoryFormDialog } from "./category-form-dialog";
import { CategoryTree } from "./category-tree";
import { useAssetCategories } from "./use-asset-categories";

/** `/inventory/categories`: the category tree, with add, rename, move and depreciation rate for
 * a viewer holding the keys. */
export function CategoriesScreen() {
  const t = useTranslations("inventory.categories");
  const tErrors = useTranslations("errors");
  const query = useAssetCategories();

  function body() {
    // Data first: a failed background refetch must not replace a tree already shown.
    if (query.data) return <CategoriesCard list={query.data} />;
    if (query.isError) {
      return (
        <LoadErrorCard
          message={resolveErrorMessage(query.error, tErrors, t("loadError"))}
          onRetry={() => {
            void query.refetch();
          }}
        />
      );
    }
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  return (
    <>
      <SectionToolbar
        title={t("title")}
        description={t("summary")}
        addLabel={t("actions.create")}
        createKey="inventory.asset-category.create"
        renderAddDialog={(onOpenChange) => <CategoryFormDialog open onOpenChange={onOpenChange} />}
      />
      {body()}
    </>
  );
}

function CategoriesCard({ list }: { list: WholeList<AssetCategoryRecord> }) {
  const t = useTranslations("inventory.categories");
  const locale = useLocale();
  const { data: currentUser } = useCurrentUser();
  const canCreate = hasPermission(currentUser, "inventory.asset-category.create");
  const canUpdate = hasPermission(currentUser, "inventory.asset-category.update");
  const [editTarget, setEditTarget] = useState<AssetCategoryRecord | null>(null);
  const [addUnder, setAddUnder] = useState<AssetCategoryRecord | null>(null);
  const tree = useMemo(() => buildCategoryTree(list.items), [list.items]);

  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-6">
        {list.isTruncated && (
          <Alert variant="warning" appearance="light">
            {t("truncated", { count: list.items.length.toLocaleString(locale) })}
          </Alert>
        )}
        {tree.length === 0 ? (
          <EmptyState
            icon={FolderTree}
            title={t("emptyTitle")}
            description={t("emptyDescription")}
          />
        ) : (
          // A very deep tree scrolls inside its card, never the page.
          <div className="overflow-x-auto">
            <CategoryTree
              nodes={tree}
              label={t("title")}
              onAddUnder={canCreate ? setAddUnder : undefined}
              onEdit={canUpdate ? setEditTarget : undefined}
            />
          </div>
        )}
      </CardContent>
      {editTarget && (
        <CategoryFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          // The live record, so a refetch reaches an untouched form.
          record={list.items.find((item) => item.id === editTarget.id) ?? editTarget}
        />
      )}
      {addUnder && (
        <CategoryFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setAddUnder(null);
          }}
          parentId={addUnder.id}
        />
      )}
    </Card>
  );
}

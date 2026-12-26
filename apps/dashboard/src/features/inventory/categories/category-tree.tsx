"use client";

import { useLocale, useTranslations } from "next-intl";
import { Pencil, Plus } from "lucide-react";

import type { AssetCategoryNode, AssetCategoryRecord } from "@/services";
import { RowIconButton } from "@/features/admissions/row-icon-button";

/** What the viewer may do; a handler left out hides its button. */
export interface CategoryTreeActions {
  onAddUnder?: (parent: AssetCategoryRecord) => void;
  onEdit?: (record: AssetCategoryRecord) => void;
}

/** Categories as nested lists, so the levels are read out as well as indented. */
export function CategoryTree({
  nodes,
  label,
  onAddUnder,
  onEdit,
}: CategoryTreeActions & { nodes: readonly AssetCategoryNode[]; label: string }) {
  const t = useTranslations("inventory.categories");
  const locale = useLocale();

  return (
    <ul aria-label={label} className="space-y-1">
      {nodes.map(({ record, children }) => (
        <li key={record.id}>
          <div className="flex min-w-48 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
            <div className="min-w-0 grow">
              <p className="text-sm font-medium break-words text-foreground">{record.name}</p>
              {record.depreciation_rate != null && (
                <p className="text-xs text-muted-foreground">
                  {t("tree.rate", {
                    rate: Number(record.depreciation_rate).toLocaleString(locale),
                  })}
                </p>
              )}
            </div>
            {onAddUnder && (
              <RowIconButton
                label={t("actions.addUnder", { name: record.name })}
                icon={Plus}
                onClick={() => {
                  onAddUnder(record);
                }}
              />
            )}
            {onEdit && (
              <RowIconButton
                label={t("actions.editRow", { name: record.name })}
                icon={Pencil}
                onClick={() => {
                  onEdit(record);
                }}
              />
            )}
          </div>
          {children.length > 0 && (
            <div className="ms-3 border-s border-border ps-2">
              <CategoryTree
                nodes={children}
                label={t("tree.childrenOf", { name: record.name })}
                onAddUnder={onAddUnder}
                onEdit={onEdit}
              />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

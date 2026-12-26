"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { ArrowLeft } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { Paths } from "@/config/paths";
import { UnsavedChangesGuard } from "@/features/inventory/shared/unsaved-changes-guard";
import { useCurrentUser } from "@/hooks/use-current-user";
import { formatDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import type {
  InventoryStockAuditItemRecord,
  InventoryStockAuditRecord,
  WholeList,
} from "@/services";
import { AuditConfirmDialog } from "./audit-confirm-dialog";
import { CountSheet } from "./count-sheet";
import { LostCounts } from "./lost-counts";
import { StockAuditStatusBadge } from "./stock-audit-status-badge";
import { useCountSheet } from "./use-count-sheet";

export interface AuditSheetProps {
  audit: InventoryStockAuditRecord;
  lines: WholeList<InventoryStockAuditItemRecord>;
}

/**
 * A count with its sheet. While it is open a counter enters counts, closes or cancels it; closing
 * waits until every typed count is saved, as only stored ones are compared. Once closed it is
 * read-only and leads to the adjustments it asked for; counts typed here and not saved stay in view.
 */
export function AuditSheet({ audit, lines }: AuditSheetProps) {
  const t = useTranslations("inventory.stockAudits");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const canCount =
    audit.status === "counting" && hasPermission(user, "inventory.stock-audit.update");
  const canSeeAdjustments =
    audit.status === "closed" && hasPermission(user, "inventory.stock-adjustment.view");
  const sheet = useCountSheet(audit, lines.items);
  const isDirty = canCount && sheet.unsaved.length > 0;
  const [action, setAction] = useState<"close" | "cancel" | null>(null);

  return (
    <>
      <Toolbar>
        <ToolbarHeading
          title={t("page.title", {
            campus: audit.campus_name,
            date: formatDate(audit.started_at, locale),
          })}
          description={
            <>
              <span>{audit.asset_category_name ?? t("everyCategory")}</span>
              <span>
                {t("progress", { counted: audit.counted_count, total: audit.item_count })}
              </span>
              <StockAuditStatusBadge status={audit.status} />
            </>
          }
        />
        <ToolbarActions>
          <Button variant="outline" asChild>
            <Link href={Paths.INVENTORY_STOCK_AUDITS}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
              {t("actions.backToList")}
            </Link>
          </Button>
          {canSeeAdjustments && (
            <Button variant="outline" asChild>
              <Link href={Paths.INVENTORY_STOCK_AUDIT_ADJUSTMENTS(audit.id)}>
                {t("actions.adjustments")}
              </Link>
            </Button>
          )}
          {canCount && (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setAction("cancel");
                }}
              >
                {t("actions.cancel")}
              </Button>
              <Button
                disabled={isDirty || sheet.isSaving}
                aria-describedby={isDirty ? "close-count-hint" : undefined}
                onClick={() => {
                  setAction("close");
                }}
              >
                {t("actions.close")}
              </Button>
            </>
          )}
        </ToolbarActions>
      </Toolbar>
      {isDirty && (
        <p id="close-count-hint" className="mb-3 text-sm text-muted-foreground">
          {t("close.saveFirst")}
        </p>
      )}
      {(audit.status === "closed" || audit.status === "canceled") && sheet.unsaved.length > 0 && (
        <LostCounts status={audit.status} items={lines.items} unsaved={sheet.unsaved} />
      )}
      <CountSheet
        items={lines.items}
        isTruncated={lines.isTruncated}
        {...(canCount ? { sheet } : {})}
      />
      <UnsavedChangesGuard
        isDirty={isDirty}
        title={t("leave.title")}
        description={t("leave.description")}
        leaveLabel={t("leave.confirm")}
      />
      {action && (
        <AuditConfirmDialog
          action={action}
          audit={audit}
          onEnded={sheet.discard}
          onOpenChange={(open) => {
            if (!open) setAction(null);
          }}
        />
      )}
    </>
  );
}

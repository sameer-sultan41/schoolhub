"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { RequestFormDialog } from "./request-form-dialog";

/** "My requests" and its New request button. */
export function MyRequestsToolbar() {
  const t = useTranslations("inventory.stockRequests.mine");
  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("create")}
      createKey="inventory.stock-request.create"
      renderAddDialog={(onOpenChange) => <RequestFormDialog onOpenChange={onOpenChange} />}
    />
  );
}

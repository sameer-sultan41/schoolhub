"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";

import { NoticeFormDialog } from "./notice-form-dialog";

/** The Notices page's title and its New notice button (`communication.notice.create`). No
 * counts: the list's cursor pagination reports none. */
export function NoticeToolbar() {
  const t = useTranslations("communication.notices");

  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("new")}
      createKey="communication.notice.create"
      renderAddDialog={(onOpenChange) => <NoticeFormDialog open onOpenChange={onOpenChange} />}
    />
  );
}

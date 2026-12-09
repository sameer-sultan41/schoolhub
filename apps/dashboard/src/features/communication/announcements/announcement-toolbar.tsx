"use client";

import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";

import { AnnouncementFormDialog } from "./announcement-form-dialog";

/** The Announcements page's title and its New announcement button
 * (`communication.announcement.create`). No counts: the list's cursor pagination reports none. */
export function AnnouncementToolbar() {
  const t = useTranslations("communication.announcements");

  return (
    <SectionToolbar
      title={t("title")}
      description={t("summary")}
      addLabel={t("new")}
      createKey="communication.announcement.create"
      renderAddDialog={(onOpenChange) => (
        <AnnouncementFormDialog open onOpenChange={onOpenChange} />
      )}
    />
  );
}

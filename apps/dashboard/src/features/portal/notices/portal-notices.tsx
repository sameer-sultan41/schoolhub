"use client";

import { useTranslations } from "next-intl";

import { Paths } from "@/config/paths";
import { ReceivedNotices } from "@/features/received-notices/received-notices";
import { Services } from "@/services";
import { NOTICES_PORTAL_RESOURCE } from "@/services/modules/notices/notices-constant";

/** `/portal/notices`: the school's published notices, as a family reads them. */
export function PortalNotices() {
  const t = useTranslations("portal.notices");
  return (
    <ReceivedNotices
      title={t("title")}
      emptyDescription={t("emptyDescription")}
      resource={NOTICES_PORTAL_RESOURCE}
      listPage={(query) => Services.notices.listNotices(query)}
      noticeHref={Paths.PORTAL_NOTICE}
    />
  );
}

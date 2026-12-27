"use client";

import { useTranslations } from "next-intl";

import { Paths } from "@/config/paths";
import { ReceivedNotices } from "@/features/received-notices/received-notices";
import { Services } from "@/services";
import { NOTICES_RECEIVED_RESOURCE } from "@/services/modules/notices/notices-constant";

/** `/communication/my-notices`: the published notices sent to this staff member. */
export function MyNotices() {
  const t = useTranslations("communication.myNotices");
  return (
    <ReceivedNotices
      title={t("title")}
      emptyDescription={t("emptyDescription")}
      resource={NOTICES_RECEIVED_RESOURCE}
      listPage={(query) => Services.notices.listMyNotices(query)}
      noticeHref={Paths.COMMUNICATION_MY_NOTICE}
    />
  );
}

"use client";

import { Paths } from "@/config/paths";
import { ReceivedNoticeDetail } from "@/features/received-notices/received-notice-detail";
import { Services } from "@/services";
import { NOTICES_PORTAL_RESOURCE } from "@/services/modules/notices/notices-constant";

export function PortalNoticeDetail({ noticeId }: { noticeId: string }) {
  return (
    <ReceivedNoticeDetail
      noticeId={noticeId}
      resource={NOTICES_PORTAL_RESOURCE}
      fetchNotice={(id) => Services.notices.fetchNotice(id)}
      listHref={Paths.PORTAL_NOTICES}
    />
  );
}

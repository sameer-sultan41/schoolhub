"use client";

import { Paths } from "@/config/paths";
import { ReceivedNoticeDetail } from "@/features/received-notices/received-notice-detail";
import { Services } from "@/services";
import { NOTICES_RECEIVED_RESOURCE } from "@/services/modules/notices/notices-constant";

export function MyNoticeDetail({ noticeId }: { noticeId: string }) {
  return (
    <ReceivedNoticeDetail
      noticeId={noticeId}
      resource={NOTICES_RECEIVED_RESOURCE}
      fetchNotice={(id) => Services.notices.fetchMyNotice(id)}
      listHref={Paths.COMMUNICATION_MY_NOTICES}
    />
  );
}

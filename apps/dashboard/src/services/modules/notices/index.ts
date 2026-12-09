import {
  acknowledgeNotice,
  createNotice,
  downloadNotice,
  fetchNotice,
  listNotices,
  publishNotice,
  returnNoticeToDraft,
  submitNotice,
  updateNotice,
} from "./notices-service";

export const NoticesService = {
  listNotices,
  fetchNotice,
  acknowledgeNotice,
  createNotice,
  updateNotice,
  submitNotice,
  publishNotice,
  returnNoticeToDraft,
  downloadNotice,
};
export type {
  NoticeInput,
  NoticeRead,
  NoticeRecord,
  NoticesQuery,
  NoticeStatus,
  NoticeType,
  PortalNoticeRecord,
} from "./notices-type";

import {
  acknowledgeNotice,
  createNotice,
  downloadNotice,
  fetchMyNotice,
  fetchNotice,
  listMyNotices,
  listNotices,
  publishNotice,
  returnNoticeToDraft,
  submitNotice,
  updateNotice,
} from "./notices-service";

export const NoticesService = {
  listNotices,
  fetchNotice,
  listMyNotices,
  fetchMyNotice,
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

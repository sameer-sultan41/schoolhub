import {
  createAnnouncement,
  deleteAnnouncement,
  fetchAnnouncement,
  listAnnouncements,
  publishAnnouncement,
  updateAnnouncement,
} from "./announcements-service";

export const AnnouncementsService = {
  listAnnouncements,
  fetchAnnouncement,
  createAnnouncement,
  updateAnnouncement,
  deleteAnnouncement,
  publishAnnouncement,
};

export type {
  AnnouncementInput,
  AnnouncementRecord,
  AnnouncementStatus,
  AnnouncementsQuery,
  AudienceFilter,
  CommunicationAudienceType,
} from "./announcements-type";

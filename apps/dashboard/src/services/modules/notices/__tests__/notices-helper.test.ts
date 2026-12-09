import type { NoticeRecord, PortalNoticeRecord } from "../notices-type";
import {
  acknowledgmentFilter,
  canEditNotice,
  canSubmitNotice,
  isNoticeSubmitter,
  isPortalNotice,
  isStaffNotice,
  noticePdfName,
} from "../notices-helper";

const portal: PortalNoticeRecord = {
  id: "n1",
  notice_no: "N-1",
  title: "Sports day",
  body: "Friday",
  notice_type: "event",
  published_at: "2026-11-01T08:00:00Z",
  requires_acknowledgment: false,
  acknowledged_at: null,
};

const staff: NoticeRecord = {
  id: "n2",
  notice_no: null,
  title: "Exams",
  body: "Week 3",
  status: "pending_approval",
  submitted_by: "u-submitter",
  approved_by: null,
  published_at: null,
  created_at: "2026-11-01T08:00:00Z",
  updated_at: "2026-11-01T08:00:00Z",
};

describe("isPortalNotice / isStaffNotice", () => {
  it("tells the portal shape, which has no status, from the staff shape", () => {
    expect(isPortalNotice(portal)).toBe(true);
    expect(isStaffNotice(portal)).toBe(false);
    expect(isPortalNotice(staff)).toBe(false);
    expect(isStaffNotice(staff)).toBe(true);
  });
});

describe("notice lifecycle rules", () => {
  it("edits and submits a draft only", () => {
    expect(canEditNotice({ status: "draft" })).toBe(true);
    expect(canSubmitNotice({ status: "draft" })).toBe(true);
    expect(canEditNotice({ status: "pending_approval" })).toBe(false);
    expect(canSubmitNotice({ status: "published" })).toBe(false);
  });

  it("names the submitter by submitted_by, never by an unknown viewer", () => {
    expect(isNoticeSubmitter(staff, "u-submitter")).toBe(true);
    expect(isNoticeSubmitter(staff, "u-other")).toBe(false);
    expect(isNoticeSubmitter({ submitted_by: null }, undefined)).toBe(false);
  });
});

describe("notice filters and file name", () => {
  it("maps the acknowledgment filter to the API's boolean", () => {
    expect(acknowledgmentFilter("required")).toBe(true);
    expect(acknowledgmentFilter("not_required")).toBe(false);
    expect(acknowledgmentFilter("all")).toBeUndefined();
  });

  it("names the PDF by notice number, else id", () => {
    expect(noticePdfName({ id: "n2", notice_no: "NTC-7" })).toBe("notice-NTC-7.pdf");
    expect(noticePdfName({ id: "n2", notice_no: null })).toBe("notice-n2.pdf");
  });
});

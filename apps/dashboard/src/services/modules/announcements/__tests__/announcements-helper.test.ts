import {
  announcementStatusFilter,
  audienceTypeFilter,
  canDeleteAnnouncement,
  canEditAnnouncement,
  canPublishAnnouncement,
} from "../announcements-helper";

describe("announcement lifecycle rules", () => {
  it("edits a draft or scheduled announcement only", () => {
    expect(canEditAnnouncement({ status: "draft" })).toBe(true);
    expect(canEditAnnouncement({ status: "scheduled" })).toBe(true);
    expect(canEditAnnouncement({ status: "published" })).toBe(false);
    expect(canEditAnnouncement({ status: "archived" })).toBe(false);
  });

  it("deletes a draft only", () => {
    expect(canDeleteAnnouncement({ status: "draft" })).toBe(true);
    expect(canDeleteAnnouncement({ status: "scheduled" })).toBe(false);
    expect(canDeleteAnnouncement({ status: "published" })).toBe(false);
  });

  it("publishes anything not yet published or archived", () => {
    expect(canPublishAnnouncement({ status: "draft" })).toBe(true);
    expect(canPublishAnnouncement({ status: "scheduled" })).toBe(true);
    expect(canPublishAnnouncement({ status: "published" })).toBe(false);
    expect(canPublishAnnouncement({ status: "archived" })).toBe(false);
  });
});

describe("announcement URL filters", () => {
  it("maps all to no filter and a known value to itself", () => {
    expect(announcementStatusFilter("all")).toBeUndefined();
    expect(announcementStatusFilter("published")).toBe("published");
    expect(audienceTypeFilter("")).toBeUndefined();
    expect(audienceTypeFilter("section")).toBe("section");
  });

  it("filters on the Everyone audience by its own URL name, never by the all sentinel", () => {
    expect(audienceTypeFilter("everyone")).toBe("all");
    expect(audienceTypeFilter("all")).toBeUndefined();
  });
});

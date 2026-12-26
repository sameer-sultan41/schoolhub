import type { ApiSchemas } from "@schoolhub/api-client";
import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, harnessError, noContent, ok, type MockResponse } from "../envelope";
import { cursorPageOf } from "../list";
import type { MockModule } from "../router";
import { PERMISSION_DENIED } from "./attendance-approvals";
import { colonAction, fieldErrors, REQUIRED } from "./attendance-mock-utils";
import type { PortalNotice } from "./portal-store";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The generated shapes, writable here because this stub plays the server. */
export type AnnouncementRow = Mutable<ApiSchemas["Announcement"]>;
export type NoticeRow = Mutable<ApiSchemas["Notice"]>;

/** The sentences the announcement and notice services send, copied verbatim (L5). */
export const PUBLISHING_MESSAGES = {
  /** `audience.py`'s `EMPTY_AUDIENCE_MESSAGE`. */
  emptyAudience:
    "This audience resolves to zero recipients. Broaden the targeting before publishing.",
  announcementNotEditable: "Only a draft or scheduled announcement can be edited.",
  announcementNotDeletable: "Only a draft announcement can be deleted.",
  announcementPublished: "This announcement is already published.",
  noticeNotEditable: "Only a draft notice can be edited.",
  noticeNotPending: "A notice must be pending approval before it can be published.",
  noticeNotPendingToReturn: "Only a notice pending approval can be returned to draft.",
  submitterApproving:
    "The person who submitted a notice for approval cannot approve it (auth-and-rbac §2.4).",
  notFound: "Not found.",
} as const;

const NOW = "2026-11-30T09:00:00Z";

export function buildAnnouncement(overrides: Partial<AnnouncementRow> = {}): AnnouncementRow {
  return {
    id: uuid(),
    title: "Sports day",
    body: "Friday, on the main field.",
    audience_type: "all",
    audience_filter: null,
    campus_id: null,
    status: "draft",
    is_emergency: false,
    publish_at: null,
    expires_at: null,
    show_on_website: false,
    published_by: null,
    published_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

export function buildStaffNotice(overrides: Partial<NoticeRow> = {}): NoticeRow {
  return {
    id: uuid(),
    notice_no: null,
    title: "Exam timetable",
    body: "Exams start on the 3rd.",
    notice_type: "circular",
    audience_type: "guardians",
    audience_filter: null,
    status: "draft",
    requires_acknowledgment: false,
    publish_at: null,
    valid_until: null,
    show_on_website: false,
    submitted_by: null,
    approved_by: null,
    published_at: null,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

export interface PublishingOptions {
  user: AuthenticatedUser;
  announcements?: AnnouncementRow[];
  notices?: NoticeRow[];
  /** What `/my-notices` answers: the published notices sent to `user`. */
  received?: PortalNotice[];
  /** Classes with at least one enrolled student's guardian: a class audience naming none of them
   * resolves to nobody (the real 422). Whole-school audiences always reach someone here. */
  populatedClassIds?: string[];
}

/** The server's state behind `communicationPublishingModule`. */
export class PublishingStore {
  readonly user: AuthenticatedUser;
  readonly announcements: AnnouncementRow[];
  readonly notices: NoticeRow[];
  readonly received: PortalNotice[];
  readonly populatedClassIds: string[];
  private sequence = 0;

  constructor(options: PublishingOptions) {
    this.user = options.user;
    this.announcements = [...(options.announcements ?? [])];
    this.notices = [...(options.notices ?? [])];
    this.received = (options.received ?? []).map((row) => ({ ...row }));
    this.populatedClassIds = [...(options.populatedClassIds ?? [])];
  }

  holds(key: PermissionKey): boolean {
    return this.user.permissions.includes(key);
  }

  /** `resolve_audience` reduced to "anyone at all": a class audience needs a populated class. */
  reachesSomeone(row: {
    audience_type?: string;
    audience_filter?: { class_ids?: string[] } | null;
  }) {
    if (row.audience_type !== "class") return true;
    const ids = row.audience_filter?.class_ids ?? [];
    return ids.some((id) => this.populatedClassIds.includes(id));
  }

  nextNoticeNo(): string {
    this.sequence += 1;
    return `NOT-2026-${String(this.sequence).padStart(5, "0")}`;
  }
}

/** A `DomainRuleViolation` (422) as the envelope carries it. */
function violation(field: string, issue: string): MockResponse {
  return fail(422, issue, { code: "domain_rule_violation", details: [{ field, issue }] });
}

function newestFirst<T extends { created_at: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

interface DraftBody {
  title?: string;
  body?: string;
}

/** Title and body are required on a create (DRF's own 400). */
function missingText(body: DraftBody | null): MockResponse | null {
  const details = [
    ...(body?.title?.trim() ? [] : [{ field: "title", issue: REQUIRED }]),
    ...(body?.body?.trim() ? [] : [{ field: "body", issue: REQUIRED }]),
  ];
  return details.length > 0 ? fieldErrors(details) : null;
}

/**
 * `/announcements` (list, detail, create, edit, delete, `:publish`) and the staff side of
 * `/notices` (list, detail, create, edit, `:submit`, `:publish`, `:return-to-draft`), with
 * `/my-notices` and `:acknowledge` for a recipient, for
 * `store.user`. Each route checks its key first (403), then the record (404), then the
 * service's rules in the service's order with its sentences (L5): G2's draft-only edit, the
 * empty audience, and the notice approver who submitted it. Lists are cursor paged, newest first.
 */
export function communicationPublishingModule(store: PublishingStore): MockModule {
  const forbidden = (): MockResponse => fail(403, PERMISSION_DENIED);
  const notFound = (): MockResponse => fail(404, PUBLISHING_MESSAGES.notFound);
  const announcement = (id: string | undefined) => store.announcements.find((row) => row.id === id);
  const notice = (id: string | undefined) => store.notices.find((row) => row.id === id);

  return (api) => {
    // ---- announcements ------------------------------------------------------------------
    api.get("/announcements", (request) => {
      if (!store.holds("communication.announcement.view")) return forbidden();
      const status = request.searchParams.get("status");
      const rows = store.announcements.filter((row) => !status || row.status === status);
      return cursorPageOf(newestFirst(rows), request.searchParams);
    });

    api.post("/announcements", (request) => {
      if (!store.holds("communication.announcement.create")) return forbidden();
      const body = request.json() as (DraftBody & Partial<AnnouncementRow>) | null;
      const missing = missingText(body);
      if (missing) return missing;
      const row = buildAnnouncement({ ...body, id: uuid(), status: "draft" });
      store.announcements.push(row);
      return ok(row, { status: 201 });
    });

    api.get("/announcements/:id", (request) => {
      if (!store.holds("communication.announcement.view")) return forbidden();
      const row = announcement(request.params["id"]);
      return row ? ok(row) : notFound();
    });

    api.patch("/announcements/:id", (request) => {
      if (!store.holds("communication.announcement.update")) return forbidden();
      const row = announcement(request.params["id"]);
      if (!row) return notFound();
      if (row.status !== "draft" && row.status !== "scheduled") {
        return violation("status", PUBLISHING_MESSAGES.announcementNotEditable);
      }
      Object.assign(row, request.json() as Partial<AnnouncementRow>);
      return ok(row);
    });

    api.delete("/announcements/:id", (request) => {
      if (!store.holds("communication.announcement.delete")) return forbidden();
      const row = announcement(request.params["id"]);
      if (!row) return notFound();
      if (row.status !== "draft") {
        return violation("status", PUBLISHING_MESSAGES.announcementNotDeletable);
      }
      store.announcements.splice(store.announcements.indexOf(row), 1);
      return noContent();
    });

    // `:publish` is a colon-action on one announcement; registered last, so it wins over the
    // detail routes for a POST.
    api.post("/announcements/:announcementAction", (request) => {
      const { id, action } = colonAction(request.params["announcementAction"]);
      if (action !== "publish") return harnessError(`No mock for announcements :${action ?? ""}`);
      if (!store.holds("communication.announcement.publish")) return forbidden();
      const row = announcement(id);
      if (!row) return notFound();
      if (row.status === "published") {
        return violation("status", PUBLISHING_MESSAGES.announcementPublished);
      }
      if (!store.reachesSomeone(row))
        return violation("non_field", PUBLISHING_MESSAGES.emptyAudience);
      Object.assign(row, {
        status: "published",
        published_by: store.user.id,
        published_at: new Date().toISOString(),
      });
      return ok(row, { meta: { message: "Announcement published." } });
    });

    // ---- notices (staff) ----------------------------------------------------------------
    api.get("/notices", (request) => {
      if (!store.holds("communication.notice.view")) return forbidden();
      const status = request.searchParams.get("status");
      const rows = store.notices.filter((row) => !status || row.status === status);
      return cursorPageOf(newestFirst(rows), request.searchParams);
    });

    api.post("/notices", (request) => {
      if (!store.holds("communication.notice.create")) return forbidden();
      const body = request.json() as (DraftBody & Partial<NoticeRow>) | null;
      const missing = missingText(body);
      if (missing) return missing;
      const row = buildStaffNotice({ ...body, id: uuid(), status: "draft" });
      store.notices.push(row);
      return ok(row, { status: 201 });
    });

    api.get("/notices/:id", (request) => {
      if (!store.holds("communication.notice.view")) return forbidden();
      const row = notice(request.params["id"]);
      return row ? ok(row) : notFound();
    });

    api.patch("/notices/:id", (request) => {
      if (!store.holds("communication.notice.update")) return forbidden();
      const row = notice(request.params["id"]);
      if (!row) return notFound();
      // `NoticeSerializer.validate`: a plain `ValidationError`, so a 400.
      if (row.status !== "draft") {
        return fieldErrors([{ field: "status", issue: PUBLISHING_MESSAGES.noticeNotEditable }]);
      }
      Object.assign(row, request.json() as Partial<NoticeRow>);
      return ok(row);
    });

    api.get("/my-notices", (request) => {
      if (!store.holds("communication.received-notice.view")) return forbidden();
      return cursorPageOf(store.received, request.searchParams);
    });

    api.get("/my-notices/:id", (request) => {
      if (!store.holds("communication.received-notice.view")) return forbidden();
      const row = store.received.find((item) => item.id === request.params["id"]);
      return row ? ok(row) : notFound();
    });

    api.post("/notices/:noticeAction", (request) => {
      const { id, action } = colonAction(request.params["noticeAction"]);
      if (action === "acknowledge") {
        if (!store.holds("communication.notice.acknowledge")) return forbidden();
        const received = store.received.find((item) => item.id === id);
        if (!received) return notFound();
        received.acknowledged_at ??= new Date().toISOString();
        return ok({}, { meta: { message: "Acknowledged." } });
      }
      // `:submit` is keyed on `.update`, `:publish` and `:return-to-draft` on `.publish`.
      const key: PermissionKey =
        action === "submit" ? "communication.notice.update" : "communication.notice.publish";
      if (action !== "submit" && action !== "publish" && action !== "return-to-draft") {
        return harnessError(`No mock for notices :${action ?? ""}`);
      }
      if (!store.holds(key)) return forbidden();
      const row = notice(id);
      if (!row) return notFound();

      if (action === "submit") {
        if (row.status !== "draft") {
          return violation(
            "status",
            `Only a draft notice can be submitted (this one is ${row.status}).`,
          );
        }
        Object.assign(row, { status: "pending_approval", submitted_by: store.user.id });
        return ok(row, { meta: { message: "Notice submitted for approval." } });
      }
      if (row.status !== "pending_approval") {
        return violation(
          "status",
          action === "publish"
            ? PUBLISHING_MESSAGES.noticeNotPending
            : PUBLISHING_MESSAGES.noticeNotPendingToReturn,
        );
      }
      if (action === "return-to-draft") {
        row.status = "draft";
        return ok(row, { meta: { message: "Notice returned to draft." } });
      }
      if (row.submitted_by === store.user.id) {
        return violation("approved_by", PUBLISHING_MESSAGES.submitterApproving);
      }
      if (!store.reachesSomeone(row))
        return violation("non_field", PUBLISHING_MESSAGES.emptyAudience);
      Object.assign(row, {
        status: "published",
        notice_no: store.nextNoticeNo(),
        approved_by: store.user.id,
        published_at: new Date().toISOString(),
      });
      return ok(row, { meta: { message: "Notice published." } });
    });
  };
}

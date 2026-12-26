import type { ApiSchemas } from "@schoolhub/api-client";
import { fail, noContent, ok } from "../envelope";
import { cursorPageOf } from "../list";
import type { MockModule } from "../router";
import { colonAction, fieldError } from "./attendance-mock-utils";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type InboxNotification = Mutable<ApiSchemas["Notification"]>;

/** `NotFound`'s sentence, as the envelope handler sends it. */
const NOT_FOUND = "Not found.";

/** `ChangePasswordSerializer.validate_current_password`'s refusal, word for word. */
const WRONG_PASSWORD = "Current password is incorrect.";

/** The signed-in person's own inbox and password, whichever shell they use. */
export class AccountStore {
  readonly notifications: InboxNotification[];
  /** Ids the viewer opened (`:mark-read`), and the `before` each `:mark-all-read` carried. */
  readonly markedRead: string[] = [];
  readonly markAllBefore: (string | undefined)[] = [];
  /** The password a change must name as the current one. */
  readonly password = "current-secret-1";
  /** The bodies of every accepted `POST /auth/change-password`. */
  readonly passwordChanges: { current_password: string; new_password: string }[] = [];

  constructor(notifications: InboxNotification[] = []) {
    this.notifications = notifications;
  }

  unreadCount(): number {
    return this.notifications.filter((row) => row.read_at === null).length;
  }

  /** Stamps one row read; `undefined` for an id that is not in the inbox. */
  markRead(id: string): string | undefined {
    const row = this.notifications.find((candidate) => candidate.id === id);
    if (!row) return undefined;
    this.markedRead.push(id);
    row.read_at ??= new Date().toISOString();
    return row.read_at;
  }

  /** Marks every unread row created at or before `before` (default: now); returns how many. */
  markAllRead(before: string | undefined): number {
    this.markAllBefore.push(before);
    const cutoff = before === undefined ? Number.POSITIVE_INFINITY : Date.parse(before);
    let marked = 0;
    for (const row of this.notifications) {
      if (row.read_at === null && Date.parse(row.created_at) <= cutoff) {
        row.read_at = new Date().toISOString();
        marked += 1;
      }
    }
    return marked;
  }
}

/** The inbox `/notifications` with `:unread-count`, `:mark-read` and `:mark-all-read`. */
export function notificationsModule(store: AccountStore): MockModule {
  return (api) => {
    api.get("/notifications", (request) => {
      const read = request.searchParams.get("read");
      const rows = store.notifications
        .filter((row) => read === null || String(row.read_at !== null) === read)
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return cursorPageOf(rows, request.searchParams);
    });

    api.get("/notifications:action", (request) => {
      const action = (request.params["action"] ?? "").replace(/^:/, "");
      if (action !== "unread-count") return fail(404, NOT_FOUND);
      return ok({ unread: store.unreadCount() });
    });

    api.post("/notifications:action", (request) => {
      const action = (request.params["action"] ?? "").replace(/^:/, "");
      if (action !== "mark-all-read") return fail(404, NOT_FOUND);
      const body = request.json() as { before?: string } | null;
      return ok({ marked: store.markAllRead(body?.before) });
    });

    api.post("/notifications/:notificationAction", (request) => {
      const { id, action } = colonAction(request.params["notificationAction"]);
      if (action !== "mark-read") return fail(404, NOT_FOUND);
      const readAt = store.markRead(id);
      return readAt === undefined ? fail(404, NOT_FOUND) : ok({ read_at: readAt });
    });
  };
}

/** `ChangePasswordSerializer`: a wrong current password is a 400 on that field. */
export function changePasswordModule(store: AccountStore): MockModule {
  return (api) => {
    api.post("/auth/change-password", (request) => {
      const body = request.json() as { current_password: string; new_password: string };
      if (body.current_password !== store.password) {
        return fieldError("current_password", WRONG_PASSWORD);
      }
      store.passwordChanges.push(body);
      return noContent();
    });
  };
}

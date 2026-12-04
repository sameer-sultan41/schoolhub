import type { ApiSchemas } from "@schoolhub/api-client";
import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, harnessError, noContent, ok, type MockResponse } from "../envelope";
import { cursorPageOf } from "../list";
import type { MockModule } from "../router";
import { PERMISSION_DENIED } from "./attendance-approvals";
import { colonAction, fieldErrors, REQUIRED } from "./attendance-mock-utils";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The generated shapes, writable here because this stub plays the server. */
export type PlatformTemplateRow = ApiSchemas["PlatformTemplate"];
export type TemplateOverrideRow = Mutable<ApiSchemas["NotificationTemplateOverride"]>;
export type DeliveryLogMockRow = Mutable<ApiSchemas["DeliveryLog"]>;

const NOT_FOUND = "Not found.";
const SUBJECTLESS: readonly string[] = ["sms", "whatsapp"];
/** `core/notifications/templates.py`'s `_PLACEHOLDER`. */
const PLACEHOLDER = /\{\{\s*([a-z0-9_.]+)\s*\}\}/gi;
const NOW = "2026-11-30T09:00:00Z";
/** `delivery/services/report.py`'s `GROUP_BY_FIELDS`. */
const GROUP_BY_FIELDS = ["channel", "status", "provider"] as const;

/** `communication.notice-published` as `apps/communication/notifications.py` registers it. */
export const NOTICE_PUBLISHED_TEMPLATES: readonly PlatformTemplateRow[] = (
  ["email", "in_app", "push", "sms"] as const
).map((channel) => ({
  code: "communication.notice-published",
  channel,
  subject: channel === "sms" ? null : "Notice {{ notice.notice_no }}: {{ notice.title }}",
  body:
    channel === "sms" ? "Notice {{ notice.notice_no }}: {{ notice.title }}" : "{{ notice.body }}",
  variables: ["notice.body", "notice.notice_no", "notice.title"],
  description: "A formal notice has been published.",
}));

export function buildDeliveryLog(overrides: Partial<DeliveryLogMockRow> = {}): DeliveryLogMockRow {
  return {
    id: uuid(),
    notification: uuid(),
    channel: "email",
    template_code: "communication.notice-published",
    subject: "Notice NOT-2026-00001: Exam timetable",
    body: "Exams start on the 3rd.",
    provider: "ses",
    provider_message_id: null,
    // `mask_address`'s output: the stored value is already masked.
    recipient_address: "p*****@example.test",
    status: "delivered",
    attempts: 1,
    error_message: null,
    last_attempt_at: NOW,
    delivered_at: NOW,
    created_at: NOW,
    ...overrides,
  };
}

export interface CommunicationAdminOptions {
  user: AuthenticatedUser;
  defaults?: readonly PlatformTemplateRow[];
  overrides?: TemplateOverrideRow[];
  deliveries?: DeliveryLogMockRow[];
}

/** The server's state behind `communicationAdminModule`. */
export class CommunicationAdminStore {
  readonly user: AuthenticatedUser;
  readonly defaults: readonly PlatformTemplateRow[];
  readonly overrides: TemplateOverrideRow[];
  readonly deliveries: DeliveryLogMockRow[];

  constructor(options: CommunicationAdminOptions) {
    this.user = options.user;
    this.defaults = options.defaults ?? NOTICE_PUBLISHED_TEMPLATES;
    this.overrides = [...(options.overrides ?? [])];
    this.deliveries = [...(options.deliveries ?? [])];
  }

  holds(key: PermissionKey): boolean {
    return this.user.permissions.includes(key);
  }
}

function placeholders(text: string): string[] {
  return Array.from(text.matchAll(PLACEHOLDER), (match) => match[1] ?? "");
}

/** `assert_override_is_valid`, in its order and words. */
function invalidOverride(
  platform: PlatformTemplateRow | undefined,
  code: string,
  channel: string,
  subject: string | null | undefined,
  body: string,
): MockResponse | null {
  if (!platform) {
    return fail(422, `No platform template exists for ('${code}', '${channel}') to override.`, {
      code: "domain_rule_violation",
      meta: { code, channel },
    });
  }
  if (SUBJECTLESS.includes(channel) && subject) {
    return fail(422, `Channel '${channel}' has no subject; this override set one.`, {
      code: "domain_rule_violation",
      meta: { channel },
    });
  }
  if (!SUBJECTLESS.includes(channel) && !subject) {
    return fail(422, `Channel '${channel}' needs a subject.`, {
      code: "domain_rule_violation",
      meta: { channel },
    });
  }
  const undeclared = [...new Set(placeholders(`${subject ?? ""}${body}`))]
    .filter((name) => !platform.variables.includes(name))
    .sort();
  if (undeclared.length > 0) {
    return fail(
      422,
      `This template uses variables the platform template does not declare: ${undeclared.join(", ")}.`,
      { code: "domain_rule_violation", meta: { undeclared_variables: undeclared } },
    );
  }
  return null;
}

/** The list row: `DeliveryLogRowSerializer` drops the rendered subject, body and error text. */
function listRow({
  subject: _subject,
  body: _body,
  error_message: _errorMessage,
  ...row
}: DeliveryLogMockRow) {
  return row;
}

function filteredDeliveries(store: CommunicationAdminStore, params: URLSearchParams) {
  const exact = ["channel", "status", "provider", "template_code"] as const;
  const from = params.get("created_at__gte");
  const to = params.get("created_at__lte");
  const notificationId = params.get("notification_id");
  return store.deliveries
    .filter((row) => exact.every((key) => !params.get(key) || row[key] === params.get(key)))
    .filter((row) => !notificationId || row.notification === notificationId)
    .filter((row) => !from || row.created_at >= from)
    .filter((row) => !to || row.created_at <= to)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/**
 * `/notification-templates` (list, create, edit, delete, `:defaults`, `:preview`) and
 * `/delivery-logs` (list, retrieve, `:summary`) for `store.user`. Each route checks its key
 * first (403), then the record (404), then `assert_override_is_valid`'s rules in its order and
 * words (L5). The delivery list omits the subject and body, as the real list does.
 */
export function communicationAdminModule(store: CommunicationAdminStore): MockModule {
  const forbidden = (): MockResponse => fail(403, PERMISSION_DENIED);
  const notFound = (): MockResponse => fail(404, NOT_FOUND);
  const override = (id: string | undefined) => store.overrides.find((row) => row.id === id);
  const platformFor = (code: string, channel: string) =>
    store.defaults.find((row) => row.code === code && row.channel === channel);

  return (api) => {
    // ---- templates ----------------------------------------------------------------------
    api.get("/notification-templates", (request) => {
      if (!store.holds("communication.template.view")) return forbidden();
      return cursorPageOf(store.overrides, request.searchParams);
    });

    api.get("/notification-templates:action", (request) => {
      const action = (request.params["action"] ?? "").replace(/^:/, "");
      if (action !== "defaults") return harnessError(`No mock for templates :${action}`);
      if (!store.holds("communication.template.view")) return forbidden();
      return ok(store.defaults);
    });

    api.post("/notification-templates", (request) => {
      if (!store.holds("communication.template.update")) return forbidden();
      const body = (request.json() ?? {}) as Partial<TemplateOverrideRow>;
      const name = body.name?.trim() ?? "";
      const text = body.body ?? "";
      if (name === "" || text.trim() === "") {
        return fieldErrors([
          ...(name ? [] : [{ field: "name", issue: REQUIRED }]),
          ...(text.trim() ? [] : [{ field: "body", issue: REQUIRED }]),
        ]);
      }
      const code = body.code ?? "";
      const channel = body.channel ?? "email";
      const subject = body.subject ?? null;
      const invalid = invalidOverride(platformFor(code, channel), code, channel, subject, text);
      if (invalid) return invalid;
      const row: TemplateOverrideRow = {
        id: uuid(),
        code,
        name,
        channel,
        locale: body.locale ?? "en",
        subject,
        body: text,
        variables: [...new Set(placeholders(`${subject ?? ""}${text}`))].sort(),
        is_system: false,
        is_active: body.is_active ?? true,
        created_at: NOW,
        updated_at: NOW,
      };
      store.overrides.push(row);
      return ok(row, { status: 201 });
    });

    api.patch("/notification-templates/:id", (request) => {
      if (!store.holds("communication.template.update")) return forbidden();
      const row = override(request.params["id"]);
      if (!row) return notFound();
      const body = (request.json() ?? {}) as Partial<TemplateOverrideRow>;
      const invalid = invalidOverride(
        platformFor(row.code, row.channel),
        row.code,
        row.channel,
        body.subject === undefined ? row.subject : body.subject,
        body.body ?? row.body,
      );
      if (invalid) return invalid;
      Object.assign(row, body);
      return ok(row);
    });

    api.delete("/notification-templates/:id", (request) => {
      if (!store.holds("communication.template.update")) return forbidden();
      const row = override(request.params["id"]);
      if (!row) return notFound();
      store.overrides.splice(store.overrides.indexOf(row), 1);
      return noContent();
    });

    // `:preview` is a colon-action on one override; registered last, so it wins for a POST.
    api.post("/notification-templates/:templateAction", (request) => {
      const { id, action } = colonAction(request.params["templateAction"]);
      if (action !== "preview") return harnessError(`No mock for templates :${action ?? ""}`);
      if (!store.holds("communication.template.view")) return forbidden();
      const row = override(id);
      if (!row) return notFound();
      const render = (text: string) =>
        text.replace(PLACEHOLDER, (_match, name: string) => `[${name}]`);
      return ok({ subject: row.subject ? render(row.subject) : null, body: render(row.body) });
    });

    // ---- delivery logs ------------------------------------------------------------------
    api.get("/delivery-logs", (request) => {
      if (!store.holds("communication.delivery-log.view")) return forbidden();
      const rows = filteredDeliveries(store, request.searchParams).map(listRow);
      return cursorPageOf(rows, request.searchParams);
    });

    api.get("/delivery-logs:action", (request) => {
      const action = (request.params["action"] ?? "").replace(/^:/, "");
      if (action !== "summary") return harnessError(`No mock for delivery logs :${action}`);
      if (!store.holds("communication.delivery-log.view")) return forbidden();
      const requested = request.searchParams.get("group_by") ?? "channel";
      const groupBy = GROUP_BY_FIELDS.find((field) => field === requested);
      if (!groupBy) {
        return fail(422, "group_by must be one of ['channel', 'provider', 'status'].", {
          code: "domain_rule_violation",
        });
      }
      const counts = new Map<string, number>();
      for (const row of filteredDeliveries(store, request.searchParams)) {
        const group = row[groupBy] ?? "";
        counts.set(group, (counts.get(group) ?? 0) + 1);
      }
      return ok([...counts].map(([group, count]) => ({ group, count })));
    });

    api.get("/delivery-logs/:id", (request) => {
      if (!store.holds("communication.delivery-log.view")) return forbidden();
      const row = store.deliveries.find((candidate) => candidate.id === request.params["id"]);
      return row ? ok(row) : notFound();
    });
  };
}

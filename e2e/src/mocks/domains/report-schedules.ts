import type { ApiSchemas } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";
import { uuid } from "@/data/factories";
import { fail, noContent, ok, type MockResponse } from "../envelope";
import { ordered, pageOf } from "../list";
import type { MockModule } from "../router";
import { PERMISSION_DENIED } from "./attendance-approvals";
import { colonAction } from "./attendance-mock-utils";

export type SavedReport = ApiSchemas["SavedReport"];
export type ReportSchedule = ApiSchemas["ReportSchedule"];
export type ReportScheduleRun = ApiSchemas["ReportScheduleRun"];
export type ReportDelivery = ApiSchemas["ReportDelivery"];
type ReportOption = ApiSchemas["ReportOption"];

/** The server's sentences, copied verbatim (L5): `core/api/permissions.py` and
 * `reporting_analytics/{saved_reports,schedules,deliveries}`. */
const MODULE_OFF = "This module is not enabled for your school.";
const NOT_FOUND = "Not found.";
const SCHEDULED = "A schedule sends this report. Delete the schedule first.";
const LIMIT_REACHED = "Your school has as many active report schedules as it may.";
const ALREADY_PAUSED = "This schedule is already paused.";
const OWNER_CAN_SEND = "Its owner can still use this schedule. Pause it instead.";
const NOT_PAUSED = "This schedule is not paused.";
const NO_DELIVERY = "You have no scheduled report with this id.";
const FILE_GONE = "The file of this scheduled report is no longer available.";
const NO_FILE = "This scheduled report has no file to download.";

/** The viewer's own private report. */
export function buildSavedReport(overrides: Partial<SavedReport> = {}): SavedReport {
  return {
    id: uuid(),
    name: "Monthly collection",
    report_key: "fees.collection-by-method",
    config: { filters: {}, period: { name: "last_month" } },
    visibility: "private",
    shared_role_id: null,
    shared_role_name: null,
    owner_name: "Test User",
    is_own: true,
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-20T09:00:00Z",
    ...overrides,
  };
}

/** The viewer's own weekly schedule at a Karachi school. */
export function buildReportSchedule(overrides: Partial<ReportSchedule> = {}): ReportSchedule {
  return {
    id: uuid(),
    saved_report_id: uuid(),
    saved_report_name: "Monthly collection",
    report_key: "fees.collection-by-method",
    frequency: "weekly",
    run_at: { time: "07:30", weekday: 0 },
    timezone: "Asia/Karachi",
    format: "pdf",
    recipient_users: [{ id: uuid(), name: "Ayesha Khan" }],
    recipient_roles: [],
    is_active: true,
    paused_reason: null,
    next_run_at: "2026-12-28T02:30:00Z",
    last_run_at: null,
    last_run_status: null,
    owner_name: "Test User",
    is_own: true,
    owner_can_send: true,
    created_at: "2026-12-20T09:00:00Z",
    updated_at: "2026-12-20T09:00:00Z",
    ...overrides,
  };
}

/** A delivery sent with its file, its dates fixed. */
export function buildReportDelivery(overrides: Partial<ReportDelivery> = {}): ReportDelivery {
  return {
    id: uuid(),
    report_key: "fees.collection-by-method",
    report_name: "Monthly collection",
    local_date: "2026-12-21",
    config: {
      filters: {},
      period: { name: "custom", start_date: "2026-11-01", end_date: "2026-11-30" },
    },
    status: "delivered",
    file: "ready",
    delivered_at: "2026-12-21T02:31:00Z",
    ...overrides,
  };
}

export interface ReportSchedulesOptions {
  permissions: PermissionKey[];
  savedReports?: SavedReport[];
  schedules?: ReportSchedule[];
  /** Each schedule's runs, by its id. */
  runs?: Record<string, ReportScheduleRun[]>;
  deliveries?: ReportDelivery[];
  staff?: ReportOption[];
  roles?: ReportOption[];
  /** The `module.reports` flag; off answers 403 `module_disabled` everywhere. */
  isModuleOn?: boolean;
  /** No schedule can be made active: the school has its most. */
  isLimitReached?: boolean;
}

/** The records the stub serves and changes, and every write it was sent. */
export class ReportSchedulesState {
  savedReports: SavedReport[];
  schedules: ReportSchedule[];
  readonly writes: { call: string; body: unknown }[] = [];

  constructor(readonly options: ReportSchedulesOptions) {
    this.savedReports = [...(options.savedReports ?? [])];
    this.schedules = [...(options.schedules ?? [])];
  }

  /** The bodies sent to one endpoint, such as `POST /report-schedules`. */
  bodies(call: string): unknown[] {
    return this.writes.filter((write) => write.call === call).map(({ body }) => body);
  }
}

const matches = (text: string, params: URLSearchParams) =>
  text.toLowerCase().includes((params.get("search") ?? "").toLowerCase());

/** `/saved-reports` (`reporting_analytics/saved_reports`). */
export function savedReportsModule(state: ReportSchedulesState): MockModule {
  const refused = refusal(state);
  const own = (id: string | undefined) =>
    state.savedReports.find((report) => report.id === id && report.is_own);

  return (api) => {
    api.get("/saved-reports", ({ searchParams }) => {
      const mine = searchParams.get("mine");
      const rows = state.savedReports.filter(
        (report) =>
          matches(report.name, searchParams) && (mine === null || String(report.is_own) === mine),
      );
      return (
        refused("reports.saved-report.view") ??
        pageOf(ordered(rows, searchParams.get("ordering") ?? "name"), searchParams)
      );
    });

    api.get(
      "/saved-reports/role-options",
      () => refused("reports.saved-report.view") ?? ok(state.options.roles ?? []),
    );

    api.post("/saved-reports", (request) => {
      const denied = refused("reports.saved-report.create");
      if (denied) return denied;
      const body = request.json() as ApiSchemas["SavedReportCreate"];
      state.writes.push({ call: "POST /saved-reports", body });
      const created = buildSavedReport({
        ...body,
        shared_role_id: body.shared_role_id ?? null,
        shared_role_name: roleName(state, body.shared_role_id),
      });
      state.savedReports.push(created);
      return ok(created, { status: 201 });
    });

    api.post("/saved-reports/:idAction", (request) => {
      const { id, action } = colonAction(request.params["idAction"]);
      const denied = refused("reports.saved-report.create");
      if (denied) return denied;
      const source = state.savedReports.find((report) => report.id === id);
      if (!source || action !== "copy") return fail(404, NOT_FOUND);
      const copy = buildSavedReport({
        name: `${source.name} (2)`,
        report_key: source.report_key,
        config: source.config,
      });
      state.savedReports.push(copy);
      return ok(copy, { status: 201 });
    });

    api.patch("/saved-reports/:id", (request) => {
      const denied = refused("reports.saved-report.update");
      if (denied) return denied;
      const report = own(request.params["id"]);
      if (!report) return fail(404, NOT_FOUND);
      const body = request.json() as ApiSchemas["PatchedSavedReportUpdate"];
      state.writes.push({ call: "PATCH /saved-reports", body });
      const changed = {
        ...report,
        ...body,
        shared_role_name: roleName(state, body.shared_role_id ?? report.shared_role_id),
      };
      state.savedReports = state.savedReports.map((row) => (row === report ? changed : row));
      return ok(changed);
    });

    api.delete("/saved-reports/:id", (request) => {
      const denied = refused("reports.saved-report.delete");
      if (denied) return denied;
      const report = own(request.params["id"]);
      if (!report) return fail(404, NOT_FOUND);
      if (state.schedules.some((schedule) => schedule.saved_report_id === report.id)) {
        return fail(409, SCHEDULED);
      }
      state.savedReports = state.savedReports.filter((row) => row !== report);
      return noContent();
    });
  };
}

/** `/report-schedules` and `/report-deliveries` (`reporting_analytics/{schedules,deliveries}`).
 * A schedule's next time is the stub's own: working it out is the API suite's job. */
export function reportSchedulesModule(state: ReportSchedulesState): MockModule {
  const { permissions, runs = {}, deliveries = [], isLimitReached = false } = state.options;
  const refused = refusal(state);
  const seesAll = permissions.includes("reports.report-schedule.oversee");
  const visible = () => state.schedules.filter((schedule) => seesAll || schedule.is_own);
  const find = (id: string | undefined) => visible().find((schedule) => schedule.id === id);
  const replace = (schedule: ReportSchedule, changes: Partial<ReportSchedule>) => {
    const changed = { ...schedule, ...changes };
    state.schedules = state.schedules.map((row) => (row === schedule ? changed : row));
    return ok(changed);
  };
  const named = (ids: readonly string[], options: ReportOption[] = []) =>
    ids.map((id) => ({ id, name: options.find((option) => option.id === id)?.label ?? null }));

  return (api) => {
    api.get("/report-schedules", ({ searchParams }) => {
      const [mine, isActive] = [searchParams.get("mine"), searchParams.get("is_active")];
      const rows = visible().filter(
        (schedule) =>
          matches(schedule.saved_report_name, searchParams) &&
          (mine === null || String(schedule.is_own) === mine) &&
          (isActive === null || String(schedule.is_active) === isActive),
      );
      return refused("reports.report-schedule.view") ?? pageOf(rows, searchParams);
    });

    api.get("/report-schedules/:id", (request) => {
      const schedule = find(request.params["id"]);
      return (
        refused("reports.report-schedule.view") ?? (schedule ? ok(schedule) : fail(404, NOT_FOUND))
      );
    });

    // After `/:id`: the later of two matching stubs answers.
    api.get("/report-schedules/recipient-options", ({ searchParams }) => {
      const { staff = [], roles = [] } = state.options;
      const found = (options: ReportOption[]) =>
        options.filter(({ label }) => matches(label, searchParams));
      return (
        refused("reports.report-schedule.view") ?? ok({ users: found(staff), roles: found(roles) })
      );
    });

    api.get("/report-schedules/:id/runs", (request) => {
      const schedule = find(request.params["id"]);
      return (
        refused("reports.report-schedule.view") ??
        (schedule ? pageOf(runs[schedule.id] ?? [], request.searchParams) : fail(404, NOT_FOUND))
      );
    });

    api.post("/report-schedules", (request) => {
      const denied = refused("reports.report-schedule.create");
      if (denied) return denied;
      const body = request.json() as ApiSchemas["ReportScheduleCreate"];
      state.writes.push({ call: "POST /report-schedules", body });
      if (isLimitReached) return fail(409, LIMIT_REACHED, { code: "schedule_limit_reached" });
      const { recipients, ...rest } = body;
      const created = buildReportSchedule({
        ...rest,
        saved_report_name:
          state.savedReports.find((report) => report.id === body.saved_report_id)?.name ?? "",
        recipient_users: named(recipients.user_ids ?? [], state.options.staff),
        recipient_roles: named(recipients.role_ids ?? [], state.options.roles),
      });
      state.schedules.unshift(created);
      return ok(created, { status: 201 });
    });

    api.patch("/report-schedules/:id", (request) => {
      const denied = refused("reports.report-schedule.update");
      if (denied) return denied;
      const schedule = find(request.params["id"]);
      if (!schedule?.is_own) return fail(404, NOT_FOUND);
      const body = request.json() as ApiSchemas["PatchedReportScheduleUpdate"];
      state.writes.push({ call: "PATCH /report-schedules", body });
      const { recipients, ...changes } = body;
      return replace(schedule, {
        ...changes,
        ...(recipients && {
          recipient_users: named(recipients.user_ids ?? [], state.options.staff),
          recipient_roles: named(recipients.role_ids ?? [], state.options.roles),
        }),
      });
    });

    api.post("/report-schedules/:idAction", (request) => {
      const { id, action } = colonAction(request.params["idAction"]);
      const schedule = find(id);
      if (action === "pause") {
        const denied = seesAll ? null : refused("reports.report-schedule.update");
        if (denied) return denied;
        if (!schedule) return fail(404, NOT_FOUND);
        if (!schedule.is_active) return fail(409, ALREADY_PAUSED);
        return replace(schedule, { is_active: false, paused_reason: "by_user", next_run_at: null });
      }
      const denied = refused("reports.report-schedule.update");
      if (denied) return denied;
      if (action !== "resume" || !schedule?.is_own) return fail(404, NOT_FOUND);
      if (schedule.is_active) return fail(409, NOT_PAUSED);
      if (isLimitReached) return fail(409, LIMIT_REACHED, { code: "schedule_limit_reached" });
      return replace(schedule, {
        is_active: true,
        paused_reason: null,
        next_run_at: "2026-12-28T02:30:00Z",
      });
    });

    api.delete("/report-schedules/:id", (request) => {
      const schedule = find(request.params["id"]);
      const denied =
        seesAll && !schedule?.is_own ? null : refused("reports.report-schedule.delete");
      if (denied) return denied;
      if (!schedule) return fail(404, NOT_FOUND);
      if (!schedule.is_own && schedule.owner_can_send) return fail(409, OWNER_CAN_SEND);
      state.schedules = state.schedules.filter((row) => row !== schedule);
      return noContent();
    });

    api.get("/report-deliveries/:id", (request) => {
      const delivery = deliveries.find(({ id }) => id === request.params["id"]);
      return refused("reports.report.run") ?? (delivery ? ok(delivery) : fail(404, NO_DELIVERY));
    });

    api.post("/report-deliveries/:idAction", (request) => {
      const { id, action } = colonAction(request.params["idAction"]);
      const denied = refused("reports.report.export");
      if (denied) return denied;
      const delivery = deliveries.find((row) => row.id === id);
      if (!delivery || action !== "download") return fail(404, NO_DELIVERY);
      return delivery.file === "none" ? fail(409, NO_FILE) : fail(404, FILE_GONE);
    });
  };
}

function refusal({ options }: ReportSchedulesState) {
  const { permissions, isModuleOn = true } = options;
  return (key: PermissionKey): MockResponse | null => {
    if (!isModuleOn) return fail(403, MODULE_OFF, { code: "module_disabled" });
    return permissions.includes(key) ? null : fail(403, PERMISSION_DENIED);
  };
}

function roleName({ options }: ReportSchedulesState, id: string | null | undefined) {
  return options.roles?.find((role) => role.id === id)?.label ?? null;
}

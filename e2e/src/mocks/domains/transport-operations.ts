import type { ApiSchemas } from "@schoolhub/api-client";
import { ORG_IDS, uuid } from "@/data/factories";
import { fail, harnessError, ok, pagedList } from "../envelope";
import type { MockModule } from "../router";
import { colonAction, fieldError, REQUIRED } from "./attendance-mock-utils";
import { refusal } from "./attendance-register";
import { REPORT_EXPORT_GLOB } from "./attendance-reports-import";
import type { JobsOptions } from "./jobs";
import { type ListRules, listPage } from "./transport";
import type { VehicleRecord } from "./transport-store";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type MaintenanceRecord = Mutable<ApiSchemas["VehicleMaintenance"]>;
export type ReconciliationRow = ApiSchemas["BillingReconciliationRow"];
export type RidersToBill = ApiSchemas["RidersToBill"];

/** The maintenance services' own sentences, copied verbatim (L5). */
export const MAINTENANCE_MESSAGES = {
  onlyScheduledStarts: "Only scheduled maintenance can be started.",
  finished: "Completed or canceled maintenance cannot be changed.",
} as const;

const STAMPS = { created_at: "2026-12-01T08:00:00Z", updated_at: "2026-12-01T08:00:00Z" };

/** A planned oil change on `vehicle`. */
export function buildMaintenance(
  vehicle: VehicleRecord,
  overrides: Partial<MaintenanceRecord> = {},
): MaintenanceRecord {
  return {
    id: uuid(),
    vehicle_id: vehicle.id,
    vehicle_registration_no: vehicle.registration_no,
    maintenance_type: "service",
    description: "Oil change",
    supplier_id: null,
    supplier_name: null,
    scheduled_on: "2026-12-20",
    performed_on: null,
    down_from: null,
    down_until: null,
    odometer_km: null,
    cost: null,
    tax_amount: null,
    expense_category_id: null,
    payment_method: null,
    expense_id: null,
    repeat_months: null,
    next_due_on: null,
    status: "scheduled",
    ...STAMPS,
    ...overrides,
  };
}

const MAINTENANCE_LIST: ListRules<MaintenanceRecord> = {
  filters: {
    status: "status",
    maintenance_type: "maintenance_type",
    vehicle_id: "vehicle_id",
  },
  search: ["vehicle_registration_no", "description"],
  orderings: ["scheduled_on", "performed_on", "next_due_on", "cost", "status", "created_at"],
};

/** `/vehicle-maintenance` with `:start` and `:complete`. Finance is on: a completed job's cost
 * becomes an expense waiting for approval. */
export function maintenanceModule(jobs: MaintenanceRecord[]): MockModule {
  return (api) => {
    api.get("/vehicle-maintenance", ({ searchParams }) =>
      listPage(jobs, searchParams, MAINTENANCE_LIST),
    );
    api.get("/vehicle-maintenance/expense-categories", () =>
      ok([{ id: uuid(), name: "Vehicle repairs", code: "VEH" }], {
        meta: { finance_enabled: true },
      }),
    );
    api.post("/vehicle-maintenance/:jobAction", (request) => {
      const { id, action } = colonAction(request.params["jobAction"]);
      const job = jobs.find((row) => row.id === id);
      if (!job) return fail(404, "Not found.");
      const body = (request.json() as Partial<MaintenanceRecord> | null) ?? {};
      if (action === "start") {
        if (job.status !== "scheduled") {
          return refusal("status", MAINTENANCE_MESSAGES.onlyScheduledStarts);
        }
        Object.assign(job, body, { status: "in_progress" });
        return ok(job);
      }
      if (action !== "complete") return harnessError(`No mock for maintenance :${action ?? ""}`);
      if (!request.headers["idempotency-key"]) return fieldError("idempotency_key", REQUIRED);
      if (job.status === "completed" || job.status === "canceled") {
        return refusal("status", MAINTENANCE_MESSAGES.finished);
      }
      if (body.cost && !body.payment_method) return refusal("payment_method", REQUIRED);
      Object.assign(job, body, { status: "completed", expense_id: body.cost ? uuid() : null });
      return ok(job);
    });
  };
}

/** September of a student whose last week was never billed: they left before the next run. */
export function buildReconciliationRow(
  overrides: Partial<ReconciliationRow> = {},
): ReconciliationRow {
  return {
    kind: "billing-reconciliation",
    student_id: uuid(),
    admission_number: "2026-0001",
    student_name: "Ayesha Khan",
    session_name: "2026-27",
    month: "2026-09-01",
    routes: "Gulberg",
    state: "needs_bill_now",
    expected_amount: "3500.00",
    invoiced_amount: "2500.00",
    waived_amount: "0.00",
    unbilled_amount: "1000.00",
    over_billed_amount: "0.00",
    ...overrides,
  };
}

export interface TransportReportsOptions {
  rows: ReconciliationRow[];
  /** Every export fails with this raw text, which no screen may show. */
  exportError?: string;
  /** What `:bill-now` counts. Its job bills every one of `riders`. */
  toBill?: RidersToBill;
}

/** `/transport-reports/{kind}`, its `:export`, the export's own download route and `:bill-now`. */
export class TransportReportsState {
  readonly runs: Record<string, string>[] = [];
  readonly downloadUrl = `${REPORT_EXPORT_GLOB.slice(0, -2)}${uuid()}.xlsx`;
  /** The body of each accepted `:bill-now`. */
  readonly billRequests: unknown[] = [];
  private readonly jobId = uuid();
  private readonly billJobId = uuid();

  constructor(readonly options: TransportReportsOptions) {}

  /** For `jobsModule`. Its generic file link is left unstubbed: these files have their own. */
  jobsOptions(): JobsOptions {
    const { exportError, toBill } = this.options;
    return {
      jobs: {
        [this.jobId]: [
          { status: "running", progress: 40 },
          exportError
            ? { status: "failed", error: exportError }
            : { status: "succeeded", progress: 100, result: { result_file_id: uuid() } },
        ],
        [this.billJobId]: [
          { status: "running", progress: 40 },
          {
            status: "succeeded",
            progress: 100,
            result: { billed: toBill?.riders ?? 0, nothing_owed: 0, refused: [] },
          },
        ],
      },
    };
  }

  module(): MockModule {
    return (api) => {
      api.get("/campuses", () => pagedList([{ id: ORG_IDS.mainCampus, name: "Main Campus" }]));
      api.get("/transport-reports/:kind", ({ params, searchParams }) => {
        if (params["kind"] === "fleet-register") return ok([]);
        if (params["kind"] !== "billing-reconciliation") {
          return harnessError(`No mock for the ${params["kind"] ?? ""} report`);
        }
        this.runs.push(Object.fromEntries(searchParams));
        return ok(this.options.rows);
      });
      api.post("/transport-reports/:kindAction", () =>
        ok({ job_id: this.jobId, status: "queued" }, { status: 202 }),
      );
      // After the two patterns above, which match this path too: the last one registered wins.
      const billNow = "/transport-reports/billing-reconciliation:bill-now";
      api.get(billNow, ({ searchParams }) => {
        const { toBill } = this.options;
        if (!toBill) return harnessError("No `toBill` for :bill-now");
        if (!searchParams.get("month")) return fieldError("month", REQUIRED);
        return ok(toBill);
      });
      api.post(billNow, (request) => {
        if (!request.headers["idempotency-key"]) return fieldError("idempotency_key", REQUIRED);
        this.billRequests.push(request.json());
        return ok({ job_id: this.billJobId, status: "queued" }, { status: 202 });
      });
      api.post("/transport-reports/exports/:jobAction", ({ params }) => {
        const { id, action } = colonAction(params["jobAction"]);
        if (id !== this.jobId || action !== "download") return fail(404, "Not found.");
        return ok({ download_url: this.downloadUrl });
      });
    };
  }
}

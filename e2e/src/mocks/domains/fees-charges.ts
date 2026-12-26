import type { ApiSchemas } from "@schoolhub/api-client";
import { ORG_IDS, uuid } from "@/data/factories";
import { fail, harnessError, ok } from "../envelope";
import { cursorPageOf, ordered } from "../list";
import type { MockModule } from "../router";
import { colonAction, fieldError, REQUIRED } from "./attendance-mock-utils";
import { refusal } from "./attendance-register";
import { buildFeeInvoice } from "./fees";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type StudentCharge = Mutable<ApiSchemas["StudentCharge"]>;

const STAMP = "2026-10-01T00:00:00Z";

/** October's pending transport charge. */
export function buildStudentCharge(overrides: Partial<StudentCharge> = {}): StudentCharge {
  return {
    id: uuid(),
    student: uuid(),
    student_name: "Ayesha Khan",
    academic_session: ORG_IDS.currentSession,
    fee_head: uuid(),
    fee_head_code: "TRN",
    description: "Transport: Gulberg",
    unit_amount: "3500.00",
    amount: "3500.00",
    period_start: "2026-10-01",
    period_end: "2026-10-31",
    source_module: "transport",
    source_reference: uuid(),
    status: "pending",
    waived_by: null,
    waived_reason: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...overrides,
  };
}

/** `services._lock_charge`'s sentence for a charge no longer pending. */
const notPending = (status: string) =>
  `This charge is ${status}. Only a pending charge can be waived or canceled; cancel its invoice first if it was billed.`;

/** `/student-charges` with `:waive`, and `/students/{id}:invoice-charges`, which bills the
 * student's pending charges of the month sent, and of earlier months already invoiced. */
export function studentChargesModule(charges: StudentCharge[]): MockModule {
  return (api) => {
    api.get("/student-charges", ({ searchParams }) => {
      const status = searchParams.get("status");
      const words = (searchParams.get("search") ?? "").toLowerCase();
      const matching = charges.filter(
        (row) =>
          (!status || row.status === status) &&
          `${row.student_name} ${row.description}`.toLowerCase().includes(words),
      );
      return cursorPageOf(
        ordered(matching, searchParams.get("ordering") ?? "-created_at"),
        searchParams,
      );
    });

    api.post("/student-charges/:chargeAction", (request) => {
      const { id, action } = colonAction(request.params["chargeAction"]);
      const charge = charges.find((row) => row.id === id);
      if (!charge) return fail(404, "Not found.");
      if (action !== "waive") return harnessError(`No mock for charge :${action ?? ""}`);
      const { reason } = (request.json() as { reason?: string } | null) ?? {};
      if (!reason) return fieldError("reason", REQUIRED);
      if (charge.status !== "pending") return refusal("status", notPending(charge.status));
      Object.assign(charge, { status: "waived", waived_reason: reason });
      return ok(charge);
    });

    api.post("/students/:studentAction", (request) => {
      const { id, action } = colonAction(request.params["studentAction"]);
      if (action !== "invoice-charges") return harnessError(`No mock for student :${action ?? ""}`);
      if (!request.headers["idempotency-key"]) return fieldError("idempotency_key", REQUIRED);
      const { through = "" } = (request.json() as { through?: string } | null) ?? {};
      const month = `${through.slice(0, 7)}-01`;
      const own = charges.filter((row) => row.student === id);
      const invoiced = new Set(
        own.filter((row) => row.status === "invoiced").map((row) => row.period_start),
      );
      const owed = own.filter(
        ({ status, period_start: start }) =>
          status === "pending" && (start === month || (start < month && invoiced.has(start))),
      );
      if (owed.length === 0) return ok(null);
      for (const charge of owed) charge.status = "invoiced";
      return ok(buildFeeInvoice({ invoice_no: "INV-E2E-0042", student: id }), { status: 201 });
    });
  };
}

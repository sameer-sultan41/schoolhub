import type { ApiSchemas } from "@schoolhub/api-client";
import { uuid } from "@/data/factories";
import { fail, ok, type MockResponse } from "../envelope";
import { nameOf, ordered, pageOf, type Named } from "../list";
import type { MockModule } from "../router";
import type { BookCategory, BookCopy } from "./library";

export type StockAudit = ApiSchemas["StockAudit"];
export type BookTitleAnswer = ApiSchemas["BookTitleAnswer"];
type StockAuditCopy = ApiSchemas["StockAuditCopy"];
type OverdueReport = ApiSchemas["LibraryOverdueReportData"];

const STARTED = "2026-12-20T08:00:00Z";
const CLOSED = "2026-12-21T09:00:00Z";

// The server's sentences, verbatim (`stock_audits/services.py`).
export const UNKNOWN_CODE = "No copy has this barcode or accession number.";
const AUDIT_CLOSED = "This stock audit is closed. Reload to see its result.";

export function buildStockAudit(overrides: Partial<StockAudit> = {}): StockAudit {
  return {
    id: uuid(),
    campus_id: null,
    campus_name: null,
    book_category_id: null,
    book_category_name: null,
    status: "open",
    started_at: STARTED,
    started_by_id: uuid(),
    closed_at: null,
    closed_by_id: null,
    summary: null,
    created_at: STARTED,
    updated_at: STARTED,
    ...overrides,
  };
}

export interface StockAuditsOptions {
  audits?: StockAudit[];
  /** Every copy the audits look for. */
  copies?: BookCopy[];
  campuses?: Named[];
  categories?: BookCategory[];
  /** Each close's body, for a spec to assert on. */
  closes?: unknown[];
}

/** `/stock-audits`: scans are kept, so a read after one (or after a reload) shows it. Every copy
 * is on the shelf or missing; this stub models no unexpected copies and no loans. */
export function stockAuditsModule(options: StockAuditsOptions = {}): MockModule {
  return (api) => {
    let audits = [...(options.audits ?? [])];
    let copies = [...(options.copies ?? [])];
    const scanned = new Map<string, string>();
    const closes = options.closes ?? [];

    const missing = () => copies.filter((copy) => !scanned.has(copy.id));
    const toAuditCopy = (copy: BookCopy): StockAuditCopy => ({
      id: copy.id,
      accession_no: copy.accession_no ?? "",
      barcode: copy.barcode ?? "",
      book_title_id: copy.book_title_id,
      book_title: copy.title,
      book_category_name: null,
      campus_id: copy.campus_id ?? null,
      campus_name: copy.campus_name,
      shelf_location: copy.shelf_location ?? "",
      status: copy.status ?? "available",
    });

    function scan(code: string): MockResponse {
      const copy = copies.find((item) => item.barcode === code || item.accession_no === code);
      if (!copy) {
        return fail(400, UNKNOWN_CODE, { details: [{ field: "code", issue: UNKNOWN_CODE }] });
      }
      const isRepeat = scanned.has(copy.id);
      const scanId = scanned.get(copy.id) ?? uuid();
      scanned.set(copy.id, scanId);
      const record: ApiSchemas["StockAuditScan"] = {
        id: scanId,
        book_copy_id: copy.id,
        accession_no: copy.accession_no ?? "",
        book_title: copy.title,
        scanned_at: STARTED,
      };
      return ok(record, { status: isRepeat ? 200 : 201 });
    }

    function close(audit: StockAudit, body: ApiSchemas["CloseStockAudit"]): MockResponse {
      closes.push(body);
      const lost = body.mark_lost_ids ?? [];
      const withdrawn = body.mark_withdrawn_ids ?? [];
      const closed: StockAudit = {
        ...audit,
        status: "closed",
        closed_at: CLOSED,
        closed_by_id: audit.started_by_id,
        summary: {
          expected: copies.length,
          scanned: scanned.size,
          missing: missing().length,
          unexpected: 0,
          on_loan: 0,
          marked_lost: lost.length,
          marked_withdrawn: withdrawn.length,
        },
      };
      copies = copies.map((copy): BookCopy => {
        if (lost.includes(copy.id)) return { ...copy, status: "lost" };
        return withdrawn.includes(copy.id) ? { ...copy, status: "withdrawn" } : copy;
      });
      audits = audits.map((item) => (item.id === audit.id ? closed : item));
      return ok(closed);
    }

    api.get("/stock-audits", (request) => {
      const params = request.searchParams;
      const status = params.get("status");
      const rows = audits.filter((audit) => !status || audit.status === status);
      return pageOf(ordered(rows, params.get("ordering") ?? "-started_at"), params);
    });

    api.post("/stock-audits", (request) => {
      const body = request.json() as Pick<StockAudit, "campus_id" | "book_category_id">;
      const audit = buildStockAudit({
        ...body,
        campus_name: nameOf(options.campuses ?? [], body.campus_id),
        book_category_name: nameOf(options.categories ?? [], body.book_category_id),
      });
      audits = [...audits, audit];
      return ok(audit, { status: 201 });
    });

    api.get("/stock-audits/:auditId", (request) => {
      const audit = audits.find((item) => item.id === request.params["auditId"]);
      return audit ? ok(audit) : fail(404, "Not found.");
    });

    api.get("/stock-audits/:auditId/differences", (request) => {
      const isMissing = request.searchParams.get("kind") === "missing";
      const rows = isMissing ? missing().map(toAuditCopy) : [];
      const page = pageOf(ordered(rows, "accession_no"), request.searchParams);
      if (page.status !== 200) return page;
      const { data, meta } = page.body as { data: StockAuditCopy[]; meta: object };
      const counts = { missing: missing().length, unexpected: 0, on_loan: 0 };
      return ok(data, { meta: { ...meta, counts } });
    });

    // `:scan` and `:close` share this path, so one handler answers both.
    api.post("/stock-audits/:auditAction", (request) => {
      const [auditId, action] = (request.params["auditAction"] ?? "").split(":");
      const audit = audits.find((item) => item.id === auditId);
      if (!audit) return fail(404, "Not found.");
      if (audit.status === "closed") return fail(409, AUDIT_CLOSED);
      if (action === "scan") return scan((request.json() as ApiSchemas["ScanCopy"]).code);
      if (action === "close") return close(audit, request.json() as ApiSchemas["CloseStockAudit"]);
      return fail(404, "Not found.");
    });
  };
}

/** `POST /book-titles:ask`, answering every question with `answer`. */
export function bookTitleAskModule(answer: BookTitleAnswer, questions: unknown[] = []): MockModule {
  return (api) => {
    api.post("/book-titles:collectionAction", (request) => {
      if (request.params["collectionAction"] !== ":ask") return fail(404, "Not found.");
      questions.push(request.json());
      return ok(answer, {
        meta: { total_count: answer.results.length, budget_warning: answer.used_fallback },
      });
    });
  };
}

/** `POST /book-copies:labels` and the finished file's link: pair it with a `jobsModule` that
 * holds `jobId`. */
export function copyLabelsModule(options: {
  jobId: string;
  downloadUrl: string;
  requests?: unknown[];
}): MockModule {
  return (api) => {
    api.post("/book-copies:collectionAction", (request) => {
      if (request.params["collectionAction"] !== ":labels") return fail(404, "Not found.");
      options.requests?.push(request.json());
      return ok({ job_id: options.jobId, status: "queued" }, { status: 202 });
    });
    api.post("/library-exports/:jobAction", (request) =>
      request.params["jobAction"] === `${options.jobId}:download`
        ? ok({ download_url: options.downloadUrl })
        : fail(404, "Not found."),
    );
  };
}

/** `GET /library-reports/overdue`; any other report is a request the viewer should not send. */
export function overdueReportModule(rows: OverdueReport["rows"]): MockModule {
  return (api) => {
    api.get("/library-reports/overdue", (request) => {
      const page = pageOf(rows, request.searchParams);
      if (page.status !== 200) return page;
      const { data, meta } = page.body as { data: OverdueReport["rows"]; meta: object };
      const none = { count: 0, amount: "0.00" };
      const body: OverdueReport = {
        rows: data,
        totals: {
          overdue_loans: rows.length,
          ageing: { days_1_7: 0, days_8_30: rows.length, days_31_plus: 0 },
          fines: { pending: none, posted: none, paid: none, waived: none },
        },
      };
      return ok(body, { meta: { ...meta } });
    });
  };
}

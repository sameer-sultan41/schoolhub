import { randomUUID } from "node:crypto";
import type { ApiClient } from "@schoolhub/api-client";
import { expect, test } from "@/fixtures";
import { accountantApproverSession, accountantSession, refusal } from "@/lib/live-fees";
import { activeStructure, enrolledStudentScope, generate } from "@/lib/live-fees-scope";
import { awaitJobResult, LIVE_JOB_TIMEOUT_MS } from "@/lib/live-jobs";

/**
 * Live API lane — no browser. See campuses.spec.ts's header for the shared rationale.
 *
 * Fee invoicing (PR B) against the real API, as the seeded `accountant` (so the real role's keys
 * are what is exercised: `fees.invoice.view|create|update`), on a run-unique session, class and
 * student that no other spec or worker shares. It deliberately does not use the portal's seeded
 * structure: generating from it would add invoices to the portal fixture's children. Field
 * validation stays in the Django suite (`apps/api/apps/fees_finance/tests/`); this lane pins what
 * only a real stack shows: the 202 job through a real worker, the re-run that skips what is
 * billed, the cancel refusals the dashboard shows inline, and RLS.
 *
 * Grants (PR B2) share the lane: the scholarship lifecycle's server-enforced transition table (an
 * illegal move is a 422 under `status`), the second person both grants need (ADR-0080, decided by
 * the seeded second accountant), `:revoke` and `:waive`, and RLS on all three registers.
 *
 * Endpoints covered: `POST /fee-structures`, `POST /fee-schedules`, `POST /fee-structures/{id}:activate`,
 * `POST /fee-invoices:generate`, `GET /jobs/{id}`, `GET /fee-invoices`, `GET /fee-invoices/{id}`,
 * `POST /fee-invoices/{id}:cancel`, `POST /fee-heads`, `POST /discounts`, `GET /discounts/{id}`,
 * `POST /discounts/{id}:approve|:reject|:revoke`, `POST /scholarships/{id}:approve|:reject`, `POST /scholarships`, `PATCH /scholarships/{id}`, `POST /fines`,
 * `POST /fines/{id}:waive`.
 */

interface Identified {
  id: string;
}

interface Invoice {
  id: string;
  invoice_no: string;
  status: string;
  subtotal: string;
  balance_due: string;
  paid_total: string;
  period_label: string | null;
  canceled_reason: string | null;
  lines: unknown[];
}

interface GrantRecord {
  id: string;
  status: string;
  student_name: string;
  updated_at: string;
  decision_note?: string | null;
  waived_reason?: string | null;
  notes?: string | null;
}

interface GenerationResult {
  issued: number;
  skipped: number;
}

/** Two polled jobs, a cold accountant login and the scope's dozen writes (L6). */
const SETUP_MARGIN_MS = 60_000;

/** The seeded income account's id, taken from the seeded head: a fine head needs an income account. */
async function seededIncomeAccountId(accountant: ApiClient): Promise<string> {
  const heads = await accountant.get<(Identified & { ledger_account: string })[]>("/fee-heads", {
    query: { ordering: "code" },
  });
  const [head] = heads.data;
  if (!head) throw new Error("no fee head is seeded — run manage.py seed_e2e_fees");
  return head.ledger_account;
}

/** A run-unique fee head in the `fine` category, the only kind a fine accepts. */
async function fineHeadId(accountant: ApiClient): Promise<string> {
  const suffix = randomUUID().slice(0, 8).toUpperCase();
  const head = (
    await accountant.post("/fee-heads", {
      name: `E2E Fines ${suffix}`,
      code: `FN${suffix}`,
      category: "fine",
      ledger_account: await seededIncomeAccountId(accountant),
    })
  ).data as Identified;
  return head.id;
}

/** One discount, one scholarship (as `applied`) and one fine for the scope's student. */
async function seedGrants(accountant: ApiClient, scope: { sessionId: string; studentId: string }) {
  const tag = randomUUID().slice(0, 8);
  const discount = (
    await accountant.post<GrantRecord>("/discounts", {
      student: scope.studentId,
      academic_session: scope.sessionId,
      name: `E2E discount ${tag}`,
      discount_type: "percent",
      value: "10.00",
    })
  ).data;
  const scholarship = (
    await accountant.post<GrantRecord>("/scholarships", {
      student: scope.studentId,
      academic_session: scope.sessionId,
      name: `E2E scholarship ${tag}`,
      coverage_type: "percent",
      value: "25.00",
      status: "applied",
    })
  ).data;
  const fine = (
    await accountant.post<GrantRecord>("/fines", {
      student: scope.studentId,
      fee_head: await fineHeadId(accountant),
      amount: "250.00",
      reason: `E2E fine ${tag}`,
    })
  ).data;
  return { discount, scholarship, fine };
}

test.describe("fee invoicing (live API)", () => {
  test("the accountant generates a structure's invoices, a re-run skips them, then cancels one", async ({
    liveApiClient,
  }) => {
    test.setTimeout(2 * LIVE_JOB_TIMEOUT_MS + SETUP_MARGIN_MS);
    const accountant = await accountantSession();
    const scope = await enrolledStudentScope(liveApiClient);
    const structureId = await activeStructure(accountant, scope);
    const body = { fee_structure: structureId, period_start: scope.periodStart };

    // 202 + a job: the key replays the same job on a double submit, and the worker bills the student.
    const key = randomUUID();
    const jobId = await generate(accountant, body, key);
    expect(await generate(accountant, body, key)).toBe(jobId);
    const first = await awaitJobResult<GenerationResult>(accountant, jobId);
    expect(first).toMatchObject({ issued: 1, skipped: 0 });

    const listed = await accountant.get<Invoice[]>("/fee-invoices", {
      query: { student: scope.studentId, fee_structure_id: structureId },
    });
    expect(listed.data).toHaveLength(1);
    const [invoice] = listed.data as [Invoice];
    // The server's own money fields: nothing paid, so the balance is the whole subtotal.
    expect(invoice).toMatchObject({ status: "issued", paid_total: "0.00" });
    expect(Number(invoice.subtotal)).toBeGreaterThan(0);
    expect(invoice.balance_due).toBe(invoice.subtotal);
    expect(invoice.lines.length).toBeGreaterThan(0);

    // The defaulter filter finds it: a balance owing, not canceled.
    const defaulters = await accountant.get<Invoice[]>("/fee-invoices", {
      query: { student: scope.studentId, outstanding: true },
    });
    expect(defaulters.data.map((row) => row.id)).toEqual([invoice.id]);

    // A new key is a new run: the student is already billed for the period, so it is skipped,
    // and that is a success, not an error.
    const rerun = await awaitJobResult<GenerationResult>(
      accountant,
      await generate(accountant, body),
    );
    expect(rerun).toMatchObject({ issued: 0, skipped: 1 });

    // Cancel needs a reason, and an invoice cannot be canceled twice.
    const canceled = await accountant.post<Invoice>(`/fee-invoices/${invoice.id}:cancel`, {
      reason: "E2E cancel",
    });
    expect(canceled.data).toMatchObject({ status: "canceled", canceled_reason: "E2E cancel" });
    const again = await refusal(
      accountant.post(`/fee-invoices/${invoice.id}:cancel`, { reason: "E2E cancel again" }),
    );
    expect(again.status).toBe(422);
    expect(again.details.map((detail) => detail.field)).toContain("status");

    // Canceled invoices leave the defaulter list.
    const after = await accountant.get<Invoice[]>("/fee-invoices", {
      query: { student: scope.studentId, outstanding: true },
    });
    expect(after.data).toHaveLength(0);
  });

  test("generating from a structure that is not active is refused under fee_structure", async ({
    liveApiClient,
  }) => {
    const accountant = await accountantSession();
    const scope = await enrolledStudentScope(liveApiClient);
    const draft = (
      await accountant.post("/fee-structures", {
        name: `E2E Draft Invoicing ${randomUUID().slice(0, 8)}`,
        academic_session: scope.sessionId,
        school_class: scope.classId,
      })
    ).data as Identified;

    const refused = await refusal(
      accountant.post(
        "/fee-invoices:generate",
        { fee_structure: draft.id, period_start: scope.periodStart },
        { idempotencyKey: randomUUID() },
      ),
    );

    expect(refused.status).toBe(422);
    expect(refused.details.map((detail) => detail.field)).toContain("fee_structure");
  });

  test("an invoice of another tenant is a 404, never a 403", async ({
    liveApiClient,
    liveOtherTenantApiClient,
  }) => {
    test.setTimeout(LIVE_JOB_TIMEOUT_MS + SETUP_MARGIN_MS);
    const accountant = await accountantSession();
    const scope = await enrolledStudentScope(liveApiClient);
    const structureId = await activeStructure(accountant, scope);
    await awaitJobResult<GenerationResult>(
      accountant,
      await generate(accountant, { fee_structure: structureId, period_start: scope.periodStart }),
    );
    const listed = await accountant.get<Invoice[]>("/fee-invoices", {
      query: { student: scope.studentId },
    });
    const [invoice] = listed.data as [Invoice];

    try {
      // A real row and a real second identity: a 403 would confirm the row exists elsewhere.
      // The other tenant has `module.fees_finance` on (seed_e2e_data.py), so the feature gate
      // does not answer first.
      const read = await refusal(liveOtherTenantApiClient.get(`/fee-invoices/${invoice.id}`));
      expect(read.status).toBe(404);
      expect(read.code).toBe("not_found");
      const cancel = await refusal(
        liveOtherTenantApiClient.post(`/fee-invoices/${invoice.id}:cancel`, { reason: "No." }),
      );
      expect(cancel.status).toBe(404);
      const others = await liveOtherTenantApiClient.get<Invoice[]>("/fee-invoices", {
        query: { student: scope.studentId },
      });
      expect(others.data).toHaveLength(0);
    } finally {
      await accountant.post(`/fee-invoices/${invoice.id}:cancel`, { reason: "E2E cleanup" });
    }
  });

  test("a second person approves a grant, then a discount is revoked, a fine waived and a scholarship moved on", async ({
    liveApiClient,
  }) => {
    test.setTimeout(SETUP_MARGIN_MS);
    const accountant = await accountantSession();
    const approver = await accountantApproverSession();
    const scope = await enrolledStudentScope(liveApiClient);
    const { discount, scholarship, fine } = await seedGrants(accountant, scope);
    expect(discount).toMatchObject({ status: "pending" });
    // The row names its student, so the register needs no student read to be legible.
    expect(discount.student_name.length).toBeGreaterThan(0);

    // Whoever added a grant cannot decide it; the second accountant can.
    for (const [path, grant, approvedStatus] of [
      ["discounts", discount, "active"],
      ["scholarships", scholarship, "approved"],
    ] as const) {
      const seen = { updated_at: grant.updated_at };
      const own = await refusal(accountant.post(`/${path}/${grant.id}:approve`, seen));
      expect(own.status).toBe(422);
      expect(own.details.map((detail) => detail.field)).toContain("approved_by");
      const decided = await approver.post<GrantRecord>(`/${path}/${grant.id}:approve`, seen);
      expect(decided.data.status).toBe(approvedStatus);
    }

    // Revoke needs a reason (400 under `reason`) and records the status.
    const noReason = await refusal(accountant.post(`/discounts/${discount.id}:revoke`, {}));
    expect(noReason.details.map((detail) => detail.field)).toContain("reason");
    const revoked = await accountant.post<GrantRecord>(`/discounts/${discount.id}:revoke`, {
      reason: "E2E revoke",
    });
    expect(revoked.data.status).toBe("revoked");

    // Waive: only a pending fine, and only once.
    expect(fine.status).toBe("pending");
    const waived = await accountant.post<GrantRecord>(`/fines/${fine.id}:waive`, {
      reason: "E2E waive",
    });
    expect(waived.data).toMatchObject({ status: "waived", waived_reason: "E2E waive" });
    const again = await refusal(
      accountant.post(`/fines/${fine.id}:waive`, { reason: "E2E waive again" }),
    );
    expect(again.status).toBe(422);
    expect(again.details.map((detail) => detail.field)).toContain("status");

    // approved -> ended skips a step and is a 422 under `status`.
    const skipped = await refusal(
      accountant.patch(`/scholarships/${scholarship.id}`, {
        status: "ended",
        notes: "Skipping a step",
      }),
    );
    expect(skipped.status).toBe(422);
    expect(skipped.details.map((detail) => detail.field)).toContain("status");

    // Revoking needs notes; with them it is legal, and then the award is final.
    const unexplained = await refusal(
      accountant.patch(`/scholarships/${scholarship.id}`, { status: "revoked" }),
    );
    expect(unexplained.details.map((detail) => detail.field)).toContain("notes");
    const revokedAward = await accountant.patch<GrantRecord>(`/scholarships/${scholarship.id}`, {
      status: "revoked",
      notes: "E2E revoke",
    });
    expect(revokedAward.data.status).toBe("revoked");
    const reopened = await refusal(
      accountant.patch(`/scholarships/${scholarship.id}`, { status: "active" }),
    );
    expect(reopened.status).toBe(422);
    expect(reopened.details.map((detail) => detail.field)).toContain("status");
    const stillRevoked = await accountant.get<GrantRecord>(`/scholarships/${scholarship.id}`);
    expect(stillRevoked.data.status).toBe("revoked");
  });

  test("another tenant's discount, scholarship and fine are a 404, never a 403", async ({
    liveApiClient,
    liveOtherTenantApiClient,
  }) => {
    test.setTimeout(SETUP_MARGIN_MS);
    const accountant = await accountantSession();
    const scope = await enrolledStudentScope(liveApiClient);
    const { discount, scholarship, fine } = await seedGrants(accountant, scope);

    for (const [path, id] of [
      ["discounts", discount.id],
      ["scholarships", scholarship.id],
      ["fines", fine.id],
    ] as const) {
      // A real row and a real second identity: a 403 would confirm the row exists elsewhere.
      const read = await refusal(liveOtherTenantApiClient.get(`/${path}/${id}`));
      expect(read.status).toBe(404);
      const others = await liveOtherTenantApiClient.get<GrantRecord[]>(`/${path}`, {
        query: { student: scope.studentId },
      });
      expect(others.data).toHaveLength(0);
    }
    const revoke = await refusal(
      liveOtherTenantApiClient.post(`/discounts/${discount.id}:revoke`, { reason: "No." }),
    );
    expect(revoke.status).toBe(404);
    for (const grant of [`discounts/${discount.id}`, `scholarships/${scholarship.id}`]) {
      for (const action of ["approve", "reject"]) {
        const decision = await refusal(
          liveOtherTenantApiClient.post(`/${grant}:${action}`, {
            updated_at: discount.updated_at,
            reason: "No.",
          }),
        );
        expect(decision.status).toBe(404);
      }
    }
    const waive = await refusal(
      liveOtherTenantApiClient.post(`/fines/${fine.id}:waive`, { reason: "No." }),
    );
    expect(waive.status).toBe(404);
    const move = await refusal(
      liveOtherTenantApiClient.patch(`/scholarships/${scholarship.id}`, { status: "approved" }),
    );
    expect(move.status).toBe(404);
  });
});

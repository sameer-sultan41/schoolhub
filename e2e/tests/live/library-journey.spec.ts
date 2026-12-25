import type { ApiSchemas } from "@schoolhub/api-client";
import { env } from "@/env";
import { expect, test } from "@/fixtures";
import {
  createTitleWithCopy,
  fineOnLoan,
  issueCopy,
  returnLoan,
  seededLateLoan,
} from "@/lib/live-library";
import {
  E2E_COMMS_GUARDIAN_EMAIL,
  E2E_COMMS_STUDENT_ADMISSION_NUMBER,
  E2E_LATE_BOOK_TITLE,
} from "@/lib/seed-constants";

/**
 * Live lane: requires the real stack, seeded (`seed_e2e_data`; see
 * `tests/live/tenant-isolation.spec.ts`'s header for the run command).
 *
 * library.md §7 from the desk to the family: the school lends the comms student a book, takes a
 * late one back, and posts the fine the return raised; then the child's guardian signs in and
 * finds all three on the portal's Library tab. What only this lane proves: that the fine the
 * server works out is the one the family reads, and that a guardian's own login sees it.
 *
 * The desk's half goes over the API as the school's owner. The late loan is seeded, because the
 * API refuses a due date in the past; a run uses one of the two and a re-seed lends it again.
 *
 * Auth budget (`AuthEndpointThrottle`, e2e/AGENTS.md): one browser login and no refresh, since the
 * Library tab is reached by a click.
 */
test.use({ storageState: { cookies: [], origins: [] } });

test.describe("library journey (real API)", () => {
  test("a loan, a late return and its posted fine reach the guardian's portal", async ({
    page,
    loginPage,
    portalPage,
    portalLibraryPage,
    liveApiClient,
  }) => {
    const students = await liveApiClient.get<ApiSchemas["Student"][]>("/students", {
      query: { search: E2E_COMMS_STUDENT_ADMISSION_NUMBER },
    });
    const student = students.data.find(
      (row) => row.admission_number === E2E_COMMS_STUDENT_ADMISSION_NUMBER,
    );
    if (!student) throw new Error("the comms student is missing; run manage.py seed_e2e_data");
    const late = await seededLateLoan(liveApiClient, student.id);

    // --- 1. Issue. ---
    const { title, copy } = await createTitleWithCopy(liveApiClient);
    const loan = await issueCopy(liveApiClient, copy.id, late.member_id);
    expect(loan.status).toBe("issued");
    expect(loan.student_id).toBe(student.id);

    // --- 2. Return the late one: the server works out the fine. ---
    const returned = await returnLoan(liveApiClient, late.id, "good");
    expect(returned.status).toBe("returned");
    const drafted = await fineOnLoan(liveApiClient, late.id, "overdue");
    expect(drafted.status).toBe("pending");
    expect(Number(drafted.amount)).toBeGreaterThan(0);

    // --- 3. Post it to the student's fees. ---
    const posted = (
      await liveApiClient.post<ApiSchemas["LibraryFine"]>(`/library-fines/${drafted.id}:post`, {})
    ).data;
    expect(posted.status).toBe("posted");
    expect(posted.posted_fine_id).not.toBeNull();

    // --- 4. The guardian finds the loan, the return and the fine. ---
    await loginPage.goto();
    await loginPage.signIn({
      identifier: E2E_COMMS_GUARDIAN_EMAIL,
      password: env.LIVE_ADMIN_PASSWORD,
    });
    await expect(page).toHaveURL(/\/portal$/);
    await portalPage.tab("Library").click();

    await expect(portalLibraryPage.rows("Books on loan", title.title)).toContainText("On loan");
    // Earlier runs against the same database leave their own rows for the seeded book.
    await expect(portalLibraryPage.rows("Past loans", E2E_LATE_BOOK_TITLE).first()).toContainText(
      "Returned",
    );
    const shownAmount = Number(posted.amount).toLocaleString("en-US", { minimumFractionDigits: 2 });
    const fine = portalLibraryPage
      .rows("Library fines", E2E_LATE_BOOK_TITLE)
      .filter({ hasText: shownAmount })
      .first();
    await expect(fine).toContainText("Added to fees");
    await expect(portalLibraryPage.feesLink(fine)).toHaveAttribute(
      "href",
      `/portal/${student.id}/fees`,
    );

    await returnLoan(liveApiClient, loan.id, "good");
  });
});

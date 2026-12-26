import { expect, test } from "@/fixtures";
import {
  buildRole,
  buildUser,
  HR_LEAVE_ADMIN_PERMISSIONS,
  HR_LEAVE_MANAGER_PERMISSIONS,
  uuid,
} from "@/data/factories";
import { isApiCall } from "@/lib/request-matchers";
import {
  buildStaffLeaveRequest,
  buildStaffLeaveStep,
  HrApprovalsStore,
  type HrApprovalsOptions,
  hrApprovalsModule,
  type MockApi,
  STAFF_LEAVE_MESSAGES,
} from "@/mocks";

/**
 * `/hr/approvals` against a stubbed API: a manager rejects only with a comment and the decided
 * request leaves their queue; a bulk approval reports the one request reassigned away in the
 * meantime and approves the rest; HR reassigns a stuck step, and takes approved leave back, only
 * with a reason. The stub
 * (`hrApprovalsModule`) refuses in the service's order with its sentences (L5); whether the
 * server agrees is the Django suite's job (`apps/hr_leave/leave_requests/tests/`).
 */

const manager = buildUser({
  id: uuid(),
  full_name: "Farah Javed",
  permissions: HR_LEAVE_MANAGER_PERMISSIONS,
  roles: [buildRole({ slug: "teacher", name: "Teacher", scope: "assigned" })],
});

const hr = buildUser({
  id: uuid(),
  full_name: "Sana Malik",
  permissions: HR_LEAVE_ADMIN_PERMISSIONS,
  roles: [buildRole({ slug: "hr_staff", name: "HR Staff", scope: "all" })],
});

const DECIDE_PATH = /\/staff-leave-requests\/[^/]+:(approve|reject)$/;
const BULK_PATH = /\/staff-leave-requests:bulk-approve$/;
const REVOKE_PATH = /\/staff-leave-requests\/[^/]+:revoke$/;
const REASSIGN_PATH = /\/staff-leave-requests\/[^/]+:reassign$/;

/** A fresh server per test. */
function stubApprovals(mockApi: MockApi, options: HrApprovalsOptions) {
  const store = new HrApprovalsStore(options);
  mockApi.use(hrApprovalsModule(store));
  return store;
}

/** Two requests whose step waits on `assignee`. */
function queueFor(assignee: { id: string; full_name: string }) {
  const step = () =>
    buildStaffLeaveStep({ assignee_user_id: assignee.id, assignee_name: assignee.full_name });
  return {
    hina: buildStaffLeaveRequest({ staff_name: "Hina Aslam", approvals: [step()] }),
    bilal: buildStaffLeaveRequest({
      staff_name: "Bilal Ahmed",
      submitted_by_name: "Bilal Ahmed",
      start_date: "2026-12-18",
      end_date: "2026-12-18",
      days_count: "1.0",
      approvals: [step()],
    }),
  };
}

test.describe("as a manager", () => {
  test.use({ authUser: manager });

  test("rejects only with a comment, and the request leaves the queue", async ({
    page,
    mockApi,
    hrApprovalsPage,
    signedIn: _signedIn,
  }) => {
    const { hina, bilal } = queueFor(manager);
    const store = stubApprovals(mockApi, { user: manager, requests: [hina, bilal] });
    await hrApprovalsPage.goto();

    await hrApprovalsPage.decide("Hina Aslam", "Reject").click();
    const dialog = hrApprovalsPage.dialog("Reject leave request");
    await hrApprovalsPage.submit(dialog, "Reject").click();

    await expect(dialog.getByText("Add a comment saying why.")).toBeVisible();
    expect(mockApi.calls.some((call) => DECIDE_PATH.test(call.path))).toBe(false);

    await dialog.getByRole("textbox", { name: "Comment" }).fill("Exams week; please move it.");
    const request = page.waitForRequest((r) => isApiCall(r, "POST", DECIDE_PATH));
    await hrApprovalsPage.submit(dialog, "Reject").click();

    const sent = await request;
    expect(new URL(sent.url()).pathname).toMatch(new RegExp(`/${hina.id}:reject$`));
    expect(sent.postDataJSON()).toEqual({
      level: hina.current_approval_level,
      note: "Exams week; please move it.",
    });
    await expect(page.getByText("Leave request rejected.")).toBeVisible();
    await expect(hrApprovalsPage.row("Hina Aslam")).toHaveCount(0);
    await expect(hrApprovalsPage.row("Bilal Ahmed")).toBeVisible();
    expect(store.request(hina.id)?.status).toBe("rejected");
  });

  test("a bulk approval reports the request it could not approve", async ({
    page,
    mockApi,
    hrApprovalsPage,
    signedIn: _signedIn,
  }) => {
    const { hina, bilal } = queueFor(manager);
    const store = stubApprovals(mockApi, { user: manager, requests: [hina, bilal] });
    await hrApprovalsPage.goto();

    await hrApprovalsPage.select("Hina Aslam").check();
    await hrApprovalsPage.select("Bilal Ahmed").check();
    // Reassigned by HR after the queue loaded: the server refuses that one item alone.
    const bilalStep = bilal.approvals[0];
    if (bilalStep) bilalStep.assignee_user_id = hr.id;

    await hrApprovalsPage.approveSelected.click();
    const dialog = hrApprovalsPage.dialog("Approve 2 requests");
    const request = page.waitForRequest((r) => isApiCall(r, "POST", BULK_PATH));
    await hrApprovalsPage.submit(dialog, "Approve all").click();

    const sent = await request;
    // Each item names the step its row showed; no comment typed, so none is sent.
    expect(sent.postDataJSON()).toEqual({
      items: expect.arrayContaining([
        { id: hina.id, level: hina.current_approval_level },
        { id: bilal.id, level: bilal.current_approval_level },
      ]) as unknown[],
    });
    await expect(dialog.getByText("1 of 2 approved. The rest were not changed.")).toBeVisible();
    const results = dialog.getByRole("region", { name: "Results" });
    await expect(results.getByRole("listitem").filter({ hasText: "Hina Aslam" })).toContainText(
      "Approved",
    );
    const refused = results.getByRole("listitem").filter({ hasText: "Bilal Ahmed" });
    await expect(refused).toContainText("Refused");
    await expect(refused).toContainText(STAFF_LEAVE_MESSAGES.assignedElsewhere);
    expect(store.request(hina.id)?.status).toBe("approved");
    expect(store.request(bilal.id)?.status).toBe("pending");
  });
});

test.describe("as HR", () => {
  test.use({ authUser: hr });

  test("reassigns a stuck step only with a reason", async ({
    page,
    mockApi,
    hrApprovalsPage,
    signedIn: _signedIn,
  }) => {
    const absent = { id: uuid(), full_name: "Farah Javed" };
    const { hina } = queueFor(absent);
    const omar = {
      id: uuid(),
      user_id: uuid(),
      first_name: "Omar",
      last_name: "Raza",
      employee_number: "EMP-0007",
    };
    stubApprovals(mockApi, { user: hr, requests: [hina], accounts: [omar] });
    await hrApprovalsPage.goto();

    await hrApprovalsPage.showQueue("All pending");
    await expect(hrApprovalsPage.row("Hina Aslam")).toContainText("Farah Javed");
    await hrApprovalsPage.override("Hina Aslam", "Reassign step");
    const dialog = hrApprovalsPage.dialog("Reassign step");
    await dialog.getByRole("button", { name: "Choose a person" }).click();
    await page.getByRole("button", { name: /Omar Raza/ }).click();
    await hrApprovalsPage.submit(dialog, "Reassign").click();

    await expect(dialog.getByText("Say why the step is reassigned.")).toBeVisible();
    expect(mockApi.calls.some((call) => REASSIGN_PATH.test(call.path))).toBe(false);

    await dialog.getByRole("textbox", { name: "Reason" }).fill("Farah is on long leave.");
    const request = page.waitForRequest((r) => isApiCall(r, "POST", REASSIGN_PATH));
    await hrApprovalsPage.submit(dialog, "Reassign").click();

    const sent = await request;
    expect(sent.postDataJSON()).toEqual({
      level: hina.current_approval_level,
      assignee_user_id: omar.user_id,
      reason: "Farah is on long leave.",
    });
    await expect(page.getByText("Step reassigned to Omar Raza.")).toBeVisible();
    await expect(hrApprovalsPage.row("Hina Aslam")).toContainText("Omar Raza");
  });

  test("takes approved leave back only with a reason", async ({
    page,
    mockApi,
    hrApprovalsPage,
    signedIn: _signedIn,
  }) => {
    const hina = buildStaffLeaveRequest({ staff_name: "Hina Aslam", status: "approved" });
    const bilal = buildStaffLeaveRequest({ staff_name: "Bilal Ahmed", status: "approved" });
    const store = stubApprovals(mockApi, { user: hr, requests: [hina, bilal] });
    await hrApprovalsPage.goto();

    await hrApprovalsPage.showQueue("Approved");
    await hrApprovalsPage.override("Hina Aslam", "Take back leave");
    const dialog = hrApprovalsPage.dialog("Take back leave");
    await hrApprovalsPage.submit(dialog, "Take back leave").click();

    await expect(dialog.getByText("Say why the leave is taken back.")).toBeVisible();
    expect(mockApi.calls.some((call) => REVOKE_PATH.test(call.path))).toBe(false);

    await dialog.getByRole("textbox", { name: "Reason" }).fill("Hina came to work that day.");
    const request = page.waitForRequest((r) => isApiCall(r, "POST", REVOKE_PATH));
    await hrApprovalsPage.submit(dialog, "Take back leave").click();

    expect((await request).postDataJSON()).toEqual({ reason: "Hina came to work that day." });
    await expect(page.getByText("Leave taken back for Hina Aslam.")).toBeVisible();
    await expect(hrApprovalsPage.row("Hina Aslam")).toHaveCount(0);
    await expect(hrApprovalsPage.row("Bilal Ahmed")).toBeVisible();
    expect(store.request(hina.id)?.status).toBe("cancelled");
  });
});

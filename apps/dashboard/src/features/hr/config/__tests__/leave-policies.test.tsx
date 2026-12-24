import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { Services } from "@/services";

import { LeavePoliciesSection } from "@/features/hr/config/leave-policies/leave-policies-section";
import {
  asUser,
  choose,
  createPolicy,
  fetchPolicyPage,
  mocked,
  numberedPage,
  policy,
  renderScreen,
  ROLE_ID,
  rowOf,
  stubConfig,
} from "./config-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ configServicesMock: () => unknown }>("./config-services-mock")
    .configServicesMock(),
);

async function renderPolicies() {
  const rendered = await renderScreen(<LeavePoliciesSection />);
  await screen.findByText("Teachers' annual leave");
  return rendered;
}

async function openAdd(user: Awaited<ReturnType<typeof renderPolicies>>["user"]) {
  await user.click(screen.getByRole("button", { name: "Add policy" }));
  const dialog = await screen.findByRole("dialog", { name: "Add leave policy" });
  await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Support staff leave");
  await choose(user, within(dialog).getByRole("combobox", { name: "Leave type" }), "Annual leave");
  await user.type(within(dialog).getByRole("textbox", { name: "Days per year" }), "10");
  return dialog;
}

describe("Leave policies", () => {
  beforeEach(() => {
    stubConfig("/hr/leave-policies");
    asUser(["hr.leave-policy.view", "hr.leave-policy.create", "hr.leave-policy.update"]);
    mocked(Services.dashboard.fetchCampuses).mockResolvedValue([
      { id: "campus-1", name: "Main campus" },
      { id: "campus-2", name: "City campus" },
    ]);
    fetchPolicyPage.mockResolvedValue(
      numberedPage([
        policy(),
        policy({
          id: "policy-2",
          name: "Admin leave",
          approval_chain: [{ kind: "reports_to" }, { kind: "any" }],
        }),
      ]),
    );
  });

  it("reads the page in the URL as a page number", async () => {
    stubConfig("/hr/leave-policies?page=2");
    fetchPolicyPage.mockResolvedValue(numberedPage([policy()], { page: 2, totalPages: 2 }));
    await renderPolicies();

    expect(fetchPolicyPage).toHaveBeenCalledWith(expect.objectContaining({ page: 2 }));
  });

  it("lists each policy's quota and chain", async () => {
    await renderPolicies();

    expect(rowOf("Teachers' annual leave").getByText("12.0 days, yearly")).toBeInTheDocument();
    expect(rowOf("Teachers' annual leave").getByText("School default")).toBeInTheDocument();
    expect(rowOf("Admin leave").getByText("2 steps")).toBeInTheDocument();
  });

  it("adds a policy for chosen campuses with its own role step, sent by role id", async () => {
    createPolicy.mockResolvedValue(policy({ id: "policy-3" }));
    const { user } = await renderPolicies();
    const dialog = await openAdd(user);

    await user.click(within(dialog).getByRole("checkbox", { name: "Main campus" }));
    await user.click(
      within(dialog).getByRole("switch", { name: "Use the school's approval chain" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Add step" }));
    await choose(user, within(dialog).getByRole("combobox", { name: "Step 1 role" }), "Principal");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createPolicy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Support staff leave",
          leave_type_id: "type-1",
          annual_quota_days: "10",
          applicability: { campus_ids: ["campus-1"] },
          approval_chain: [{ kind: "role", role_id: ROLE_ID }],
        }),
      );
    });
    expect(toast.success).toHaveBeenCalledWith("Leave policy saved.");
  });

  it("sends the school default chain as null and no applicability as everyone", async () => {
    createPolicy.mockResolvedValue(policy({ id: "policy-3" }));
    const { user } = await renderPolicies();
    const dialog = await openAdd(user);

    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createPolicy).toHaveBeenCalledWith(
        expect.objectContaining({ applicability: null, approval_chain: null }),
      );
    });
  });

  it("won't save its own chain until the role step has a role", async () => {
    const { user } = await renderPolicies();
    const dialog = await openAdd(user);

    await user.click(
      within(dialog).getByRole("switch", { name: "Use the school's approval chain" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Add step" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      await within(dialog).findByText(
        "Give the chain 1 to 5 steps, with a role on every role step. Their manager can only be the first step.",
      ),
    ).toBeInTheDocument();
    expect(createPolicy).not.toHaveBeenCalled();
  });
});

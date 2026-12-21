import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { leaveType } from "@/services/modules/leave-requests/__tests__/leave-requests-fixtures";

import { LeaveTypesSection } from "@/features/hr/config/leave-types/leave-types-section";
import {
  annualType,
  asUser,
  choose,
  createType,
  cursorPage,
  fetchTypePage,
  renderScreen,
  rowOf,
  stubConfig,
  updateType,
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

const MATERNITY = leaveType({
  id: "type-2",
  name: "Maternity leave",
  code: "MAT",
  applies_to: "staff",
  max_consecutive_days: 90,
});

async function renderTypes() {
  const rendered = await renderScreen(<LeaveTypesSection />);
  await screen.findByText("Annual leave");
  return rendered;
}

describe("Leave types", () => {
  beforeEach(() => {
    stubConfig("/hr/leave-types");
    asUser(["hr.leave-type.view", "hr.leave-type.create", "hr.leave-type.update"]);
    fetchTypePage.mockResolvedValue(cursorPage([annualType(), MATERNITY]));
  });

  it("adds a type, sending a blank longest run as no limit", async () => {
    createType.mockResolvedValue(leaveType({ id: "type-3", name: "Hajj leave" }));
    const { user } = await renderTypes();

    await user.click(screen.getByRole("button", { name: "Add leave type" }));
    const dialog = await screen.findByRole("dialog", { name: "Add leave type" });
    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Hajj leave");
    await user.type(within(dialog).getByRole("textbox", { name: "Code" }), "HAJJ");
    await choose(user, within(dialog).getByRole("combobox", { name: "Applies to" }), "Staff");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createType).toHaveBeenCalledWith({
        name: "Hajj leave",
        code: "HAJJ",
        applies_to: "staff",
        is_paid: true,
        requires_attachment: false,
        max_consecutive_days: null,
        is_active: true,
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Leave type saved.");
  });

  it("edits a type from its row, keeping its longest run", async () => {
    updateType.mockResolvedValue(MATERNITY);
    const { user } = await renderTypes();

    await user.click(
      rowOf("Maternity leave").getByRole("button", { name: "Edit Maternity leave" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Edit leave type" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await user.clear(name);
    await user.type(name, "Maternity");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateType).toHaveBeenCalledWith(
        "type-2",
        expect.objectContaining({ name: "Maternity", max_consecutive_days: 90 }),
      );
    });
  });

  it("hides Add and Edit from a viewer who can only read", async () => {
    asUser(["hr.leave-type.view"]);
    await renderTypes();

    expect(screen.queryByRole("button", { name: "Add leave type" })).not.toBeInTheDocument();
    expect(
      rowOf("Maternity leave").queryByRole("button", { name: "Edit Maternity leave" }),
    ).not.toBeInTheDocument();
  });
});

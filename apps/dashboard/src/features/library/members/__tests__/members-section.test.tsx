import { screen, waitFor, within } from "@testing-library/react";

import {
  asUser,
  fill,
  LIBRARIAN_KEYS,
  save,
  stubCirculationReads,
} from "@/features/library/__tests__/library-test-support";
import { renderSection } from "@/features/library/__tests__/library-section-render";
import { Services } from "@/services";
import {
  conflictError,
  fieldError,
  MEMBER_ID,
  memberRecord,
  serverError,
  STUDENT_ID,
} from "@/services/modules/library/__tests__/library-fixtures";
import { studentRecord } from "@/test-fixtures/communication";
import {
  cursorPage,
  lastArg,
  mocked,
  numberedPage,
  pick,
  urlParam,
} from "@/test-fixtures/list-screen";
import { USER_LOADED } from "@/test-fixtures/user-loaded";
import { setUrl } from "@/test-utils";

import { MembersSection } from "../members-section";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => {
  const mocks = jest.requireActual<{ libraryServicesMock: () => unknown }>(
    "@/features/library/__tests__/library-services-mock",
  );
  return mocks.libraryServicesMock();
});

const members = Services.libraryMembers;
const EDIT = "Edit limits for Ayesha Khan";
const SUSPEND = "Suspend Ayesha Khan";
const REINSTATE = "Reinstate Ayesha Khan";
const LEFT = "This student has left the school.";

describe("library members", () => {
  beforeEach(() => {
    setUrl("/library/members");
    asUser(...LIBRARIAN_KEYS);
    stubCirculationReads();
  });

  it("keeps the type and status filters in the URL", async () => {
    const user = renderSection(<MembersSection />);
    await screen.findByText("Ayesha Khan");

    await pick(user, "Member type", "Staff");
    await pick(user, "Member status", "Suspended");

    expect([urlParam("type"), urlParam("status")]).toEqual(["staff", "suspended"]);
    await waitFor(() => {
      expect(lastArg(mocked(members.fetchMemberPage))).toMatchObject({
        memberType: "staff",
        status: "suspended",
      });
    });
  });

  it("adds a staff member, leaving the limits to the school's settings", async () => {
    mocked(Services.staff.searchStaffAccounts).mockResolvedValue([
      { userId: "staff-user-1", name: "Bilal Ahmed", employeeNumber: "EMP-1" },
    ]);
    mocked(members.createMember).mockResolvedValue(memberRecord());
    const user = renderSection(<MembersSection />);
    await user.click(await screen.findByRole("button", { name: "Add member" }));
    const dialog = await screen.findByRole("dialog", { name: "Add member" });

    await user.click(within(dialog).getByRole("combobox", { name: "Member type" }));
    await user.click(await screen.findByRole("option", { name: "Staff" }));
    await user.click(within(dialog).getByRole("button", { name: /Choose/ }));
    await user.click(await screen.findByText("Bilal Ahmed"));
    await save(user, dialog);

    await waitFor(() => {
      expect(members.createMember).toHaveBeenCalledWith({
        member_type: "staff",
        user_id: "staff-user-1",
      });
    });
  });

  it("adds a student member with the limit typed for them", async () => {
    mocked(Services.students.fetchStudentsPage).mockResolvedValue(
      cursorPage([studentRecord({ id: STUDENT_ID })]),
    );
    mocked(members.createMember).mockResolvedValue(memberRecord());
    const user = renderSection(<MembersSection />);
    await user.click(await screen.findByRole("button", { name: "Add member" }));
    const dialog = await screen.findByRole("dialog", { name: "Add member" });

    await user.click(within(dialog).getByRole("button", { name: "Choose a student" }));
    await user.click(await screen.findByRole("button", { name: /ADM-1042/ }));
    await fill(user, dialog, "Books allowed at once", "5");
    await save(user, dialog);

    await waitFor(() => {
      expect(members.createMember).toHaveBeenCalledWith({
        member_type: "student",
        student_id: STUDENT_ID,
        max_books: 5,
      });
    });
  });

  it("asks who the member is before sending anything", async () => {
    const user = renderSection(<MembersSection />);
    await user.click(await screen.findByRole("button", { name: "Add member" }));
    const dialog = await screen.findByRole("dialog", { name: "Add member" });

    await save(user, dialog);

    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(within(dialog).getByRole("group", { name: "Student" })).toHaveAccessibleDescription(
      "This field is required.",
    );
    expect(members.createMember).not.toHaveBeenCalled();
  });

  it("sends only the limit that changed", async () => {
    const user = renderSection(<MembersSection />);
    await user.click(await screen.findByRole("button", { name: EDIT }));
    const dialog = await screen.findByRole("dialog", { name: "Limits for Ayesha Khan" });

    await fill(user, dialog, "Books allowed at once", "5");
    await save(user, dialog);

    await waitFor(() => {
      expect(members.updateMember).toHaveBeenCalledWith(MEMBER_ID, { max_books: 5 });
    });
  });

  it("a failed save keeps the typed limit", async () => {
    mocked(members.updateMember).mockRejectedValue(serverError());
    const user = renderSection(<MembersSection />);
    await user.click(await screen.findByRole("button", { name: EDIT }));
    const dialog = await screen.findByRole("dialog");

    await fill(user, dialog, "Books allowed at once", "5");
    await save(user, dialog);

    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Books allowed at once")).toHaveValue("5");
  });

  it("suspends an active member after confirming", async () => {
    mocked(members.updateMember).mockResolvedValue(memberRecord({ status: "suspended" }));
    const user = renderSection(<MembersSection />);
    await user.click(await screen.findByRole("button", { name: SUSPEND }));
    expect(members.updateMember).not.toHaveBeenCalled();

    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Suspend" }),
    );

    await waitFor(() => {
      expect(members.updateMember).toHaveBeenCalledWith(MEMBER_ID, { status: "suspended" });
    });
  });

  it.each([
    ["409", conflictError(LEFT)],
    ["422", fieldError("status", LEFT)],
  ])("reinstates a suspended member, showing a %s refusal's own reason", async (_code, refusal) => {
    mocked(members.fetchMemberPage).mockResolvedValue(
      numberedPage([memberRecord({ status: "suspended" })]),
    );
    mocked(members.updateMember).mockRejectedValue(refusal);
    const user = renderSection(<MembersSection />);
    await user.click(await screen.findByRole("button", { name: REINSTATE }));
    const dialog = await screen.findByRole("alertdialog");

    await user.click(within(dialog).getByRole("button", { name: "Reinstate" }));

    expect(await within(dialog).findByText(LEFT)).toBeInTheDocument();
    expect(members.updateMember).toHaveBeenCalledWith(MEMBER_ID, { status: "active" });
  });

  it("links each member to their own loans and fines", async () => {
    renderSection(<MembersSection />);

    expect(await screen.findByRole("link", { name: "Loans of Ayesha Khan" })).toHaveAttribute(
      "href",
      `/library/loans?member=${MEMBER_ID}`,
    );
    expect(screen.getByRole("link", { name: "Fines of Ayesha Khan" })).toHaveAttribute(
      "href",
      `/library/fines?member=${MEMBER_ID}`,
    );
  });

  it.each([
    ["library.issue.view", "Loans of Ayesha Khan", "Fines of Ayesha Khan"],
    ["library.fine.view", "Fines of Ayesha Khan", "Loans of Ayesha Khan"],
  ] as const)("without %s hides only its link", async (missing, hidden, shown) => {
    asUser(...LIBRARIAN_KEYS.filter((key) => key !== missing));
    renderSection(<MembersSection />);

    await screen.findByText(USER_LOADED);
    expect(await screen.findByRole("link", { name: shown })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: hidden })).not.toBeInTheDocument();
  });

  it("without the create and update keys offers neither", async () => {
    asUser("library.member.view", "library.issue.view");
    renderSection(<MembersSection />);

    // The loans link shows once the viewer has loaded.
    expect(await screen.findByRole("link", { name: "Loans of Ayesha Khan" })).toBeInTheDocument();
    for (const name of ["Add member", EDIT, SUSPEND]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });
});

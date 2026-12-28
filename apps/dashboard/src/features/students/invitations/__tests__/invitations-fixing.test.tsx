import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor } from "@testing-library/react";

import { Services, type GuardianRecord } from "@/services";
import { mocked, rowOf } from "@/test-fixtures/list-screen";
import { renderWithClient, setUrl } from "@/test-utils";

import { InvitationsLink } from "../invitations-link";
import {
  invitationRow,
  NO_EMAIL,
  renderInvitations,
  SCHOOL_ADMIN,
  stubInvitations,
} from "./invitations-test-support";

jest.mock("next/navigation", () =>
  jest
    .requireActual<{ createNavigationMock: () => unknown }>("@/test-utils")
    .createNavigationMock(),
);
jest.mock("@/services", () =>
  jest
    .requireActual<{ invitationsServicesMock: () => unknown }>("./invitations-services-mock")
    .invitationsServicesMock(),
);
jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

const PRINCIPAL: PermissionKey[] = ["students.portal-account.invite"];
const NOT_ELIGIBLE = invitationRow({
  id: "g4",
  first_name: "Hina",
  state: "problem",
  problem: "not_eligible",
  children: [
    {
      id: "s4",
      name: "Zara Raza",
      class_name: null,
      section_name: null,
      has_portal_access: false,
    },
  ],
});
const SANA = {
  id: "g3",
  first_name: "Sana",
  last_name: "Raza",
  phone: "0300-0000001",
  alt_phone: "0300-1111111",
  email: null,
} as GuardianRecord;

const openProblems = () => {
  setUrl("/students/invitations?state=problem");
};

describe("fixing what stops an invitation", () => {
  it("fixing an email keeps the alternate phone, which the list does not show", async () => {
    stubInvitations([NO_EMAIL]);
    openProblems();
    mocked(Services.guardians.fetchGuardianById).mockResolvedValue(SANA);
    mocked(Services.guardians.updateGuardian).mockResolvedValue(SANA);
    const { user } = renderInvitations();
    await user.click(await screen.findByRole("button", { name: "Edit Sana Raza" }));
    await user.type(await screen.findByLabelText("Email"), "sana@example.test");
    await user.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() => {
      expect(Services.guardians.updateGuardian).toHaveBeenCalledWith(
        "g3",
        expect.objectContaining({ email: "sana@example.test", altPhone: "0300-1111111" }),
      );
    });
    expect(mocked(Services.guardians.fetchGuardianById).mock.lastCall?.[0]).toBe("g3");
  });

  it("a principal is told who can fix a row, and gets no edit button", async () => {
    stubInvitations([NO_EMAIL], PRINCIPAL);
    openProblems();
    renderInvitations();

    expect(await screen.findByText("Sana Raza")).toBeInTheDocument();
    const row = rowOf("Sana Raza");
    expect(await row.findByText("Ask a school admin to fix this.")).toBeInTheDocument();
    expect(row.queryByRole("button")).not.toBeInTheDocument();
  });

  it("a parent whose child has no access opens the child", async () => {
    stubInvitations([NOT_ELIGIBLE]);
    openProblems();
    renderInvitations();

    expect(await screen.findByRole("link", { name: "Open Zara Raza" })).toHaveAttribute(
      "href",
      "/students?search=Zara%20Raza",
    );
    expect(rowOf("Hina Raza").getByText(/portal access off/)).toBeInTheDocument();
  });
});

describe("InvitationsLink", () => {
  it("leads to the invitations for those who may invite", async () => {
    stubInvitations([], SCHOOL_ADMIN);
    renderWithClient(<InvitationsLink label="open" />);

    expect(await screen.findByRole("link", { name: "Parent invitations" })).toHaveAttribute(
      "href",
      "/students/invitations",
    );
  });

  it("the link is hidden without the key", async () => {
    stubInvitations([], ["students.guardian.update"]);
    renderWithClient(
      <>
        <InvitationsLink label="open" />
        <p>End</p>
      </>,
    );
    await waitFor(() => {
      expect(Services.auth.fetchCurrentUser).toHaveBeenCalled();
    });
    await mocked(Services.auth.fetchCurrentUser).mock.results[0]?.value;

    expect(screen.getByText("End")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

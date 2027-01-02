import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor } from "@testing-library/react";

import { Services, type GuardianRecord, type StudentRecord } from "@/services";
import { mocked, rowOf } from "@/test-fixtures/list-screen";
import { renderWithClient, setUrl } from "@/test-utils";

import { InvitationsLink } from "../invitations-link";
import {
  invitationRow,
  NO_EMAIL,
  renderInvitations,
  SCHOOL_ADMIN,
  stubInvitations,
  tick,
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

const PRINCIPAL: PermissionKey[] = ["students.portal-account.invite", "students.guardian.view"];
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
    await waitFor(() => {
      expect(Services.auth.fetchCurrentUser).toHaveBeenCalled();
    });
    await mocked(Services.auth.fetchCurrentUser).mock.results[0]?.value;

    expect(await screen.findByText("Sana Raza")).toBeInTheDocument();
    const row = rowOf("Sana Raza");
    expect(await row.findByText("Ask a school admin to fix this.")).toBeInTheDocument();
    expect(row.queryByRole("button")).not.toBeInTheDocument();
  });

  it("a parent whose child has no access opens the child, whatever the child's status", async () => {
    stubInvitations([NOT_ELIGIBLE]);
    openProblems();
    mocked(Services.students.fetchStudentById).mockResolvedValue({
      id: "s4",
      admission_number: "2026-0004",
      first_name: "Zara",
      last_name: "Raza",
      status: "withdrawn",
      gender: "female",
      admission_date: "2026-04-01",
      updated_at: "2026-12-01T00:00:00Z",
      portal_status: "none",
    } as StudentRecord);
    const { user } = renderInvitations();
    const button = await screen.findByRole("button", { name: "Open Zara Raza" });
    expect(rowOf("Hina Raza").getByText(/portal access off/)).toBeInTheDocument();
    await user.click(button);

    expect(await screen.findByRole("dialog", { name: /Zara Raza/ })).toBeInTheDocument();
    expect(mocked(Services.students.fetchStudentById).mock.calls[0]?.[0]).toBe("s4");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(button).toHaveFocus();
    });
  });

  it("an edited guardian leaves the selection, even when what was reviewed is the same", async () => {
    stubInvitations();
    const ayesha = { ...SANA, id: "g1", first_name: "Ayesha", email: "ayesha@example.test" };
    mocked(Services.guardians.fetchGuardianById).mockResolvedValue(ayesha);
    mocked(Services.guardians.updateGuardian).mockResolvedValue(ayesha);
    const { user } = renderInvitations();
    await user.click(await tick("Ayesha Raza"));
    await user.click(await tick("Omar Raza"));
    await user.click(await screen.findByRole("button", { name: "Edit Ayesha Raza" }));
    await user.click(await screen.findByRole("button", { name: /save/i }));

    expect(await screen.findByText("1 selected")).toBeInTheDocument();
    expect(await tick("Ayesha Raza")).not.toBeChecked();
    expect(await tick("Omar Raza")).toBeChecked();
  });

  it("cancelling an edit gives the focus back to its row", async () => {
    stubInvitations([NO_EMAIL]);
    openProblems();
    mocked(Services.guardians.fetchGuardianById).mockResolvedValue(SANA);
    const { user } = renderInvitations();
    const button = await screen.findByRole("button", { name: "Edit Sana Raza" });
    await user.click(button);
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(button).toHaveFocus();
    });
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

  it.each<{ held: PermissionKey }>([
    { held: "students.portal-account.invite" },
    { held: "students.guardian.view" },
  ])("the link is hidden for $held alone", async ({ held }) => {
    stubInvitations([], [held]);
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

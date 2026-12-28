import { screen, waitFor, within } from "@testing-library/react";

import { Services } from "@/services";
import { heldReply, mocked, numberedPage } from "@/test-fixtures/list-screen";
import { refetchAll } from "@/test-utils";

import {
  api,
  AYESHA,
  invitationRow,
  NO_EMAIL,
  OMAR,
  renderInvitations,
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

const send = mocked(api.sendInvitations);

describe("choosing the parents to invite", () => {
  beforeEach(() => {
    stubInvitations();
  });

  it("opens on the parents who are ready, with a count on each status", async () => {
    renderInvitations();

    expect(await screen.findByRole("tab", { name: "Ready to invite (2)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Needs a fix (1)" })).toBeInTheDocument();
    expect(mocked(api.fetchInvitationPage).mock.lastCall?.[0]).toMatchObject({ state: "ready" });
  });

  it("only sendable rows can be selected", async () => {
    mocked(api.fetchInvitationPage).mockResolvedValue(numberedPage([AYESHA, NO_EMAIL]));
    renderInvitations();

    expect(await tick("Ayesha Raza")).toBeEnabled();
    expect(screen.getByText("Sana Raza")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Select Sana Raza" })).not.toBeInTheDocument();
  });

  it("select all sends every matching parent with the version that was read", async () => {
    mocked(api.fetchInvitationPage).mockResolvedValue({
      ...numberedPage([AYESHA, OMAR]),
      pagination: { page: 1, page_size: 25, total_count: 3, total_pages: 1 },
    });
    mocked(api.fetchInvitationSelection).mockResolvedValue({
      total: 3,
      items: [
        { id: "g1", version: "v1", has_other_children: false },
        { id: "g2", version: "v2", has_other_children: false },
        { id: "g9", version: "v9", has_other_children: true },
      ],
    });
    const { user } = renderInvitations();
    await tick("Ayesha Raza");
    await user.click(screen.getByRole("checkbox", { name: "Select every parent on this page" }));
    await user.click(screen.getByRole("button", { name: "Select all 3" }));
    await user.click(await screen.findByRole("button", { name: "Invite 3 parents" }));

    const dialog = screen.getByRole("alertdialog");
    expect(
      within(dialog).getByText("1 of them will also see a child whose record you can't open."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Send 3 invitations" }));

    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(1);
    });
    expect(send.mock.lastCall?.[0].map(({ id, version }) => [id, version])).toEqual([
      ["g1", "v1"],
      ["g2", "v2"],
      ["g9", "v9"],
    ]);
    expect(mocked(api.fetchInvitationSelection).mock.lastCall?.[0]).toMatchObject({
      state: "ready",
    });
  });

  it("a parent changed since they were ticked leaves the selection", async () => {
    const { user, queryClient } = renderInvitations();
    await user.click(await tick("Ayesha Raza"));
    await user.click(await tick("Omar Raza"));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    mocked(api.fetchInvitationPage).mockResolvedValue(
      numberedPage([invitationRow({ version: "v1-changed" }), OMAR]),
    );
    await refetchAll(queryClient);

    expect(await screen.findByText("1 selected")).toBeInTheDocument();
    expect(await tick("Ayesha Raza")).not.toBeChecked();
    expect(await tick("Omar Raza")).toBeChecked();
  });

  it("changing the status clears the selection", async () => {
    const { user } = renderInvitations();
    await user.click(await tick("Ayesha Raza"));
    expect(screen.getByText("1 selected")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "To send again (0)" }));
    await waitFor(() => {
      expect(screen.queryByText("1 selected")).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole("tab", { name: "Ready to invite (2)" }));

    expect(await tick("Ayesha Raza")).not.toBeChecked();
  });

  it("keeps the ticks of another page", async () => {
    mocked(api.fetchInvitationPage).mockImplementation(({ page }) =>
      Promise.resolve(
        numberedPage([page === 2 ? OMAR : AYESHA], { page: page ?? 1, totalPages: 2 }),
      ),
    );
    const { user } = renderInvitations();
    await user.click(await tick("Ayesha Raza"));
    await user.click(screen.getByRole("button", { name: /next page/i }));
    await user.click(await tick("Omar Raza"));

    expect(screen.getByRole("button", { name: "Invite 2 parents" })).toBeEnabled();
  });

  it("the same batch cannot be sent twice", async () => {
    const reply = heldReply({ jobId: "job-1" });
    send.mockReturnValueOnce(reply.pending);
    const { user } = renderInvitations();
    await user.click(await tick("Ayesha Raza"));
    await user.click(screen.getByRole("button", { name: "Invite 1 parent" }));
    const button = screen.getByRole("button", { name: "Send 1 invitation" });
    await user.dblClick(button);

    expect(send).toHaveBeenCalledTimes(1);
    reply.finish();
    expect(await screen.findByText("Sending invitations: 40% done")).toBeInTheDocument();
  });

  it("sending again after a lost answer uses the same key", async () => {
    send.mockRejectedValueOnce(new Error("offline"));
    const { user } = renderInvitations();
    await user.click(await tick("Ayesha Raza"));
    await user.click(screen.getByRole("button", { name: "Invite 1 parent" }));
    await user.click(screen.getByRole("button", { name: "Send 1 invitation" }));
    expect(await screen.findByText("Couldn't send the invitations.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send 1 invitation" }));

    await waitFor(() => {
      expect(send).toHaveBeenCalledTimes(2);
    });
    const [first, second] = send.mock.calls.map(([, key]) => key);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(Services.jobs.fetchJob).toHaveBeenCalledWith("job-1");
  });
});

import { screen, waitFor, within } from "@testing-library/react";

import { ApiError } from "@/services";
import { cursorPage, lastArg } from "@/test-fixtures/list-screen";

import {
  asUser,
  draft,
  listNotices,
  MINE_PENDING_ID,
  openNotice,
  PENDING_ID,
  pending,
  portalShaped,
  PUBLISHED_ID,
  publishNotice,
  DRAFT_ID,
  renderNotices,
  returnNoticeToDraft,
  rowOf,
  stubNotices,
} from "./notices-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

jest.mock("@/services", () =>
  jest
    .requireActual<{ noticesServicesMock: () => unknown }>("./notices-services-mock")
    .noticesServicesMock(),
);

// `notices/services/publish.py`'s refusal of the submitter as approver.
const SUBMITTER_REFUSED =
  "The person who submitted a notice for approval cannot approve it (auth-and-rbac §2.4).";

const sheet = () => screen.getByRole("dialog");

describe("NoticeDirectoryTable", () => {
  beforeEach(stubNotices);

  it("lists notices with their number, type, status and acknowledgment", async () => {
    await renderNotices();

    await screen.findByText("Fee schedule");
    expect(rowOf("Fee schedule").getByText("NTC-2026-0007")).toBeInTheDocument();
    expect(rowOf("Fee schedule").getByText("Published")).toBeInTheDocument();
    expect(rowOf("Winter uniform").getByText("Waiting for approval")).toBeInTheDocument();
    expect(rowOf("Exam timetable").getByText("Circular")).toBeInTheDocument();
    expect(rowOf("Exam timetable").getByText("Required")).toBeInTheDocument();
  });

  it("never renders a portal-shaped row", async () => {
    listNotices.mockResolvedValue(cursorPage([draft, portalShaped]));
    await renderNotices();

    await screen.findByText("Exam timetable");
    expect(screen.queryByText("Portal row")).not.toBeInTheDocument();
  });

  it("an approver lands on the notices waiting for approval", async () => {
    asUser("communication.notice.publish");
    await renderNotices();

    await waitFor(() => {
      expect(lastArg(listNotices)).toEqual(expect.objectContaining({ status: "pending_approval" }));
    });
    expect(screen.getByRole("combobox", { name: "Status" })).toHaveTextContent(
      "Waiting for approval",
    );
  });

  it("an author lands on every notice", async () => {
    asUser("communication.notice.create", "communication.notice.update");
    await renderNotices();

    await screen.findByText("Exam timetable");
    expect(lastArg(listNotices)).toEqual(expect.objectContaining({ status: undefined }));
  });

  it("offers Submit and Edit on a draft to notice.update holders only", async () => {
    asUser("communication.notice.update");
    await openNotice(DRAFT_ID);

    expect(
      await within(sheet()).findByRole("button", { name: "Submit for approval" }),
    ).toBeVisible();
    expect(within(sheet()).getByRole("button", { name: "Edit" })).toBeVisible();
    expect(within(sheet()).getByRole("button", { name: "Download PDF" })).toBeVisible();
  });

  it("offers nothing but the PDF on a draft to a reader", async () => {
    await openNotice(DRAFT_ID);

    expect(await within(sheet()).findByRole("button", { name: "Download PDF" })).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: "Submit for approval" })).toBeNull();
    expect(within(sheet()).queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("does not offer Edit on a pending or published notice", async () => {
    asUser("communication.notice.update", "communication.notice.publish");
    await openNotice(PUBLISHED_ID);

    expect(await within(sheet()).findByRole("button", { name: "Download PDF" })).toBeVisible();
    expect(within(sheet()).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(sheet()).queryByRole("button", { name: "Approve and publish" })).toBeNull();
  });

  it("offers Approve and publish and Return to draft on a pending notice to notice.publish holders", async () => {
    asUser("communication.notice.publish");
    await openNotice(PENDING_ID);

    expect(
      await within(sheet()).findByRole("button", { name: "Approve and publish" }),
    ).toBeEnabled();
    expect(within(sheet()).getByRole("button", { name: "Return to draft" })).toBeEnabled();
    expect(within(sheet()).queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("disables Approve for the submitter, with the reason", async () => {
    asUser("communication.notice.update", "communication.notice.publish");
    await openNotice(MINE_PENDING_ID);

    const approve = await within(sheet()).findByRole("button", { name: "Approve and publish" });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(
      "You submitted this notice; another approver must publish it.",
    );
  });

  it("shows the server sentence when publish is refused for the submitter", async () => {
    asUser("communication.notice.publish");
    publishNotice.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: SUBMITTER_REFUSED,
        status: 422,
        url: `/notices/${PENDING_ID}:publish`,
        details: [{ field: "approved_by", issue: SUBMITTER_REFUSED }],
      }),
    );
    const { user } = await openNotice(PENDING_ID);

    await user.click(await within(sheet()).findByRole("button", { name: "Approve and publish" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Approve and publish" }));

    expect(await within(dialog).findByText(SUBMITTER_REFUSED)).toBeInTheDocument();
    expect(publishNotice).toHaveBeenCalledWith(PENDING_ID);
  });

  it("return to draft invalidates the notices, so the list and the sheet refetch", async () => {
    asUser("communication.notice.publish");
    returnNoticeToDraft.mockResolvedValue({ ...pending, status: "draft" });
    const { user, queryClient } = await openNotice(PENDING_ID);
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");

    await user.click(await within(sheet()).findByRole("button", { name: "Return to draft" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Return to draft" }));

    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["notices"] });
    });
    expect(returnNoticeToDraft).toHaveBeenCalledWith(PENDING_ID);
  });
});

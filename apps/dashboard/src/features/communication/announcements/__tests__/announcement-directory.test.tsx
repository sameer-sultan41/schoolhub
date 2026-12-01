import { screen, waitFor, within } from "@testing-library/react";

import { ApiError } from "@/services";
import { lastArg } from "@/test-fixtures/list-screen";
import { setUrl } from "@/test-utils";

import {
  asUser,
  asUserWithOnly,
  fetchClasses,
  DRAFT_ID,
  listAnnouncements,
  PUBLISHED_ID,
  publishAnnouncement,
  renderAnnouncements,
  rowOf,
  stubAnnouncements,
  urlParam,
} from "./announcements-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

jest.mock("@/services", () =>
  jest
    .requireActual<{ announcementsServicesMock: () => unknown }>("./announcements-services-mock")
    .announcementsServicesMock(),
);

// `audience.py`'s sentence for an audience that resolves to nobody.
const EMPTY_AUDIENCE =
  "This audience resolves to zero recipients. Broaden the targeting before publishing.";

describe("AnnouncementDirectoryTable", () => {
  beforeEach(stubAnnouncements);

  it("lists announcements with status badges and the audience in words", async () => {
    await renderAnnouncements();

    expect(await rowOf("Sports day").findByText("Guardians of Class 6, Class 7")).toBeVisible();
    expect(rowOf("Sports day").getByText("Draft")).toBeInTheDocument();
    expect(await rowOf("Sports day").findByText("Main campus")).toBeInTheDocument();
    expect(rowOf("Term dates").getByText("All staff")).toBeInTheDocument();
    expect(rowOf("Term dates").getByText("Published")).toBeInTheDocument();
    expect(rowOf("Term dates").getByText("All campuses")).toBeInTheDocument();
    expect(listAnnouncements).toHaveBeenCalledWith(
      expect.objectContaining({ ordering: "-created_at", status: undefined }),
    );
  });

  it("counts a class audience's classes and reads no class list without school.class.view", async () => {
    asUserWithOnly("communication.announcement.view");
    await renderAnnouncements();

    expect(await screen.findByText("Guardians of 2 classes")).toBeInTheDocument();
    expect(fetchClasses).not.toHaveBeenCalled();
  });

  it("hides Edit and Delete on a published announcement", async () => {
    asUser(
      "communication.announcement.update",
      "communication.announcement.delete",
      "communication.announcement.publish",
    );
    await renderAnnouncements();

    await screen.findByText("Sports day");
    expect(rowOf("Sports day").getByRole("button", { name: "Edit Sports day" })).toBeVisible();
    expect(rowOf("Sports day").getByRole("button", { name: "Delete Sports day" })).toBeVisible();
    expect(rowOf("Sports day").getByRole("button", { name: "Publish Sports day" })).toBeVisible();
    expect(rowOf("Term dates").queryByRole("button", { name: /Edit/ })).not.toBeInTheDocument();
    expect(rowOf("Term dates").queryByRole("button", { name: /Delete/ })).not.toBeInTheDocument();
    expect(rowOf("Term dates").queryByRole("button", { name: /Publish/ })).not.toBeInTheDocument();
  });

  it("hides Publish without communication.announcement.publish", async () => {
    asUser("communication.announcement.update");
    await renderAnnouncements();

    await screen.findByText("Sports day");
    expect(rowOf("Sports day").getByRole("button", { name: "Edit Sports day" })).toBeVisible();
    expect(
      rowOf("Sports day").queryByRole("button", { name: "Publish Sports day" }),
    ).not.toBeInTheDocument();
  });

  it("publish restates the audience, and shows the empty-audience sentence and stays open", async () => {
    asUser("communication.announcement.publish");
    publishAnnouncement.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: EMPTY_AUDIENCE,
        status: 422,
        url: `/announcements/${DRAFT_ID}:publish`,
        details: [{ field: "non_field", issue: EMPTY_AUDIENCE }],
      }),
    );
    const { user } = await renderAnnouncements();

    await user.click(await screen.findByRole("button", { name: "Publish Sports day" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      within(dialog).getByText("To: Guardians of Class 6, Class 7 · Main campus"),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Publish" }));

    expect(await within(dialog).findByText(EMPTY_AUDIENCE)).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(publishAnnouncement).toHaveBeenCalledWith(DRAFT_ID);
  });

  it("opens the detail sheet from ?id=, with the body as plain text", async () => {
    setUrl(`/communication/announcements?id=${PUBLISHED_ID}`);
    await renderAnnouncements();

    const sheet = await screen.findByRole("dialog");
    expect(await within(sheet).findByText("Friday, on the main field.")).toBeInTheDocument();
    expect(within(sheet).getByRole("heading", { name: "Term dates" })).toBeInTheDocument();
  });

  it("a row click writes ?id= and closing the sheet clears it", async () => {
    const { user } = await renderAnnouncements();

    await user.click(await screen.findByText("Sports day"));
    await waitFor(() => {
      expect(urlParam("id")).toBe(DRAFT_ID);
    });
    await user.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(urlParam("id")).toBeNull();
    });
  });

  it("filters on the Everyone audience by its own URL value", async () => {
    setUrl("/communication/announcements?audience_type=everyone&status=draft");
    await renderAnnouncements();

    await screen.findByText("Sports day");
    expect(lastArg(listAnnouncements)).toEqual(
      expect.objectContaining({ audienceType: "all", status: "draft" }),
    );
  });
});

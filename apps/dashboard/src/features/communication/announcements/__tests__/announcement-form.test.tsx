import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ApiError } from "@/services";
import { pick } from "@/test-fixtures/list-screen";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { renderWithProviders } from "@/test-utils";

import { AnnouncementFormDialog } from "../announcement-form-dialog";
import { AnnouncementToolbar } from "../announcement-toolbar";
import {
  asUser,
  CLASS_SEVEN,
  createAnnouncement,
  draft,
  SEVEN_A,
  stubAnnouncements,
  updateAnnouncement,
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

async function renderForm(record?: typeof draft) {
  const user = userEvent.setup();
  renderWithProviders(
    <>
      <UserLoaded />
      <AnnouncementFormDialog open onOpenChange={jest.fn()} record={record} />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return user;
}

describe("AnnouncementFormDialog", () => {
  beforeEach(() => {
    stubAnnouncements();
    asUser("communication.announcement.create", "communication.announcement.update");
    createAnnouncement.mockResolvedValue(draft);
    updateAnnouncement.mockResolvedValue(draft);
  });

  it("sends section_ids only for a section audience", async () => {
    const user = await renderForm();

    await user.type(screen.getByLabelText("Title"), "Science fair");
    await user.type(screen.getByLabelText("Text"), "Bring your projects.");
    await user.click(screen.getByRole("radio", { name: "Guardians of the selected classes" }));
    await user.click(await screen.findByRole("checkbox", { name: "Class 7" }));
    await user.click(screen.getByRole("radio", { name: "Guardians of the selected sections" }));
    await pick(user, "Class", CLASS_SEVEN.name);
    await user.click(await screen.findByRole("checkbox", { name: SEVEN_A.name }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createAnnouncement).toHaveBeenCalledWith({
        title: "Science fair",
        body: "Bring your projects.",
        audience_type: "section",
        audience_filter: { section_ids: [SEVEN_A.id] },
        show_on_website: false,
      });
    });
  });

  it("offers the emergency switch only to a publisher", async () => {
    await renderForm();

    expect(screen.queryByRole("switch", { name: "Emergency" })).not.toBeInTheDocument();
  });

  it("on edit, clears an emptied campus and a switch to a whole-school audience with null", async () => {
    const user = await renderForm(draft);

    await pick(user, "Campus", "All campuses");
    await user.click(screen.getByRole("radio", { name: "All staff" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateAnnouncement).toHaveBeenCalledWith(
        draft.id,
        expect.objectContaining({
          audience_type: "staff",
          audience_filter: null,
          campus_id: null,
          expires_at: null,
        }),
      );
    });
  });

  it("maps a server field error under the field", async () => {
    createAnnouncement.mockRejectedValue(
      new ApiError({
        code: "validation_error",
        message: "Invalid input.",
        status: 400,
        url: "/announcements",
        details: [{ field: "title", issue: "Ensure this field has no more than 200 characters." }],
      }),
    );
    const user = await renderForm();

    await user.type(screen.getByLabelText("Title"), "Fair");
    await user.type(screen.getByLabelText("Text"), "Bring projects.");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Ensure this field has no more than 200 characters."),
    ).toBeInTheDocument();
  });

  it("shows a 404 on a targeted class as the form message", async () => {
    createAnnouncement.mockRejectedValue(
      new ApiError({
        code: "not_found",
        message: "Not found.",
        status: 404,
        url: "/announcements",
      }),
    );
    const user = await renderForm();

    await user.type(screen.getByLabelText("Title"), "Fair");
    await user.type(screen.getByLabelText("Text"), "Bring projects.");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(/A class, section or campus you chose isn't in your school/),
    ).toBeInTheDocument();
  });
});

describe("AnnouncementToolbar", () => {
  beforeEach(stubAnnouncements);

  it("hides New announcement without communication.announcement.create", async () => {
    renderWithProviders(
      <>
        <UserLoaded />
        <AnnouncementToolbar />
      </>,
    );
    await screen.findByText(USER_LOADED);

    expect(screen.queryByRole("button", { name: "New announcement" })).not.toBeInTheDocument();
  });

  it("offers New announcement to a holder of communication.announcement.create", async () => {
    asUser("communication.announcement.create");
    renderWithProviders(
      <>
        <UserLoaded />
        <AnnouncementToolbar />
      </>,
    );

    expect(await screen.findByRole("button", { name: "New announcement" })).toBeEnabled();
  });
});

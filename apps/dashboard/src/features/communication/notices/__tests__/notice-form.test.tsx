import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";

import { NoticeFormDialog } from "../notice-form-dialog";
import { draft, stubNotices } from "./notices-test-support";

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

const createNotice = mocked(Services.notices.createNotice);
const updateNotice = mocked(Services.notices.updateNotice);

describe("NoticeFormDialog", () => {
  beforeEach(() => {
    stubNotices();
    createNotice.mockResolvedValue(draft);
    updateNotice.mockResolvedValue(draft);
  });

  it("creates a draft with its type and audience, leaving empty optionals out", async () => {
    const user = userEvent.setup();
    renderWithProviders(<NoticeFormDialog open onOpenChange={jest.fn()} />);

    await user.type(screen.getByLabelText("Title"), "Holiday");
    await user.type(screen.getByLabelText("Text"), "Closed on Monday.");
    await pick(user, "Type", "Urgent");
    await user.click(screen.getByRole("radio", { name: "All guardians" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(createNotice).toHaveBeenCalledWith({
        title: "Holiday",
        body: "Closed on Monday.",
        notice_type: "urgent",
        audience_type: "guardians",
        requires_acknowledgment: false,
        show_on_website: false,
      });
    });
  });

  it("on edit, clears the stored filter when the audience no longer needs one", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <NoticeFormDialog
        open
        onOpenChange={jest.fn()}
        record={{ ...draft, audience_type: "class", audience_filter: { class_ids: ["k1"] } }}
      />,
    );

    await user.click(screen.getByRole("radio", { name: "All staff" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(updateNotice).toHaveBeenCalledWith(
        draft.id,
        expect.objectContaining({
          audience_type: "staff",
          audience_filter: null,
          valid_until: null,
        }),
      );
    });
  });
});

import type { AuthenticatedUser, PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { ApiError, Services } from "@/services";
import {
  DUPLICATE_ENQUIRY_ID,
  ENQUIRY_ID,
  enquiryPage,
  enquiryRecord,
} from "@/services/modules/admissions/enquiries/__tests__/enquiries-fixtures";
import { buildUser, renderWithProviders, setUrl } from "@/test-utils";

import { EnquiriesTable } from "../enquiries-table";
import { EnquiriesToolbar } from "../enquiries-toolbar";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    enquiries: {
      fetchEnquiryPage: jest.fn(),
      fetchEnquiry: jest.fn(),
      createEnquiry: jest.fn(),
      updateEnquiry: jest.fn(),
      convertEnquiryToLead: jest.fn(),
      mergeEnquiry: jest.fn(),
    },
    schoolOrganization: { fetchClasses: jest.fn() },
  },
}));

const enquiries = jest.mocked(Services.enquiries);
const mockFetchCurrentUser = jest.mocked(Services.auth.fetchCurrentUser);

/** The front desk: reads enquiries, captures them and promotes them to leads. */
function userWith(...permissions: PermissionKey[]): AuthenticatedUser {
  return buildUser(["admissions.enquiry.view", ...permissions]);
}

beforeEach(() => {
  setUrl("/admissions/enquiries");
  jest.mocked(toast.success).mockReset();
  mockFetchCurrentUser
    .mockReset()
    .mockResolvedValue(
      userWith("admissions.enquiry.create", "admissions.enquiry.update", "admissions.lead.create"),
    );
  for (const mock of Object.values(enquiries)) mock.mockReset();
  enquiries.fetchEnquiryPage.mockResolvedValue(enquiryPage([enquiryRecord()]));
  enquiries.fetchEnquiry.mockResolvedValue(enquiryRecord());
  enquiries.createEnquiry.mockResolvedValue({ record: enquiryRecord(), duplicateOf: null });
  enquiries.mergeEnquiry.mockResolvedValue(enquiryRecord({ id: DUPLICATE_ENQUIRY_ID }));
  jest.mocked(Services.schoolOrganization.fetchClasses).mockResolvedValue([]);
});

function renderScreen() {
  renderWithProviders(
    <>
      <EnquiriesToolbar />
      <EnquiriesTable />
    </>,
  );
  return userEvent.setup();
}

/** Opens quick capture once the viewer's keys have loaded (the button is disabled until then). */
async function openCapture(user: ReturnType<typeof userEvent.setup>) {
  const button = await screen.findByRole("button", { name: "New enquiry" });
  await waitFor(() => {
    expect(button).toBeEnabled();
  });
  await user.click(button);
  return screen.findByRole("dialog", { name: "New enquiry" });
}

/** Opens quick capture and fills the two required fields. */
async function captureWalkIn(user: ReturnType<typeof userEvent.setup>) {
  const dialog = await openCapture(user);
  await user.type(within(dialog).getByLabelText("Parent or guardian name"), "Sara Khan");
  await user.type(within(dialog).getByLabelText("Phone"), "0300 1234567");
  return dialog;
}

describe("enquiry quick capture", () => {
  it("quick capture enquiry form submits with source walk_in by default", async () => {
    const user = renderScreen();
    const dialog = await captureWalkIn(user);

    expect(within(dialog).getByRole("combobox", { name: "Source" })).toHaveTextContent("Walk-in");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    // The phone goes as typed: the API stores it in E.164.
    await waitFor(() => {
      expect(enquiries.createEnquiry).toHaveBeenCalledWith({
        enquirer_name: "Sara Khan",
        phone: "0300 1234567",
        source: "walk_in",
      });
    });
    // No duplicate: the dialog closes with a confirmation, and no warning shows.
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(toast.success).toHaveBeenCalledWith("Enquiry saved.");
    expect(screen.queryByText("Possible duplicate")).not.toBeInTheDocument();
  });

  it("refuses a capture with no phone", async () => {
    const user = renderScreen();
    const dialog = await openCapture(user);
    await user.type(within(dialog).getByLabelText("Parent or guardian name"), "Sara Khan");

    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(enquiries.createEnquiry).not.toHaveBeenCalled();
  });

  it("duplicate warning from meta shown with link", async () => {
    enquiries.createEnquiry.mockResolvedValue({
      record: enquiryRecord(),
      duplicateOf: DUPLICATE_ENQUIRY_ID,
    });
    const user = renderScreen();
    const dialog = await captureWalkIn(user);

    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Possible duplicate")).toBeInTheDocument();
    // The link names only the id the API returned, nothing it did not.
    expect(screen.getByRole("link", { name: "Open the existing enquiry" })).toHaveAttribute(
      "href",
      `/admissions/enquiries?enquiry=${DUPLICATE_ENQUIRY_ID}`,
    );
    expect(enquiries.fetchEnquiry).not.toHaveBeenCalled();
  });

  it("merges the new enquiry into the duplicate from the warning", async () => {
    enquiries.createEnquiry.mockResolvedValue({
      record: enquiryRecord(),
      duplicateOf: DUPLICATE_ENQUIRY_ID,
    });
    const user = renderScreen();
    const dialog = await captureWalkIn(user);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await user.click(
      await screen.findByRole("button", { name: "Merge into the existing enquiry" }),
    );

    // The older enquiry is kept; the one just captured folds into it.
    await waitFor(() => {
      expect(enquiries.mergeEnquiry).toHaveBeenCalledWith(DUPLICATE_ENQUIRY_ID, {
        drop_id: ENQUIRY_ID,
      });
    });
  });

  it("hides Merge from a user without admissions.enquiry.update", async () => {
    mockFetchCurrentUser.mockResolvedValue(userWith("admissions.enquiry.create"));
    enquiries.createEnquiry.mockResolvedValue({
      record: enquiryRecord(),
      duplicateOf: DUPLICATE_ENQUIRY_ID,
    });
    const user = renderScreen();
    const dialog = await captureWalkIn(user);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    // The warning is up, so Merge is absent by the key alone.
    expect(await screen.findByText("Possible duplicate")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the existing enquiry" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Merge into the existing enquiry" }),
    ).not.toBeInTheDocument();
  });

  it("shows the API's reason when a merge fails, and does not claim it merged", async () => {
    enquiries.createEnquiry.mockResolvedValue({
      record: enquiryRecord(),
      duplicateOf: DUPLICATE_ENQUIRY_ID,
    });
    enquiries.mergeEnquiry.mockRejectedValue(
      new ApiError({
        code: "validation_error",
        message: "Invalid input.",
        status: 400,
        url: `/enquiries/${DUPLICATE_ENQUIRY_ID}:merge`,
        details: [{ field: "drop_id", issue: "That enquiry was already merged." }],
      }),
    );
    const user = renderScreen();
    const dialog = await captureWalkIn(user);
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await user.click(
      await screen.findByRole("button", { name: "Merge into the existing enquiry" }),
    );

    expect(await screen.findByText("That enquiry was already merged.")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalledWith("Merged into the existing enquiry.");
    // Still offered, so the user can retry or open the existing one.
    expect(screen.getByRole("button", { name: "Merge into the existing enquiry" })).toBeEnabled();
  });

  it("offers no New enquiry without admissions.enquiry.create", async () => {
    mockFetchCurrentUser.mockResolvedValue(userWith());
    renderScreen();

    // The list has rendered, so the button is absent by the key alone.
    expect(await screen.findByText("Sara Khan")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New enquiry" })).not.toBeInTheDocument();
  });
});

describe("enquiries list", () => {
  it("shows the stored E.164 phone and sends the source filter from the URL", async () => {
    setUrl("/admissions/enquiries?source=referral");
    renderScreen();

    expect(await screen.findByText("+923001234567")).toBeInTheDocument();
    expect(enquiries.fetchEnquiryPage).toHaveBeenCalledWith(
      expect.objectContaining({ source: "referral", ordering: "-created_at" }),
    );
  });

  it("converts an open enquiry to a lead", async () => {
    enquiries.convertEnquiryToLead.mockResolvedValue(
      {} as Awaited<ReturnType<typeof Services.enquiries.convertEnquiryToLead>>,
    );
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Convert Sara Khan to a lead" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Convert" }));

    await waitFor(() => {
      expect(enquiries.convertEnquiryToLead).toHaveBeenCalledWith(ENQUIRY_ID, {});
    });
  });

  it("asks for the child's name when the enquiry has none", async () => {
    enquiries.fetchEnquiryPage.mockResolvedValue(enquiryPage([enquiryRecord({ child_name: "" })]));
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Convert Sara Khan to a lead" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Convert" }));

    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(enquiries.convertEnquiryToLead).not.toHaveBeenCalled();
  });

  it("offers no Convert or Close on a converted enquiry", async () => {
    enquiries.fetchEnquiryPage.mockResolvedValue(
      enquiryPage([enquiryRecord({ status: "converted" })]),
    );
    renderScreen();

    expect(await screen.findByRole("button", { name: "View Sara Khan" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Convert Sara Khan to a lead" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close Sara Khan" })).not.toBeInTheDocument();
  });

  it("labels the close button Closing while the request is in flight", async () => {
    enquiries.updateEnquiry.mockReturnValue(new Promise(() => undefined));
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Close Sara Khan" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Reason"), "Not interested");
    await user.click(within(dialog).getByRole("button", { name: "Close enquiry" }));

    expect(await within(dialog).findByRole("button", { name: /closing/i })).toBeDisabled();
  });

  it("closes an enquiry only with a reason", async () => {
    enquiries.updateEnquiry.mockResolvedValue(enquiryRecord({ status: "closed" }));
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: "Close Sara Khan" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Close enquiry" }));
    expect(await within(dialog).findByText("This field is required.")).toBeInTheDocument();
    expect(enquiries.updateEnquiry).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText("Reason"), "Not interested");
    await user.click(within(dialog).getByRole("button", { name: "Close enquiry" }));

    await waitFor(() => {
      expect(enquiries.updateEnquiry).toHaveBeenCalledWith(ENQUIRY_ID, {
        status: "closed",
        closed_reason: "Not interested",
      });
    });
  });
});

describe("enquiry detail from the URL", () => {
  it("opens the enquiry ?enquiry= names", async () => {
    setUrl(`/admissions/enquiries?enquiry=${DUPLICATE_ENQUIRY_ID}`);
    enquiries.fetchEnquiry.mockResolvedValue(
      enquiryRecord({ id: DUPLICATE_ENQUIRY_ID, enquirer_name: "Hina Malik" }),
    );
    renderScreen();

    const sheet = await screen.findByRole("dialog", { name: "Enquiry" });
    expect(await within(sheet).findByText("Hina Malik")).toBeInTheDocument();
    expect(enquiries.fetchEnquiry).toHaveBeenCalledWith(DUPLICATE_ENQUIRY_ID);
  });

  it("says so when the caller cannot read the enquiry", async () => {
    setUrl(`/admissions/enquiries?enquiry=${DUPLICATE_ENQUIRY_ID}`);
    enquiries.fetchEnquiry.mockRejectedValue(
      new ApiError({
        code: "not_found",
        message: "Not found.",
        status: 404,
        url: `/enquiries/${DUPLICATE_ENQUIRY_ID}`,
      }),
    );
    renderScreen();

    expect(await screen.findByText("This enquiry isn't available to you.")).toBeInTheDocument();
  });
});

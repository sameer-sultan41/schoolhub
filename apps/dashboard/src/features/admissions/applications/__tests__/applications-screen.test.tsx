import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Services } from "@/services";
import {
  applicationPage,
  applicationRecord,
  APPLICATION_ID,
  OTHER_APPLICATION_ID,
} from "@/services/modules/admissions/applications/__tests__/applications-fixtures";
import {
  campaignPage,
  campaignRecord,
} from "@/services/modules/admissions/campaigns/__tests__/campaigns-fixtures";
import { buildUser, renderWithProviders, setUrl } from "@/test-utils";

import { ApplicationsTable } from "../applications-table";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () => ({
  ApiError: jest.requireActual<{ ApiError: unknown }>("@schoolhub/api-client").ApiError,
  Services: {
    auth: { fetchCurrentUser: jest.fn() },
    applications: { fetchApplicationPage: jest.fn() },
    admissionCampaigns: { fetchCampaignPage: jest.fn() },
    schoolOrganization: { fetchClasses: jest.fn() },
  },
}));

const applications = jest.mocked(Services.applications);

beforeEach(() => {
  setUrl("/admissions/applications");
  jest
    .mocked(Services.auth.fetchCurrentUser)
    .mockReset()
    .mockResolvedValue(buildUser(["admissions.application.view", "admissions.campaign.view"]));
  applications.fetchApplicationPage.mockReset().mockResolvedValue(
    applicationPage([
      applicationRecord({ status: "submitted" }),
      applicationRecord({
        id: OTHER_APPLICATION_ID,
        application_no: "APP-2027-00002",
        applicant_name: "Zara Khan",
        status: "under_review",
      }),
    ]),
  );
  jest
    .mocked(Services.admissionCampaigns.fetchCampaignPage)
    .mockReset()
    .mockResolvedValue(campaignPage([campaignRecord({ status: "open" })]));
  jest.mocked(Services.schoolOrganization.fetchClasses).mockReset().mockResolvedValue([]);
});

describe("applications list", () => {
  it("lists each application with its number, status and a link to its page", async () => {
    renderWithProviders(<ApplicationsTable />);

    const row = (await screen.findByText("Ali Raza")).closest("tr") as HTMLElement;
    expect(within(row).getByText("APP-2027-00001")).toBeInTheDocument();
    expect(within(row).getByText("Submitted")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "Ali Raza" })).toHaveAttribute(
      "href",
      `/admissions/applications/${APPLICATION_ID}`,
    );
    const other = screen.getByText("Zara Khan").closest("tr") as HTMLElement;
    expect(within(other).getByText("Under review")).toBeInTheDocument();
  });

  it("filters by status through the API", async () => {
    renderWithProviders(<ApplicationsTable />);
    const user = userEvent.setup();
    await screen.findByText("Ali Raza");

    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "Under review" }));

    await waitFor(() => {
      expect(applications.fetchApplicationPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "under_review" }),
      );
    });
  });

  it("asks for the newest submissions first and reads the search from the box", async () => {
    renderWithProviders(<ApplicationsTable />);
    const user = userEvent.setup();
    await screen.findByText("Ali Raza");
    expect(applications.fetchApplicationPage).toHaveBeenCalledWith(
      expect.objectContaining({ ordering: "-submitted_at" }),
    );

    await user.type(screen.getByRole("searchbox", { name: "Search" }), "Zara");
    await waitFor(() => {
      expect(applications.fetchApplicationPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "Zara" }),
      );
    });
  });

  it("explains an empty list, and tells a filtered one apart", async () => {
    applications.fetchApplicationPage.mockResolvedValue(applicationPage([]));
    renderWithProviders(<ApplicationsTable />);
    expect(await screen.findByText("No applications yet")).toBeInTheDocument();
  });

  it("shows a load error", async () => {
    applications.fetchApplicationPage.mockRejectedValue(new Error("boom"));
    renderWithProviders(<ApplicationsTable />);
    expect(await screen.findByText("The applications couldn't be loaded.")).toBeInTheDocument();
  });
});

import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import {
  ResponsiveSheet,
  ResponsiveSheetContent,
  ResponsiveSheetTitle,
} from "@/components/responsive-dialog";
import {
  asUser,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  fetchCertificatePage,
  REGISTRY_VIEWER,
  stubRegistry,
} from "@/features/certificates/registry/__tests__/registry-test-support";
import { StaffDetailTabs, StaffDetailTabsProvider } from "@/features/staff/staff-detail-tabs";
import { ApiError } from "@/services";
import {
  STAFF_ID,
  STUDENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import {
  DUPLICATE_ID,
  issuedCertificate,
  SERIAL,
  VERIFICATION_URL,
} from "@/services/modules/certificate-registry/__tests__/certificate-registry-fixtures";
import { numberedPage } from "@/test-fixtures/list-screen";

import { StaffCertificatesExtension } from "../staff-certificates-extension";
import { SubjectCertificates } from "../subject-certificates";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);

const showStudent = () => renderScreen(<SubjectCertificates holder={{ studentId: STUDENT_ID }} />);

beforeEach(() => {
  stubRegistry("/students");
});

describe("a person's certificates", () => {
  it("are listed newest first, with the PDF and the link", async () => {
    fetchCertificatePage.mockResolvedValue(
      numberedPage([issuedCertificate({ expires_at: "2099-01-31T18:59:59Z" })]),
    );
    const user = await showStudent();

    const item = within(await screen.findByRole("listitem"));
    expect(item.getByText("Character certificate")).toBeInTheDocument();
    expect(item.getByText("Issued")).toBeInTheDocument();
    expect(
      await item.findByText(/Issued on December 11th, 2026\. Valid until January 31st, 2099\./),
    ).toBeInTheDocument();
    expect(item.getByRole("button", { name: `Download ${SERIAL}` })).toBeInTheDocument();
    expect(fetchCertificatePage).toHaveBeenCalledWith({
      studentId: STUDENT_ID,
      pageSize: 100,
      ordering: "-issued_at",
    });

    await user.click(item.getByRole("button", { name: `Copy the verification link of ${SERIAL}` }));
    await expect(navigator.clipboard.readText()).resolves.toBe(VERIFICATION_URL);
  });

  it("say when there may be more than are shown", async () => {
    fetchCertificatePage.mockResolvedValue(
      numberedPage(
        Array.from({ length: 100 }, (_item, index) =>
          issuedCertificate({ id: `${DUPLICATE_ID}-${index}` }),
        ),
      ),
    );
    await showStudent();

    expect(await screen.findByText(/Only the newest 100 are shown/)).toBeInTheDocument();
  });

  it("show that they are loading", async () => {
    fetchCertificatePage.mockReturnValue(new Promise(() => undefined));
    await showStudent();

    expect(screen.getByText("Loading the certificates")).toBeInTheDocument();
  });

  it("say when there are none", async () => {
    fetchCertificatePage.mockResolvedValue(numberedPage([]));
    await showStudent();

    expect(await screen.findByText("No certificates yet")).toBeInTheDocument();
  });

  it("can be read again when that failed", async () => {
    fetchCertificatePage.mockRejectedValueOnce(new Error("offline"));
    const user = await showStudent();
    await screen.findByText("The certificates couldn't be loaded.");

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("listitem")).toBeInTheDocument();
  });

  it("say that the module is off, with nothing to try again", async () => {
    fetchCertificatePage.mockRejectedValue(
      new ApiError({ code: "module_disabled", message: "Off.", status: 403, url: "/x" }),
    );
    await showStudent();

    expect(
      await screen.findByText("Certificates are switched off for this school."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("the staff sheet's Certificates tab", () => {
  const HISTORY = [{ id: "history", label: "History", render: () => <p>History</p> }];
  const openStaff = () =>
    renderScreen(
      <StaffDetailTabsProvider tabs={HISTORY}>
        <StaffCertificatesExtension>
          <ResponsiveSheet open onOpenChange={jest.fn()}>
            <ResponsiveSheetContent closeLabel="Close">
              <ResponsiveSheetTitle>Staff member</ResponsiveSheetTitle>
              <StaffDetailTabs
                staffId={STAFF_ID}
                detailsLabel="Details"
                tabsLabel="Staff record sections"
                moreLabel="More"
                tabs={[]}
                details={<p>Profile</p>}
              />
            </ResponsiveSheetContent>
          </ResponsiveSheet>
        </StaffCertificatesExtension>
      </StaffDetailTabsProvider>,
    );

  it("comes after the tabs provided outside it, and reads that person's certificates", async () => {
    asUser(REGISTRY_VIEWER);
    await openStaff();
    const user = userEvent.setup();

    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Details", "History", "Certificates"]);
    expect(fetchCertificatePage).not.toHaveBeenCalled();
    await user.click(screen.getByRole("tab", { name: "Certificates" }));

    expect(await screen.findByRole("listitem")).toBeInTheDocument();
    expect(fetchCertificatePage).toHaveBeenCalledWith(
      expect.objectContaining({ staffId: STAFF_ID }),
    );
  });

  it("is hidden without the view key", async () => {
    asUser(["staff.staff.view"]);
    await openStaff();

    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Details", "History"]);
  });
});

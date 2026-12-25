import { screen, waitFor } from "@testing-library/react";

import {
  asUser,
  button,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  ISSUER_USER_ID,
  REPORT_CLASS_ID,
  REPORT_SECTION_ID,
} from "@/services/modules/certificate-reports/__tests__/certificate-reports-fixtures";
import { CAMPUS_ID } from "@/test-fixtures/academics";
import { pick, urlParam } from "@/test-fixtures/list-screen";
import { setUrl } from "@/test-utils";

import {
  DATES,
  EXPORT,
  fetchClasses,
  fetchSections,
  openReport,
  reportUrl,
  runReport,
  searchStaffAccounts,
  stubReports,
} from "./certificate-reports-test-support";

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

beforeEach(() => {
  stubReports();
  fetchClasses.mockResolvedValue([
    { id: REPORT_CLASS_ID, name: "Class 5" },
    { id: ISSUER_USER_ID, name: "Class 6" },
  ]);
  fetchSections.mockResolvedValue([{ id: REPORT_SECTION_ID, name: "Rose", campus_id: CAMPUS_ID }]);
  searchStaffAccounts.mockResolvedValue([
    { userId: ISSUER_USER_ID, name: "Sana Malik", employeeNumber: "EMP-0007" },
  ]);
});

describe("the issuance report's filters", () => {
  it("narrow it by class and section, and another class clears the section", async () => {
    const user = await openReport("issuance");
    expect(await screen.findByRole("combobox", { name: "Section" })).toBeDisabled();

    await pick(user, "Class", "Class 5");
    await pick(user, "Section", "Rose");
    await user.click(button("Run report"));

    await waitFor(() => {
      expect(runReport).toHaveBeenCalledWith(
        expect.objectContaining({ classId: REPORT_CLASS_ID, sectionId: REPORT_SECTION_ID }),
      );
    });

    await pick(user, "Class", "Class 6");

    expect(urlParam("section")).toBeNull();
  });

  it("send the issuer's user id and keep the name out of the URL", async () => {
    const user = await openReport("issuance");

    await user.click(await screen.findByRole("button", { name: "Issued by" }));
    await user.click(await screen.findByRole("button", { name: /Sana Malik/ }));
    await user.click(button("Run report"));

    await waitFor(() => {
      expect(runReport).toHaveBeenCalledWith(expect.objectContaining({ issuedBy: ISSUER_USER_ID }));
    });
    expect(urlParam("issued_by")).toBe(ISSUER_USER_ID);
    expect(window.location.href).not.toContain("Sana");
  });

  it("show that a link names an issuer, who can be taken off", async () => {
    setUrl(reportUrl("issuance", `${DATES}&issued_by=${ISSUER_USER_ID}`));
    const user = await openReport("issuance");
    expect(await screen.findByText("Selected person")).toBeInTheDocument();

    await user.click(button("Remove Selected person"));

    expect(screen.queryByText("Selected person")).not.toBeInTheDocument();
    expect(urlParam("issued_by")).toBeNull();
  });

  it("read only the lists the viewer may see", async () => {
    asUser([EXPORT]);
    await openReport("issuance");

    expect(await screen.findByRole("combobox", { name: "Category" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Class" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Section" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Issued by" })).not.toBeInTheDocument();
    expect(fetchClasses).not.toHaveBeenCalled();
    expect(fetchSections).not.toHaveBeenCalled();
  });

  it("are not offered on another range report", async () => {
    await openReport("revocations");

    expect(await screen.findByLabelText("From")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Category" })).not.toBeInTheDocument();
    expect(fetchClasses).not.toHaveBeenCalled();
  });
});

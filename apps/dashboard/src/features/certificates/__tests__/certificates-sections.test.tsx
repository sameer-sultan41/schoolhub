import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor } from "@testing-library/react";

import { filterMenuByAccess } from "@/app/(app)/shell/menu-access";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { sectionMenuItems } from "@/components/module-sections/module-sections";
import { MENU_SIDEBAR } from "@/config/menu-config";
import { CERTIFICATES_SECTIONS } from "@/features/certificates/certificates-sections";
import { CERTIFICATE_REPORT_SECTIONS } from "@/features/certificates/reports/certificate-report-sections";
import { Services } from "@/services";
import { buildUser, renderWithProviders } from "@/test-utils";

const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace };
jest.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
  usePathname: () => "/certificates/templates",
}));

jest.mock("@/services", () => ({
  Services: { auth: { fetchCurrentUser: jest.fn() } },
}));

const mockFetchCurrentUser = Services.auth.fetchCurrentUser as jest.MockedFunction<
  typeof Services.auth.fetchCurrentUser
>;

const DOCUMENT_VIEW: PermissionKey = "certificates.document.view";
const APPROVE: PermissionKey = "certificates.certificate.approve";
const EXPORT: PermissionKey = "certificates.certificate.export";
const REVOCATIONS: PermissionKey = "certificates.revocation.view";
const TEMPLATE_VIEW: PermissionKey = "certificates.template.view";
const SETTINGS_VIEW: PermissionKey = "school.settings.view";

describe("certificates sections", () => {
  beforeEach(() => {
    mockReplace.mockReset();
    mockFetchCurrentUser.mockResolvedValue(buildUser([TEMPLATE_VIEW]));
  });

  it("holds the six sections in tab order, each on its own key", () => {
    expect(CERTIFICATES_SECTIONS.map((section) => [section.href, section.permission])).toEqual([
      ["/certificates/documents", DOCUMENT_VIEW],
      ["/certificates/approvals", APPROVE],
      ["/certificates/registry", DOCUMENT_VIEW],
      ["/certificates/reports", [EXPORT, APPROVE, REVOCATIONS]],
      ["/certificates/templates", TEMPLATE_VIEW],
      ["/certificates/settings", SETTINGS_VIEW],
    ]);
  });

  it("lands on Documents for someone who can see them", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser([DOCUMENT_VIEW, TEMPLATE_VIEW]));
    renderWithProviders(<ModuleLanding sections={CERTIFICATES_SECTIONS} />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/certificates/documents");
    });
  });

  it("gives someone who can only approve the queue and its report, and lands on the queue", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser([APPROVE]));
    renderWithProviders(
      <>
        <ModuleLanding sections={CERTIFICATES_SECTIONS} />
        <ModuleSectionNav sections={CERTIFICATES_SECTIONS} namespace="certificates" />
      </>,
    );
    const group = filterMenuByAccess(MENU_SIDEBAR, buildUser([APPROVE])).find(
      (item) => item.title === "Certificates",
    );

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/certificates/approvals");
    });
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Approvals",
      "Reports",
    ]);
    expect(group?.children?.map((child) => child.title)).toEqual(["Approvals", "Reports"]);
  });

  it("gives someone who may only see revocations the Reports section alone", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser([REVOCATIONS]));
    renderWithProviders(
      <>
        <ModuleLanding sections={CERTIFICATES_SECTIONS} />
        <ModuleSectionNav sections={CERTIFICATES_SECTIONS} namespace="certificates" />
      </>,
    );
    const group = filterMenuByAccess(MENU_SIDEBAR, buildUser([REVOCATIONS])).find(
      (item) => item.title === "Certificates",
    );

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/certificates/reports");
    });
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(["Reports"]);
    expect(group?.children?.map((child) => child.title)).toEqual(["Reports"]);
  });

  it("gives a school owner's keys Reports and Settings", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser([REVOCATIONS, SETTINGS_VIEW]));
    renderWithProviders(
      <ModuleSectionNav sections={CERTIFICATES_SECTIONS} namespace="certificates" />,
    );

    expect(await screen.findByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Reports",
      "Settings",
    ]);
  });

  it.each([
    [EXPORT, "issuance"],
    [APPROVE, "pending-ageing"],
    [REVOCATIONS, "revocations"],
  ])("opens the first report a holder of %s may see", async (key, kind) => {
    mockFetchCurrentUser.mockResolvedValue(buildUser([key]));
    renderWithProviders(<ModuleLanding sections={CERTIFICATE_REPORT_SECTIONS} />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith(`/certificates/reports/${kind}`);
    });
  });

  it("lands on Templates for someone who can only see those", async () => {
    renderWithProviders(<ModuleLanding sections={CERTIFICATES_SECTIONS} />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/certificates/templates");
    });
  });

  it("names the tabs", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser([DOCUMENT_VIEW, TEMPLATE_VIEW]));
    renderWithProviders(
      <ModuleSectionNav sections={CERTIFICATES_SECTIONS} namespace="certificates" />,
    );

    expect(await screen.findByRole("link", { name: "Documents" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Registry" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Templates" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Certificates sections" })).toBeInTheDocument();
  });

  it("gives the sidebar the same children", () => {
    const group = filterMenuByAccess(
      MENU_SIDEBAR,
      buildUser([DOCUMENT_VIEW, APPROVE, REVOCATIONS, TEMPLATE_VIEW, SETTINGS_VIEW]),
    ).find((item) => item.title === "Certificates");

    expect(group?.children?.map((child) => child.title)).toEqual(
      sectionMenuItems(CERTIFICATES_SECTIONS).map((item) => item.title),
    );
  });

  it("hides Settings from a user without the settings view key", async () => {
    renderWithProviders(
      <ModuleSectionNav sections={CERTIFICATES_SECTIONS} namespace="certificates" />,
    );
    const group = filterMenuByAccess(MENU_SIDEBAR, buildUser([TEMPLATE_VIEW])).find(
      (item) => item.title === "Certificates",
    );

    expect(await screen.findByRole("link", { name: "Templates" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();
    expect(group?.children?.map((child) => child.title)).toEqual(["Templates"]);
  });

  it("shows the Settings tab to a user with the settings view key", async () => {
    mockFetchCurrentUser.mockResolvedValue(buildUser([TEMPLATE_VIEW, SETTINGS_VIEW]));
    renderWithProviders(
      <ModuleSectionNav sections={CERTIFICATES_SECTIONS} namespace="certificates" />,
    );

    expect(await screen.findByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/certificates/settings",
    );
  });

  it("hides the group from a user with no certificates key", () => {
    const menu = filterMenuByAccess(MENU_SIDEBAR, buildUser([SETTINGS_VIEW]));

    expect(menu.some((item) => item.title === "Certificates")).toBe(false);
  });
});

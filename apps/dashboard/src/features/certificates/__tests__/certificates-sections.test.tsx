import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor } from "@testing-library/react";

import { filterMenuByAccess } from "@/app/(app)/shell/menu-access";
import { ModuleLanding } from "@/components/module-sections/module-landing";
import { ModuleSectionNav } from "@/components/module-sections/module-section-nav";
import { sectionMenuItems } from "@/components/module-sections/module-sections";
import { MENU_SIDEBAR } from "@/config/menu-config";
import { CERTIFICATES_SECTIONS } from "@/features/certificates/certificates-sections";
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

const TEMPLATE_VIEW: PermissionKey = "certificates.template.view";

describe("certificates sections", () => {
  beforeEach(() => {
    mockReplace.mockReset();
    mockFetchCurrentUser.mockResolvedValue(buildUser([TEMPLATE_VIEW]));
  });

  it("holds Templates, on its view key", () => {
    expect(CERTIFICATES_SECTIONS.map((section) => [section.href, section.permission])).toEqual([
      ["/certificates/templates", TEMPLATE_VIEW],
    ]);
  });

  it("lands on Templates", async () => {
    renderWithProviders(<ModuleLanding sections={CERTIFICATES_SECTIONS} />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/certificates/templates");
    });
  });

  it("names the tabs", async () => {
    renderWithProviders(
      <ModuleSectionNav sections={CERTIFICATES_SECTIONS} namespace="certificates" />,
    );

    expect(await screen.findByRole("link", { name: "Templates" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Certificates sections" })).toBeInTheDocument();
  });

  it("gives the sidebar the same children", () => {
    const group = filterMenuByAccess(MENU_SIDEBAR, buildUser([TEMPLATE_VIEW])).find(
      (item) => item.title === "Certificates",
    );

    expect(group?.children?.map((child) => child.title)).toEqual(
      sectionMenuItems(CERTIFICATES_SECTIONS).map((item) => item.title),
    );
  });

  it("hides the group from a user with no certificates key", () => {
    const menu = filterMenuByAccess(MENU_SIDEBAR, buildUser(["timetable.timetable.view"]));

    expect(menu.some((item) => item.title === "Certificates")).toBe(false);
  });
});

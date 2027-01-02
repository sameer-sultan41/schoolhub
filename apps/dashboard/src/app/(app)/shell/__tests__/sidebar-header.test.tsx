import { screen } from "@testing-library/react";

import { renderWithProviders } from "@/test-utils";

import { SidebarHeader } from "../sidebar-header";

jest.mock("@/providers/settings-provider", () => ({
  useSettings: () => ({
    settings: { layouts: { demo1: { sidebarCollapse: false } } },
    storeOption: jest.fn(),
  }),
}));

describe("SidebarHeader", () => {
  it("links home under the platform's own name and mark, with no vendor image", () => {
    const { container } = renderWithProviders(<SidebarHeader />);

    const home = screen.getByRole("link", { name: /SchoolHub/ });
    expect(home).toHaveAttribute("href", "/dashboard");
    // demo1.css shows one of these two and hides the other as the sidebar collapses.
    expect(home.querySelector(".default-logo")).toHaveTextContent("SchoolHub");
    expect(home.querySelector(".small-logo [role=img]")).toHaveAccessibleName("SchoolHub");
    expect(container.querySelector("img")).toBeNull();
  });
});

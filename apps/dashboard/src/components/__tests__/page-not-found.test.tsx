import { screen } from "@testing-library/react";

import { renderWithProviders } from "@/test-utils";

import { PageNotFound } from "../page-not-found";

describe("PageNotFound", () => {
  it("says the page is missing and links to the address that leads anyone home", () => {
    renderWithProviders(<PageNotFound />);

    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to your home page" })).toHaveAttribute("href", "/");
  });
});

import { screen } from "@testing-library/react";

import { renderWithProviders } from "@/test-utils";

import { Footer } from "../footer";

describe("Footer", () => {
  it("names the product with an ungrouped year, and links nowhere", () => {
    renderWithProviders(<Footer />);

    expect(screen.getByText(`© ${String(new Date().getFullYear())} SchoolHub`)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

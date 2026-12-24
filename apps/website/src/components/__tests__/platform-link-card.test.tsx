import { render, screen } from "@testing-library/react";
import { PlatformLinkCard } from "../platform-link-card";

describe("PlatformLinkCard", () => {
  it("shows the explanation and one link per destination", () => {
    render(
      <PlatformLinkCard
        body="Applications are handled on our admissions site."
        links={[
          { href: "https://cityschool.schoolhub.test/admissions", label: "Apply" },
          { href: "https://cityschool.schoolhub.test/admissions/track", label: "Track" },
        ]}
      />,
    );

    expect(
      screen.getByText("Applications are handled on our admissions site."),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Apply" })).toHaveAttribute(
      "href",
      "https://cityschool.schoolhub.test/admissions",
    );
    expect(screen.getByRole("link", { name: "Track" })).toBeInTheDocument();
  });
});

import { render, screen } from "@testing-library/react";
import { makeTenant, sectionProps } from "@/test-utils";
import { ApplicationForm } from "../application-form";

jest.mock("@/components/application-form/form", () => ({
  ApplicationForm: ({
    apiOrigin,
    siteKey,
    tenantSlug,
    campaignId,
  }: {
    apiOrigin: string;
    siteKey: string;
    tenantSlug: string;
    campaignId?: string | null;
  }) => (
    <div data-testid="apply-form">
      {apiOrigin} / {siteKey} / {tenantSlug} / {campaignId ?? "-"}
    </div>
  ),
}));

describe("ApplicationForm section", () => {
  it("renders the heading, the intro and the apply form with the runtime configuration", () => {
    render(
      <ApplicationForm
        {...sectionProps({
          heading: "Apply online",
          intro: "Takes ten minutes.",
          campaign_id: "c1",
        })}
      />,
    );

    expect(screen.getByRole("heading", { name: "Apply online" })).toBeInTheDocument();
    expect(screen.getByText("Takes ten minutes.")).toBeInTheDocument();
    expect(screen.getByTestId("apply-form")).toHaveTextContent(
      "https://api.schoolhub.test / / cityschool / c1",
    );
  });

  it("treats a blank campaign as 'let the parent choose'", () => {
    render(<ApplicationForm {...sectionProps({ campaign_id: "" })} />);
    expect(screen.getByTestId("apply-form")).toHaveTextContent("cityschool / -");
  });

  it("custom_domain_host_renders_link_card_to_platform_subdomain", () => {
    const tenant = makeTenant({ slug: "greenvalley", custom_domain: "www.greenvalley.edu.pk" });
    render(
      <ApplicationForm {...{ ...sectionProps({}, tenant), host: "www.greenvalley.edu.pk" }} />,
    );

    expect(screen.queryByTestId("apply-form")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the application form" })).toHaveAttribute(
      "href",
      "https://greenvalley.schoolhub.test/admissions",
    );
    expect(screen.getByRole("link", { name: "Track an application" })).toHaveAttribute(
      "href",
      "https://greenvalley.schoolhub.test/admissions/track",
    );
  });

  it("renders nothing when props fail validation", () => {
    const { container } = render(<ApplicationForm {...sectionProps({ heading: 42 })} />);
    expect(container).toBeEmptyDOMElement();
  });
});

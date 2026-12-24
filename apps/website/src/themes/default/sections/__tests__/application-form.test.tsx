import { render, screen } from "@testing-library/react";
import { ADMISSIONS_ON, makeTenant, sectionProps } from "@/test-utils";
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

const ON = makeTenant({ enabled_modules: ADMISSIONS_ON });

describe("ApplicationForm section", () => {
  it("renders the heading, the intro and the apply form with the runtime configuration", () => {
    render(
      <ApplicationForm
        {...sectionProps(
          {
            heading: "Apply online",
            intro: "Takes ten minutes.",
            campaign_id: "c1",
          },
          ON,
        )}
      />,
    );

    expect(screen.getByRole("heading", { name: "Apply online" })).toBeInTheDocument();
    expect(screen.getByText("Takes ten minutes.")).toBeInTheDocument();
    expect(screen.getByTestId("apply-form")).toHaveTextContent(
      "https://api.schoolhub.test / / cityschool / c1",
    );
  });

  it("treats a blank campaign as 'let the parent choose'", () => {
    render(<ApplicationForm {...sectionProps({ campaign_id: "" }, ON)} />);
    expect(screen.getByTestId("apply-form")).toHaveTextContent("cityschool / -");
  });

  it("custom_domain_host_renders_link_card_to_platform_subdomain", () => {
    const tenant = makeTenant({
      slug: "greenvalley",
      custom_domain: "www.greenvalley.edu.pk",
      enabled_modules: ADMISSIONS_ON,
    });
    render(
      <ApplicationForm
        {...{
          ...sectionProps({}, tenant),
          host: "www.greenvalley.edu.pk",
          pagePath: "/apply-now",
        }}
      />,
    );

    expect(screen.queryByTestId("apply-form")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to the application form" })).toHaveAttribute(
      "href",
      "https://greenvalley.schoolhub.test/apply-now",
    );
    expect(screen.getByRole("link", { name: "Track an application" })).toHaveAttribute(
      "href",
      "https://greenvalley.schoolhub.test/admissions/track",
    );
  });

  it("renders nothing when props fail validation", () => {
    const { container } = render(<ApplicationForm {...sectionProps({ heading: 42 }, ON)} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing, without an error, while the admissions module is off", () => {
    const off = makeTenant({ enabled_modules: ["module.website_cms"] });
    const { container } = render(<ApplicationForm {...sectionProps({}, off)} />);

    expect(container).toBeEmptyDOMElement();
  });
});

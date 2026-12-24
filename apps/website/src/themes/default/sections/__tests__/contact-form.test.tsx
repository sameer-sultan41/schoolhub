import { render, screen } from "@testing-library/react";
import { ADMISSIONS_ON, makeContact, makeTenant, sectionProps } from "@/test-utils";
import { ContactForm } from "../contact-form";

jest.mock("@/components/public-enquiry-form", () => ({
  PublicEnquiryForm: ({
    apiOrigin,
    tenantSlug,
    sourcePageId,
    kind,
  }: {
    apiOrigin: string;
    tenantSlug: string;
    sourcePageId?: string;
    kind?: string;
  }) => (
    <div data-testid="enquiry-form">
      {apiOrigin} / {tenantSlug} / {sourcePageId} / {kind ?? "contact"}
    </div>
  ),
}));

jest.mock("@/components/admission-enquiry-form", () => ({
  AdmissionEnquiryForm: ({
    apiOrigin,
    siteKey,
    tenantSlug,
  }: {
    apiOrigin: string;
    siteKey: string;
    tenantSlug: string;
  }) => (
    <div data-testid="admission-enquiry-form">
      {apiOrigin} / {siteKey} / {tenantSlug}
    </div>
  ),
}));

describe("ContactForm", () => {
  it("renders the tenant's published contact details", () => {
    const tenant = makeTenant({
      contact: makeContact({
        address: "12 School Road",
        phone: "+92-300-1234567",
        email: "info@cityschool.test",
      }),
    });
    render(<ContactForm {...sectionProps({}, tenant)} />);

    expect(screen.getByText("12 School Road")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "+92-300-1234567" })).toHaveAttribute(
      "href",
      "tel:+92-300-1234567",
    );
    expect(screen.getByRole("link", { name: "info@cityschool.test" })).toHaveAttribute(
      "href",
      "mailto:info@cityschool.test",
    );
  });

  it("renders the contact form with the runtime API origin, the tenant and the page", () => {
    render(<ContactForm {...sectionProps({}, makeTenant({ slug: "greenvalley" }))} />);

    expect(screen.getByTestId("enquiry-form")).toHaveTextContent(
      "https://api.schoolhub.test / greenvalley / p1 / contact",
    );
  });

  it("renders the admission enquiry form, with the Turnstile site key, for that form kind", () => {
    render(
      <ContactForm
        {...sectionProps(
          { form: "admission_enquiry" },
          makeTenant({ slug: "greenvalley", enabled_modules: ADMISSIONS_ON }),
        )}
      />,
    );

    expect(screen.getByTestId("admission-enquiry-form")).toHaveTextContent(
      "https://api.schoolhub.test / / greenvalley",
    );
    expect(screen.queryByTestId("enquiry-form")).not.toBeInTheDocument();
  });

  it("links an admission enquiry on a custom domain to the platform subdomain", () => {
    const tenant = makeTenant({
      slug: "greenvalley",
      custom_domain: "www.greenvalley.edu.pk",
      enabled_modules: ADMISSIONS_ON,
    });
    render(
      <ContactForm
        {...{
          ...sectionProps({ form: "admission_enquiry" }, tenant),
          host: "www.greenvalley.edu.pk",
          pagePath: "/enquire",
        }}
      />,
    );

    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "https://greenvalley.schoolhub.test/enquire",
    );
    expect(screen.queryByTestId("admission-enquiry-form")).not.toBeInTheDocument();
  });

  it("falls back to the contact submission, tagged as an enquiry, while admissions is off", () => {
    render(
      <ContactForm
        {...sectionProps({ form: "admission_enquiry" }, makeTenant({ enabled_modules: [] }))}
      />,
    );

    expect(screen.getByTestId("enquiry-form")).toHaveTextContent(
      "https://api.schoolhub.test / cityschool / p1 / admission_enquiry",
    );
    expect(screen.queryByTestId("admission-enquiry-form")).not.toBeInTheDocument();
  });

  it("falls back, rather than linking out, on a custom domain while admissions is off", () => {
    const tenant = makeTenant({ slug: "greenvalley", custom_domain: "www.greenvalley.edu.pk" });
    render(
      <ContactForm
        {...{
          ...sectionProps({ form: "admission_enquiry" }, tenant),
          host: "www.greenvalley.edu.pk",
        }}
      />,
    );

    expect(screen.getByTestId("enquiry-form")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("omits contact details the API withholds", () => {
    render(<ContactForm {...sectionProps({}, makeTenant({ contact: null }))} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("omits blank contact fields", () => {
    render(<ContactForm {...sectionProps({}, makeTenant({ contact: makeContact() }))} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("renders an optional intro", () => {
    render(<ContactForm {...sectionProps({ intro: "We would love to hear from you." })} />);
    expect(screen.getByText("We would love to hear from you.")).toBeInTheDocument();
  });

  it("renders nothing when props fail validation", () => {
    const { container } = render(
      <ContactForm {...sectionProps({ form: "not_a_real_form_kind" })} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

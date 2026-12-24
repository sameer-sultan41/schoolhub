import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdmissionEnquiryForm } from "../admission-enquiry-form";
import { fetchError, fetchReply, lastRequest } from "./fetch-helpers";

const mockFetch = jest.fn();

beforeEach(() => {
  mockFetch.mockReset();
  global.fetch = mockFetch;
});

function fill() {
  fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Ayesha" } });
  fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "03001234567" } });
}

describe("AdmissionEnquiryForm", () => {
  it("posts the enquiry with the CAPTCHA token in the header, not the body", async () => {
    mockFetch.mockResolvedValue(fetchReply({ status: "received" }, 201));
    render(
      <AdmissionEnquiryForm apiOrigin="https://api.test" siteKey="" tenantSlug="cityschool" />,
    );

    fill();
    const submit = screen.getByRole("button", { name: "Send enquiry" });
    await waitFor(() => {
      expect(submit).toBeEnabled();
    });
    fireEvent.click(submit);

    await screen.findByText(/the school has received your enquiry/);
    const { url, headers, body } = lastRequest(mockFetch);
    expect(url).toBe("https://api.test/api/v1/public/admissions/enquiries");
    expect(headers.get("CF-Turnstile-Response")).toBe("pass:admissions-enquiry@localhost");
    expect(headers.get("X-Tenant-Slug")).toBe("cityschool");
    expect(body).toMatchObject({
      enquirer_name: "Ayesha",
      phone: "03001234567",
      company_website: "",
    });
    expect(JSON.stringify(body)).not.toContain("pass:");
  });

  it("stays disabled until the security check yields a token", () => {
    render(<AdmissionEnquiryForm apiOrigin="" siteKey="0x4AAAAAAAreal" tenantSlug="cityschool" />);
    expect(screen.getByRole("button", { name: "Send enquiry" })).toBeDisabled();
  });

  it("shows a generic retry message when the API refuses, and keeps the form", async () => {
    mockFetch.mockResolvedValue(fetchReply("<html>403</html>", 403, { html: true }));
    render(<AdmissionEnquiryForm apiOrigin="" siteKey="" tenantSlug="cityschool" />);

    fill();
    const submit = screen.getByRole("button", { name: "Send enquiry" });
    await waitFor(() => {
      expect(submit).toBeEnabled();
    });
    fireEvent.click(submit);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We could not send this. Please try again in a moment.",
    );
  });

  it("shows the API's field errors beside their inputs", async () => {
    mockFetch.mockResolvedValue(
      fetchError(400, "validation_error", [{ field: "email", issue: "Enter a valid email." }]),
    );
    render(<AdmissionEnquiryForm apiOrigin="" siteKey="" tenantSlug="cityschool" />);

    fill();
    const submit = screen.getByRole("button", { name: "Send enquiry" });
    await waitFor(() => {
      expect(submit).toBeEnabled();
    });
    fireEvent.click(submit);

    expect(await screen.findByText("Enter a valid email.")).toBeVisible();
    expect(screen.getByLabelText("Email (optional)")).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("puts an error with no input of its own in the alert", async () => {
    mockFetch.mockResolvedValue(
      fetchError(400, "validation_error", [
        { field: "campaign", issue: "This campaign is closed." },
      ]),
    );
    render(<AdmissionEnquiryForm apiOrigin="" siteKey="" tenantSlug="cityschool" />);

    fill();
    const submit = screen.getByRole("button", { name: "Send enquiry" });
    await waitFor(() => {
      expect(submit).toBeEnabled();
    });
    fireEvent.click(submit);

    expect(await screen.findByRole("alert")).toHaveTextContent("This campaign is closed.");
  });

  it("caps the email at the API's 160 characters", () => {
    render(<AdmissionEnquiryForm apiOrigin="" siteKey="" tenantSlug="cityschool" />);
    expect(screen.getByLabelText("Email (optional)")).toHaveAttribute("maxLength", "160");
  });
});

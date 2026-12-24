import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { TEXT_ANSWER_MAX } from "@schoolhub/types";
import { fetchError, fetchReply, lastRequest } from "../../__tests__/fetch-helpers";
import {
  CAMPAIGN,
  fillRequired,
  mockFetch,
  ORIGIN,
  queue,
  queueCampaign,
  renderForm,
  resetForm,
  submit,
} from "./form-test-utils";

beforeEach(resetForm);

describe("ApplicationForm", () => {
  it("renders_fields_from_form_schema", async () => {
    queue();
    renderForm();

    expect(await screen.findByLabelText("Previous school")).toBeInTheDocument();
    expect(screen.getByLabelText("Anything else").tagName).toBe("TEXTAREA");
    expect(screen.getByLabelText("Needs the school bus")).toHaveAttribute("type", "checkbox");
    const shift = screen.getByLabelText("Shift");
    expect(within(shift).getByRole("option", { name: "Evening" })).toBeInTheDocument();
  });

  it("submit_disabled_until_turnstile_token", async () => {
    queue();
    renderForm("0x4AAAAAAAreal");

    await screen.findByLabelText("Applicant's full name");

    expect(screen.getByRole("button", { name: "Submit application" })).toBeDisabled();
  });

  it("captcha_token_sent_in_header_not_body", async () => {
    queue(fetchReply({ application_no: "APP-1", status: "submitted", token: "secret-token" }, 201));
    renderForm();
    await fillRequired();

    await submit();

    await screen.findByText("Your application number is APP-1.");
    const { url, headers, body } = lastRequest(mockFetch);
    expect(url).toBe(`${ORIGIN}/api/v1/public/admissions/applications`);
    expect(headers.get("CF-Turnstile-Response")).toBe("pass:admissions-apply@localhost");
    expect(headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).toMatchObject({
      campaign_id: CAMPAIGN.id,
      applicant_name: "Zain Ali",
      guardian_phone: "03001234567",
      submit: true,
    });
    expect(JSON.stringify(body)).not.toContain("pass:");
  });

  it("shows the tracking link as an absolute URL and leaves no token in storage or the page address", async () => {
    queue(fetchReply({ application_no: "APP-1", status: "submitted", token: "secret-token" }, 201));
    renderForm();
    await fillRequired();

    await submit();

    const link = await screen.findByRole("link", { name: "Open my tracking page" });
    const tracking = `${window.location.origin}/admissions/track#t=secret-token`;
    expect(link).toHaveAttribute("href", tracking);
    expect(screen.getByText(tracking)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit application" })).not.toBeInTheDocument();
    expect(window.sessionStorage.length).toBe(0);
    expect(window.location.pathname).toBe("/");
    expect(window.location.search).toBe("");
  });

  it("copies the tracking link", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    queue(fetchReply({ application_no: "APP-1", status: "submitted", token: "secret-token" }, 201));
    renderForm();
    await fillRequired();
    await submit();

    fireEvent.click(await screen.findByRole("button", { name: "Copy link" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/admissions/track#t=secret-token`,
      );
    });
  });

  it("server_field_errors_mapped_to_inputs", async () => {
    queue(
      fetchError(400, "validation_error", [
        { field: "guardian_phone", issue: "Enter a valid phone number." },
      ]),
    );
    renderForm();
    await fillRequired();

    await submit();

    const phone = await screen.findByLabelText("Phone");
    await waitFor(() => {
      expect(phone).toHaveAccessibleDescription("Enter a valid phone number.");
    });
    expect(phone).toHaveAttribute("aria-invalid", "true");
  });

  it("same_idempotency_key_reused_on_retry", async () => {
    queue();
    mockFetch
      .mockRejectedValueOnce(new TypeError("network down"))
      .mockResolvedValueOnce(
        fetchReply({ application_no: "APP-1", status: "submitted", token: "t" }, 201),
      );
    renderForm();
    await fillRequired();

    await submit();
    await screen.findByRole("alert");
    await submit();

    await screen.findByText("Your application number is APP-1.");
    expect(lastRequest(mockFetch, 1).headers.get("Idempotency-Key")).toBe(
      lastRequest(mockFetch, 2).headers.get("Idempotency-Key"),
    );
  });

  it("starts a new idempotency key once the API has answered", async () => {
    queue(fetchError(400, "validation_error", [{ field: "guardian_phone", issue: "Bad." }]));
    mockFetch.mockResolvedValueOnce(
      fetchReply({ application_no: "APP-1", status: "submitted", token: "t" }, 201),
    );
    renderForm();
    await fillRequired();

    await submit();
    await screen.findByText("Bad.");
    await submit();

    await screen.findByText("Your application number is APP-1.");
    expect(lastRequest(mockFetch, 1).headers.get("Idempotency-Key")).not.toBe(
      lastRequest(mockFetch, 2).headers.get("Idempotency-Key"),
    );
  });

  it("waf_html_403_shows_generic_retry_message", async () => {
    queue(fetchReply("<html>Request blocked</html>", 403, { html: true }));
    renderForm();
    await fillRequired();

    await submit();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We could not send this. Please try again in a moment.",
    );
    expect(screen.getByRole("button", { name: "Submit application" })).toBeInTheDocument();
  });

  it("zod_limits_match_D12_budget", async () => {
    queue();
    renderForm();
    await fillRequired();

    // One answer over the text limit: refused in the page, nothing sent.
    fireEvent.change(screen.getByLabelText("Previous school"), {
      target: { value: "x".repeat(TEXT_ANSWER_MAX + 1) },
    });
    await submit();

    expect(await screen.findByText(`At most ${TEXT_ANSWER_MAX} characters.`)).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("refuses answers that together exceed the form_data byte budget", async () => {
    // Each answer is within its own 500-character limit; "€" is 3 bytes in UTF-8, so four
    // of them are 6000 bytes, over the 5120-byte budget (and the 8 KB body the WAF allows).
    const fields = ["a", "b", "c", "d"].map((key) => ({
      key,
      label: `Essay ${key}`,
      type: "textarea",
    }));
    queueCampaign({ ...CAMPAIGN, form_schema: { fields } });
    renderForm();
    await fillRequired();
    for (const field of fields) {
      fireEvent.change(screen.getByLabelText(field.label), { target: { value: "€".repeat(500) } });
    }

    await submit();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your answers are too long. Please shorten them.",
    );
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("tells the visitor when no campaign is open", async () => {
    mockFetch.mockResolvedValueOnce(fetchReply([]));
    renderForm();

    expect(
      await screen.findByText("Admissions are not open online at the moment."),
    ).toBeInTheDocument();
  });

  it("saves a draft, keeps its token in sessionStorage and patches it afterwards", async () => {
    queue(
      fetchReply({ application_no: "APP-1", status: "draft", token: "draft-token" }, 201),
      fetchReply({ application_no: "APP-1", status: "draft" }),
    );
    renderForm();
    await fillRequired();

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByText(/Draft saved/);
    expect(window.sessionStorage.getItem("schoolhub:admissions:token:cityschool")).toBe(
      "draft-token",
    );
    expect(lastRequest(mockFetch).body).toMatchObject({ submit: false });

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });
    const patch = lastRequest(mockFetch);
    expect(patch.method).toBe("PATCH");
    expect(patch.headers.get("X-Application-Token")).toBe("draft-token");
  });

  it.each([
    ["campaign_id", "This campaign is closed."],
    ["form_data", "Answers are not valid."],
    ["surprise", "Unexpected."],
  ])("shows a server error for %s, which has no input, in the alert", async (field, issue) => {
    queue(fetchError(400, "validation_error", [{ field, issue }]));
    renderForm();
    await fillRequired();

    await submit();

    expect(await screen.findByRole("alert")).toHaveTextContent(issue);
  });

  it("still shows the alert for an unrendered field beside a rendered one", async () => {
    queue(
      fetchError(400, "validation_error", [
        { field: "guardian_phone", issue: "Enter a valid phone number." },
        { field: "campaign_id", issue: "This campaign is closed." },
      ]),
    );
    renderForm();
    await fillRequired();

    await submit();

    expect(await screen.findByRole("alert")).toHaveTextContent("This campaign is closed.");
    expect(screen.getByLabelText("Phone")).toHaveAttribute("aria-invalid", "true");
  });

  it("tells the visitor when the pinned campaign is not among the open ones", async () => {
    queue();
    renderForm("", "99999999-9999-4999-8999-999999999999");

    expect(
      await screen.findByText("Admissions are not open online at the moment."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Applicant's full name")).not.toBeInTheDocument();
  });

  it("sends the empty honeypot field when creating an application", async () => {
    queue(fetchReply({ application_no: "APP-1", status: "submitted", token: "t" }, 201));
    const { container } = renderForm();
    await fillRequired();
    const honeypot = container.querySelector('input[name="company_website"]');
    expect(honeypot).toHaveAttribute("tabindex", "-1");
    expect(honeypot?.closest('[aria-hidden="true"]')).not.toBeNull();

    await submit();

    await screen.findByText("Your application number is APP-1.");
    expect(lastRequest(mockFetch).body).toMatchObject({ company_website: "" });
  });
});

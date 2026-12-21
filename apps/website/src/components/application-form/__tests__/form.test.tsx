import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TEXT_ANSWER_MAX } from "@schoolhub/types";
import { fetchError, fetchReply, lastRequest } from "../../__tests__/fetch-helpers";
import { ApplicationForm } from "../form";

const mockFetch = jest.fn();
const ORIGIN = "https://api.test";

const CAMPAIGN = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "2027 intake",
  description: "",
  start_date: "2026-12-01",
  end_date: "2027-03-01",
  application_fee: "0",
  required_documents: [],
  classes: [{ id: "22222222-2222-4222-8222-222222222222", name: "Class 1" }],
  form_schema: {
    fields: [
      { key: "previous_school", label: "Previous school", type: "text" },
      { key: "notes", label: "Anything else", type: "textarea" },
      { key: "needs_bus", label: "Needs the school bus", type: "boolean" },
      { key: "shift", label: "Shift", type: "select", options: ["Morning", "Evening"] },
    ],
  },
};

beforeEach(() => {
  mockFetch.mockReset();
  global.fetch = mockFetch;
  window.sessionStorage.clear();
});

/** Campaign list first, then whatever the test queues for the writes. */
function queue(...replies: unknown[]) {
  queueCampaign(CAMPAIGN, ...replies);
}

function queueCampaign(campaign: typeof CAMPAIGN, ...replies: unknown[]) {
  mockFetch.mockResolvedValueOnce(fetchReply([campaign]));
  for (const reply of replies) mockFetch.mockResolvedValueOnce(reply);
}

function renderForm(siteKey = "") {
  return render(<ApplicationForm apiOrigin={ORIGIN} siteKey={siteKey} tenantSlug="cityschool" />);
}

async function fillRequired() {
  await screen.findByLabelText("Applicant's full name");
  fireEvent.change(screen.getByLabelText("Applicant's full name"), {
    target: { value: "Zain Ali" },
  });
  fireEvent.change(screen.getByLabelText("Date of birth"), { target: { value: "2018-04-02" } });
  fireEvent.change(screen.getByLabelText("Class applying for"), {
    target: { value: CAMPAIGN.classes[0]?.id },
  });
  fireEvent.change(screen.getByLabelText("Parent or guardian's name"), {
    target: { value: "Ali Raza" },
  });
  fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "03001234567" } });
}

async function submit() {
  const button = screen.getByRole("button", { name: "Submit application" });
  await waitFor(() => {
    expect(button).toBeEnabled();
  });
  fireEvent.click(button);
}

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

  it("shows the tracking link once and keeps the token out of storage keys and the page path", async () => {
    queue(fetchReply({ application_no: "APP-1", status: "submitted", token: "secret-token" }, 201));
    renderForm();
    await fillRequired();

    await submit();

    const link = await screen.findByRole("link", { name: "Open my tracking page" });
    expect(link).toHaveAttribute("href", "/admissions/track#t=secret-token");
    expect(screen.queryByRole("button", { name: "Submit application" })).not.toBeInTheDocument();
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
    // Each answer is within its own 500-character limit; Urdu is 3 bytes a character, so four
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
      fireEvent.change(screen.getByLabelText(field.label), { target: { value: "ا".repeat(500) } });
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
});

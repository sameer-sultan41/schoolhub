import { fireEvent, screen, waitFor } from "@testing-library/react";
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

const TOKEN_KEY = "schoolhub:admissions:token:cityschool";
const APPLICATION_URL = `${ORIGIN}/api/v1/public/admissions/application`;
const CLASS_ID = CAMPAIGN.classes[0]?.id ?? "";

const DRAFT = {
  application_no: "APP-1",
  status: "draft",
  campaign: { id: CAMPAIGN.id, name: CAMPAIGN.name },
  class: { id: CLASS_ID, name: "Class 1" },
  applicant_name: "Zain Ali",
  applicant_dob: "2018-04-02",
  applicant_gender: "",
  guardian_name: "Ali Raza",
  guardian_phone: "03001234567",
  guardian_email: "",
  form_data: { previous_school: "Sunrise", needs_bus: true },
};

beforeEach(() => {
  resetForm();
  window.sessionStorage.setItem(TOKEN_KEY, "draft-token");
});

afterEach(() => {
  delete window.turnstile;
});

describe("ApplicationForm, resuming a draft", () => {
  it("restores the draft from sessionStorage through the token header", async () => {
    queue(fetchReply(DRAFT));
    renderForm();

    await waitFor(() => {
      expect(screen.getByLabelText("Applicant's full name")).toHaveValue("Zain Ali");
    });
    expect(screen.getByLabelText("Previous school")).toHaveValue("Sunrise");
    expect(screen.getByLabelText("Needs the school bus")).toBeChecked();
    const restore = lastRequest(mockFetch);
    expect(restore.method).toBe("GET");
    expect(restore.url).toBe(APPLICATION_URL);
    expect(restore.headers.get("X-Application-Token")).toBe("draft-token");
  });

  it("clears a stored token the API refuses and starts a blank form", async () => {
    queue(fetchError(404, "not_found"));
    renderForm();

    await waitFor(() => {
      expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    });
    expect(lastRequest(mockFetch).headers.get("X-Application-Token")).toBe("draft-token");
    expect(screen.getByLabelText("Applicant's full name")).toHaveValue("");
  });

  it("keeps the stored token when the restore fails for any reason but a refusal", async () => {
    queue(fetchError(429, "throttled"));
    renderForm();

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByLabelText("Applicant's full name")).toHaveValue("");
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBe("draft-token");
  });

  it("drops a stored token whose application is no longer a draft", async () => {
    queue(fetchReply({ ...DRAFT, status: "submitted" }));
    renderForm();

    await waitFor(() => {
      expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    });
    expect(screen.getByLabelText("Applicant's full name")).toHaveValue("");
  });

  it("patches the draft, then submits it with the token, the CAPTCHA token and a key", async () => {
    queue(
      fetchReply(DRAFT),
      fetchReply({ ...DRAFT, applicant_name: "Zain Ali" }),
      fetchReply({ ...DRAFT, status: "submitted" }),
    );
    renderForm();
    await waitFor(() => {
      expect(screen.getByLabelText("Applicant's full name")).toHaveValue("Zain Ali");
    });

    await submit();

    await screen.findByText("Your application number is APP-1.");
    expect(mockFetch).toHaveBeenCalledTimes(4);
    const patch = lastRequest(mockFetch, 2);
    expect(patch.method).toBe("PATCH");
    expect(patch.url).toBe(APPLICATION_URL);
    expect(patch.headers.get("X-Application-Token")).toBe("draft-token");
    expect(patch.headers.has("CF-Turnstile-Response")).toBe(false);
    const submitted = lastRequest(mockFetch, 3);
    expect(submitted.method).toBe("POST");
    expect(submitted.url).toBe(`${APPLICATION_URL}:submit`);
    expect(submitted.headers.get("X-Application-Token")).toBe("draft-token");
    expect(submitted.headers.get("CF-Turnstile-Response")).toBe("pass:admissions-submit@localhost");
    expect(submitted.headers.get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/);
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });
});

describe("ApplicationForm, the CAPTCHA after a failure", () => {
  function stubWidget() {
    const widget = {
      render: jest.fn((_container: HTMLElement, options: { callback: (t: string) => void }) => {
        options.callback("real-token");
        return "w1";
      }),
      reset: jest.fn(),
      remove: jest.fn(),
    };
    window.turnstile = widget;
    return widget;
  }

  it("keeps the widget when the draft PATCH fails, since no CAPTCHA token was spent", async () => {
    const widget = stubWidget();
    queue(fetchReply(DRAFT), fetchError(500, "server_error"));
    renderForm("0x4AAAreal");
    await waitFor(() => {
      expect(screen.getByLabelText("Applicant's full name")).toHaveValue("Zain Ali");
    });

    await submit();

    await screen.findByRole("alert");
    expect(widget.reset).not.toHaveBeenCalled();
  });

  it("resets the widget when :submit fails, since the API spent the CAPTCHA token", async () => {
    const widget = stubWidget();
    queue(fetchReply(DRAFT), fetchReply(DRAFT), fetchError(400, "validation_error"));
    renderForm("0x4AAAreal");
    await waitFor(() => {
      expect(screen.getByLabelText("Applicant's full name")).toHaveValue("Zain Ali");
    });

    await submit();

    await screen.findByRole("alert");
    expect(widget.reset).toHaveBeenCalledTimes(1);
  });

  it("resets the widget when creating the application fails", async () => {
    window.sessionStorage.clear();
    const widget = stubWidget();
    queueCampaign(CAMPAIGN, fetchError(400, "validation_error"));
    renderForm("0x4AAAreal");
    await fillRequired();

    await submit();

    await screen.findByRole("alert");
    expect(widget.reset).toHaveBeenCalledTimes(1);
  });
});

describe("ApplicationForm, a draft and its campaign", () => {
  const OTHER = { ...CAMPAIGN, id: "44444444-4444-4444-8444-444444444444", name: "2028 intake" };

  it("locks the campaign choice once a draft exists, since a PATCH cannot move it", async () => {
    mockFetch
      .mockResolvedValueOnce(fetchReply([CAMPAIGN, OTHER]))
      .mockResolvedValueOnce(fetchReply(DRAFT));
    renderForm();

    await waitFor(() => {
      expect(screen.getByLabelText("Applicant's full name")).toHaveValue("Zain Ali");
    });
    const select = screen.getByLabelText("Admission campaign");
    expect(select).toHaveValue(CAMPAIGN.id);
    expect(select).toBeDisabled();
  });

  it("leaves the campaign choice open while there is no draft", async () => {
    window.sessionStorage.clear();
    mockFetch.mockResolvedValueOnce(fetchReply([CAMPAIGN, OTHER]));
    renderForm();

    expect(await screen.findByLabelText("Admission campaign")).toBeEnabled();
  });

  it("drops a draft whose campaign has closed and says why", async () => {
    queue(fetchReply({ ...DRAFT, campaign: { id: OTHER.id, name: OTHER.name } }));
    renderForm();

    expect(
      await screen.findByText(
        "The campaign your saved draft was for has closed, so you are starting a new application.",
      ),
    ).toBeVisible();
    expect(window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    // The one open campaign is chosen and the form is blank, not the closed draft's values.
    expect(screen.getByLabelText("Applicant's full name")).toHaveValue("");
  });

  it("sends a cleared email and gender as blanks, so the PATCH removes them", async () => {
    queue(
      fetchReply({ ...DRAFT, guardian_email: "ali@example.test", applicant_gender: "male" }),
      fetchReply(DRAFT),
      fetchReply({ ...DRAFT, status: "submitted" }),
    );
    renderForm();
    await waitFor(() => {
      expect(screen.getByLabelText("Email (optional)")).toHaveValue("ali@example.test");
    });

    fireEvent.change(screen.getByLabelText("Email (optional)"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Gender (optional)"), { target: { value: "" } });
    await submit();

    await screen.findByText("Your application number is APP-1.");
    const patch = lastRequest(mockFetch, 2);
    expect(patch.method).toBe("PATCH");
    expect(patch.body).toMatchObject({ guardian_email: "", applicant_gender: "" });
  });
});

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { fetchError, fetchReply, lastRequest } from "@/components/__tests__/fetch-helpers";
import { TrackClient } from "../track-client";

const mockFetch = jest.fn();
const ORIGIN = "https://api.test";
const DRAFT_KEY = "schoolhub:admissions:token:cityschool";
const TRACKING_KEY = "schoolhub:admissions:tracking:cityschool";
const S3_URL = "https://s3.test/bucket";
const DAY = 86_400_000;

const REJECTED_DOC = {
  id: "33333333-3333-4333-8333-333333333333",
  document_type: "birth_certificate",
  title: "",
  verification_status: "rejected",
  rejection_reason: "Photo is blurry",
};

function application(overrides: Record<string, unknown> = {}) {
  return {
    application_no: "APP-2027-0001",
    status: "documents_pending",
    submitted_at: "2026-12-01T10:00:00Z",
    campaign: { id: "11111111-1111-4111-8111-111111111111", name: "2027 intake" },
    applicant_name: "Zain Ali",
    applicant_dob: "2018-04-02",
    applicant_gender: "male",
    guardian_name: "Ali Raza",
    guardian_phone: "03001234567",
    guardian_email: "ali@example.test",
    form_data: {},
    required_documents: ["birth_certificate", "photo"],
    documents: [REJECTED_DOC],
    can_upload: true,
    next_interview: null,
    decision: null,
    class: { id: "22222222-2222-4222-8222-222222222222", name: "Class 1" },
    ...overrides,
  };
}

function offer(expiresInMs: number, confirmed = false) {
  return application({
    status: "accepted",
    decision: {
      outcome: "accepted",
      offer_expires_at: new Date(Date.now() + expiresInMs).toISOString(),
      offer_confirmed_at: confirmed ? new Date().toISOString() : null,
    },
  });
}

/** Where the browser is when the page loads: the fragment is what the emailed link carries. */
function visit(suffix: string) {
  window.history.replaceState(null, "", `/admissions/track${suffix}`);
}

function renderTrack(siteKey = "") {
  return render(<TrackClient apiOrigin={ORIGIN} siteKey={siteKey} tenantSlug="cityschool" />);
}

beforeEach(() => {
  mockFetch.mockReset();
  global.fetch = mockFetch;
  window.sessionStorage.clear();
  visit("");
});

describe("reading the link", () => {
  it("reads the token from the fragment, never the query", async () => {
    visit("?t=query-token#t=fragment-token");
    mockFetch.mockResolvedValueOnce(fetchReply(application()));

    renderTrack();

    await screen.findByText("APP-2027-0001");
    const request = lastRequest(mockFetch, 0);
    expect(request.url).toContain("/public/admissions/application");
    expect(request.headers.get("X-Application-Token")).toBe("fragment-token");
  });

  it("calls nothing for a token that is only in the query", async () => {
    visit("?t=query-token");

    renderTrack();

    expect(await screen.findByText("Open the private link the school gave you.")).toBeVisible();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("exchanges an emailed link for a session token and removes the link from the address", async () => {
    visit("#l=link-token");
    const replace = jest.spyOn(window.history, "replaceState");
    mockFetch
      .mockResolvedValueOnce(fetchReply({ token: "session-token" }))
      .mockResolvedValueOnce(fetchReply(application()));

    renderTrack();

    await screen.findByText("APP-2027-0001");
    const exchange = lastRequest(mockFetch, 0);
    expect(exchange.url).toContain("/public/admissions/application:exchange-link");
    expect(exchange.body).toEqual({ link_token: "link-token" });
    expect(exchange.headers.get("X-Application-Token")).toBeNull();
    // The one-use link is gone from the address bar and history, and the session token replaces it.
    expect(replace.mock.calls[0]?.[2]).toBe("/admissions/track");
    expect(window.location.hash).toBe("#t=session-token");
    expect(window.location.href).not.toContain("link-token");
    expect(lastRequest(mockFetch, 1).headers.get("X-Application-Token")).toBe("session-token");
    expect(window.sessionStorage.getItem(TRACKING_KEY)).toBe("session-token");
    replace.mockRestore();
  });

  it("shows not-found, and keeps the link out of the address, when the exchange is refused", async () => {
    visit("#l=stale-link");
    mockFetch.mockResolvedValueOnce(fetchError(404, "not_found"));

    renderTrack();

    expect(await screen.findByText(/could not find that application/i)).toBeVisible();
    expect(window.location.hash).toBe("");
  });

  it("keeps the link for a retry when the exchange is throttled", async () => {
    visit("#l=one-use-link");
    mockFetch
      .mockResolvedValueOnce(fetchError(429, "throttled"))
      .mockResolvedValueOnce(fetchReply({ token: "session-token" }))
      .mockResolvedValueOnce(fetchReply(application()));

    renderTrack();

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
    expect(screen.queryByText(/could not find that application/i)).toBeNull();
    expect(window.location.hash).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("APP-2027-0001")).toBeVisible();
    expect(lastRequest(mockFetch, 1).body).toEqual({ link_token: "one-use-link" });
  });
});

describe("the application", () => {
  it("shows the checklist with the rejection reason and an upload button", async () => {
    visit("#t=tok");
    mockFetch.mockResolvedValueOnce(fetchReply(application()));

    renderTrack();

    await screen.findByText("APP-2027-0001");
    expect(screen.getByText("Birth certificate")).toBeVisible();
    expect(screen.getByText("Rejected: Photo is blurry")).toBeVisible();
    expect(screen.getByLabelText("Upload Birth certificate")).toBeVisible();
    expect(screen.getByText("Photo")).toBeVisible();
    expect(screen.getByText("Not uploaded")).toBeVisible();
    expect(screen.getByLabelText("Upload Photo")).toBeVisible();
  });

  it("offers no upload for a document that is verified or waiting for review", async () => {
    visit("#t=tok");
    mockFetch.mockResolvedValueOnce(
      fetchReply(
        application({
          documents: [
            { ...REJECTED_DOC, verification_status: "verified", rejection_reason: "" },
            {
              ...REJECTED_DOC,
              id: "44444444-4444-4444-8444-444444444444",
              document_type: "photo",
              verification_status: "pending",
              rejection_reason: "",
            },
          ],
        }),
      ),
    );

    renderTrack();

    await screen.findByText("APP-2027-0001");
    expect(screen.getByText("Verified")).toBeVisible();
    expect(screen.getByText("Waiting for review")).toBeVisible();
    expect(screen.queryByLabelText(/^Upload/)).toBeNull();
  });

  it("shows not-found and forgets the stored token when the API refuses it", async () => {
    visit("#t=bad-token");
    window.sessionStorage.setItem(TRACKING_KEY, "bad-token");
    mockFetch.mockResolvedValueOnce(fetchError(404, "not_found"));

    renderTrack();

    expect(await screen.findByText(/could not find that application/i)).toBeVisible();
    expect(window.sessionStorage.getItem(TRACKING_KEY)).toBeNull();
    expect(screen.getByRole("button", { name: "Email me my link" })).toBeVisible();
  });

  it("keeps the token and offers a retry when the API throttles the load", async () => {
    visit("#t=tok");
    mockFetch
      .mockResolvedValueOnce(fetchError(429, "throttled"))
      .mockResolvedValueOnce(fetchReply(application()));

    renderTrack();

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
    expect(window.sessionStorage.getItem(TRACKING_KEY)).toBe("tok");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("APP-2027-0001")).toBeVisible();
  });

  it("keeps the tracking token out of the apply form's draft slot", async () => {
    visit("#t=tok");
    mockFetch.mockResolvedValueOnce(fetchReply(application({ status: "submitted" })));

    renderTrack();

    await screen.findByText("APP-2027-0001");
    expect(window.sessionStorage.getItem(TRACKING_KEY)).toBe("tok");
    expect(window.sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it("offers no upload once the school stops taking them", async () => {
    visit("#t=tok");
    mockFetch.mockResolvedValueOnce(fetchReply(application({ can_upload: false })));

    renderTrack();

    await screen.findByText("APP-2027-0001");
    expect(screen.getByText("Rejected: Photo is blurry")).toBeVisible();
    expect(screen.queryByLabelText(/^Upload/)).toBeNull();
  });
});

describe("uploading a document", () => {
  const FILE = new File(["pdf bytes"], "birth.pdf", { type: "application/pdf" });

  function queueUpload() {
    mockFetch
      .mockResolvedValueOnce(fetchReply(application()))
      .mockResolvedValueOnce(
        fetchReply({
          upload_id: "up-1",
          upload: {
            url: S3_URL,
            expires_at: "2026-12-21T10:00:00Z",
            fields: { key: "uploads/k", policy: "p", "x-amz-signature": "s" },
          },
        }),
      )
      .mockResolvedValueOnce({ type: "opaque", ok: false, status: 0 })
      .mockResolvedValueOnce(
        fetchReply({
          document_id: REJECTED_DOC.id,
          document_type: "birth_certificate",
          title: "",
          verification_status: "pending",
        }),
      )
      .mockResolvedValueOnce(
        fetchReply(
          application({
            documents: [{ ...REJECTED_DOC, verification_status: "pending", rejection_reason: "" }],
          }),
        ),
      );
  }

  async function upload() {
    visit("#t=tok");
    queueUpload();
    renderTrack();
    await screen.findByText("APP-2027-0001");
    fireEvent.change(screen.getByLabelText("Upload Birth certificate"), {
      target: { files: [FILE] },
    });
    await screen.findByText("Waiting for review");
  }

  it("posts the form to storage with no-cors, then confirms", async () => {
    await upload();

    const presign = lastRequest(mockFetch, 1);
    expect(presign.url).toContain("/public/admissions/application/documents");
    expect(presign.headers.get("X-Application-Token")).toBe("tok");
    expect(presign.body).toEqual({
      document_type: "birth_certificate",
      title: "",
      original_name: "birth.pdf",
      mime_type: "application/pdf",
      size_bytes: FILE.size,
    });

    const [url, init] = mockFetch.mock.calls[2] as [string, RequestInit];
    expect(url).toBe(S3_URL);
    expect(init.method).toBe("POST");
    expect(init.mode).toBe("no-cors");
    // Storage must never see the applicant's token or the tenant header.
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeInstanceOf(FormData);

    const confirm = lastRequest(mockFetch, 3);
    expect(confirm.url).toContain("/public/admissions/application/documents/up-1:confirm");
    expect(confirm.method).toBe("POST");
    expect(confirm.headers.get("X-Application-Token")).toBe("tok");
  });

  it("appends the file part last, after every policy field", async () => {
    await upload();

    const body = (mockFetch.mock.calls[2] as [string, RequestInit])[1].body as FormData;
    expect(Array.from(body.keys())).toEqual(["key", "policy", "x-amz-signature", "file"]);
    expect(body.get("file")).toBeInstanceOf(File);
    expect((body.get("file") as File).name).toBe("birth.pdf");
  });

  it("does not confirm an upload whose request to storage never left the browser", async () => {
    visit("#t=tok");
    mockFetch
      .mockResolvedValueOnce(fetchReply(application()))
      .mockResolvedValueOnce(
        fetchReply({
          upload_id: "up-1",
          upload: { url: S3_URL, expires_at: "2026-12-21T10:00:00Z", fields: { key: "k" } },
        }),
      )
      .mockRejectedValueOnce(new TypeError("network down"));
    renderTrack();
    await screen.findByText("APP-2027-0001");

    fireEvent.change(screen.getByLabelText("Upload Birth certificate"), {
      target: { files: [FILE] },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(/could not upload/i);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });
});

describe("uploading, when the API says no", () => {
  const FILE = new File(["x"], "scan.exe", { type: "application/x-msdownload" });

  it("shows the API's reason for a refused file", async () => {
    visit("#t=tok");
    mockFetch
      .mockResolvedValueOnce(fetchReply(application()))
      .mockResolvedValueOnce(
        fetchError(400, "validation_error", [
          { field: "mime_type", issue: "File type not allowed" },
        ]),
      );
    renderTrack();
    await screen.findByText("APP-2027-0001");

    fireEvent.change(screen.getByLabelText("Upload Birth certificate"), {
      target: { files: [FILE] },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("File type not allowed");
  });

  it("shows the API's message for a refused slot, such as the per-type cap", async () => {
    visit("#t=tok");
    mockFetch
      .mockResolvedValueOnce(fetchReply(application()))
      .mockResolvedValueOnce(fetchError(409, "upload_limit_reached"));
    renderTrack();
    await screen.findByText("APP-2027-0001");

    fireEvent.change(screen.getByLabelText("Upload Birth certificate"), {
      target: { files: [FILE] },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent("Rejected");
  });

  it("asks for a name before uploading an other document, and sends it as the title", async () => {
    visit("#t=tok");
    mockFetch
      .mockResolvedValueOnce(
        fetchReply(application({ required_documents: ["other"], documents: [] })),
      )
      .mockResolvedValueOnce(fetchError(400, "validation_error"));
    renderTrack();
    await screen.findByText("APP-2027-0001");

    fireEvent.change(screen.getByLabelText("Upload Other document"), {
      target: { files: [FILE] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/name the document/i);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Name the document"), {
      target: { value: "Medical letter" },
    });
    fireEvent.change(screen.getByLabelText("Upload Other document"), {
      target: { files: [FILE] },
    });
    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
    expect(lastRequest(mockFetch, 1).body).toMatchObject({
      document_type: "other",
      title: "Medical letter",
    });
  });
});

describe("other documents", () => {
  const FILE = new File(["pdf bytes"], "letter.pdf", { type: "application/pdf" });

  function other(n: number, title: string, status = "pending") {
    return {
      id: `55555555-5555-4555-8555-55555555555${n}`,
      document_type: "other",
      title,
      verification_status: status,
      rejection_reason: "",
    };
  }

  async function show(documents: ReturnType<typeof other>[]) {
    visit("#t=tok");
    mockFetch.mockResolvedValueOnce(
      fetchReply(application({ required_documents: ["other"], documents })),
    );
    renderTrack();
    await screen.findByText("APP-2027-0001");
  }

  it("lists every other document by its name and still offers one more", async () => {
    await show([other(1, "Medical letter", "verified"), other(2, "Custody order")]);

    expect(screen.getByText("Medical letter")).toBeVisible();
    expect(screen.getByText("Custody order")).toBeVisible();
    expect(screen.getByText("Verified")).toBeVisible();
    expect(screen.getByText("Waiting for review")).toBeVisible();
    expect(screen.getAllByLabelText("Upload Other document")).toHaveLength(1);
  });

  it("offers no more once three are waiting or verified", async () => {
    await show([other(1, "One"), other(2, "Two"), other(3, "Three", "verified")]);

    expect(screen.getByText("Three")).toBeVisible();
    expect(screen.queryByLabelText("Upload Other document")).toBeNull();
    expect(screen.queryByLabelText("Name the document")).toBeNull();
  });

  it("does not count a rejected one against the cap", async () => {
    await show([other(1, "One"), other(2, "Two"), other(3, "Three", "rejected")]);

    expect(screen.getByLabelText("Upload Other document")).toBeVisible();
  });

  it("clears the name after a successful upload", async () => {
    await show([]);
    mockFetch
      .mockResolvedValueOnce(
        fetchReply({
          upload_id: "up-1",
          upload: { url: S3_URL, expires_at: "2026-12-21T10:00:00Z", fields: { key: "k" } },
        }),
      )
      .mockResolvedValueOnce({ type: "opaque", ok: false, status: 0 })
      .mockResolvedValueOnce(fetchReply(other(1, "Medical letter")))
      .mockResolvedValueOnce(
        fetchReply(
          application({
            required_documents: ["other"],
            documents: [other(1, "Medical letter")],
          }),
        ),
      );

    fireEvent.change(screen.getByLabelText("Name the document"), {
      target: { value: "Medical letter" },
    });
    fireEvent.change(screen.getByLabelText("Upload Other document"), {
      target: { files: [FILE] },
    });

    expect(await screen.findByText("Medical letter")).toBeVisible();
    await waitFor(() => {
      expect(screen.getByLabelText("Name the document")).toHaveValue("");
    });
  });
});

describe("asking for the link again", () => {
  const CHECK_INBOX = /check your inbox/i;

  async function ask() {
    renderTrack();
    fireEvent.change(await screen.findByLabelText("Application number"), {
      target: { value: "APP-2027-0001" },
    });
    fireEvent.change(screen.getByLabelText("Guardian's email"), {
      target: { value: "ali@example.test" },
    });
    const button = screen.getByRole("button", { name: "Email me my link" });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    fireEvent.click(button);
  }

  it("limits the fields to what the API accepts", async () => {
    renderTrack();

    expect(await screen.findByLabelText("Application number")).toHaveAttribute("maxlength", "30");
    expect(screen.getByLabelText("Guardian's email")).toHaveAttribute("maxlength", "160");
  });

  it("sends the details with the request-link CAPTCHA token and says to check the inbox", async () => {
    mockFetch.mockResolvedValueOnce(fetchReply({ status: "received" }, 202));

    await ask();

    expect(await screen.findByText(CHECK_INBOX)).toBeVisible();
    const request = lastRequest(mockFetch, 0);
    expect(request.url).toContain("/public/admissions/application:request-link");
    expect(request.body).toEqual({
      application_no: "APP-2027-0001",
      guardian_email: "ali@example.test",
    });
    expect(request.headers.get("CF-Turnstile-Response")).toBe(
      "pass:admissions-request-link@localhost",
    );
  });

  it.each([
    ["no such application", () => fetchError(404, "not_found")],
    ["a throttle", () => fetchError(429, "throttled")],
    ["a server error", () => fetchError(500, "server_error")],
  ])("says the same thing after %s, so the answer never reveals a match", async (_name, reply) => {
    mockFetch.mockResolvedValueOnce(reply());

    await ask();

    expect(await screen.findByText(CHECK_INBOX)).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says the same thing when the request never reaches the API", async () => {
    mockFetch.mockRejectedValueOnce(new TypeError("network down"));

    await ask();

    expect(await screen.findByText(CHECK_INBOX)).toBeVisible();
  });
});

describe("the offer", () => {
  it("confirms a place while the offer is open", async () => {
    visit("#t=tok");
    mockFetch
      .mockResolvedValueOnce(fetchReply(offer(DAY)))
      .mockResolvedValueOnce(fetchReply(offer(DAY, true)))
      .mockResolvedValueOnce(fetchReply(offer(DAY, true)));
    renderTrack();

    fireEvent.click(await screen.findByRole("button", { name: "Confirm your place" }));

    expect(await screen.findByText("Your place is confirmed.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm your place" })).toBeNull();
    const request = lastRequest(mockFetch, 1);
    expect(request.url).toContain("/public/admissions/application:confirm-offer");
    expect(request.headers.get("X-Application-Token")).toBe("tok");
    expect(request.headers.get("Idempotency-Key")).toBeTruthy();
  });

  it("hides the confirm button when the application is no longer accepted", async () => {
    visit("#t=tok");
    // A withdrawn application keeps its approved "accepted" decision.
    mockFetch.mockResolvedValueOnce(fetchReply({ ...offer(DAY), status: "withdrawn" }));

    renderTrack();

    await screen.findByText("APP-2027-0001");
    expect(screen.queryByRole("button", { name: "Confirm your place" })).toBeNull();
  });

  it("hides the confirm button once the offer has expired", async () => {
    visit("#t=tok");
    mockFetch.mockResolvedValueOnce(fetchReply(offer(-DAY)));

    renderTrack();

    expect(await screen.findByText("This offer has expired.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm your place" })).toBeNull();
  });
});

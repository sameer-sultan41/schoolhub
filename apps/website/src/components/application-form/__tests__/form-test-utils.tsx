import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { fetchReply } from "../../__tests__/fetch-helpers";
import { ApplicationForm } from "../form";

export const mockFetch = jest.fn();
export const ORIGIN = "https://api.test";

export const CAMPAIGN = {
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

/** Call from a `beforeEach`: a fresh fetch mock and an empty session. */
export function resetForm() {
  mockFetch.mockReset();
  global.fetch = mockFetch;
  window.sessionStorage.clear();
}

/** Campaign list first, then whatever the test queues for the writes. */
export function queue(...replies: unknown[]) {
  queueCampaign(CAMPAIGN, ...replies);
}

export function queueCampaign(campaign: typeof CAMPAIGN, ...replies: unknown[]) {
  mockFetch.mockResolvedValueOnce(fetchReply([campaign]));
  for (const reply of replies) mockFetch.mockResolvedValueOnce(reply);
}

export function renderForm(siteKey = "", campaignId: string | null = null) {
  return render(
    <ApplicationForm
      apiOrigin={ORIGIN}
      siteKey={siteKey}
      tenantSlug="cityschool"
      campaignId={campaignId}
    />,
  );
}

export async function fillRequired() {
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

export async function submit() {
  const button = screen.getByRole("button", { name: "Submit application" });
  await waitFor(() => {
    expect(button).toBeEnabled();
  });
  fireEvent.click(button);
}

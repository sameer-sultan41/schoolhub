import { CLASS_ID } from "@/test-fixtures/academics";

import { campaignRecord } from "../../campaigns/__tests__/campaigns-fixtures";
import { APPLICATION_TRANSITIONS, APPLICATION_STATUSES } from "../applications-constant";
import {
  availableApplicationActions,
  buildTrackingLink,
  isCampaignLate,
  missingApplicationItems,
} from "../applications-helper";
import { applicationRecord, documentRecord } from "./applications-fixtures";

describe("D8 transitions", () => {
  it("mirror the API: terminal states end the line and every target is a known status", () => {
    for (const terminal of ["rejected", "withdrawn", "enrolled", "offer_lapsed"] as const) {
      expect(APPLICATION_TRANSITIONS[terminal]).toEqual([]);
    }
    for (const status of APPLICATION_STATUSES) {
      for (const target of APPLICATION_TRANSITIONS[status]) {
        expect(APPLICATION_STATUSES).toContain(target);
      }
    }
    expect(APPLICATION_TRANSITIONS.decision_pending).toEqual(
      expect.arrayContaining(["accepted", "rejected", "waitlisted"]),
    );
  });
});

describe("availableApplicationActions", () => {
  it.each([
    ["draft", ["submit", "withdraw", "reissueToken"]],
    ["submitted", ["review", "withdraw", "reissueToken"]],
    ["documents_pending", ["review", "withdraw", "reissueToken"]],
    ["under_review", ["draftDecision", "withdraw", "reissueToken"]],
    ["waitlisted", ["draftDecision", "withdraw", "reissueToken"]],
    ["interview_scheduled", ["withdraw", "reissueToken"]],
    ["decision_pending", ["withdraw", "reissueToken"]],
    ["accepted", ["withdraw", "reissueToken"]],
    ["rejected", []],
    ["withdrawn", []],
    ["enrolled", []],
    ["offer_lapsed", []],
  ] as const)("%s offers %j", (status, expected) => {
    expect(availableApplicationActions(status)).toEqual(expected);
  });
});

describe("missingApplicationItems", () => {
  const campaign = campaignRecord({
    form_schema: {
      fields: [{ key: "previous_school", label: "Previous school", type: "text", required: true }],
    },
    required_documents: ["birth_certificate"],
  });
  const verified = documentRecord({ verification_status: "verified" });

  it("is empty for a complete application", () => {
    expect(
      missingApplicationItems({
        application: applicationRecord(),
        campaign,
        documents: [verified],
      }),
    ).toEqual([]);
  });

  it("names a blank required field, an unanswered required question and an unverified document", () => {
    const missing = missingApplicationItems({
      application: applicationRecord({ guardian_phone: "", form_data: {}, class_id: CLASS_ID }),
      campaign,
      documents: [documentRecord({ verification_status: "pending" })],
    });
    expect(missing).toEqual([
      { kind: "field", key: "guardian_phone" },
      { kind: "answer", key: "previous_school", label: "Previous school" },
      { kind: "document", documentType: "birth_certificate" },
    ]);
  });

  it("does not count a rejected document", () => {
    const missing = missingApplicationItems({
      application: applicationRecord(),
      campaign,
      documents: [documentRecord({ verification_status: "rejected" })],
    });
    expect(missing).toEqual([{ kind: "document", documentType: "birth_certificate" }]);
  });
});

describe("isCampaignLate", () => {
  const open = campaignRecord({ status: "open", start_date: "2027-01-01", end_date: "2027-03-31" });

  it("is false inside the window of an open campaign", () => {
    expect(isCampaignLate(open, "2027-02-01")).toBe(false);
    expect(isCampaignLate(open, "2027-01-01")).toBe(false);
    expect(isCampaignLate(open, "2027-03-31")).toBe(false);
  });

  it("is true outside the window, or when the campaign is not open", () => {
    expect(isCampaignLate(open, "2027-04-01")).toBe(true);
    expect(isCampaignLate(open, "2026-12-31")).toBe(true);
    expect(isCampaignLate({ ...open, status: "closed" }, "2027-02-01")).toBe(true);
  });
});

describe("buildTrackingLink", () => {
  it("puts the token in the fragment, which a browser never sends to a server", () => {
    const link = buildTrackingLink({
      protocol: "https:",
      slug: "city-school",
      platformDomain: "schoolhub.test",
      token: "tok_abc",
    });
    expect(link).toBe("https://city-school.schoolhub.test/admissions/track#token=tok_abc");
  });
});

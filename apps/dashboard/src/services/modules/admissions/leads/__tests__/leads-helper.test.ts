import { localInputToIso } from "@/lib/helpers";

import {
  buildConvertLeadInput,
  buildLeadStageInput,
  isLeadConvertible,
  isLeadStageEditable,
  isFollowUpOnlyLead,
  leadToStageValues,
  toLeadQueryParams,
} from "../leads-helper";
import { createConvertLeadSchema, LEAD_FORM_MESSAGE_KEYS, leadStageSchema } from "../leads.schema";
import { leadRecord } from "./leads-fixtures";

const CAMPAIGN_ID = "6a1f2e3d-4c5b-4a69-8778-9f0e1d2c3b4a";

describe("leads-helper", () => {
  it("sends the filters the API names", () => {
    expect(
      toLeadQueryParams({
        stage: "engaged",
        campaignId: "c-1",
        owner: "u-1",
        followUpBy: "2027-01-01",
      }),
    ).toEqual({
      stage: "engaged",
      admission_campaign_id: "c-1",
      owner: "u-1",
      next_follow_up_at__lte: "2027-01-01",
    });
  });

  it("converts only a new, contacted or engaged lead; a missing stage reads as new", () => {
    expect(isLeadConvertible({ stage: undefined })).toBe(true);
    expect(isLeadConvertible({ stage: "engaged" })).toBe(true);
    expect(isLeadConvertible({ stage: "lost" })).toBe(false);
    expect(isLeadConvertible({ stage: "application_started" })).toBe(false);
    expect(isLeadConvertible({ stage: "converted" })).toBe(false);
  });

  it("edits every stage but converted, and an application_started lead only its follow-up", () => {
    expect(isLeadStageEditable({ stage: "lost" })).toBe(true);
    expect(isLeadStageEditable({ stage: "application_started" })).toBe(true);
    expect(isLeadStageEditable({ stage: "converted" })).toBe(false);
    expect(isFollowUpOnlyLead({ stage: "application_started" })).toBe(true);
    expect(isFollowUpOnlyLead({ stage: "contacted" })).toBe(false);
  });

  it("prefills a stage the form cannot set as contacted, and a missing follow-up as blank", () => {
    expect(
      leadToStageValues(leadRecord({ stage: "application_started", next_follow_up_at: null })),
    ).toEqual({ stage: "contacted", lost_reason: "", next_follow_up_at: "" });
  });

  it("sends a reason only with lost, and a cleared follow-up as null", () => {
    const dirty = { stage: true, next_follow_up_at: true };
    expect(
      buildLeadStageInput({ stage: "engaged", lost_reason: "stale", next_follow_up_at: "" }, dirty),
    ).toEqual({ stage: "engaged", next_follow_up_at: null });
    expect(
      buildLeadStageInput({ stage: "lost", lost_reason: " Fees ", next_follow_up_at: "" }, dirty),
    ).toEqual({ stage: "lost", lost_reason: "Fees", next_follow_up_at: null });
  });

  it("leaves the follow-up out unless it was changed, so a stage move does not re-arm the reminder", () => {
    const values = {
      stage: "engaged" as const,
      lost_reason: "",
      next_follow_up_at: "2099-01-10T09:00",
    };
    expect(buildLeadStageInput(values, { stage: true })).toEqual({ stage: "engaged" });
    expect(buildLeadStageInput(values, { stage: true, next_follow_up_at: true })).toEqual({
      stage: "engaged",
      next_follow_up_at: localInputToIso("2099-01-10T09:00"),
    });
  });

  it("sends the convert's optional fields only when picked", () => {
    expect(
      buildConvertLeadInput({
        admission_campaign_id: CAMPAIGN_ID,
        campus_id: "",
        class_id: "",
        applicant_dob: "",
      }),
    ).toEqual({ admission_campaign_id: CAMPAIGN_ID });
    expect(
      buildConvertLeadInput({
        admission_campaign_id: CAMPAIGN_ID,
        campus_id: "campus-1",
        class_id: "class-1",
        applicant_dob: "2019-04-01",
      }),
    ).toEqual({
      admission_campaign_id: CAMPAIGN_ID,
      campus_id: "campus-1",
      class_id: "class-1",
      applicant_dob: "2019-04-01",
    });
  });
});

describe("leads.schema", () => {
  it("needs a reason to lose a lead", () => {
    const lost = leadStageSchema.safeParse({
      stage: "lost",
      lost_reason: "",
      next_follow_up_at: "",
    });
    expect(lost.success).toBe(false);
    expect(
      leadStageSchema.safeParse({ stage: "lost", lost_reason: "Fees", next_follow_up_at: "" })
        .success,
    ).toBe(true);
  });

  it("asks for the class and date of birth only when the lead lacks them", () => {
    const values = {
      admission_campaign_id: CAMPAIGN_ID,
      campus_id: "",
      class_id: "",
      applicant_dob: "",
    };
    const needsBoth = createConvertLeadSchema(LEAD_FORM_MESSAGE_KEYS, {
      classId: true,
      applicantDob: true,
      needsCampus: false,
    });
    const result = needsBoth.safeParse(values);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual([
      "class_id",
      "applicant_dob",
    ]);
    const needsNeither = createConvertLeadSchema(LEAD_FORM_MESSAGE_KEYS, {
      classId: false,
      applicantDob: false,
      needsCampus: false,
    });
    expect(needsNeither.safeParse(values).success).toBe(true);
  });

  it("requires a campus only when the campaign is school-wide", () => {
    const values = {
      admission_campaign_id: CAMPAIGN_ID,
      campus_id: "",
      class_id: "",
      applicant_dob: "",
    };
    const schoolWide = createConvertLeadSchema(LEAD_FORM_MESSAGE_KEYS, {
      classId: false,
      applicantDob: false,
      needsCampus: true,
    });
    const result = schoolWide.safeParse(values);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual(["campus_id"]);
    expect(schoolWide.safeParse({ ...values, campus_id: "campus-1" }).success).toBe(true);

    const ownCampus = createConvertLeadSchema(LEAD_FORM_MESSAGE_KEYS, {
      classId: false,
      applicantDob: false,
      needsCampus: false,
    });
    expect(ownCampus.safeParse(values).success).toBe(true);
  });
});

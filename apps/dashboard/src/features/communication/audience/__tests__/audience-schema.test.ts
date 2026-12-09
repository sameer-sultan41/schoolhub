import { z } from "zod";

import {
  AUDIENCE_DEFAULTS,
  audienceToFormValues,
  buildAudience,
  refineAudience,
} from "../audience-schema";

const MESSAGES = {
  typeRequired: "Choose who this goes to.",
  classRequired: "Choose at least one class.",
  sectionRequired: "Choose at least one section.",
};

const schema = z
  .object({
    audience_type: z.union([
      z.enum(["all", "staff", "students", "guardians", "class", "section"]),
      z.literal(""),
    ]),
    class_ids: z.array(z.string()),
    section_class_id: z.string(),
    section_ids: z.array(z.string()),
  })
  .superRefine((values, ctx) => {
    refineAudience(values, ctx, MESSAGES);
  });

function issues(values: Parameters<typeof refineAudience>[0]) {
  const result = schema.safeParse(values);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe("buildAudience", () => {
  it("sends no audience_filter for an audience that needs none", () => {
    expect(buildAudience({ ...AUDIENCE_DEFAULTS, audience_type: "all" })).toEqual({
      audience_type: "all",
    });
    expect(buildAudience({ ...AUDIENCE_DEFAULTS, audience_type: "guardians" })).toEqual({
      audience_type: "guardians",
    });
  });

  it("sends only section_ids for a section audience, never a stale class_ids", () => {
    expect(
      buildAudience({
        audience_type: "section",
        class_ids: ["stale-class"],
        section_class_id: "k1",
        section_ids: ["s1", "s2"],
      }),
    ).toEqual({ audience_type: "section", audience_filter: { section_ids: ["s1", "s2"] } });
  });

  it("sends only class_ids for a class audience", () => {
    expect(
      buildAudience({
        audience_type: "class",
        class_ids: ["k1"],
        section_class_id: "k2",
        section_ids: ["stale-section"],
      }),
    ).toEqual({ audience_type: "class", audience_filter: { class_ids: ["k1"] } });
  });
});

describe("refineAudience", () => {
  it("needs a class for a class audience and a section for a section audience", () => {
    expect(issues({ ...AUDIENCE_DEFAULTS, audience_type: "class" })).toEqual([
      MESSAGES.classRequired,
    ]);
    expect(issues({ ...AUDIENCE_DEFAULTS, audience_type: "section" })).toEqual([
      MESSAGES.sectionRequired,
    ]);
    expect(issues({ ...AUDIENCE_DEFAULTS, audience_type: "class", class_ids: ["k1"] })).toEqual([]);
  });

  it("needs a type to be chosen", () => {
    expect(issues({ ...AUDIENCE_DEFAULTS, audience_type: "" })).toEqual([MESSAGES.typeRequired]);
  });
});

describe("audienceToFormValues", () => {
  it("prefills the ids the saved type reads", () => {
    expect(
      audienceToFormValues({ audience_type: "section", audience_filter: { section_ids: ["s1"] } }),
    ).toEqual({
      audience_type: "section",
      class_ids: [],
      section_class_id: "",
      section_ids: ["s1"],
    });
  });

  it("leaves a custom audience unchosen, so the author picks again", () => {
    expect(
      audienceToFormValues({ audience_type: "custom", audience_filter: { user_ids: ["u1"] } }),
    ).toEqual({ ...AUDIENCE_DEFAULTS, audience_type: "" });
  });
});

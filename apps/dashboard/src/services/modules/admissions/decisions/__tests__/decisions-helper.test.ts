import { buildEnrollInput, parseDecisionActions, splitApplicantName } from "../decisions-helper";
import { NEW_GUARDIAN_CHOICE } from "../decisions-constant";

const BASE = {
  first_name: "Ali",
  last_name: "Raza",
  gender: "male",
  campus_id: "",
  section_id: "sec",
  admission_date: "2027-04-01",
  roll_number: "",
  relationship: "mother",
  guardian_choice: "g1",
  new_guardian_first_name: "",
  new_guardian_last_name: "",
  new_guardian_phone: "",
  new_guardian_email: "",
  duplicate_override_reason: "",
};

describe("decision helpers", () => {
  it("keeps the actions the client knows and drops the rest", () => {
    expect(parseDecisionActions(["approve", "confirm_offer", "enroll", "x"])).toEqual([
      "approve",
      "confirmOffer",
      "enroll",
    ]);
  });

  it("splits the applicant's name at the last word", () => {
    expect(splitApplicantName("Ali Raza")).toEqual({ first_name: "Ali", last_name: "Raza" });
    expect(splitApplicantName("Muhammad Ali Raza")).toEqual({
      first_name: "Muhammad Ali",
      last_name: "Raza",
    });
    expect(splitApplicantName("Ali")).toEqual({ first_name: "Ali", last_name: "" });
    expect(splitApplicantName("  ")).toEqual({ first_name: "", last_name: "" });
  });

  it("links an existing guardian, and sends the campus only when chosen", () => {
    const linked = buildEnrollInput(BASE);
    expect(linked).toMatchObject({ guardian_id: "g1", gender: "male", relationship: "mother" });
    expect(linked).not.toHaveProperty("new_guardian");
    expect(linked).not.toHaveProperty("campus_id");
    expect(buildEnrollInput({ ...BASE, campus_id: "c1" })).toMatchObject({ campus_id: "c1" });
  });

  it("creates a new guardian, with the email only when given", () => {
    const values = {
      ...BASE,
      guardian_choice: NEW_GUARDIAN_CHOICE,
      new_guardian_first_name: "Sara",
      new_guardian_last_name: "Raza",
      new_guardian_phone: "+923001234567",
    };
    const bare = buildEnrollInput(values);
    expect(bare).not.toHaveProperty("guardian_id");
    expect(bare.new_guardian).toEqual({
      first_name: "Sara",
      last_name: "Raza",
      phone: "+923001234567",
    });
    expect(
      buildEnrollInput({ ...values, new_guardian_email: "s@example.com" }).new_guardian,
    ).toMatchObject({ email: "s@example.com" });
  });

  it("falls back to the neutral gender and relationship for an unknown value", () => {
    expect(buildEnrollInput({ ...BASE, gender: "?", relationship: "?" })).toMatchObject({
      gender: "unspecified",
      relationship: "other",
    });
  });
});

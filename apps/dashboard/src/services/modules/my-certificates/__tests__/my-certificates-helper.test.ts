import { AYESHA_ID } from "@/test-fixtures/portal";
import {
  certificateState,
  isBeingPrepared,
  requestedFields,
  toRequestBody,
} from "../my-certificates-helper";
import { createMyCertificateRequestSchema } from "../my-certificates.schema";
import {
  BONAFIDE_ID,
  certificateOption,
  issuedToMe,
  myCertificate,
} from "./my-certificates-fixtures";

describe("certificateState", () => {
  it("is the document's status", () => {
    expect(certificateState(myCertificate({ status: "rejected" }))).toBe("rejected");
  });

  it("is revoked for an issued certificate the school revoked", () => {
    expect(certificateState(issuedToMe({ is_revoked: true, can_download: false }))).toBe("revoked");
  });
});

describe("isBeingPrepared", () => {
  it("is true only while an issued certificate has no PDF", () => {
    expect(isBeingPrepared(issuedToMe({ can_download: false }))).toBe(true);
    expect(isBeingPrepared(issuedToMe())).toBe(false);
    expect(isBeingPrepared(issuedToMe({ can_download: false, is_revoked: true }))).toBe(false);
    expect(isBeingPrepared(myCertificate())).toBe(false);
  });
});

describe("requestedFields", () => {
  it("adds the purpose only when the API asks for it", () => {
    const keys = (option?: ReturnType<typeof certificateOption>) =>
      requestedFields(option).map(({ key }) => key);

    expect(keys(certificateOption())).toEqual(["manual.address", "manual.passport"]);
    expect(keys(certificateOption({ purpose_required: true }))).toContain("document.purpose");
    expect(keys(undefined)).toEqual([]);
  });
});

describe("toRequestBody", () => {
  it("names each field with the API's key and trims it", () => {
    expect(
      toRequestBody(AYESHA_ID, {
        template_id: BONAFIDE_ID,
        purpose: " Visa ",
        manual: { address: " Lahore " },
      }),
    ).toEqual({
      student_id: AYESHA_ID,
      template_id: BONAFIDE_ID,
      purpose: "Visa",
      manual: { "manual.address": "Lahore" },
    });
  });
});

describe("createMyCertificateRequestSchema", () => {
  const blanksOf = (
    option: ReturnType<typeof certificateOption>,
    manual: Record<string, string>,
  ) => {
    const result = createMyCertificateRequestSchema({ required: "Needed" }, [option]).safeParse({
      template_id: BONAFIDE_ID,
      purpose: " ",
      manual,
    });
    return result.success ? [] : result.error.issues.map(({ path }) => path.join("."));
  };

  it("refuses every required blank at once, spaces included", () => {
    expect(blanksOf(certificateOption({ purpose_required: true }), { address: "  " })).toEqual([
      "manual.address",
      "purpose",
    ]);
  });

  it("accepts a blank that is optional", () => {
    expect(blanksOf(certificateOption(), { address: "Lahore", passport: "" })).toEqual([]);
  });
});

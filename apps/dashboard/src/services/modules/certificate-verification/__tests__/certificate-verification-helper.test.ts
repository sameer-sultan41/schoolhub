import { ApiError } from "@schoolhub/api-client";

import {
  certificateOutcome,
  failedCheckOutcome,
  readVerificationCode,
} from "../certificate-verification-helper";
import { createVerificationSchema } from "../certificate-verification.schema";
import type { PublicCertificateStatus } from "../certificate-verification-type";
import { publicCertificate, VERIFICATION_CODE } from "./certificate-verification-fixtures";

function apiError(status: number, code: string) {
  return new ApiError({ code, message: "Refused.", status, url: "/public/certificates:verify" });
}

describe("readVerificationCode", () => {
  it.each([
    ["the code", VERIFICATION_CODE],
    ["the printed link", `https://app.schoolhub.test/verify?code=${VERIFICATION_CODE}`],
    ["a link with more after the code", `/verify?lang=ur&code=${VERIFICATION_CODE}&x=1#top`],
    [
      "a code broken over two lines",
      `${VERIFICATION_CODE.slice(0, 20)}\n ${VERIFICATION_CODE.slice(20)}`,
    ],
    ["a code pasted with direction marks", `\u200f${VERIFICATION_CODE}\u202c`],
  ])("finds the code in %s", (_name, input) => {
    expect(readVerificationCode(input)).toBe(VERIFICATION_CODE);
  });

  it.each(["", "   ", "https://app.schoolhub.test/verify?code="])(
    "reads no code in %j",
    (input) => {
      expect(readVerificationCode(input)).toBe("");
    },
  );
});

describe("createVerificationSchema", () => {
  const schema = createVerificationSchema({ required: "Enter the code." });

  it("refuses a field with no code in it, and leaves judging a code to the server", () => {
    expect(schema.safeParse({ code: " \u200f " }).error?.issues[0]?.message).toBe(
      "Enter the code.",
    );
    expect(schema.safeParse({ code: "not-a-real-code" }).success).toBe(true);
  });
});

describe("certificateOutcome", () => {
  it.each<PublicCertificateStatus>(["valid", "expired", "revoked"])("passes on %s", (status) => {
    expect(certificateOutcome(publicCertificate({ status }))).toBe(status);
  });

  it("gives no verdict for a status it does not know", () => {
    const suspended = "suspended" as PublicCertificateStatus;
    expect(certificateOutcome(publicCertificate({ status: suspended }))).toBe("unavailable");
  });
});

describe("failedCheckOutcome", () => {
  it.each([
    [404, "not_found", "not_found"],
    [429, "rate_limited", "too_many"],
    [0, "network_error", "unavailable"],
    [500, "server_error", "unavailable"],
    [502, "server_error", "unavailable"],
    [401, "unauthenticated", "unavailable"],
    [403, "tenant_suspended", "unavailable"],
  ])("a %i is %s", (status, code, outcome) => {
    expect(failedCheckOutcome(apiError(status, code))).toBe(outcome);
  });

  it("an error of any other kind is a check that did not happen", () => {
    expect(failedCheckOutcome(new TypeError("broken"))).toBe("unavailable");
  });
});

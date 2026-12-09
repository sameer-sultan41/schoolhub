import {
  isSubjectless,
  placeholdersIn,
  smsSegments,
  templateKey,
} from "../notification-templates-helper";

describe("placeholdersIn", () => {
  it("reads placeholders with and without inner spaces, dots included, each once", () => {
    expect(placeholdersIn("{{ a.b }} {{c}} {{ a.b }}")).toEqual(["a.b", "c"]);
  });

  it("ignores text that is not a placeholder", () => {
    expect(placeholdersIn("{ a } {{ }} {{ a-b }}")).toEqual([]);
  });
});

describe("smsSegments", () => {
  it("is one GSM-7 part at 160 characters and two at 161", () => {
    expect(smsSegments("a".repeat(160))).toEqual({ encoding: "gsm7", length: 160, segments: 1 });
    expect(smsSegments("a".repeat(161))).toEqual({ encoding: "gsm7", length: 161, segments: 2 });
  });

  it("counts a GSM extension character as two", () => {
    expect(smsSegments("\u20ac").length).toBe(2);
  });

  it("is one Unicode part at 70 characters and two at 71", () => {
    expect(smsSegments("ا".repeat(70))).toEqual({ encoding: "unicode", length: 70, segments: 1 });
    expect(smsSegments("ا".repeat(71))).toEqual({ encoding: "unicode", length: 71, segments: 2 });
  });

  it("counts an emoji as two UTF-16 units, so 35 of them fill one Unicode part", () => {
    expect(smsSegments("\u{1F600}".repeat(35))).toEqual({
      encoding: "unicode",
      length: 70,
      segments: 1,
    });
    expect(smsSegments(`${"\u{1F600}".repeat(35)}a`)).toEqual({
      encoding: "unicode",
      length: 71,
      segments: 2,
    });
  });

  it("is zero parts when empty", () => {
    expect(smsSegments("").segments).toBe(0);
  });
});

describe("isSubjectless and templateKey", () => {
  it("names sms and whatsapp subjectless, email not", () => {
    expect(isSubjectless("sms")).toBe(true);
    expect(isSubjectless("whatsapp")).toBe(true);
    expect(isSubjectless("email")).toBe(false);
  });

  it("keys a row on code and channel", () => {
    expect(templateKey("x.y", "sms")).toBe("x.y:sms");
  });
});

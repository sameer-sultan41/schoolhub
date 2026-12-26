import { addIsoDays, expiryState, expiryWarningLimit, isBlankOrMonth } from "../transport";

describe("transport expiry dates", () => {
  const today = "2026-12-25";

  it("adds days across a month and a year", () => {
    expect(addIsoDays(today, 30)).toBe("2027-01-24");
    expect(expiryWarningLimit(today)).toBe("2027-01-24");
  });

  it("is still good on its last day, and due for the 30 days before it passes", () => {
    expect(expiryState("2026-12-24", today)).toBe("expired");
    expect(expiryState(today, today)).toBe("due");
    expect(expiryState("2027-01-24", today)).toBe("due");
    expect(expiryState("2027-01-25", today)).toBe("valid");
  });
});

it.each([
  ["", true],
  ["2026-10", true],
  ["2026-13", false],
  ["2026-1", false],
  ["October 2026", false],
])("takes %p as a month or a blank: %p", (value, expected) => {
  expect(isBlankOrMonth(value)).toBe(expected);
});

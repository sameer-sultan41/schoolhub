import { fromHundredths, multiplyHundredths, normalizeDecimal, toHundredths } from "../hundredths";

describe("hundredths", () => {
  it.each([
    ["10", 1000n],
    ["0.5", 50n],
    [" 9999999999.99 ", 999999999999n],
  ])("reads %j as whole hundredths", (value, expected) => {
    expect(toHundredths(value)).toBe(expected);
  });

  it.each(["", "abc", "-1", "1.234", "1,000"])("reads %j as no amount", (value) => {
    expect(toHundredths(value)).toBeNull();
  });

  it.each([
    [0n, "0.00"],
    [5n, "0.05"],
    [123456n, "1234.56"],
  ])("writes %s hundredths with two decimals", (value, expected) => {
    expect(fromHundredths(value)).toBe(expected);
  });

  it("rounds a product half up to a hundredth", () => {
    // 0.05 x 0.10 = 0.005, and 0.04 x 0.10 = 0.004.
    expect(multiplyHundredths(5n, 10n)).toBe(1n);
    expect(multiplyHundredths(4n, 10n)).toBe(0n);
  });

  it("stays exact above the largest safe integer", () => {
    // 9,999,999.99 x 99,999.99 = 999,999,899,000.0001.
    expect(multiplyHundredths(999999999n, 9999999n)).toBe(99999989900000n);
  });

  it("writes the same amount the same way, and leaves other text alone", () => {
    expect(normalizeDecimal("10")).toBe("10.00");
    expect(normalizeDecimal("10.5 ")).toBe("10.50");
    expect(normalizeDecimal(" x ")).toBe("x");
  });
});

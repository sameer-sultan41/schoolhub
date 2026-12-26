import {
  addQuantities,
  fromHundredths,
  isPositiveQuantity,
  isQuantity,
  negateQuantity,
  toHundredths,
  toQuantityInput,
} from "../quantity";

describe("quantity", () => {
  it.each([
    ["12.50", 1250],
    ["-0.05", -5],
    ["7", 700],
    ["7.5", 750],
    ["-0.00", 0],
    ["", null],
    ["1.234", null],
    ["ten", null],
  ])("reads %p as whole hundredths", (text, hundredths) => {
    expect(toHundredths(text)).toBe(hundredths);
  });

  it.each([
    [1250, "12.50"],
    [-5, "-0.05"],
    [0, "0.00"],
  ])("writes %p hundredths as the API's decimal string", (hundredths, text) => {
    expect(fromHundredths(hundredths)).toBe(text);
  });

  it("adds without a float error", () => {
    expect(addQuantities("0.10", "0.20")).toBe("0.30");
    expect(addQuantities("9999999999.99", "-0.01")).toBe("9999999999.98");
  });

  it("turns the sign of an amount", () => {
    expect(negateQuantity("4.5")).toBe("-4.50");
    expect(negateQuantity("-4.50")).toBe("4.50");
  });

  it("takes zero as a quantity, but not as a positive one", () => {
    expect(isQuantity("0")).toBe(true);
    expect(isPositiveQuantity("0.00")).toBe(false);
    expect(isPositiveQuantity(" 0.01 ")).toBe(true);
    expect(isQuantity("-1")).toBe(false);
  });

  it.each([
    ["5.00", "5"],
    ["2.50", "2.5"],
    ["100", "100"],
    ["0.00", "0"],
  ])("shows %p as a person types it", (value, input) => {
    expect(toQuantityInput(value)).toBe(input);
  });
});

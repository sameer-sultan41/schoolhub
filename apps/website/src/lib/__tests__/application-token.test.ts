import {
  clearApplicationToken,
  readApplicationToken,
  storeApplicationToken,
  trackingHref,
} from "../application-token";

beforeEach(() => {
  window.sessionStorage.clear();
});

describe("application token", () => {
  it("stores the token per school, in sessionStorage only", () => {
    storeApplicationToken("cityschool", "tok-1");

    expect(readApplicationToken("cityschool")).toBe("tok-1");
    expect(readApplicationToken("greenvalley")).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });

  it("clears it", () => {
    storeApplicationToken("cityschool", "tok-1");
    clearApplicationToken("cityschool");
    expect(readApplicationToken("cityschool")).toBeNull();
  });

  it("carries the token in the URL fragment, never the path or query", () => {
    expect(trackingHref("a b/c")).toBe("/admissions/track#t=a%20b%2Fc");
  });

  it("survives storage that refuses", () => {
    const refuse = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readApplicationToken("cityschool")).toBeNull();
    refuse.mockRestore();
    const refuseSet = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => {
      storeApplicationToken("cityschool", "t");
    }).not.toThrow();
    refuseSet.mockRestore();
    const refuseRemove = jest.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => {
      clearApplicationToken("cityschool");
    }).not.toThrow();
    refuseRemove.mockRestore();
  });
});

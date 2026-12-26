import { dayInZone, endOfDayInZone, isTimeZone, todayInZone } from "../school-day";

describe("dayInZone", () => {
  it.each([
    ["Asia/Karachi", "2026-12-11"],
    ["America/New_York", "2026-12-10"],
  ])("is the day at a school in %s", (timeZone, day) => {
    expect(dayInZone("2026-12-10T20:00:00Z", timeZone)).toBe(day);
  });

  it("gives back a value that isn't a date", () => {
    expect(dayInZone("soon", "Asia/Karachi")).toBe("soon");
  });
});

describe("todayInZone", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("is the school's day while it is still yesterday elsewhere", () => {
    jest.useFakeTimers({ now: new Date("2026-12-10T20:00:00Z") });

    expect(todayInZone("Asia/Karachi")).toBe("2026-12-11");
    expect(todayInZone("America/New_York")).toBe("2026-12-10");
  });
});

describe("endOfDayInZone", () => {
  it.each([
    ["2027-01-31", "Asia/Karachi", "2027-01-31T18:59:59.000Z"],
    ["2027-01-31", "UTC", "2027-01-31T23:59:59.000Z"],
    // The clocks go back a few hours after this day ends, so the first offset read is the new one.
    ["2027-04-03", "Pacific/Auckland", "2027-04-03T10:59:59.000Z"],
    // The clocks go forward on 14 March 2027 and back on 7 November 2027.
    ["2027-03-14", "America/New_York", "2027-03-15T03:59:59.000Z"],
    ["2027-11-07", "America/New_York", "2027-11-08T04:59:59.000Z"],
  ])("ends %s in %s at %s", (day, timeZone, instant) => {
    expect(endOfDayInZone(day, timeZone)).toBe(instant);
  });
});

describe("isTimeZone", () => {
  it("refuses a name the browser doesn't know", () => {
    expect(isTimeZone("Asia/Karachi")).toBe(true);
    expect(isTimeZone("Mars/Base")).toBe(false);
    expect(isTimeZone("")).toBe(false);
  });
});

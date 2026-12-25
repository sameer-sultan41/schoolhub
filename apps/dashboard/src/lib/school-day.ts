/** Calendar days in the school's time zone. An issue or expiry time is an instant, and the day it
 * falls on is the school's, never the browser's (L158). */

function partsIn(instant: Date, timeZone: string | undefined) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);
  return (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
}

/** Whether this browser can convert to `timeZone`; an unknown name makes `Intl` throw. */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone !== "";
  } catch {
    return false;
  }
}

/** The `YYYY-MM-DD` day `instant` falls on in `timeZone` (the browser's when undefined); a value
 * that isn't a date comes back as it was. */
export function dayInZone(instant: string, timeZone: string | undefined): string {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return instant;
  const part = partsIn(date, timeZone);
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Today's `YYYY-MM-DD` in `timeZone` (the browser's when undefined). */
export function todayInZone(timeZone: string | undefined): string {
  return dayInZone(new Date().toISOString(), timeZone);
}

/** How far `timeZone`'s clock is ahead of UTC at a whole-second `instant`. */
function offsetMs(instant: number, timeZone: string): number {
  const part = partsIn(new Date(instant), timeZone);
  const clock = Date.UTC(
    Number(part("year")),
    Number(part("month")) - 1,
    Number(part("day")),
    Number(part("hour")),
    Number(part("minute")),
    Number(part("second")),
  );
  return clock - instant;
}

/** The last second of a `YYYY-MM-DD` day in `timeZone`, as the API's timestamp. */
export function endOfDayInZone(day: string, timeZone: string): string {
  const clock = Date.parse(`${day}T23:59:59Z`);
  const estimate = clock - offsetMs(clock, timeZone);
  // Read again at the estimate: the clocks may change between the two.
  return new Date(clock - offsetMs(estimate, timeZone)).toISOString();
}

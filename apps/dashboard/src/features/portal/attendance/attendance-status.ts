import type { AttendanceStatus } from "@/services";

/** Every status the API can send, to its message key under `portal.attendance`. Typed over
 * the generated enum so a new status is a compile error here, not a blank label (L32). */
export const ATTENDANCE_STATUS_LABEL_KEY: Record<AttendanceStatus, `status.${AttendanceStatus}`> = {
  present: "status.present",
  absent: "status.absent",
  late: "status.late",
  half_day: "status.half_day",
  excused: "status.excused",
  on_leave: "status.on_leave",
};

/** The fill for each status, on the calendar cell itself: a calendar with nothing to click renders
 * no day buttons. Also the legend's swatch. Theme tokens only. */
export const ATTENDANCE_STATUS_DAY_CLASS: Record<AttendanceStatus, string> = {
  present: "bg-success text-success-foreground",
  absent: "bg-destructive text-destructive-foreground",
  late: "bg-warning text-warning-foreground",
  half_day: "bg-warning text-warning-foreground",
  excused: "bg-secondary text-secondary-foreground",
  on_leave: "bg-rose text-rose-foreground",
};

/** The status a day shows when it has several rows (period mode): the most concerning one. */
export const ATTENDANCE_STATUS_SEVERITY: Record<AttendanceStatus, number> = {
  present: 0,
  on_leave: 1,
  excused: 2,
  half_day: 3,
  late: 4,
  absent: 5,
};

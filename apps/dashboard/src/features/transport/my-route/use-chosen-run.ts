"use client";

import { useEffect, useState } from "react";
import { focusManager } from "@tanstack/react-query";
import { format } from "date-fns";

import type { RouteRecord, TripShift } from "@/services";
import { tripAt, tripsOf } from "@/services/modules/transport/routes/routes-helper";

/** The day and the hour, both by the device's own clock. */
function readClock() {
  const now = new Date();
  return { day: format(now, "yyyy-MM-dd"), hour: now.getHours() };
}

/** The run on screen: the one picked today, else the next one by the clock. The clock is read
 * again whenever someone comes back to the page. */
export function useChosenRun(route: RouteRecord) {
  const [clock, setClock] = useState(readClock);
  const [picked, setPicked] = useState<{ shift: TripShift; day: string } | null>(null);

  useEffect(
    () =>
      focusManager.subscribe((isFocused) => {
        if (isFocused) setClock(readClock());
      }),
    [],
  );

  const next = tripAt(route, clock.hour);
  // The route's shift can change under the page.
  const isPickValid = picked?.day === clock.day && tripsOf(route).includes(picked.shift);
  return {
    shift: isPickValid ? picked.shift : next,
    pick: (shift: TripShift) => {
      // The day may have changed since the page last read the clock.
      const now = readClock();
      setClock(now);
      setPicked({ shift, day: now.day });
    },
  };
}

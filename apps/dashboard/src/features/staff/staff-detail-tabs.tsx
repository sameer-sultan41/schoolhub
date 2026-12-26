"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Tabs, TabsContent } from "@schoolhub/ui";

import { ResponsiveSheetBody } from "@/components/responsive-dialog";
import { ResponsiveTabsList } from "@/components/responsive-tabs-list";

/** A tab of the staff detail sheet beside the details. */
export interface StaffDetailExtraTab {
  id: string;
  label: string;
  render: (staffId: string) => ReactNode;
}

const StaffDetailTabsContext = createContext<readonly StaffDetailExtraTab[]>([]);

/**
 * The staff detail sheet's extension point: a feature that owns more about a staff member (HR's
 * history timeline) provides its tabs here, from the route, so the staff feature imports none of
 * it. Nested providers add up, the outer one's tabs first.
 */
export function StaffDetailTabsProvider({
  tabs,
  children,
}: {
  tabs: readonly StaffDetailExtraTab[];
  children: ReactNode;
}) {
  const outer = useContext(StaffDetailTabsContext);
  const all = useMemo(() => [...outer, ...tabs], [outer, tabs]);
  return <StaffDetailTabsContext value={all}>{children}</StaffDetailTabsContext>;
}

const DETAILS_TAB = "details";
const BODY_CLASS = "flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-3 md:gap-6 md:px-6 md:py-5";

/**
 * The sheet's body: the details alone, or, when there are other tabs, the details as the first of
 * them. The staff feature's own `tabs` come before those other features provide.
 */
export function StaffDetailTabs({
  staffId,
  detailsLabel,
  tabsLabel,
  moreLabel,
  tabs,
  details,
}: {
  staffId: string;
  detailsLabel: string;
  tabsLabel: string;
  /** The menu holding the tabs that don't fit. */
  moreLabel: string;
  tabs: readonly StaffDetailExtraTab[];
  details: ReactNode;
}) {
  const provided = useContext(StaffDetailTabsContext);
  const [selected, setSelected] = useState(DETAILS_TAB);
  const extras = useMemo(() => [...tabs, ...provided], [tabs, provided]);
  const items = useMemo(
    () => [
      { value: DETAILS_TAB, label: detailsLabel },
      ...extras.map((tab) => ({ value: tab.id, label: tab.label })),
    ],
    [detailsLabel, extras],
  );
  if (extras.length === 0)
    return <ResponsiveSheetBody className={BODY_CLASS}>{details}</ResponsiveSheetBody>;

  // A tab can go away while it is open, when the viewer's permissions change.
  const active = items.some((item) => item.value === selected) ? selected : DETAILS_TAB;

  return (
    <Tabs value={active} onValueChange={setSelected} className="flex min-h-0 flex-1 flex-col">
      <ResponsiveTabsList
        items={items}
        value={active}
        onValueChange={setSelected}
        moreLabel={moreLabel}
        label={tabsLabel}
        className="relative shrink-0 border-b border-border"
      />
      <TabsContent value={DETAILS_TAB} className="flex min-h-0 flex-1 flex-col">
        <ResponsiveSheetBody className={BODY_CLASS}>{details}</ResponsiveSheetBody>
      </TabsContent>
      {extras.map((tab) => (
        <TabsContent key={tab.id} value={tab.id} className="flex min-h-0 flex-1 flex-col">
          <ResponsiveSheetBody className={BODY_CLASS}>{tab.render(staffId)}</ResponsiveSheetBody>
        </TabsContent>
      ))}
    </Tabs>
  );
}

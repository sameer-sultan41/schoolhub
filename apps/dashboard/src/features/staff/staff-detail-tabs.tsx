"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@schoolhub/ui";

import { ResponsiveSheetBody } from "@/components/responsive-dialog";

/** A tab another feature adds to the staff detail sheet. */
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

const BODY_CLASS = "flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-3 md:gap-6 md:px-6 md:py-5";

/**
 * The sheet's body: the details alone, or, when a feature provided tabs, the details as the first
 * of them.
 */
export function StaffDetailTabs({
  staffId,
  detailsLabel,
  tabsLabel,
  details,
}: {
  staffId: string;
  detailsLabel: string;
  tabsLabel: string;
  details: ReactNode;
}) {
  const extras = useContext(StaffDetailTabsContext);
  if (extras.length === 0)
    return <ResponsiveSheetBody className={BODY_CLASS}>{details}</ResponsiveSheetBody>;

  return (
    <Tabs defaultValue="details" className="flex min-h-0 flex-1 flex-col">
      <TabsList
        variant="line"
        size="sm"
        aria-label={tabsLabel}
        className="shrink-0 border-b border-border px-4 md:px-6"
      >
        <TabsTrigger value="details">{detailsLabel}</TabsTrigger>
        {extras.map((tab) => (
          <TabsTrigger key={tab.id} value={tab.id}>
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="details" className="flex min-h-0 flex-1 flex-col">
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

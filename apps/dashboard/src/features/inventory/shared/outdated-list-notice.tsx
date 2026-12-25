import { Alert, Button } from "@schoolhub/ui";

export interface OutdatedListNoticeProps {
  message: string;
  loadLabel: string;
  /** `loadSavedList` of `useGuardedList`: the notice shows only while it is set. */
  onLoad?: () => void;
}

/** Says that a list was saved elsewhere during an edit, and offers to load it. */
export function OutdatedListNotice({ message, loadLabel, onLoad }: OutdatedListNoticeProps) {
  if (!onLoad) return null;
  return (
    <>
      <Alert variant="warning" appearance="light">
        {message}
      </Alert>
      <Button type="button" variant="outline" onClick={onLoad}>
        {loadLabel}
      </Button>
    </>
  );
}

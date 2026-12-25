import type { ReactNode } from "react";
import { Badge } from "@schoolhub/ui";
import { Sparkles } from "lucide-react";

/** The label ai-governance.md §8 requires on every AI output a person reads: an icon and the
 * caller's words, so the colour never carries it alone. */
export function AiLabel({ children }: { children: ReactNode }) {
  return (
    <Badge variant="info" appearance="light">
      <Sparkles aria-hidden="true" />
      {children}
    </Badge>
  );
}

import Link from "next/link";

import { MEMBER_URL_KEY } from "@/services/modules/library/issues/book-issues-constant";

export interface MemberListLinkProps {
  /** The loans or the fines list. */
  path: string;
  memberId: string;
  text: string;
  /** The accessible name, saying whose list it is. */
  label: string;
}

/** A row's link to a list, filtered to one member. */
export function MemberListLink({ path, memberId, text, label }: MemberListLinkProps) {
  const query = new URLSearchParams({ [MEMBER_URL_KEY]: memberId }).toString();
  return (
    <Link
      href={`${path}?${query}`}
      className="px-2 text-sm text-primary hover:underline"
      aria-label={label}
    >
      {text}
    </Link>
  );
}

"use client";

import { useState } from "react";
import Image from "next/image";
import { cn } from "@schoolhub/ui";
import { BookOpen } from "lucide-react";

import { stableSignedUrl } from "@/lib/helpers";

const SIZE_CLASS = { sm: "h-12 w-9", lg: "h-28 w-20" } as const;

export interface BookCoverProps {
  url: string | null;
  size?: keyof typeof SIZE_CLASS;
}

/** A title's cover, or a book icon when it has none or the image fails to load. Decorative: the
 * title is always written beside it. */
export function BookCover({ url, size = "sm" }: BookCoverProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const src = stableSignedUrl(url);

  if (!src || src === failedUrl) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex shrink-0 items-center justify-center rounded-md border border-border bg-muted text-muted-foreground",
          SIZE_CLASS[size],
        )}
      >
        <BookOpen className="size-4" />
      </span>
    );
  }
  return (
    <Image
      src={src}
      alt=""
      width={80}
      height={112}
      unoptimized
      className={cn("shrink-0 rounded-md border border-border object-cover", SIZE_CLASS[size])}
      onError={() => {
        setFailedUrl(src);
      }}
    />
  );
}

"use client";

import NextLink from "next/link";
import { CHALLENGER_PREFIX, useInteractionDetected } from "./LinkChallenger";

export function Link(props: React.ComponentPropsWithoutRef<typeof NextLink>) {
  const interactionDetected = useInteractionDetected();

  const href = props.href ?? "";

  const shouldPrefix =
    !interactionDetected && typeof href === "string" && !href.startsWith(CHALLENGER_PREFIX + "/");

  if (!shouldPrefix) {
    return <NextLink prefetch={false} {...props} />;
  }

  // "nofollow" discourages search engines from crawling (and indexing) the /c/ URLs
  return <NextLink prefetch={false} {...props} href={`${CHALLENGER_PREFIX}${href}`} rel="nofollow" />;
}

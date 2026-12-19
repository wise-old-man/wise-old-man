"use client";

import NextLink from "next/link";
import { useChallengedLinkProps } from "./LinkChallenger";

export function Link(props: React.ComponentPropsWithoutRef<typeof NextLink>) {
  return <NextLink prefetch={false} {...useChallengedLinkProps(props)} />;
}

"use client";

import { PropsWithChildren, createContext, useContext, useEffect, useState } from "react";

/**
 * Link Challenger: a trap for scrapers.
 *
 * Server-rendered links point to "/c/<path>". Cloudflare blocks "/c/" for unverified bots,
 * and next.config.js redirects it to "/<path>" for everyone else (Googlebot, Google referrals).
 * Scrapers that crawl the raw HTML fall into the trap. Real users (should) never see the "/c/" links:
 *
 * 1. After their first interaction (see INTERACTION_EVENTS), links render without the prefix.
 * 2. If they click before React hydrates (slow device, broken JS), the inline script removes the prefix.
 * 3. Googlebot gets links without the prefix, so Google doesn't index "/c/" URLs.
 *    Prefixed links are "nofollow", so Google shouldn't crawl them from the raw HTML either.
 */

const CHALLENGER_PREFIX = "/c";

const SEARCH_ENGINE_UA_REGEX = /Googlebot|Google-InspectionTool/i;

// "pointerdown" fires before "click", and React renders state set during it before "click" fires.
// This covers a click without a mousemove first (e.g. the page reloaded under a still cursor),
// where Next's router would otherwise navigate to the prefixed href from its props.
// Not "scroll": it also fires without user input (scroll restoration, headless scrapers loading lazy content).
const INTERACTION_EVENTS = ["mousemove", "pointerdown", "keydown", "touchstart", "wheel"] as const;

// Plain JS, because it must run before React hydrates. Bots that scrape the HTML never click.
const UNPREFIX_ON_CLICK_SCRIPT = `
(function () {
  function unprefix(e) {
    if (!e.isTrusted || !e.target.closest) return;
    var a = e.target.closest('a[href^="${CHALLENGER_PREFIX}/"]');
    if (a) a.setAttribute("href", a.getAttribute("href").slice(${CHALLENGER_PREFIX.length}));
  }
  ["click", "auxclick", "contextmenu"].forEach(function (name) {
    document.addEventListener(name, unprefix, true);
  });
})();
`;

const InteractionDetectedContext = createContext(false);

export function useChallengedLinkProps<T extends { href?: unknown; rel?: string }>(props: T): T {
  const interactionDetected = useContext(InteractionDetectedContext);

  if (
    interactionDetected ||
    typeof props.href !== "string" ||
    props.href.startsWith(CHALLENGER_PREFIX + "/")
  ) {
    return props;
  }

  return { ...props, href: `${CHALLENGER_PREFIX}${props.href}`, rel: "nofollow" };
}

export function LinkChallengerProvider(props: PropsWithChildren) {
  const [interactionDetected, setInteractionDetected] = useState(false);

  useEffect(() => {
    if (SEARCH_ENGINE_UA_REGEX.test(window.navigator.userAgent)) {
      setInteractionDetected(true);
      return;
    }

    function cleanup() {
      INTERACTION_EVENTS.forEach((name) => {
        window.document.removeEventListener(name, handleInteraction, { capture: true });
      });
    }

    function handleInteraction() {
      cleanup();
      setInteractionDetected(true);
    }

    // Capture phase, so a component that stops propagation can't hide the interaction from us.
    INTERACTION_EVENTS.forEach((name) => {
      window.document.addEventListener(name, handleInteraction, { capture: true, passive: true });
    });

    return () => {
      cleanup();
    };
  }, []);

  return (
    <InteractionDetectedContext.Provider value={interactionDetected}>
      <script dangerouslySetInnerHTML={{ __html: UNPREFIX_ON_CLICK_SCRIPT }} />
      {props.children}
    </InteractionDetectedContext.Provider>
  );
}

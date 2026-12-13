"use client";

import { PropsWithChildren, createContext, useContext, useEffect, useState } from "react";

export const CHALLENGER_PREFIX = "/c";

// Google renders JS and reads links from the rendered page. Giving it the real links
// keeps the /c/ URLs out of its index. Bots that fake this user agent still get challenged
// by Cloudflare on every page, so this exception is cheap.
const SEARCH_ENGINE_UA_REGEX = /Googlebot|Google-InspectionTool/i;

const InteractionDetectedContext = createContext(false);

export function useInteractionDetected() {
  return useContext(InteractionDetectedContext);
}

export function LinkChallengerProvider(props: PropsWithChildren) {
  const [interactionDetected, setInteractionDetected] = useState(false);

  useEffect(() => {
    if (SEARCH_ENGINE_UA_REGEX.test(window.navigator.userAgent)) {
      setInteractionDetected(true);
      return;
    }

    function cleanup() {
      window.document.removeEventListener("mousemove", handleInteraction);
      window.document.removeEventListener("keydown", handleInteraction);
      window.document.removeEventListener("touchstart", handleInteraction);
    }

    function handleInteraction() {
      cleanup();
      setInteractionDetected(true);
    }

    window.document.addEventListener("mousemove", handleInteraction);
    window.document.addEventListener("keydown", handleInteraction);
    window.document.addEventListener("touchstart", handleInteraction);

    return () => {
      cleanup();
    };
  }, []);

  return (
    <InteractionDetectedContext.Provider value={interactionDetected}>
      {props.children}
    </InteractionDetectedContext.Provider>
  );
}

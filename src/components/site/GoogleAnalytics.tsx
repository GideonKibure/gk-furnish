import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { GA_MEASUREMENT_ID } from "@/config/site";

type Gtag = (...args: unknown[]) => void;

/** Loads Google Analytics on the shop and records a page view when the route changes. */
export function GoogleAnalytics() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const href = useRouterState({ select: (s) => s.location.href });
  const firstView = useRef(true);

  useEffect(() => {
    const gtag = (window as Window & { gtag?: Gtag }).gtag;
    if (typeof gtag !== "function") return;
    if (firstView.current) {
      firstView.current = false;
      return;
    }
    gtag("event", "page_view", {
      page_path: `${pathname}${window.location.search}`,
      page_location: window.location.href,
    });
  }, [pathname, href]);

  // The gtag library is fetched only once the page is idle, so it does not compete with photos
  // and app code on a slow connection. Calls made before then wait in dataLayer.
  useEffect(() => {
    if (document.getElementById("gtag-lib")) return;
    const load = () => {
      if (document.getElementById("gtag-lib")) return;
      const script = document.createElement("script");
      script.id = "gtag-lib";
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
      document.head.appendChild(script);
    };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    const start = () => (idle ? idle(load, { timeout: 4000 }) : window.setTimeout(load, 1500));
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
    return () => window.removeEventListener("load", start);
  }, []);

  const setup = `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}window.gtag=gtag;gtag('js',new Date());gtag('config','${GA_MEASUREMENT_ID}');`;

  return <script dangerouslySetInnerHTML={{ __html: setup }} />;
}

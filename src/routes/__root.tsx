import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, Link, createRootRouteWithContext, useRouter, useRouterState, HeadContent, Scripts, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { Toaster } from "sonner";
import appCss from "../styles.css?url";
import { reportRuntimeError } from "../lib/error-reporting";
import { LanguageProvider } from "@/i18n/LanguageProvider";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter, WhatsAppFab } from "@/components/site/SiteFooter";
import { OfferBanner } from "@/components/site/OfferBanner";
import { CartProvider } from "@/lib/cart";
import { NavigationProgress } from "@/components/site/NavigationProgress";
import { SiteVisitTracker } from "@/components/site/SiteVisitTracker";
import { AuthPopupProvider } from "@/components/site/auth-popup";
import { GoogleAnalytics } from "@/components/site/GoogleAnalytics";
import { SaveDataProvider } from "@/components/site/SaveData";
import { SITE } from "@/config/site";
import { DEFAULT_OG_IMAGE } from "@/lib/seo";

function NotFoundComponent() {
  return (
    <div className="container-page py-24 text-center">
      <h1 className="display-xl text-navy">404</h1>
      <p className="mt-4 text-muted-foreground">This page doesn't exist or has moved.</p>
      <Link to="/" className="btn-base btn-gold mt-8">Back to home</Link>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  useEffect(() => { reportRuntimeError(error, { boundary: "root_error_component" }); }, [error]);
  return (
    <div className="container-page py-24 text-center">
      <h1 className="text-2xl text-navy">This page didn't load</h1>
      <button onClick={() => { router.invalidate(); reset(); }} className="btn-base btn-gold mt-6">Try again</button>
    </div>
  );
}

const googleVerification = import.meta.env["VITE_GOOGLE_SITE_VERIFICATION"];
// Photos and catalogue data come from Supabase: open that connection while the page is still loading.
const supabaseOrigin = (() => {
  try {
    return new URL(String(import.meta.env["VITE_SUPABASE_URL"] ?? "")).origin;
  } catch {
    return null;
  }
})();
const ORGANIZATION_LD = JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "FurnitureStore",
      "@id": `${SITE.url}/#store`,
      name: SITE.name,
      url: SITE.url,
      logo: DEFAULT_OG_IMAGE,
      image: DEFAULT_OG_IMAGE,
      telephone: SITE.phoneDial,
      email: SITE.email,
      address: { "@type": "PostalAddress", addressLocality: "Mbeya", addressCountry: "TZ" },
      areaServed: { "@type": "Country", name: "Tanzania" },
      currenciesAccepted: "TZS",
      sameAs: [SITE.social.instagram],
    },
    {
      "@type": "WebSite",
      "@id": `${SITE.url}/#website`,
      name: SITE.name,
      url: SITE.url,
      publisher: { "@id": `${SITE.url}/#store` },
      potentialAction: {
        "@type": "SearchAction",
        target: `${SITE.url}/products?q={search_term_string}`,
        "query-input": "required name=search_term_string",
      },
    },
  ],
});

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#14213D" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: SITE.name },
      { title: "Furniture shop in Mbeya | GK Furnish" },
      { name: "description", content: "GK Furnish makes affordable furniture in Mbeya for students, homes and offices, and builds custom pieces to order. Prices in TZS, with delivery arranged across Tanzania." },
      ...(typeof googleVerification === "string" && /^[A-Za-z0-9_-]{8,}$/.test(googleVerification)
        ? [{ name: "google-site-verification", content: googleVerification }]
        : []),
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: SITE.name },
      { property: "og:image", content: DEFAULT_OG_IMAGE },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preload", href: "/fonts/outfit-latin-v15.woff2", as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      ...(supabaseOrigin
        ? [
            { rel: "preconnect", href: supabaseOrigin },
            { rel: "preconnect", href: supabaseOrigin, crossOrigin: "anonymous" as const },
          ]
        : []),
      { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
      { rel: "icon", href: "/favicon-48.png", type: "image/png", sizes: "48x48" },
      { rel: "icon", href: "/favicon-192.png", type: "image/png", sizes: "192x192" },
      { rel: "apple-touch-icon", href: "/favicon-192.png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "sitemap", type: "application/xml", href: "/sitemap.xml" },
    ],
    scripts: [{ type: "application/ld+json", children: ORGANIZATION_LD }],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head><HeadContent /></head>
      <body>{children}<Scripts /></body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isAdmin = pathname.startsWith("/admin");
  const [offerVisible, setOfferVisible] = useState(false);

  return (
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        <SaveDataProvider>
        <NavigationProgress />
        {isAdmin ? (
          <Outlet />
        ) : (
          <CartProvider>
            <AuthPopupProvider>
              <OfferBanner onVisibilityChange={setOfferVisible} />
              <SiteHeader offerVisible={offerVisible} />
              <main id="main" className="min-h-[60vh] bg-white">
                <Outlet />
              </main>
              <SiteFooter />
              <WhatsAppFab />
              <GoogleAnalytics />
            </AuthPopupProvider>
          </CartProvider>
        )}
        <SiteVisitTracker />
        <Toaster position="top-center" />
        </SaveDataProvider>
      </LanguageProvider>
    </QueryClientProvider>
  );
}

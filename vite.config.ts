// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  vite: {
    // Browser bundle only: the server bundle breaks when its chunks are regrouped.
    environments: {
      client: {
        build: {
          rolldownOptions: {
            output: {
              // Fewer, larger files: each icon and small helper used to be its own request, and a phone
              // on mobile data fetched ~90 of them before the first paint.
              codeSplitting: {
                groups: [
                  {
                    name: "icons",
                    test: /node_modules[\\/]lucide-react/,
                    entriesAware: true,
                    entriesAwareMergeThreshold: 20_000,
                  },
                ],
              },
            },
          },
        },
      },
    },
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const disableHmr =
    process.env.DISABLE_HMR === "true" || Boolean(process.env.K_SERVICE?.startsWith("ais-dev-"));
  return {
  envPrefix: ["VITE_", "NEXT_PUBLIC_"],
  server: {
    host: "0.0.0.0",
    port: 3000,
    hmr: !disableHmr,
    watch: disableHmr ? null : {},
  },
  build: {
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-supabase": ["@supabase/supabase-js"],
          "vendor-query": ["@tanstack/react-query"],
        },
      },
    },
  },
  plugins: [
    react(),
    mode === "development" && componentTagger(),
    VitePWA({
      strategies: "generateSW",
      registerType: "autoUpdate",
      // The existing public/manifest.json is the single source of truth.
      manifest: false,
      injectRegister: null,
      devOptions: { enabled: false },
      filename: "sw.js",
      workbox: {
        // Load background/closed-app Web Push handler inside the generated SW.
        importScripts: ["/push-sw.js"],
        // Precache only lightweight app-shell assets; heavy reader/admin/chart
        // chunks are cached on demand via runtimeCaching below.
        globDirectory: "dist",
        globPatterns: ["**/*.{js,css,woff,woff2}", "icons/*.png", "favicon.ico"],
        globIgnores: [
          "**/epub-*.js",
          "**/BarChart-*.js",
          "**/AdminPanel-*.js",
          "**/BookReader-*.js",
          "**/pdf.worker*.js",
          "**/tesseract*.js",
          "**/recharts*.js",
        ],
        navigateFallback: null,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigationPreload: true,
        runtimeCaching: [
          {
            // HTML navigations: always prefer the network so auth/session and
            // dynamic data are never served stale.
            urlPattern: ({ request, url }) =>
              request.mode === "navigate" && !url.pathname.startsWith("/~oauth"),
            handler: "NetworkFirst",
            options: {
              cacheName: "sha-verse-html-v1",
              networkTimeoutSeconds: 10,
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 },
            },
          },
          {
            // Same-origin hashed build assets only.
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && /\.(?:js|css|woff2?|ttf)$/.test(url.pathname),
            handler: "CacheFirst",
            options: {
              cacheName: "sha-verse-static-v1",
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            // Static app icons / favicon (never user media).
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              (url.pathname.startsWith("/icons/") || url.pathname === "/favicon.ico"),
            handler: "CacheFirst",
            options: {
              cacheName: "sha-verse-icons-v1",
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime"],
  },
  };
});

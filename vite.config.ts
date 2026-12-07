import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// GitHub Pages serves project sites from /<repo-name>/, not /. Local dev
// and other hosts (which serve from the domain root) are unaffected.
const base = process.env.GITHUB_PAGES ? "/sleep-tracker/" : "/";

// https://vite.dev/config/
// `--mode native` builds the copy that ships inside the iPhone app: its own
// folder, and no service worker or web manifest, since the app's files are
// already on the device and updates arrive through the App Store or TestFlight.
export default defineConfig(({ mode }) => ({
  base: mode === "native" ? "/" : base,
  build: { outDir: mode === "native" ? "dist-native" : "dist" },
  plugins: [
    svelte(),
    VitePWA({
      disable: mode === "native",
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "icons/apple-touch-icon.png"],
      manifest: {
        name: "SweetSpot Baby Tracker",
        short_name: "SweetSpot",
        description: "Fast, private tracker for a baby's sleep, feeds, diapers and pumped milk.",
        theme_color: "#f8f3ea",
        background_color: "#f8f3ea",
        display: "standalone",
        orientation: "portrait",
        start_url: base,
        scope: base,
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
      },
    }),
  ],
}));

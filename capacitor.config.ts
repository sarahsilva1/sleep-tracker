import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The iPhone app is the same web app inside a native shell.
 * `npm run ios:sync` builds the web files into dist-native and copies them in.
 */
const config: CapacitorConfig = {
  // Must match the App ID registered with Apple; it cannot be changed after the first upload.
  appId: "io.github.sarahsilva1.sweetspot",
  appName: "SweetSpot",
  webDir: "dist-native",
  ios: {
    // The app lays itself out around the notch and home bar (viewport-fit=cover + safe-area insets).
    contentInset: "never",
  },
};

export default config;

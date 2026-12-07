import { Capacitor } from "@capacitor/core";

/** True inside the iPhone app; false in a browser or the home-screen web app. */
export const isNativeApp = Capacitor.isNativePlatform();

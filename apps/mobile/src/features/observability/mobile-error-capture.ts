import { recordMobileError } from "./mobile-error-store";

// Imported right after expo-observe, so this runs first and then hands the error to Observe's
// handler, which hands it to React Native's (which aborts the app on a fatal error in release).
const previousHandler = ErrorUtils.getGlobalHandler();
ErrorUtils.setGlobalHandler((error, isFatal) => {
  recordMobileError(error, { kind: "error", fatal: isFatal === true });
  previousHandler(error, isFatal);
});

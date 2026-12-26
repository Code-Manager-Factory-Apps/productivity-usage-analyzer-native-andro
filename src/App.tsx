import type { PlatformCapabilities } from "./types/domain";

const INITIAL_CAPABILITIES: PlatformCapabilities = {
  platform: "web",
  captureMode: "in_app_degraded",
  supportsSystemWideActiveApp: false,
  supportsSystemWideTypingCount: false,
  supportsSystemWidePointerCount: false,
  supportsSystemWideIdle: false,
  permissionGranted: false,
  degradationReason:
    "Initializing native capability detection for CadenceLens.",
};

export function App() {
  return (
    <main>
      <h1>CadenceLens</h1>
      <p>Offline-first productivity usage analyzer ({INITIAL_CAPABILITIES.platform}).</p>
    </main>
  );
}

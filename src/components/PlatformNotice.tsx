import type { PlatformCapabilities } from "../types/domain";

export function PlatformNotice({ capabilities }: { capabilities: PlatformCapabilities }) {
  const mobile = capabilities.platform === "ios" || capabilities.platform === "android";
  return <aside className="platform-notice" aria-label="Platform capture limits">
    <span className="notice-icon" aria-hidden="true">i</span>
    <div><strong>{mobile ? "In-app capture on this device" : "Capture is limited in this environment"}</strong>
      <p>{capabilities.degradationReason ?? "System-wide capture is unavailable here. CadenceLens can count activity only while the app is open, or analyze an imported log."}</p>
      <p className="notice-foot">iOS and Android sandbox apps from other apps’ activity. Browser and sandboxed builds have the same limit. No system-wide data is estimated or filled in.</p>
    </div>
  </aside>;
}

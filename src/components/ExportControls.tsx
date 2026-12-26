import { useState } from "react";
import type { BehaviourReport, ProductivityHack } from "../types/domain";
import { generateReportHtml } from "../export/reportExporter";
import { generateReportPdf } from "../export/pdfGenerator";

type Format = "html" | "pdf";
type TauriBridge = { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> };
const tauri = () => (globalThis as typeof globalThis & { __TAURI_INTERNALS__?: TauriBridge }).__TAURI_INTERNALS__;

async function handoff(name: string, mime: string, bytes: Uint8Array): Promise<void> {
  const bridge = tauri();
  let nativeSaved = false;
  if (bridge) {
    try { await bridge.invoke("write_export_bytes", { filename: name, bytes: Array.from(bytes) }); nativeSaved = true; }
    catch { /* Browser handoff remains available if native command is not registered. */ }
  }
  const blob = new Blob([Uint8Array.from(bytes).buffer], { type: mime });
  const file = new File([blob], name, { type: mime });
  if (navigator.canShare?.({ files: [file] }) && navigator.share) {
    await navigator.share({ files: [file], title: name });
    return;
  }
  if (nativeSaved) return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = name; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportControls({ report, hacks }: { report: BehaviourReport; hacks: ProductivityHack[] }) {
  const [busy, setBusy] = useState<Format | null>(null);
  const [message, setMessage] = useState("");
  const exportFile = async (format: Format) => {
    setBusy(format); setMessage("");
    try {
      const base = report.sessionTitle.trim().replace(/[^a-z0-9-_]+/gi, "-").replace(/^-|-$/g, "") || "cadencelens-report";
      const bytes = format === "html" ? new TextEncoder().encode(generateReportHtml({ report, hacks })) : generateReportPdf({ report, hacks });
      await handoff(`${base}.${format}`, format === "html" ? "text/html;charset=utf-8" : "application/pdf", bytes);
      setMessage(`${format.toUpperCase()} report ready to share.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Export failed."); }
    finally { setBusy(null); }
  };
  return <div className="export-controls" aria-label="Export report">
    <button className="button-secondary" disabled={busy !== null} onClick={() => void exportFile("html")}>{busy === "html" ? "Preparing…" : "Save / share HTML"}</button>
    <button className="button-secondary" disabled={busy !== null} onClick={() => void exportFile("pdf")}>{busy === "pdf" ? "Preparing…" : "Save / share PDF"}</button>
    {message && <span role="status" className="muted">{message}</span>}
  </div>;
}

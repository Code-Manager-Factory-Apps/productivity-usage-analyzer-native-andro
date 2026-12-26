// @ts-expect-error Vitest executes in Node/jsdom where node:fs is available without @types/node
import fs from "node:fs";
// @ts-expect-error Vitest executes in Node/jsdom where node:path is available without @types/node
import path from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import {
  SAMPLE_BUILDER_SESSION,
  SAMPLE_WRITER_SESSION,
  analyzeSession,
  generateProductivityHacks,
  importActivityLog,
} from "../engine";
import { generateReportHtml } from "../export/reportExporter";
import { generateReportPdf } from "../export/pdfGenerator";
import { writeSafeExportFile, writeSafeExportBytes } from "../storage/tauri-file-adapter";
import { useCaptureSession } from "../hooks/useCaptureSession";
import { parsePairingUri } from "../p2p/qrCode";
import { P2pSyncService } from "../p2p/syncService";
import {
  auditRepositories,
  auditSerializedStorage,
  createRepositories,
} from "../storage";
import type { CaptureSession } from "../types/domain";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const activeServices: P2pSyncService[] = [];

afterEach(async () => {
  while (activeServices.length > 0) {
    const svc = activeServices.pop();
    if (svc) svc.dispose();
  }
});

describe("CadenceLens End-to-End Acceptance Suite", () => {
  it("1. Produces a full behaviour report and >=5 evidence-tied hacks from sample session", () => {
    const report = analyzeSession(SAMPLE_BUILDER_SESSION);
    expect(report.totalTrackedSec).toBeGreaterThan(0);
    expect(report.appBreakdown.length).toBeGreaterThan(0);
    expect(report.hourlySwitches.length).toBeGreaterThan(0);
    expect(report.longestFocusBlocks.length).toBeGreaterThan(0);
    expect(report.peakProductiveWindow).not.toBeNull();
    expect(report.mostFragmentedWindow).not.toBeNull();
    expect(report.cadenceByApp.length).toBeGreaterThan(0);
    expect(report.focusScore).toBeGreaterThanOrEqual(0);
    expect(report.focusScore).toBeLessThanOrEqual(100);

    const hacks = generateProductivityHacks(report, SAMPLE_BUILDER_SESSION);
    expect(hacks.length).toBeGreaterThanOrEqual(5);

    const categories = new Set(hacks.map((h) => h.category));
    expect(categories.has("shortcut")).toBe(true);
    expect(categories.has("automation")).toBe(true);
    expect(categories.has("habit")).toBe(true);

    for (const hack of hacks) {
      expect(hack.observedPattern.trim().length).toBeGreaterThan(10);
      expect(hack.suggestedFix.trim().length).toBeGreaterThan(10);
      expect(hack.estimatedMinutesSavedPerWeek).toBeGreaterThan(0);
    }
  });

  it("2. Importing different CSV and JSON logs dynamically updates report metrics", () => {
    const csvLog = [
      "timestampIso,durationSec,appName,appCategory,keystrokeCount,pointerEventCount,focusSwitchCount,isIdle",
      "2026-12-26T09:00:00Z,1800,CodeStudio,coding,2400,120,2,false",
      "2026-12-26T09:30:00Z,1800,CodeStudio,coding,2100,100,1,false",
    ].join("\n");

    const jsonLog = JSON.stringify([
      {
        timestampIso: "2026-12-26T14:00:00Z",
        durationSec: 300,
        appName: "ChatLoop",
        appCategory: "communication",
        keystrokeCount: 350,
        pointerEventCount: 90,
        focusSwitchCount: 14,
        isIdle: false,
      },
      {
        timestampIso: "2026-12-26T14:05:00Z",
        durationSec: 300,
        appName: "WebSurf",
        appCategory: "browser",
        keystrokeCount: 80,
        pointerEventCount: 140,
        focusSwitchCount: 16,
        isIdle: false,
      },
    ]);

    const csvResult = importActivityLog(csvLog, {
      format: "csv",
      title: "Deep Coding Block",
    });
    const jsonResult = importActivityLog(jsonLog, {
      format: "json",
      title: "Fragmented Chat Block",
    });

    expect(csvResult.ok).toBe(true);
    expect(jsonResult.ok).toBe(true);
    if (!csvResult.ok || !jsonResult.ok) return;

    const reportA = analyzeSession(csvResult.session);
    const reportB = analyzeSession(jsonResult.session);

    expect(reportA.totalTrackedSec).toBe(3600);
    expect(reportB.totalTrackedSec).toBe(600);
    expect(reportA.switchesPerHour).not.toBe(reportB.switchesPerHour);
    expect(reportA.focusScore).toBeGreaterThan(reportB.focusScore);
    expect(reportA.appBreakdown[0].appName).toBe("CodeStudio");
    expect(reportB.appBreakdown[0].appName).toBe("ChatLoop");
  });

  it("3. Never stores typed text or keystroke characters in capture or persisted storage", async () => {
    const hookRef: { current: ReturnType<typeof useCaptureSession> | null } = {
      current: null,
    };
    function Harness() {
      hookRef.current = useCaptureSession();
      return null;
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(Harness));
    });

    await act(async () => {
      hookRef.current?.start();
    });

    const secretInput = "SuperSecretPassword_2026!";
    await act(async () => {
      for (const ch of secretInput) {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: ch, code: `Key${ch}` }));
      }
    });

    expect(hookRef.current?.keyCount).toBe(secretInput.length);

    const repos = createRepositories({
      tier: 1,
      appId: `cadencelens-privacy-${Date.now()}`,
    });

    const session: CaptureSession = {
      ...SAMPLE_WRITER_SESSION,
      id: "sess-privacy-check",
      samples: SAMPLE_WRITER_SESSION.samples.map((s, idx) =>
        idx === 0 ? { ...s, keystrokeCount: hookRef.current?.keyCount ?? 0 } : s,
      ),
    };

    await repos.sessions.saveSession(session);

    const audit = await auditRepositories(repos);
    expect(audit.passed).toBe(true);
    expect(audit.violations).toHaveLength(0);

    const stored = await repos.sessions.getSession("sess-privacy-check");
    const serialized = JSON.stringify(stored);
    expect(serialized).not.toContain("SuperSecretPassword");
    expect(
      auditSerializedStorage([{ label: "session", serialized }]).passed,
    ).toBe(true);

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("4. Supports start/pause/resume/stop capture lifecycle and session deletion", async () => {
    const hookRef: { current: ReturnType<typeof useCaptureSession> | null } = {
      current: null,
    };
    function Harness() {
      hookRef.current = useCaptureSession();
      return null;
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(hookRef.current?.status).toBe("stopped");

    await act(async () => hookRef.current?.start());
    expect(hookRef.current?.status).toBe("running");

    await act(async () => hookRef.current?.pause());
    expect(hookRef.current?.status).toBe("paused");

    await act(async () => hookRef.current?.resume());
    expect(hookRef.current?.status).toBe("running");

    await act(async () => hookRef.current?.stop());
    expect(hookRef.current?.status).toBe("stopped");

    const repos = createRepositories({
      tier: 1,
      appId: `cadencelens-lifecycle-${Date.now()}`,
    });
    await repos.sessions.saveSession({
      ...SAMPLE_BUILDER_SESSION,
      id: "sess-to-delete",
    });
    expect(await repos.sessions.getSession("sess-to-delete")).not.toBeNull();

    const deleted = await repos.sessions.deleteSession("sess-to-delete");
    expect(deleted).toBe(true);
    expect(await repos.sessions.getSession("sess-to-delete")).toBeNull();

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("5. Pairs two devices via serverless room code / QR URI, syncs report, and unpairs cleanly", async () => {
    const hostSvc = new P2pSyncService({
      deviceId: "host-laptop",
      displayName: "Host Laptop",
      platform: "macos",
    });
    const peerSvc = new P2pSyncService({
      deviceId: "peer-phone",
      displayName: "Peer Phone",
      platform: "android",
    });
    activeServices.push(hostSvc, peerSvc);

    const { invite, qrSvg } = await hostSvc.createRoom("Host Laptop");
    expect(invite.roomCode).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
    expect(qrSvg).toContain("<svg");

    const parsed = parsePairingUri(invite.qrUri);
    expect(parsed.roomCode).toBe(invite.roomCode);

    await peerSvc.joinByUri(invite.qrUri, "Peer Phone");
    await new Promise((r) => setTimeout(r, 40));

    const report = analyzeSession(SAMPLE_BUILDER_SESSION);
    const hacks = generateProductivityHacks(report, SAMPLE_BUILDER_SESSION);
    await hostSvc.shareReport(report, hacks);
    await new Promise((r) => setTimeout(r, 60));

    const received = peerSvc.getSharedReports();
    expect(received.length).toBeGreaterThanOrEqual(1);
    expect(received[0].report.sessionId).toBe(report.sessionId);
    expect(received[0].hacks.length).toBe(hacks.length);

    expect(hostSvc.getPairedDevices().some((d) => d.deviceId === "peer-phone")).toBe(true);
    await hostSvc.unpairDevice("peer-phone");
    expect(hostSvc.getPairedDevices().some((d) => d.deviceId === "peer-phone")).toBe(false);
    expect(hostSvc.isDeviceRevoked("peer-phone")).toBe(true);
  });

  it("6. Exports escaped HTML and valid binary PDF 1.4, and ships original CadenceLens platform icons", async () => {
    const baseReport = analyzeSession(SAMPLE_BUILDER_SESSION);
    const report = {
      ...baseReport,
      sessionTitle: 'Sprint <script>alert("xss")</script> Review',
    };
    const hacks = generateProductivityHacks(report, SAMPLE_BUILDER_SESSION);

    const html = generateReportHtml({ report, hacks });
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert");

    const pdfBytes = generateReportPdf({ report, hacks });
    const pdfText = new TextDecoder("ascii").decode(pdfBytes);
    expect(pdfText.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdfText).toContain("xref\n");
    expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);

    const recordedCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    const mockInvoke = async <R = unknown>(
      cmd: string,
      args?: Record<string, unknown>,
    ): Promise<R> => {
      recordedCalls.push({ cmd, args });
      return `/tmp/${String(args?.filename ?? "out")}` as R;
    };

    const htmlOut = await writeSafeExportFile("report.html", html, mockInvoke);
    const pdfOut = await writeSafeExportBytes("report.pdf", pdfBytes, mockInvoke);
    expect(htmlOut).toBe("/tmp/report.html");
    expect(pdfOut).toBe("/tmp/report.pdf");
    expect(recordedCalls).toEqual([
      { cmd: "write_export_file", args: { filename: "report.html", contents: html } },
      { cmd: "write_export_bytes", args: { filename: "report.pdf", bytes: Array.from(pdfBytes) } },
    ]);

    // Verify all generated CadenceLens platform icon assets
    const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
    const iconsRoot = path.resolve(cwd, "src-tauri", "icons");
    const svgPath = path.join(iconsRoot, "icon.svg");
    expect(fs.existsSync(svgPath)).toBe(true);
    const svgContent: string = fs.readFileSync(svgPath, "utf8");
    expect(svgContent).toContain("<svg");
    expect(svgContent).toContain("CadenceLens");
    expect(svgContent.toLowerCase()).not.toContain("tauri");

    for (const pngRel of [
      "32x32.png",
      "128x128.png",
      "128x128@2x.png",
      "icon.png",
      "android/mipmap-xxxhdpi/ic_launcher.png",
      "ios/AppIcon-1024x1024.png",
    ]) {
      const raw: Uint8Array = fs.readFileSync(path.join(iconsRoot, pngRel));
      expect(Array.from(raw.subarray(0, 8))).toEqual([
        137, 80, 78, 71, 13, 10, 26, 10,
      ]);
      expect(raw.length).toBeGreaterThan(500);
    }

    const icoRaw: Uint8Array = fs.readFileSync(path.join(iconsRoot, "icon.ico"));
    const icoView = new DataView(icoRaw.buffer, icoRaw.byteOffset, icoRaw.byteLength);
    expect(icoView.getUint16(0, true)).toBe(0);
    expect(icoView.getUint16(2, true)).toBe(1);
    expect(icoView.getUint16(4, true)).toBeGreaterThanOrEqual(4);

    const icnsRaw: Uint8Array = fs.readFileSync(path.join(iconsRoot, "icon.icns"));
    const icnsView = new DataView(icnsRaw.buffer, icnsRaw.byteOffset, icnsRaw.byteLength);
    expect(new TextDecoder("ascii").decode(icnsRaw.subarray(0, 4))).toBe("icns");
    expect(icnsView.getUint32(4, false)).toBe(icnsRaw.length);
  });
});

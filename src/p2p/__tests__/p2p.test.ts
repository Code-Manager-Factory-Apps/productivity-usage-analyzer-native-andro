import { afterEach, describe, expect, it } from "vitest";
import type { BehaviourReport, ProductivityHack } from "../../types/domain";
import {
  buildPairingUri,
  encodeQrMatrix,
  parsePairingUri,
  renderQrSvg,
} from "../qrCode";
import {
  P2pCrdtAdapter,
  P2pSyncService,
  type SyncWireMessage,
} from "../syncService";

function makeSampleReport(sessionId: string, focusScore: number): BehaviourReport {
  return {
    sessionId,
    sessionTitle: "Morning Deep Work",
    generatedAtIso: "2026-12-26T10:00:00.000Z",
    totalTrackedSec: 7200,
    totalActiveSec: 6600,
    totalIdleSec: 600,
    totalFocusSwitches: 24,
    switchesPerHour: 12,
    focusScore,
    appBreakdown: [
      {
        appName: "CodeStudio",
        appCategory: "coding",
        totalSec: 5400,
        percentage: 75,
        focusSwitchesIn: 10,
      },
    ],
    hourlySwitches: [
      {
        hourLabel: "09:00",
        hourIndex: 9,
        switchCount: 12,
        activeMinutes: 55,
      },
    ],
    longestFocusBlocks: [
      {
        id: "blk-1",
        appName: "CodeStudio",
        appCategory: "coding",
        startIso: "2026-12-26T09:00:00.000Z",
        endIso: "2026-12-26T10:00:00.000Z",
        durationSec: 3600,
      },
    ],
    peakProductiveWindow: {
      windowLabel: "09:00-11:00",
      startHour: 9,
      endHour: 11,
      switchesPerHour: 10,
      activeMinutes: 110,
      topAppPairs: [],
    },
    mostFragmentedWindow: null,
    idlePatterns: {
      totalIdleSec: 600,
      idleGapCount: 2,
      longestIdleSec: 420,
      averageIdleSec: 300,
    },
    cadenceByApp: [
      {
        appName: "CodeStudio",
        appCategory: "coding",
        keysPerMinute: 145,
        pointerEventsPerMinute: 18,
        activeMinutes: 90,
      },
    ],
  };
}

function makeSampleHacks(): ProductivityHack[] {
  return [
    {
      id: "hack-split-screen",
      category: "shortcut",
      title: "Pin CodeStudio and Terminal side by side",
      observedPattern: "Switched between CodeStudio and Terminal 18x/hr",
      suggestedFix: "Use split-screen shortcut to keep both visible",
      estimatedMinutesSavedPerWeek: 45,
      confidence: "high",
      relatedApps: ["CodeStudio", "Terminal"],
      applied: false,
    },
  ];
}

describe("Offline QR Code & Pairing URI", () => {
  it("generates a valid QR matrix with 7x7 finder patterns", () => {
    const uri = "cadencelens-p2p://pair?room=K7M-4PX&salt=0123456789abcdef0123456789abcdef&host=dev-a";
    const matrix = encodeQrMatrix(uri);

    expect(matrix.version).toBeGreaterThanOrEqual(1);
    expect(matrix.size).toBe(matrix.version * 4 + 17);
    expect(matrix.modules).toHaveLength(matrix.size);

    // Top-left finder pattern: outer border dark, center 3x3 dark
    expect(matrix.modules[0][0]).toBe(true);
    expect(matrix.modules[0][6]).toBe(true);
    expect(matrix.modules[6][0]).toBe(true);
    expect(matrix.modules[1][1]).toBe(false);
    expect(matrix.modules[3][3]).toBe(true);

    // Top-right and bottom-left finder centers
    expect(matrix.modules[3][matrix.size - 4]).toBe(true);
    expect(matrix.modules[matrix.size - 4][3]).toBe(true);
  });

  it("renders a self-contained SVG QR code", () => {
    const svg = renderQrSvg("cadencelens-p2p://pair?room=K7M-4PX", {
      pixelSize: 200,
      margin: 2,
      darkColor: "#111111",
      lightColor: "#fafafa",
    });
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('width="200" height="200"');
    expect(svg).toContain('fill="#fafafa"');
    expect(svg).toContain('<path d="M');
    expect(svg).toContain('fill="#111111"');
  });

  it("round-trips pairing URI parameters and rejects malformed URIs", () => {
    const uri = buildPairingUri({
      roomCode: "k7m4px",
      saltHex: "00112233445566778899aabbccddeeff",
      hostDeviceId: "dev-host-1",
      hostDisplayName: "Alice Laptop",
      expiresAtIso: "2026-12-27T12:00:00.000Z",
      lanHost: "192.168.1.42",
      lanPort: 45123,
    });

    const parsed = parsePairingUri(uri);
    expect(parsed.roomCode).toBe("K7M-4PX");
    expect(parsed.normalizedRoomCode).toBe("K7M4PX");
    expect(parsed.saltHex).toBe("00112233445566778899aabbccddeeff");
    expect(parsed.hostDeviceId).toBe("dev-host-1");
    expect(parsed.hostDisplayName).toBe("Alice Laptop");
    expect(parsed.lanHost).toBe("192.168.1.42");
    expect(parsed.lanPort).toBe(45123);

    expect(() => parsePairingUri("https://example.com?room=K7M-4PX")).toThrow();
    expect(() =>
      parsePairingUri("cadencelens-p2p://pair?room=A&salt=0011223344556677&host=h"),
    ).toThrow();
    expect(() =>
      parsePairingUri("cadencelens-p2p://pair?room=K7M-4PX&salt=bad&host=h"),
    ).toThrow();
  });
});

describe("P2pSyncService & Tier 2 P2pCrdtAdapter", () => {
  const activeServices: P2pSyncService[] = [];

  afterEach(() => {
    while (activeServices.length > 0) {
      activeServices.pop()?.dispose();
    }
  });

  it("pairs two peers via room code/QR URI with zero server and syncs a BehaviourReport", async () => {
    const peerA = new P2pSyncService({
      deviceId: "dev-alice",
      displayName: "Alice",
      platform: "macos",
    });
    const peerB = new P2pSyncService({
      deviceId: "dev-bob",
      displayName: "Bob",
      platform: "android",
    });
    activeServices.push(peerA, peerB);

    const { invite, qrSvg } = await peerA.createRoom("Alice");
    expect(invite.roomCode).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
    expect(qrSvg).toContain("<svg");

    await peerB.joinByUri(invite.qrUri, "Bob");

    // Allow microtask queue for BroadcastChannel / HMAC verification
    await new Promise((r) => setTimeout(r, 30));

    expect(peerA.getPairedDevices().map((d) => d.deviceId)).toContain("dev-bob");
    expect(peerB.getPairedDevices().map((d) => d.deviceId)).toContain("dev-alice");

    const report = makeSampleReport("sess-101", 89);
    const hacks = makeSampleHacks();
    await peerA.shareReport(report, hacks);

    await new Promise((r) => setTimeout(r, 30));

    const bobReports = peerB.getSharedReports();
    expect(bobReports).toHaveLength(1);
    expect(bobReports[0].senderDeviceId).toBe("dev-alice");
    expect(bobReports[0].report.sessionId).toBe("sess-101");
    expect(bobReports[0].report.focusScore).toBe(89);
    expect(bobReports[0].hacks).toHaveLength(1);
  });

  it("rejects tampered packets and immediately blocks sync after 1-tap unpair", async () => {
    const peerA = new P2pSyncService({
      deviceId: "dev-alice-2",
      displayName: "Alice",
    });
    const peerB = new P2pSyncService({
      deviceId: "dev-bob-2",
      displayName: "Bob",
    });
    activeServices.push(peerA, peerB);

    const { invite } = await peerA.createRoom("Alice");
    await peerB.joinRoom(invite.roomCode, invite.saltHex, "Bob");
    await new Promise((r) => setTimeout(r, 30));

    // Tampered wire message must be rejected
    const tamperedMsg: SyncWireMessage = {
      kind: "report_packet",
      roomCode: invite.roomCode,
      senderDeviceId: "dev-alice-2",
      sentAtIso: new Date().toISOString(),
      hmacHex: "0".repeat(64),
      packet: {
        packetId: "pkt-tampered",
        senderDeviceId: "dev-alice-2",
        senderName: "Alice",
        sharedAtIso: new Date().toISOString(),
        report: makeSampleReport("sess-tampered", 10),
        hacks: [],
      },
    };
    const accepted = await peerB.handleIncomingMessage(tamperedMsg);
    expect(accepted).toBe(false);
    expect(peerB.getSharedReports()).toHaveLength(0);

    // Legitimate sync works before unpair
    await peerA.shareReport(makeSampleReport("sess-valid", 82), makeSampleHacks());
    await new Promise((r) => setTimeout(r, 30));
    expect(peerB.getSharedReports()).toHaveLength(1);

    // 1-tap unpair immediately revokes dev-alice-2 on peerB
    await peerB.unpairDevice("dev-alice-2");
    expect(peerB.isDeviceRevoked("dev-alice-2")).toBe(true);
    expect(peerB.getPairedDevices()).toHaveLength(0);

    // Further reports from peerA are immediately blocked on peerB
    await peerA.shareReport(makeSampleReport("sess-after-unpair", 95), []);
    await new Promise((r) => setTimeout(r, 30));
    expect(peerB.getSharedReports()).toHaveLength(1);
    expect(peerB.getSharedReports()[0].report.sessionId).toBe("sess-valid");
  });

  it("supports Tier 2 P2pCrdtAdapter LWW merge semantics", async () => {
    const adapterA = new P2pCrdtAdapter<{ score: number }>({
      appId: "cadencelens",
      roomCode: "TST-999",
      deviceId: "dev-1",
    });
    const adapterB = new P2pCrdtAdapter<{ score: number }>({
      appId: "cadencelens",
      roomCode: "TST-999",
      deviceId: "dev-2",
    });

    await adapterA.upsert("rep-1", { score: 77 });
    const bundle = await adapterA.exportBundle();
    const applied = await adapterB.importBundle(bundle, "merge");
    expect(applied).toBe(1);
    expect((await adapterB.get("rep-1"))?.data.score).toBe(77);
  });
});

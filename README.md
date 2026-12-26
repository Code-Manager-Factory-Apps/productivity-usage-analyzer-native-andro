# CadenceLens — Offline Productivity Usage Analyzer

**CadenceLens** is a 100% offline-first native productivity usage analyzer built with **Tauri v2** (Rust + React 19 + TypeScript). It studies how you actually work — active apps, focus switches, typing/pointer cadence counts, and idle gaps — and turns that into concrete, evidence-tied productivity hacks grounded in your real behaviour.

---

## Privacy & Security Guarantees

- **Zero keystroke content:** Rust platform trackers use `AtomicU32` counters (`keystrokeCount`, `pointerEventCount`, `focusSwitchCount`). Characters, keycodes, and input values are **never** read or stored.
- **Zero screenshots:** Screen contents and pointer coordinates are never captured.
- **100% on-device intelligence:** All behaviour analysis, hack generation, QR code rendering, and HTML/PDF export run locally with zero external AI APIs, zero accounts, and zero cloud servers.
- **Honest OS degradation:** On sandboxed platforms (e.g., iOS / Android), `PlatformCapabilities` reports exact OS limits in plain language and degrades gracefully to in-app focus tracking + CSV/JSON log import.
- **Strict Tauri capabilities & CSP:** No `eval()`, no raw `innerHTML`, canonicalized `app_data_dir` file writes, and allowlisted export filenames.

---

## Architecture

- **Frontend (`src/`):**
  - `src/engine/` — Behaviour analyzer (`analyzer.ts`), >=5-rule evidence-tied hack engine (`hackEngine.ts`), strict allowlisted CSV/JSON importer (`logImporter.ts`), and original sample workdays (`sampleData.ts`).
  - `src/storage/` — Swappable 4-tier `StorageAdapter` (`LocalShareAdapter`, `TauriFileAdapter`, `P2pCrdtAdapter`) and privacy audit (`auditRepositories`, `auditSerializedStorage`).
  - `src/p2p/` — Pure-TS SVG QR generator (`qrCode.ts`) and serverless P2P sync (`syncService.ts`) with room-code pairing and 1-tap device unpair/revocation.
  - `src/export/` — Offline escaped HTML5 and binary PDF 1.4 report builder (`reportExporter.ts`).
  - `src/tests/` — End-to-end acceptance suite (`acceptance.test.ts`) covering all 6 specification criteria.
- **Native Core (`src-tauri/`):**
  - `src-tauri/src/capture/` — `cfg`-gated `PlatformTracker` implementations for macOS, Windows, Android, iOS, and fallback.
  - `src-tauri/src/p2p/` — UDP LAN discovery beacon, TCP peer sync, and `chacha20poly1305` AEAD encryption keyed via HKDF-SHA256 from the short room code.
  - `src-tauri/src/storage_cmd.rs` — Atomic `app_data_dir` JSON persistence and canonical export path guards.
  - `src-tauri/icons/` — Original CadenceLens SVG + multi-platform PNG, `.ico`, `.icns`, Android mipmap, and iOS AppIcon assets.

---

## Development & Verification

### Generate Original CadenceLens Icons
```bash
npm run icons:generate
# or directly:
node scripts/generate-icons.mjs
```

### Run Tests & Build
```bash
# Install JS dependencies
npm ci

# Run unit + end-to-end acceptance tests (Vitest)
npm test

# Typecheck & production bundle
npm run build

# Rust check & unit tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

### Native Tauri Builds
```bash
# Desktop (macOS / Windows / Linux)
npx tauri build

# Mobile (Android / iOS)
npx tauri android build
npx tauri ios build
```

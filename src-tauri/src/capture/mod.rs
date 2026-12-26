pub mod fallback;
pub mod macos;
pub mod mobile;
pub mod windows;

use serde::{Deserialize, Serialize};
use std::fmt;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

/// Target platform identifier matching `PlatformKind` in `src/types/domain.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlatformKind {
    Macos,
    Windows,
    Linux,
    Android,
    Ios,
    Web,
}

/// Capture mode matching `CaptureMode` in `src/types/domain.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CaptureMode {
    SystemWide,
    InAppDegraded,
    ImportOnly,
}

/// Application category matching `AppCategory` in `src/types/domain.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AppCategory {
    Coding,
    Writing,
    Communication,
    Browser,
    Design,
    Media,
    System,
    Other,
}

/// Capture engine lifecycle state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CaptureState {
    Idle,
    Running,
    Paused,
    Stopped,
}

impl fmt::Display for CaptureState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let label = match self {
            Self::Idle => "idle",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Stopped => "stopped",
        };
        f.write_str(label)
    }
}

/// Explicit per-permission consent flags matching `ConsentFlags` in `src/types/domain.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsentFlags {
    pub active_app: bool,
    /// Numeric typing cadence count only; never captures characters or keycodes.
    pub typing_rate: bool,
    /// Numeric pointer/touch event count only; never captures coordinates or screen content.
    pub pointer_activity: bool,
    pub idle_gaps: bool,
}

impl Default for ConsentFlags {
    fn default() -> Self {
        Self {
            active_app: false,
            typing_rate: false,
            pointer_activity: false,
            idle_gaps: false,
        }
    }
}

/// Truthful OS-level capture capabilities matching `PlatformCapabilities` in `src/types/domain.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformCapabilities {
    pub platform: PlatformKind,
    pub capture_mode: CaptureMode,
    pub supports_system_wide_active_app: bool,
    pub supports_system_wide_typing_count: bool,
    pub supports_system_wide_pointer_count: bool,
    pub supports_system_wide_idle: bool,
    pub permission_granted: bool,
    pub degradation_reason: Option<String>,
}

/// Count-only activity sample matching `ActivitySample` in `src/types/domain.ts`.
///
/// Privacy invariant: contains ONLY numeric counts (`keystroke_count`, `pointer_event_count`,
/// `focus_switch_count`, `duration_sec`, `is_idle`) and active app metadata. Typed characters,
/// keycodes, pointer coordinates, and screenshots are never represented or stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySample {
    pub id: String,
    pub timestamp_iso: String,
    pub duration_sec: u32,
    pub app_name: String,
    pub app_category: AppCategory,
    pub keystroke_count: u32,
    pub pointer_event_count: u32,
    pub focus_switch_count: u32,
    pub is_idle: bool,
}

/// Raw snapshot returned by a `PlatformTracker` for a single polling interval.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackerSnapshot {
    pub active_app: Option<String>,
    pub app_category: AppCategory,
    pub keystroke_delta: u32,
    pub pointer_delta: u32,
    pub idle_seconds: u32,
}

impl Default for TrackerSnapshot {
    fn default() -> Self {
        Self {
            active_app: None,
            app_category: AppCategory::Other,
            keystroke_delta: 0,
            pointer_delta: 0,
            idle_seconds: 0,
        }
    }
}

/// Current capture engine status returned to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStatus {
    pub state: CaptureState,
    pub session_title: String,
    pub consent: ConsentFlags,
    pub capabilities: PlatformCapabilities,
    pub sample_count: usize,
    pub total_duration_sec: u32,
    pub active_app: Option<String>,
    pub started_at_iso: Option<String>,
    pub ended_at_iso: Option<String>,
}

/// Errors produced by the capture state machine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaptureError {
    InvalidTransition { from: CaptureState, to: CaptureState },
    NotRunning(CaptureState),
}

impl fmt::Display for CaptureError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidTransition { from, to } => {
                write!(f, "invalid capture state transition: {from} -> {to}")
            }
            Self::NotRunning(state) => {
                write!(f, "capture engine is not running (current state: {state})")
            }
        }
    }
}

impl std::error::Error for CaptureError {}

/// Count-only atomic counters. Never stores characters, keycodes, or pointer coordinates.
#[derive(Debug, Default)]
pub struct CountOnlyCounters {
    keystrokes: AtomicU32,
    pointer_events: AtomicU32,
}

impl CountOnlyCounters {
    pub fn new() -> Self {
        Self::default()
    }

    /// Increments the keystroke counter by 1 only when `allowed` is true.
    pub fn increment_keystroke(&self, allowed: bool) {
        if allowed {
            self.keystrokes.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Increments the pointer/touch counter by 1 only when `allowed` is true.
    pub fn increment_pointer(&self, allowed: bool) {
        if allowed {
            self.pointer_events.fetch_add(1, Ordering::Relaxed);
        }
    }

    /// Atomically drains both counters, strictly enforcing `consent` so revoked sensors return 0.
    pub fn take_deltas(&self, consent: &ConsentFlags) -> (u32, u32) {
        let raw_keys = self.keystrokes.swap(0, Ordering::AcqRel);
        let raw_ptr = self.pointer_events.swap(0, Ordering::AcqRel);
        (
            if consent.typing_rate { raw_keys } else { 0 },
            if consent.pointer_activity { raw_ptr } else { 0 },
        )
    }

    /// Resets both counters to 0.
    pub fn reset(&self) {
        self.keystrokes.store(0, Ordering::Release);
        self.pointer_events.store(0, Ordering::Release);
    }
}

/// Shared count-only in-app tracker state reused by degraded backends and desktop fallbacks.
pub struct InAppTrackerState {
    default_app_name: &'static str,
    counters: CountOnlyCounters,
    activity: RwLock<(String, AppCategory)>,
}

impl InAppTrackerState {
    pub fn new(default_app_name: &'static str) -> Self {
        Self {
            default_app_name,
            counters: CountOnlyCounters::new(),
            activity: RwLock::new((default_app_name.to_string(), AppCategory::Other)),
        }
    }

    pub fn take_deltas(&self, consent: &ConsentFlags) -> (u32, u32) {
        self.counters.take_deltas(consent)
    }

    pub fn active_app(&self, consent: &ConsentFlags) -> (Option<String>, AppCategory) {
        if consent.active_app {
            let guard = self.activity.read().unwrap();
            (Some(guard.0.clone()), guard.1)
        } else {
            (None, AppCategory::Other)
        }
    }

    pub fn poll_snapshot(&self, consent: &ConsentFlags) -> TrackerSnapshot {
        let (keystroke_delta, pointer_delta) = self.take_deltas(consent);
        let (active_app, app_category) = self.active_app(consent);
        TrackerSnapshot {
            active_app,
            app_category,
            keystroke_delta,
            pointer_delta,
            idle_seconds: 0,
        }
    }

    pub fn record_keystroke(&self, consent: &ConsentFlags) {
        self.counters.increment_keystroke(consent.typing_rate);
    }

    pub fn record_pointer(&self, consent: &ConsentFlags) {
        self.counters.increment_pointer(consent.pointer_activity);
    }

    pub fn set_activity(&self, app_name: String, category: AppCategory) {
        let trimmed = app_name.trim();
        let resolved_name = if trimmed.is_empty() {
            self.default_app_name.to_string()
        } else {
            trimmed.to_string()
        };
        let resolved_cat = if category == AppCategory::Other {
            categorize_app(&resolved_name)
        } else {
            category
        };
        *self.activity.write().unwrap() = (resolved_name, resolved_cat);
    }

    pub fn reset(&self) {
        self.counters.reset();
    }
}

/// Cross-platform activity capture backend trait.
pub trait PlatformTracker: Send + Sync {
    fn capabilities(&self) -> PlatformCapabilities;
    fn poll_snapshot(&self, consent: &ConsentFlags) -> TrackerSnapshot;
    fn record_in_app_keystroke(&self, consent: &ConsentFlags);
    fn record_in_app_pointer(&self, consent: &ConsentFlags);
    fn set_in_app_activity(&self, app_name: String, category: AppCategory);
    fn reset_counters(&self);
}

/// Selects the appropriate `PlatformTracker` for the compile-time target OS.
pub fn create_platform_tracker() -> Arc<dyn PlatformTracker> {
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacOsTracker::new())
    }
    #[cfg(target_os = "windows")]
    {
        Arc::new(windows::WindowsTracker::new())
    }
    #[cfg(any(target_os = "ios", target_os = "android"))]
    {
        Arc::new(mobile::MobileTracker::new())
    }
    #[cfg(not(any(
        target_os = "macos",
        target_os = "windows",
        target_os = "ios",
        target_os = "android"
    )))]
    {
        Arc::new(fallback::FallbackTracker::new())
    }
}

/// Categorizes an application name into an `AppCategory` using case-insensitive heuristics.
pub fn categorize_app(app_name: &str) -> AppCategory {
    let lower = app_name.to_ascii_lowercase();
    if contains_any(&lower, &["code", "zed", "xcode", "studio", "terminal", "iterm", "wezterm", "nvim", "vim", "rustrover", "idea", "powershell", "cmd"]) {
        AppCategory::Coding
    } else if contains_any(&lower, &["slack", "discord", "teams", "zoom", "mail", "outlook", "messages", "telegram", "signal"]) {
        AppCategory::Communication
    } else if contains_any(&lower, &["firefox", "chrome", "safari", "edge", "arc", "brave", "browser"]) {
        AppCategory::Browser
    } else if contains_any(&lower, &["word", "docs", "notion", "obsidian", "notes", "pages", "writer", "typora"]) {
        AppCategory::Writing
    } else if contains_any(&lower, &["figma", "sketch", "photoshop", "illustrator", "blender", "gimp"]) {
        AppCategory::Design
    } else if contains_any(&lower, &["spotify", "music", "vlc", "youtube", "quicktime"]) {
        AppCategory::Media
    } else if contains_any(&lower, &["finder", "explorer", "settings", "system", "preferences"]) {
        AppCategory::System
    } else {
        AppCategory::Other
    }
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| haystack.contains(needle))
}

static SAMPLE_SEQ: AtomicU64 = AtomicU64::new(1);

fn next_sample_id() -> String {
    let seq = SAMPLE_SEQ.fetch_add(1, Ordering::Relaxed);
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("smp-{millis}-{seq}")
}

/// Formats the current UTC wall-clock time as an ISO-8601 string (`YYYY-MM-DDTHH:MM:SSZ`).
pub fn current_utc_iso() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format_unix_secs_iso(secs)
}

fn format_unix_secs_iso(unix_secs: u64) -> String {
    let days = (unix_secs / 86_400) as i64;
    let rem = unix_secs % 86_400;
    let hour = rem / 3_600;
    let minute = (rem % 3_600) / 60;
    let second = rem % 60;

    // Howard Hinnant's civil-from-days algorithm (UTC).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}Z")
}

/// Stateful capture engine managing lifecycle transitions, consent enforcement, and sample collection.
pub struct CaptureEngine {
    tracker: Arc<dyn PlatformTracker>,
    state: CaptureState,
    session_title: String,
    consent: ConsentFlags,
    samples: Vec<ActivitySample>,
    last_active_app: Option<String>,
    started_at_iso: Option<String>,
    ended_at_iso: Option<String>,
    idle_threshold_sec: u32,
}

impl CaptureEngine {
    pub fn new(tracker: Arc<dyn PlatformTracker>) -> Self {
        Self {
            tracker,
            state: CaptureState::Idle,
            session_title: "Live Session".to_string(),
            consent: ConsentFlags::default(),
            samples: Vec::new(),
            last_active_app: None,
            started_at_iso: None,
            ended_at_iso: None,
            idle_threshold_sec: 120,
        }
    }

    pub fn capabilities(&self) -> PlatformCapabilities {
        self.tracker.capabilities()
    }

    pub fn state(&self) -> CaptureState {
        self.state
    }

    pub fn consent(&self) -> ConsentFlags {
        self.consent
    }

    pub fn samples(&self) -> &[ActivitySample] {
        &self.samples
    }

    pub fn clear_samples(&mut self) {
        self.samples.clear();
        self.last_active_app = None;
    }

    /// Transitions `Idle | Stopped -> Running` with explicit consent flags.
    pub fn start(
        &mut self,
        consent: ConsentFlags,
        title: Option<String>,
    ) -> Result<CaptureStatus, CaptureError> {
        match self.state {
            CaptureState::Idle | CaptureState::Stopped => {
                self.state = CaptureState::Running;
                self.consent = consent;
                self.session_title = title
                    .map(|t| t.trim().to_string())
                    .filter(|t| !t.is_empty())
                    .unwrap_or_else(|| "Live Session".to_string());
                self.samples.clear();
                self.last_active_app = None;
                self.started_at_iso = Some(current_utc_iso());
                self.ended_at_iso = None;
                self.tracker.reset_counters();
                Ok(self.status())
            }
            from => Err(CaptureError::InvalidTransition {
                from,
                to: CaptureState::Running,
            }),
        }
    }

    /// Transitions `Running -> Paused`.
    pub fn pause(&mut self) -> Result<CaptureStatus, CaptureError> {
        match self.state {
            CaptureState::Running => {
                self.state = CaptureState::Paused;
                self.tracker.reset_counters();
                Ok(self.status())
            }
            from => Err(CaptureError::InvalidTransition {
                from,
                to: CaptureState::Paused,
            }),
        }
    }

    /// Transitions `Paused -> Running`.
    pub fn resume(&mut self) -> Result<CaptureStatus, CaptureError> {
        match self.state {
            CaptureState::Paused => {
                self.state = CaptureState::Running;
                self.tracker.reset_counters();
                Ok(self.status())
            }
            from => Err(CaptureError::InvalidTransition {
                from,
                to: CaptureState::Running,
            }),
        }
    }

    /// Transitions `Running | Paused -> Stopped`.
    pub fn stop(&mut self) -> Result<CaptureStatus, CaptureError> {
        match self.state {
            CaptureState::Running | CaptureState::Paused => {
                self.state = CaptureState::Stopped;
                self.ended_at_iso = Some(current_utc_iso());
                self.tracker.reset_counters();
                Ok(self.status())
            }
            from => Err(CaptureError::InvalidTransition {
                from,
                to: CaptureState::Stopped,
            }),
        }
    }

    /// Updates per-permission consent immediately and clears counters if any sensor was revoked.
    pub fn update_consent(&mut self, consent: ConsentFlags) -> CaptureStatus {
        let revoked_typing = self.consent.typing_rate && !consent.typing_rate;
        let revoked_pointer = self.consent.pointer_activity && !consent.pointer_activity;
        self.consent = consent;
        if !self.consent.active_app {
            self.last_active_app = None;
        }
        if revoked_typing || revoked_pointer {
            // Drain counters under the new consent flags so revoked sensors cannot retain stale counts.
            let _ = self.tracker.poll_snapshot(&self.consent);
        }
        self.status()
    }

    /// Records a single in-app keystroke count (no keycode/character) when running and consented.
    pub fn record_in_app_keystroke(&self) {
        if self.state == CaptureState::Running && self.consent.typing_rate {
            self.tracker.record_in_app_keystroke(&self.consent);
        }
    }

    /// Records a single in-app pointer/touch count (no coordinates) when running and consented.
    pub fn record_in_app_pointer(&self) {
        if self.state == CaptureState::Running && self.consent.pointer_activity {
            self.tracker.record_in_app_pointer(&self.consent);
        }
    }

    /// Sets the active in-app activity label for degraded/mobile environments.
    pub fn set_in_app_activity(&self, app_name: String, category: AppCategory) {
        self.tracker.set_in_app_activity(app_name, category);
    }

    /// Polls the `PlatformTracker` and appends a strictly consent-enforced `ActivitySample`.
    pub fn collect_sample(&mut self, duration_sec: u32) -> Result<ActivitySample, CaptureError> {
        if self.state != CaptureState::Running {
            return Err(CaptureError::NotRunning(self.state));
        }

        let snapshot = self.tracker.poll_snapshot(&self.consent);
        let duration_sec = duration_sec.max(1);

        let (app_name, app_category, focus_switch_count) = if self.consent.active_app {
            let resolved_name = snapshot
                .active_app
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "In-App Session".to_string());
            let switched = match &self.last_active_app {
                Some(prev) if prev != &resolved_name => 1,
                _ => 0,
            };
            self.last_active_app = Some(resolved_name.clone());
            (resolved_name, snapshot.app_category, switched)
        } else {
            self.last_active_app = None;
            ("Consent Off".to_string(), AppCategory::Other, 0)
        };

        let keystroke_count = if self.consent.typing_rate {
            snapshot.keystroke_delta
        } else {
            0
        };

        let pointer_event_count = if self.consent.pointer_activity {
            snapshot.pointer_delta
        } else {
            0
        };

        let is_idle = if self.consent.idle_gaps {
            snapshot.idle_seconds >= self.idle_threshold_sec
        } else {
            false
        };

        let sample = ActivitySample {
            id: next_sample_id(),
            timestamp_iso: current_utc_iso(),
            duration_sec,
            app_name,
            app_category,
            keystroke_count,
            pointer_event_count,
            focus_switch_count,
            is_idle,
        };

        self.samples.push(sample.clone());
        Ok(sample)
    }

    pub fn status(&self) -> CaptureStatus {
        let total_duration_sec = self.samples.iter().map(|s| s.duration_sec).sum();
        CaptureStatus {
            state: self.state,
            session_title: self.session_title.clone(),
            consent: self.consent,
            capabilities: self.tracker.capabilities(),
            sample_count: self.samples.len(),
            total_duration_sec,
            active_app: if self.consent.active_app {
                self.last_active_app.clone()
            } else {
                None
            },
            started_at_iso: self.started_at_iso.clone(),
            ended_at_iso: self.ended_at_iso.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct MockTracker {
        snapshot: Mutex<TrackerSnapshot>,
        counters: CountOnlyCounters,
        capabilities: PlatformCapabilities,
    }

    impl MockTracker {
        fn new(capabilities: PlatformCapabilities) -> Self {
            Self {
                snapshot: Mutex::new(TrackerSnapshot {
                    active_app: Some("Code".to_string()),
                    app_category: AppCategory::Coding,
                    keystroke_delta: 0,
                    pointer_delta: 0,
                    idle_seconds: 0,
                }),
                counters: CountOnlyCounters::new(),
                capabilities,
            }
        }

        fn set_snapshot(&self, snap: TrackerSnapshot) {
            *self.snapshot.lock().unwrap() = snap;
        }
    }

    impl PlatformTracker for MockTracker {
        fn capabilities(&self) -> PlatformCapabilities {
            self.capabilities.clone()
        }

        fn poll_snapshot(&self, consent: &ConsentFlags) -> TrackerSnapshot {
            let guard = self.snapshot.lock().unwrap();
            let (keys, ptrs) = self.counters.take_deltas(consent);
            TrackerSnapshot {
                active_app: if consent.active_app {
                    guard.active_app.clone()
                } else {
                    None
                },
                app_category: if consent.active_app {
                    guard.app_category
                } else {
                    AppCategory::Other
                },
                keystroke_delta: if consent.typing_rate {
                    guard.keystroke_delta.saturating_add(keys)
                } else {
                    0
                },
                pointer_delta: if consent.pointer_activity {
                    guard.pointer_delta.saturating_add(ptrs)
                } else {
                    0
                },
                idle_seconds: if consent.idle_gaps {
                    guard.idle_seconds
                } else {
                    0
                },
            }
        }

        fn record_in_app_keystroke(&self, consent: &ConsentFlags) {
            self.counters.increment_keystroke(consent.typing_rate);
        }

        fn record_in_app_pointer(&self, consent: &ConsentFlags) {
            self.counters.increment_pointer(consent.pointer_activity);
        }

        fn set_in_app_activity(&self, app_name: String, category: AppCategory) {
            let mut guard = self.snapshot.lock().unwrap();
            guard.active_app = Some(app_name);
            guard.app_category = category;
        }

        fn reset_counters(&self) {
            self.counters.reset();
        }
    }

    fn all_consent() -> ConsentFlags {
        ConsentFlags {
            active_app: true,
            typing_rate: true,
            pointer_activity: true,
            idle_gaps: true,
        }
    }

    #[test]
    fn capture_state_transitions_and_invalid_guards() {
        let tracker = Arc::new(MockTracker::new(fallback::fallback_capabilities_report()));
        let mut engine = CaptureEngine::new(tracker);

        assert_eq!(engine.state(), CaptureState::Idle);
        assert!(engine.pause().is_err());
        assert!(engine.resume().is_err());
        assert!(engine.stop().is_err());
        assert!(engine.collect_sample(5).is_err());

        // idle -> running
        let status = engine.start(all_consent(), Some("Deep Work".into())).unwrap();
        assert_eq!(status.state, CaptureState::Running);
        assert_eq!(status.session_title, "Deep Work");
        assert!(engine.start(all_consent(), None).is_err());

        // running -> paused
        let status = engine.pause().unwrap();
        assert_eq!(status.state, CaptureState::Paused);
        assert!(engine.pause().is_err());
        assert!(engine.collect_sample(5).is_err());

        // paused -> running
        let status = engine.resume().unwrap();
        assert_eq!(status.state, CaptureState::Running);
        assert!(engine.resume().is_err());

        // running -> stopped
        let status = engine.stop().unwrap();
        assert_eq!(status.state, CaptureState::Stopped);
        assert!(status.ended_at_iso.is_some());
        assert!(engine.pause().is_err());
        assert!(engine.resume().is_err());
        assert!(engine.stop().is_err());
        assert!(engine.collect_sample(5).is_err());

        // stopped -> running (new session)
        let status = engine.start(all_consent(), None).unwrap();
        assert_eq!(status.state, CaptureState::Running);
        assert_eq!(status.sample_count, 0);
    }

    #[test]
    fn consent_enforcement_revoked_sensors_always_record_zero() {
        let tracker = Arc::new(MockTracker::new(fallback::fallback_capabilities_report()));
        tracker.set_snapshot(TrackerSnapshot {
            active_app: Some("Obsidian".to_string()),
            app_category: AppCategory::Writing,
            keystroke_delta: 42,
            pointer_delta: 19,
            idle_seconds: 300,
        });

        let mut engine = CaptureEngine::new(tracker.clone());

        // Start with all sensors revoked.
        engine.start(ConsentFlags::default(), None).unwrap();
        engine.record_in_app_keystroke();
        engine.record_in_app_pointer();

        let sample = engine.collect_sample(10).unwrap();
        assert_eq!(sample.app_name, "Consent Off");
        assert_eq!(sample.app_category, AppCategory::Other);
        assert_eq!(sample.keystroke_count, 0);
        assert_eq!(sample.pointer_event_count, 0);
        assert_eq!(sample.focus_switch_count, 0);
        assert!(!sample.is_idle);

        // Enable typing_rate and idle_gaps only; pointer_activity and active_app stay off.
        engine.update_consent(ConsentFlags {
            active_app: false,
            typing_rate: true,
            pointer_activity: false,
            idle_gaps: true,
        });
        engine.record_in_app_keystroke();
        engine.record_in_app_pointer();

        let sample2 = engine.collect_sample(10).unwrap();
        assert_eq!(sample2.app_name, "Consent Off");
        assert_eq!(sample2.keystroke_count, 43);
        assert_eq!(sample2.pointer_event_count, 0);
        assert_eq!(sample2.focus_switch_count, 0);
        assert!(sample2.is_idle);

        // Revoke typing_rate mid-session and confirm it returns to 0 immediately.
        engine.update_consent(ConsentFlags {
            active_app: true,
            typing_rate: false,
            pointer_activity: false,
            idle_gaps: false,
        });
        let sample3 = engine.collect_sample(10).unwrap();
        assert_eq!(sample3.app_name, "Obsidian");
        assert_eq!(sample3.keystroke_count, 0);
        assert_eq!(sample3.pointer_event_count, 0);
        assert!(!sample3.is_idle);
    }

    #[test]
    fn sample_serialization_is_strictly_count_only_without_text_fields() {
        let tracker = Arc::new(MockTracker::new(fallback::fallback_capabilities_report()));
        let mut engine = CaptureEngine::new(tracker);
        engine.start(all_consent(), None).unwrap();
        engine.record_in_app_keystroke();
        engine.record_in_app_keystroke();
        engine.record_in_app_pointer();

        let sample = engine.collect_sample(5).unwrap();
        let json_value = serde_json::to_value(&sample).unwrap();
        let obj = json_value.as_object().unwrap();

        let expected_keys = [
            "id",
            "timestampIso",
            "durationSec",
            "appName",
            "appCategory",
            "keystrokeCount",
            "pointerEventCount",
            "focusSwitchCount",
            "isIdle",
        ];
        assert_eq!(obj.len(), expected_keys.len());
        for key in expected_keys {
            assert!(obj.contains_key(key), "missing expected key {key}");
        }
        assert_eq!(obj.get("keystrokeCount").unwrap().as_u64(), Some(2));
        assert_eq!(obj.get("pointerEventCount").unwrap().as_u64(), Some(1));

        for forbidden in [
            "text",
            "typedText",
            "key",
            "keyCode",
            "keycode",
            "characters",
            "screenshot",
            "windowTitle",
            "coordinates",
        ] {
            assert!(!obj.contains_key(forbidden), "forbidden field {forbidden} present");
        }
    }

    #[test]
    fn truthful_platform_capabilities_per_target_os() {
        let mac_granted = macos::macos_capabilities_report(true);
        assert_eq!(mac_granted.platform, PlatformKind::Macos);
        assert_eq!(mac_granted.capture_mode, CaptureMode::SystemWide);
        assert!(mac_granted.supports_system_wide_active_app);
        assert!(mac_granted.supports_system_wide_typing_count);
        assert!(mac_granted.supports_system_wide_pointer_count);
        assert!(mac_granted.supports_system_wide_idle);
        assert!(mac_granted.permission_granted);
        assert!(mac_granted.degradation_reason.is_none());

        let mac_denied = macos::macos_capabilities_report(false);
        assert_eq!(mac_denied.capture_mode, CaptureMode::InAppDegraded);
        assert!(!mac_denied.permission_granted);
        assert!(mac_denied.degradation_reason.is_some());

        let win = windows::windows_capabilities_report();
        assert_eq!(win.platform, PlatformKind::Windows);
        assert_eq!(win.capture_mode, CaptureMode::SystemWide);
        assert!(win.supports_system_wide_active_app);
        assert!(win.supports_system_wide_typing_count);
        assert!(win.supports_system_wide_pointer_count);
        assert!(win.supports_system_wide_idle);
        assert!(win.permission_granted);

        let ios = mobile::ios_capabilities_report();
        assert_eq!(ios.platform, PlatformKind::Ios);
        assert_eq!(ios.capture_mode, CaptureMode::InAppDegraded);
        assert!(!ios.supports_system_wide_active_app);
        assert!(!ios.supports_system_wide_typing_count);
        assert!(!ios.supports_system_wide_pointer_count);
        assert!(!ios.supports_system_wide_idle);
        assert!(ios.degradation_reason.is_some());

        let android = mobile::android_capabilities_report();
        assert_eq!(android.platform, PlatformKind::Android);
        assert_eq!(android.capture_mode, CaptureMode::InAppDegraded);
        assert!(!android.supports_system_wide_active_app);
        assert!(!android.supports_system_wide_typing_count);
        assert!(android.degradation_reason.is_some());

        let fallback = fallback::fallback_capabilities_report();
        assert_eq!(fallback.platform, PlatformKind::Linux);
        assert_eq!(fallback.capture_mode, CaptureMode::InAppDegraded);
        assert!(!fallback.supports_system_wide_active_app);
        assert!(fallback.degradation_reason.is_some());
    }
}

use super::{
    AppCategory, CaptureMode, ConsentFlags, InAppTrackerState, PlatformCapabilities, PlatformKind,
    PlatformTracker, TrackerSnapshot,
};

/// Builds a truthful `PlatformCapabilities` report for Linux / restricted environments.
pub fn fallback_capabilities_report() -> PlatformCapabilities {
    PlatformCapabilities {
        platform: PlatformKind::Linux,
        capture_mode: CaptureMode::InAppDegraded,
        supports_system_wide_active_app: false,
        supports_system_wide_typing_count: false,
        supports_system_wide_pointer_count: false,
        supports_system_wide_idle: false,
        permission_granted: true,
        degradation_reason: Some(
            "System-wide capture is unavailable in this environment; using in-app session tracking (count-only) and CSV/JSON import."
                .to_string(),
        ),
    }
}

/// Fallback `PlatformTracker` for Linux and restricted/headless environments.
pub struct FallbackTracker {
    in_app: InAppTrackerState,
}

impl FallbackTracker {
    pub fn new() -> Self {
        Self {
            in_app: InAppTrackerState::new("In-App Session"),
        }
    }
}

impl Default for FallbackTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl PlatformTracker for FallbackTracker {
    fn capabilities(&self) -> PlatformCapabilities {
        fallback_capabilities_report()
    }

    fn poll_snapshot(&self, consent: &ConsentFlags) -> TrackerSnapshot {
        self.in_app.poll_snapshot(consent)
    }

    fn record_in_app_keystroke(&self, consent: &ConsentFlags) {
        self.in_app.record_keystroke(consent);
    }

    fn record_in_app_pointer(&self, consent: &ConsentFlags) {
        self.in_app.record_pointer(consent);
    }

    fn set_in_app_activity(&self, app_name: String, category: AppCategory) {
        self.in_app.set_activity(app_name, category);
    }

    fn reset_counters(&self) {
        self.in_app.reset();
    }
}

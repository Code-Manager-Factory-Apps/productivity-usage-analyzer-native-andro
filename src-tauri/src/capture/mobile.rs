use super::{
    AppCategory, CaptureMode, ConsentFlags, InAppTrackerState, PlatformCapabilities, PlatformKind,
    PlatformTracker, TrackerSnapshot,
};

/// Builds a truthful `PlatformCapabilities` report for iOS.
pub fn ios_capabilities_report() -> PlatformCapabilities {
    PlatformCapabilities {
        platform: PlatformKind::Ios,
        capture_mode: CaptureMode::InAppDegraded,
        supports_system_wide_active_app: false,
        supports_system_wide_typing_count: false,
        supports_system_wide_pointer_count: false,
        supports_system_wide_idle: false,
        permission_granted: true,
        degradation_reason: Some(
            "iOS does not allow background apps to observe other apps or system-wide input. CadenceLens uses in-app focus sessions (count-only) and CSV/JSON log import."
                .to_string(),
        ),
    }
}

/// Builds a truthful `PlatformCapabilities` report for Android.
pub fn android_capabilities_report() -> PlatformCapabilities {
    PlatformCapabilities {
        platform: PlatformKind::Android,
        capture_mode: CaptureMode::InAppDegraded,
        supports_system_wide_active_app: false,
        supports_system_wide_typing_count: false,
        supports_system_wide_pointer_count: false,
        supports_system_wide_idle: false,
        permission_granted: true,
        degradation_reason: Some(
            "Android sandboxing restricts system-wide input counters without special system access. CadenceLens uses in-app focus sessions (count-only) and CSV/JSON log import."
                .to_string(),
        ),
    }
}

/// Mobile `PlatformTracker` for iOS and Android providing honest in-app degraded capture.
pub struct MobileTracker {
    in_app: InAppTrackerState,
}

impl MobileTracker {
    pub fn new() -> Self {
        Self {
            in_app: InAppTrackerState::new("In-App Focus"),
        }
    }
}

impl Default for MobileTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl PlatformTracker for MobileTracker {
    fn capabilities(&self) -> PlatformCapabilities {
        #[cfg(target_os = "ios")]
        {
            ios_capabilities_report()
        }
        #[cfg(not(target_os = "ios"))]
        {
            android_capabilities_report()
        }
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

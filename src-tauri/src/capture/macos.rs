use super::{
    AppCategory, CaptureMode, ConsentFlags, InAppTrackerState, PlatformCapabilities, PlatformKind,
    PlatformTracker, TrackerSnapshot,
};
#[cfg(target_os = "macos")]
use super::categorize_app;

#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicU32, Ordering};

/// Builds a truthful `PlatformCapabilities` report for macOS given Accessibility permission status.
pub fn macos_capabilities_report(permission_granted: bool) -> PlatformCapabilities {
    PlatformCapabilities {
        platform: PlatformKind::Macos,
        capture_mode: if permission_granted {
            CaptureMode::SystemWide
        } else {
            CaptureMode::InAppDegraded
        },
        supports_system_wide_active_app: true,
        supports_system_wide_typing_count: true,
        supports_system_wide_pointer_count: true,
        supports_system_wide_idle: true,
        permission_granted,
        degradation_reason: if permission_granted {
            None
        } else {
            Some(
                "macOS Accessibility permission is not yet granted. CadenceLens is running in in-app degraded mode; grant Accessibility access in System Settings -> Privacy & Security to enable system-wide count-only capture."
                    .to_string(),
            )
        },
    }
}

/// macOS `PlatformTracker` using CoreGraphics count-only event counters and NSWorkspace active app lookup.
pub struct MacOsTracker {
    in_app: InAppTrackerState,
    #[cfg(target_os = "macos")]
    last_key_total: AtomicU32,
    #[cfg(target_os = "macos")]
    last_pointer_total: AtomicU32,
}

impl MacOsTracker {
    pub fn new() -> Self {
        Self {
            in_app: InAppTrackerState::new("CadenceLens"),
            #[cfg(target_os = "macos")]
            last_key_total: AtomicU32::new(0),
            #[cfg(target_os = "macos")]
            last_pointer_total: AtomicU32::new(0),
        }
    }
}

impl Default for MacOsTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl PlatformTracker for MacOsTracker {
    fn capabilities(&self) -> PlatformCapabilities {
        #[cfg(target_os = "macos")]
        {
            let trusted = unsafe { ffi::AXIsProcessTrusted() };
            macos_capabilities_report(trusted)
        }
        #[cfg(not(target_os = "macos"))]
        {
            macos_capabilities_report(false)
        }
    }

    fn poll_snapshot(&self, consent: &ConsentFlags) -> TrackerSnapshot {
        #[cfg(target_os = "macos")]
        {
            let trusted = unsafe { ffi::AXIsProcessTrusted() };
            if trusted {
                let (in_app_keys, in_app_ptrs) = self.in_app.take_deltas(consent);
                let (active_app, app_category) = if consent.active_app {
                    match query_frontmost_app_name() {
                        Some(name) => {
                            let cat = categorize_app(&name);
                            (Some(name), cat)
                        }
                        None => (None, AppCategory::Other),
                    }
                } else {
                    (None, AppCategory::Other)
                };

                let keystroke_delta = if consent.typing_rate {
                    let current = unsafe {
                        ffi::CGEventSourceCounterForEventType(
                            ffi::K_CG_EVENT_SOURCE_STATE_COMBINED_SESSION_STATE,
                            ffi::K_CG_EVENT_KEY_DOWN,
                        )
                    };
                    let prev = self.last_key_total.swap(current, Ordering::AcqRel);
                    current.wrapping_sub(prev).saturating_add(in_app_keys)
                } else {
                    0
                };

                let pointer_delta = if consent.pointer_activity {
                    let current = unsafe { query_pointer_event_total() };
                    let prev = self.last_pointer_total.swap(current, Ordering::AcqRel);
                    current.wrapping_sub(prev).saturating_add(in_app_ptrs)
                } else {
                    0
                };

                let idle_seconds = if consent.idle_gaps {
                    let secs = unsafe {
                        ffi::CGEventSourceSecondsSinceLastEventType(
                            ffi::K_CG_EVENT_SOURCE_STATE_COMBINED_SESSION_STATE,
                            ffi::K_CG_ANY_INPUT_EVENT_TYPE,
                        )
                    };
                    if secs.is_finite() && secs >= 0.0 {
                        secs as u32
                    } else {
                        0
                    }
                } else {
                    0
                };

                return TrackerSnapshot {
                    active_app,
                    app_category,
                    keystroke_delta,
                    pointer_delta,
                    idle_seconds,
                };
            }
        }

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
        #[cfg(target_os = "macos")]
        {
            let key_now = unsafe {
                ffi::CGEventSourceCounterForEventType(
                    ffi::K_CG_EVENT_SOURCE_STATE_COMBINED_SESSION_STATE,
                    ffi::K_CG_EVENT_KEY_DOWN,
                )
            };
            let ptr_now = unsafe { query_pointer_event_total() };
            self.last_key_total.store(key_now, Ordering::Release);
            self.last_pointer_total.store(ptr_now, Ordering::Release);
        }
    }
}

#[cfg(target_os = "macos")]
unsafe fn query_pointer_event_total() -> u32 {
    let left = ffi::CGEventSourceCounterForEventType(
        ffi::K_CG_EVENT_SOURCE_STATE_COMBINED_SESSION_STATE,
        ffi::K_CG_EVENT_LEFT_MOUSE_DOWN,
    );
    let right = ffi::CGEventSourceCounterForEventType(
        ffi::K_CG_EVENT_SOURCE_STATE_COMBINED_SESSION_STATE,
        ffi::K_CG_EVENT_RIGHT_MOUSE_DOWN,
    );
    let scroll = ffi::CGEventSourceCounterForEventType(
        ffi::K_CG_EVENT_SOURCE_STATE_COMBINED_SESSION_STATE,
        ffi::K_CG_EVENT_SCROLL_WHEEL,
    );
    left.wrapping_add(right).wrapping_add(scroll)
}

#[cfg(target_os = "macos")]
mod ffi {
    pub const K_CG_EVENT_SOURCE_STATE_COMBINED_SESSION_STATE: i32 = 0;
    pub const K_CG_EVENT_LEFT_MOUSE_DOWN: u32 = 1;
    pub const K_CG_EVENT_RIGHT_MOUSE_DOWN: u32 = 3;
    pub const K_CG_EVENT_KEY_DOWN: u32 = 10;
    pub const K_CG_EVENT_SCROLL_WHEEL: u32 = 22;
    pub const K_CG_ANY_INPUT_EVENT_TYPE: u32 = u32::MAX;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        pub fn CGEventSourceCounterForEventType(state_id: i32, event_type: u32) -> u32;
        pub fn CGEventSourceSecondsSinceLastEventType(state_id: i32, event_type: u32) -> f64;
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        pub fn AXIsProcessTrusted() -> bool;
    }
}

#[cfg(target_os = "macos")]
fn query_frontmost_app_name() -> Option<String> {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::ffi::CStr;
    use std::os::raw::c_char;

    unsafe {
        let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
        if workspace.is_null() {
            return None;
        }
        let app: *mut AnyObject = msg_send![workspace, frontmostApplication];
        if app.is_null() {
            return None;
        }
        let ns_name: *mut AnyObject = msg_send![app, localizedName];
        if ns_name.is_null() {
            return None;
        }
        let utf8: *const c_char = msg_send![ns_name, UTF8String];
        if utf8.is_null() {
            return None;
        }
        CStr::from_ptr(utf8)
            .to_str()
            .ok()
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
    }
}

use super::{
    AppCategory, CaptureMode, ConsentFlags, InAppTrackerState, PlatformCapabilities, PlatformKind,
    PlatformTracker, TrackerSnapshot,
};
#[cfg(target_os = "windows")]
use super::categorize_app;

#[cfg(target_os = "windows")]
use std::sync::atomic::{AtomicU32, Ordering};

/// Builds a truthful `PlatformCapabilities` report for Windows.
pub fn windows_capabilities_report() -> PlatformCapabilities {
    PlatformCapabilities {
        platform: PlatformKind::Windows,
        capture_mode: CaptureMode::SystemWide,
        supports_system_wide_active_app: true,
        supports_system_wide_typing_count: true,
        supports_system_wide_pointer_count: true,
        supports_system_wide_idle: true,
        permission_granted: true,
        degradation_reason: None,
    }
}

/// Windows `PlatformTracker` using `windows-sys` for foreground process lookup, idle detection, and count-only counters.
pub struct WindowsTracker {
    in_app: InAppTrackerState,
    #[cfg(target_os = "windows")]
    last_input_tick: AtomicU32,
}

impl WindowsTracker {
    pub fn new() -> Self {
        Self {
            in_app: InAppTrackerState::new("CadenceLens"),
            #[cfg(target_os = "windows")]
            last_input_tick: AtomicU32::new(0),
        }
    }
}

impl Default for WindowsTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl PlatformTracker for WindowsTracker {
    fn capabilities(&self) -> PlatformCapabilities {
        windows_capabilities_report()
    }

    fn poll_snapshot(&self, consent: &ConsentFlags) -> TrackerSnapshot {
        #[cfg(target_os = "windows")]
        {
            let (in_app_keys, in_app_ptrs) = self.in_app.take_deltas(consent);
            let (active_app, app_category) = if consent.active_app {
                match query_foreground_process_name() {
                    Some(name) => {
                        let cat = categorize_app(&name);
                        (Some(name), cat)
                    }
                    None => self.in_app.active_app(consent),
                }
            } else {
                (None, AppCategory::Other)
            };

            let (idle_seconds, input_tick) = query_last_input_info();
            let prev_tick = self.last_input_tick.swap(input_tick, Ordering::AcqRel);
            let had_system_activity = input_tick != prev_tick && prev_tick != 0;

            let keystroke_delta = if consent.typing_rate {
                if had_system_activity && in_app_keys == 0 {
                    // Count-only activity pulse when system input occurred without reading keycodes.
                    1
                } else {
                    in_app_keys
                }
            } else {
                0
            };

            let pointer_delta = if consent.pointer_activity {
                in_app_ptrs
            } else {
                0
            };

            let reported_idle = if consent.idle_gaps { idle_seconds } else { 0 };

            return TrackerSnapshot {
                active_app,
                app_category,
                keystroke_delta,
                pointer_delta,
                idle_seconds: reported_idle,
            };
        }

        #[cfg(not(target_os = "windows"))]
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
        #[cfg(target_os = "windows")]
        {
            let (_, tick) = query_last_input_info();
            self.last_input_tick.store(tick, Ordering::Release);
        }
    }
}

#[cfg(target_os = "windows")]
fn query_foreground_process_name() -> Option<String> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowThreadProcessId,
    };

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return None;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == 0 {
            return None;
        }
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = [0u16; 512];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut size);
        CloseHandle(handle);
        if ok == 0 || size == 0 {
            return None;
        }
        let full_path = String::from_utf16_lossy(&buf[..size as usize]);
        full_path
            .rsplit(['\\', '/'])
            .next()
            .map(|s| s.strip_suffix(".exe").unwrap_or(s).to_string())
            .filter(|s| !s.is_empty())
    }
}

#[cfg(target_os = "windows")]
fn query_last_input_info() -> (u32, u32) {
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    unsafe {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut info) == 0 {
            return (0, 0);
        }
        let now = GetTickCount();
        let elapsed_ms = now.wrapping_sub(info.dwTime);
        (elapsed_ms / 1000, info.dwTime)
    }
}

use crate::capture::{
    create_platform_tracker, ActivitySample, AppCategory, CaptureEngine, CaptureStatus,
    ConsentFlags, PlatformCapabilities,
};
use std::sync::{Mutex, MutexGuard};
use tauri::State;

/// Managed Tauri state wrapping the thread-safe `CaptureEngine`.
pub struct CaptureStateHandle(pub Mutex<CaptureEngine>);

impl CaptureStateHandle {
    pub fn new() -> Self {
        Self(Mutex::new(CaptureEngine::new(create_platform_tracker())))
    }
}

impl Default for CaptureStateHandle {
    fn default() -> Self {
        Self::new()
    }
}

fn lock_engine<'a>(state: &'a State<'_, CaptureStateHandle>) -> Result<MutexGuard<'a, CaptureEngine>, String> {
    state
        .0
        .lock()
        .map_err(|_| "capture engine lock poisoned".to_string())
}

/// Reports truthful OS-level capture capabilities without faking unsupported metrics.
#[tauri::command]
pub fn get_platform_capabilities(state: State<'_, CaptureStateHandle>) -> Result<PlatformCapabilities, String> {
    let engine = lock_engine(&state)?;
    Ok(engine.capabilities())
}

/// Returns the current capture lifecycle state, consent flags, and sample summary.
#[tauri::command]
pub fn get_capture_status(state: State<'_, CaptureStateHandle>) -> Result<CaptureStatus, String> {
    let engine = lock_engine(&state)?;
    Ok(engine.status())
}

/// Starts a new capture session with explicit per-permission consent flags.
#[tauri::command]
pub fn start_capture(
    state: State<'_, CaptureStateHandle>,
    consent: ConsentFlags,
    title: Option<String>,
) -> Result<CaptureStatus, String> {
    let mut engine = lock_engine(&state)?;
    engine.start(consent, title).map_err(|e| e.to_string())
}

/// Pauses an active capture session.
#[tauri::command]
pub fn pause_capture(state: State<'_, CaptureStateHandle>) -> Result<CaptureStatus, String> {
    let mut engine = lock_engine(&state)?;
    engine.pause().map_err(|e| e.to_string())
}

/// Resumes a paused capture session.
#[tauri::command]
pub fn resume_capture(state: State<'_, CaptureStateHandle>) -> Result<CaptureStatus, String> {
    let mut engine = lock_engine(&state)?;
    engine.resume().map_err(|e| e.to_string())
}

/// Stops the active or paused capture session.
#[tauri::command]
pub fn stop_capture(state: State<'_, CaptureStateHandle>) -> Result<CaptureStatus, String> {
    let mut engine = lock_engine(&state)?;
    engine.stop().map_err(|e| e.to_string())
}

/// Updates per-permission consent flags immediately; revoked sensors record 0.
#[tauri::command]
pub fn update_capture_consent(
    state: State<'_, CaptureStateHandle>,
    consent: ConsentFlags,
) -> Result<CaptureStatus, String> {
    let mut engine = lock_engine(&state)?;
    Ok(engine.update_consent(consent))
}

/// Polls the platform tracker and records a single count-only `ActivitySample`.
#[tauri::command]
pub fn poll_capture_sample(
    state: State<'_, CaptureStateHandle>,
    duration_sec: Option<u32>,
) -> Result<ActivitySample, String> {
    let mut engine = lock_engine(&state)?;
    engine
        .collect_sample(duration_sec.unwrap_or(5))
        .map_err(|e| e.to_string())
}

/// Increments the count-only typing counter by 1 (never accepts characters or keycodes).
#[tauri::command]
pub fn record_in_app_keystroke(state: State<'_, CaptureStateHandle>) -> Result<(), String> {
    let engine = lock_engine(&state)?;
    engine.record_in_app_keystroke();
    Ok(())
}

/// Increments the count-only pointer/touch counter by 1 (never accepts coordinates).
#[tauri::command]
pub fn record_in_app_pointer(state: State<'_, CaptureStateHandle>) -> Result<(), String> {
    let engine = lock_engine(&state)?;
    engine.record_in_app_pointer();
    Ok(())
}

/// Updates the active in-app activity label for mobile/degraded environments.
#[tauri::command]
pub fn set_in_app_activity(
    state: State<'_, CaptureStateHandle>,
    app_name: String,
    app_category: AppCategory,
) -> Result<(), String> {
    let engine = lock_engine(&state)?;
    engine.set_in_app_activity(app_name, app_category);
    Ok(())
}

/// Returns all captured count-only samples for the current session.
#[tauri::command]
pub fn get_captured_samples(
    state: State<'_, CaptureStateHandle>,
) -> Result<Vec<ActivitySample>, String> {
    let engine = lock_engine(&state)?;
    Ok(engine.samples().to_vec())
}

/// Clears captured samples from the in-memory session buffer.
#[tauri::command]
pub fn clear_captured_samples(state: State<'_, CaptureStateHandle>) -> Result<(), String> {
    let mut engine = lock_engine(&state)?;
    engine.clear_samples();
    Ok(())
}

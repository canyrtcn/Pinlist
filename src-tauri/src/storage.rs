use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use crate::models::AppStateData;
use crate::win_native::replace_file_atomic;

pub const ALL_LISTS_ID: &str = "__all__";

static WRITE_LOCK: Mutex<()> = Mutex::new(());
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

pub fn fnv1a_hash(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

pub fn read_file_hash(path: &Path) -> Option<u64> {
    fs::read(path).ok().map(|b| fnv1a_hash(&b))
}

pub fn state_file_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("state.json")
}

pub fn normalize_state(mut state: AppStateData) -> AppStateData {
    if state.version < 2 {
        state.version = 2;
    }
    match state.settings.theme.as_str() {
        "ember"
        | "liquid-glass"
        | "paper-note"
        | "swiss-mono"
        | "ceramic-frost"
        | "dark"
        | "light"
        | "midnight"
        | "adaptive" => {},
        _ => state.settings.theme = "adaptive".to_string(),
    }
    state.settings.glass_opacity = state.settings.glass_opacity.clamp(10, 98);
    if let Some(ref b) = state.settings.widget_bounds {
        if b.width < 320 || b.height < 420 || b.width > 2400 || b.height > 2000 {
            state.settings.widget_bounds = None;
        }
    }
    if state.lists.is_empty() {
        let defaults = AppStateData::default();
        state.lists = defaults.lists;
    }
    if state.active_list_id != ALL_LISTS_ID
        && !state.lists.iter().any(|l| l.id == state.active_list_id)
    {
        state.active_list_id = ALL_LISTS_ID.to_string();
    }
    let fallback_list_id = state.lists[0].id.clone();
    for task in &mut state.tasks {
        if !state.lists.iter().any(|l| l.id == task.list_id) {
            task.list_id = fallback_list_id.clone();
        }
        if task.progress > 100 {
            task.progress = 100;
        }
        if task.updated_at == 0 {
            task.updated_at = task.created_at;
        }
        for sub in &mut task.subtasks {
            if sub.completed && sub.status != "done" {
                sub.status = "done".to_string();
            } else if !sub.completed && sub.status == "done" {
                sub.status = "pending".to_string();
            }
        }
        if !task.subtasks.is_empty() {
            let done_count = task.subtasks.iter().filter(|s| s.completed).count();
            let pct = ((done_count as f64 / task.subtasks.len() as f64) * 100.0).round() as u8;
            task.progress = if task.completed { 100 } else { pct };
        } else if task.completed {
            task.progress = 100;
        }
    }
    state
}

pub fn get_file_mtime_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn read_string_with_retry(path: &Path) -> Result<String, std::io::Error> {
    let mut last_err = None;
    for attempt in 0..4u64 {
        match fs::read_to_string(path) {
            Ok(s) => return Ok(s),
            Err(e) => {
                last_err = Some(e);
                if attempt < 3 {
                    std::thread::sleep(std::time::Duration::from_millis(25 * (attempt + 1)));
                }
            }
        }
    }
    Err(last_err.unwrap_or_else(|| std::io::Error::new(std::io::ErrorKind::Other, "read failed")))
}

pub fn load_state_from_path(path: &Path) -> Result<AppStateData, String> {
    if !path.exists() {
        let bak_path = path.with_extension("json.bak");
        if bak_path.exists() {
            if let Ok(bak_raw) = read_string_with_retry(&bak_path) {
                if let Ok(parsed) = serde_json::from_str::<AppStateData>(&bak_raw) {
                    return Ok(normalize_state(parsed));
                }
            }
        }
        return Ok(AppStateData::default());
    }
    let raw = match read_string_with_retry(path) {
        Ok(r) => r,
        Err(err) => {
            let bak_path = path.with_extension("json.bak");
            if bak_path.exists() {
                if let Ok(bak_raw) = read_string_with_retry(&bak_path) {
                    if let Ok(parsed) = serde_json::from_str::<AppStateData>(&bak_raw) {
                        return Ok(normalize_state(parsed));
                    }
                }
            }
            return Err(format!("Failed to read state: {err}"));
        }
    };
    if raw.trim().is_empty() {
        let bak_path = path.with_extension("json.bak");
        if bak_path.exists() {
            if let Ok(bak_raw) = read_string_with_retry(&bak_path) {
                if let Ok(parsed) = serde_json::from_str::<AppStateData>(&bak_raw) {
                    return Ok(normalize_state(parsed));
                }
            }
        }
        return Ok(AppStateData::default());
    }
    match serde_json::from_str::<AppStateData>(&raw) {
        Ok(parsed) => Ok(normalize_state(parsed)),
        Err(err) => {
            let bak_path = path.with_extension("json.bak");
            if bak_path.exists() {
                if let Ok(bak_raw) = read_string_with_retry(&bak_path) {
                    if let Ok(parsed) = serde_json::from_str::<AppStateData>(&bak_raw) {
                        return Ok(normalize_state(parsed));
                    }
                }
            }
            Err(format!("Failed to parse state JSON: {err}"))
        }
    }
}

fn save_state_inner_locked(
    path: &Path,
    state: &AppStateData,
) -> Result<(AppStateData, u64), String> {
    let normalized = normalize_state(state.clone());
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create state directory: {e}"))?;
    }

    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("Failed to serialize state: {e}"))?;
    let bytes = json.as_bytes();
    let content_hash = fnv1a_hash(bytes);

    if path.exists() {
        if let Ok(existing_raw) = fs::read_to_string(path) {
            if !existing_raw.trim().is_empty()
                && serde_json::from_str::<AppStateData>(&existing_raw).is_ok()
            {
                let bak_path = path.with_extension("json.bak");
                let _ = fs::copy(path, bak_path);
            }
        }
    }

    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!(".pinlist-state-{}-{}.tmp", std::process::id(), seq);
    let tmp_path: PathBuf = path
        .parent()
        .map(|p| p.join(&tmp_name))
        .unwrap_or_else(|| PathBuf::from(&tmp_name));

    fs::write(&tmp_path, bytes)
        .map_err(|e| format!("Failed to write temp state file: {e}"))?;

    replace_file_atomic(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to commit state file: {e}")
    })?;

    Ok((normalized, content_hash))
}

pub fn save_state_to_path_with_hash(
    path: &Path,
    state: &AppStateData,
) -> Result<(AppStateData, u64), String> {
    let _guard = WRITE_LOCK
        .lock()
        .map_err(|_| "Failed to acquire storage lock".to_string())?;
    save_state_inner_locked(path, state)
}

pub fn update_widget_bounds_atomic(
    path: &Path,
    bounds: crate::models::WindowBounds,
) -> Result<(AppStateData, u64), String> {
    let _guard = WRITE_LOCK
        .lock()
        .map_err(|_| "Failed to acquire storage lock".to_string())?;
    let mut current = load_state_from_path(path)?;
    current.settings.widget_bounds = Some(bounds);
    save_state_inner_locked(path, &current)
}

pub fn save_state_to_path(path: &Path, state: &AppStateData) -> Result<AppStateData, String> {
    save_state_to_path_with_hash(path, state).map(|(saved, _)| saved)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{Subtask, TaskItem};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_state_path(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("pinlist_test_{name}_{nanos}.json"))
    }

    #[test]
    fn roundtrip_and_v1_compat() {
        let path = temp_state_path("v1compat");
        let v1_json = r#"{
            "version": 1,
            "activeListId": "list-focus",
            "lists": [{"id": "list-focus", "name": "Focus", "color": "emerald", "createdAt": 1700000000000}],
            "tasks": [{
                "id": "t1", "listId": "list-focus", "title": "Old task",
                "completed": false, "progress": 50,
                "subtasks": [{"id": "s1", "title": "Step 1", "completed": true}, {"id": "s2", "title": "Step 2", "completed": false}],
                "createdAt": 1700000000000, "completedAt": null
            }],
            "settings": {"language": "tr", "theme": "dark", "alwaysOnTop": true, "closeToTray": true, "compactMode": false}
        }"#;
        fs::write(&path, v1_json).unwrap();
        let loaded = load_state_from_path(&path).unwrap();
        assert_eq!(loaded.version, 2);
        assert_eq!(loaded.tasks.len(), 1);
        assert_eq!(loaded.tasks[0].progress, 50);
        assert_eq!(loaded.tasks[0].priority, "normal");
        assert_eq!(loaded.tasks[0].subtasks[0].status, "done");
        assert!(loaded.settings.integrations.ai_enabled);
        assert!(loaded.settings.integrations.ai_ignore_cron);

        let mut updated = loaded.clone();
        updated.tasks.push(TaskItem {
            id: "t2".into(),
            list_id: "list-focus".into(),
            title: "AI task".into(),
            completed: false,
            progress: 0,
            subtasks: vec![Subtask {
                id: "st1".into(),
                title: "Research".into(),
                completed: false,
                status: "in_progress".into(),
                note: None,
            }],
            created_at: 1700000001000,
            completed_at: None,
            updated_at: 1700000001000,
            priority: "high".into(),
            due_at: Some(1700090000000),
            reminder_at: Some(1700086400000),
            reminder_fired: false,
            recurrence: "daily".into(),
            notes: "Details".into(),
            next_step: "Check logs".into(),
            source: "hermes".into(),
            source_meta: None,
            calendar_event_id: None,
            pinned_focus: true,
            hidden: true,
            sort_order: Some(2000),
            progress_log: vec![],
        });
        let (saved, hash1) = save_state_to_path_with_hash(&path, &updated).unwrap();
        assert_eq!(saved.tasks.len(), 2);
        assert!(saved.tasks[1].hidden);
        assert_eq!(saved.tasks[1].sort_order, Some(2000));
        assert_eq!(read_file_hash(&path), Some(hash1));
        let reloaded = load_state_from_path(&path).unwrap();
        assert!(reloaded.tasks[1].hidden);
        assert_eq!(reloaded.tasks[1].sort_order, Some(2000));
        let _ = fs::remove_file(&path);
        let _ = fs::remove_file(path.with_extension("json.bak"));
    }

    #[test]
    fn all_lists_view_is_preserved_during_normalize() {
        let mut state = AppStateData::default();
        state.active_list_id = ALL_LISTS_ID.to_string();
        let normalized = normalize_state(state);
        assert_eq!(normalized.active_list_id, ALL_LISTS_ID);
    }

    #[test]
    fn invalid_widget_bounds_are_cleared_during_normalize() {
        let mut state = AppStateData::default();
        state.settings.widget_bounds = Some(crate::models::WindowBounds {
            x: 100,
            y: 100,
            width: 50,
            height: 50,
        });
        let normalized = normalize_state(state);
        assert!(normalized.settings.widget_bounds.is_none());
    }
}

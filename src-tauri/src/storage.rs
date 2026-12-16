use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use crate::models::AppStateData;

pub const ALL_LISTS_ID: &str = "__all__";

static WRITE_LOCK: Mutex<()> = Mutex::new(());
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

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

pub fn load_state_from_path(path: &Path) -> Result<AppStateData, String> {
    if !path.exists() {
        return Ok(AppStateData::default());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("Failed to read state: {e}"))?;
    if raw.trim().is_empty() {
        return Ok(AppStateData::default());
    }
    match serde_json::from_str::<AppStateData>(&raw) {
        Ok(parsed) => Ok(normalize_state(parsed)),
        Err(err) => {
            let bak_path = path.with_extension("json.bak");
            if bak_path.exists() {
                if let Ok(bak_raw) = fs::read_to_string(&bak_path) {
                    if let Ok(parsed) = serde_json::from_str::<AppStateData>(&bak_raw) {
                        return Ok(normalize_state(parsed));
                    }
                }
            }
            Err(format!("Failed to parse state JSON: {err}"))
        }
    }
}

pub fn save_state_to_path(path: &Path, state: &AppStateData) -> Result<AppStateData, String> {
    let _guard = WRITE_LOCK
        .lock()
        .map_err(|_| "Failed to acquire storage lock".to_string())?;

    let normalized = normalize_state(state.clone());
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create state directory: {e}"))?;
    }

    let json = serde_json::to_string_pretty(&normalized)
        .map_err(|e| format!("Failed to serialize state: {e}"))?;

    if path.exists() {
        let bak_path = path.with_extension("json.bak");
        let _ = fs::copy(path, bak_path);
    }

    let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_name = format!(".pinlist-state-{}-{}.tmp", std::process::id(), seq);
    let tmp_path: PathBuf = path
        .parent()
        .map(|p| p.join(&tmp_name))
        .unwrap_or_else(|| PathBuf::from(&tmp_name));

    fs::write(&tmp_path, json.as_bytes())
        .map_err(|e| format!("Failed to write temp state file: {e}"))?;

    #[cfg(windows)]
    if path.exists() {
        let _ = fs::remove_file(path);
    }

    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed to commit state file: {e}")
    })?;

    Ok(normalized)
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
            progress_log: vec![],
        });
        let saved = save_state_to_path(&path, &updated).unwrap();
        assert_eq!(saved.tasks.len(), 2);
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
}

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use crate::models::{AppStateData, ProgressEntry, Subtask, TaskItem, TaskList};
use crate::win_native::replace_file_atomic;

static OBSIDIAN_EXPORT_LOCK: Mutex<()> = Mutex::new(());
static OBSIDIAN_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub ok: bool,
    pub imported: usize,
    pub updated: usize,
    pub exported: usize,
    pub message: String,
    pub state: Option<AppStateData>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationInfo {
    pub state_path: String,
    pub mcp_script_path: String,
    pub mcp_script_exists: bool,
    pub python_available: bool,
    pub detected_google_token: Option<String>,
    pub detected_wallpaper: Option<String>,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn run_hidden_command(program: &str, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let output = cmd
        .output()
        .map_err(|e| format!("Failed to run {program}: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("{program} exited with {}: {}", output.status, stderr.trim()));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn find_or_create_list(state: &mut AppStateData, name: &str, color: &str) -> String {
    if let Some(existing) = state
        .lists
        .iter()
        .find(|l| l.name.eq_ignore_ascii_case(name))
    {
        return existing.id.clone();
    }
    let id = format!("list-{}-{}", name.to_lowercase().replace(' ', "-"), now_ms() % 100000);
    state.lists.push(TaskList {
        id: id.clone(),
        name: name.to_string(),
        color: color.to_string(),
        created_at: now_ms(),
    });
    id
}

fn extract_marker_id(line: &str) -> Option<String> {
    let start = line.find("<!-- pinlist:")?;
    let rest = &line[start + 13..];
    let end = rest.find("-->")?;
    let id = rest[..end].trim();
    if id.is_empty() {
        None
    } else {
        Some(id.to_string())
    }
}

fn strip_marker(line: &str) -> String {
    if let Some(idx) = line.find("<!-- pinlist:") {
        line[..idx].trim().to_string()
    } else {
        line.trim().to_string()
    }
}

fn has_pinlist_tag(line: &str) -> bool {
    line.split_whitespace().any(|tok| {
        let clean = tok.trim_matches(|c: char| matches!(c, ',' | '.' | ';' | ':' | ')' | '(' | ']' | '['));
        clean.eq_ignore_ascii_case("#pinlist")
    })
}

fn strip_pinlist_tag(line: &str) -> String {
    let kept: Vec<&str> = line
        .split_whitespace()
        .filter(|tok| {
            let clean = tok.trim_matches(|c: char| matches!(c, ',' | '.' | ';' | ':' | ')' | '(' | ']' | '['));
            !clean.eq_ignore_ascii_case("#pinlist")
        })
        .collect();
    kept.join(" ")
}

fn format_date_utc(ms: i64) -> String {
    let iso = format_iso_utc(ms);
    iso.get(0..10).unwrap_or("2026-01-01").to_string()
}

fn collect_tagged_vault_files(root: &Path, dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 5 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if path.is_dir() {
            if name.starts_with('.') || name.eq_ignore_ascii_case("node_modules") {
                continue;
            }
            collect_tagged_vault_files(root, &path, depth + 1, out);
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("md"))
            .unwrap_or(false)
        {
            if path.parent() == Some(root) && name.eq_ignore_ascii_case("Pinlist.md") {
                continue;
            }
            out.push(path);
        }
    }
}

fn parse_checkbox_line(trimmed: &str) -> Option<(bool, &str)> {
    if let Some(rest) = trimmed.strip_prefix("- [ ] ") {
        Some((false, rest))
    } else if let Some(rest) = trimmed.strip_prefix("- [x] ") {
        Some((true, rest))
    } else if let Some(rest) = trimmed.strip_prefix("- [X] ") {
        Some((true, rest))
    } else {
        None
    }
}

pub fn export_obsidian_board(state: &AppStateData) -> Result<usize, String> {
    let vault_raw = state.settings.integrations.obsidian_vault_path.trim();
    if vault_raw.is_empty() {
        return Err("Obsidian vault path is not configured".to_string());
    }
    let vault_dir = PathBuf::from(vault_raw);
    if !vault_dir.exists() || !vault_dir.is_dir() {
        return Err(format!("Obsidian vault directory not found: {}", vault_dir.display()));
    }

    let sync_file = vault_dir.join("Pinlist.md");
    let today = format_date_utc(now_ms());
    let mut md = String::new();
    md.push_str(&format!(
        "---\ntype: task-board\ndate: {today}\ntags: [pinlist, tasks]\nai-first: true\n---\n\n"
    ));
    md.push_str("## For future agent\n\nPinlist masaüstü uygulamasının otomatik senkronize edilen görev panosu. Satır sonundaki `<!-- pinlist:ID -->` işaretleri eşleştirme anahtarıdır. Kasadaki başka bir nottan Pinlist'e tekil görev göndermek için ilgili görev satırına `#pinlist` etiketi ekleyin (`- [ ] Görev #pinlist`).\n\n");

    let mut exported = 0usize;
    for list in &state.lists {
        let list_tasks: Vec<&TaskItem> = state
            .tasks
            .iter()
            .filter(|t| t.list_id == list.id)
            .collect();
        if list_tasks.is_empty() {
            continue;
        }
        md.push_str(&format!("## {}\n\n", list.name));
        for task in list_tasks {
            let box_str = if task.completed { "x" } else { " " };
            md.push_str(&format!(
                "- [{}] {} <!-- pinlist:{} -->\n",
                box_str, task.title, task.id
            ));
            for sub in &task.subtasks {
                let sbox = if sub.completed { "x" } else { " " };
                md.push_str(&format!("  - [{}] {}\n", sbox, sub.title));
            }
            exported += 1;
        }
        md.push('\n');
    }

    let md = format!("{}\n", md.trim_end());

    let _lock = OBSIDIAN_EXPORT_LOCK
        .lock()
        .map_err(|_| "Failed to acquire Obsidian export lock".to_string())?;

    // Skip touching Pinlist.md when board content is unchanged (avoids Obsidian file-watcher churn).
    if let Ok(existing) = fs::read_to_string(&sync_file) {
        let existing_body = existing
            .find("## For future agent")
            .map(|idx| normalize_lf(&existing[idx..]).trim_end().to_string())
            .unwrap_or_default();
        let next_body = md
            .find("## For future agent")
            .map(|idx| normalize_lf(&md[idx..]).trim_end().to_string())
            .unwrap_or_default();
        if !existing_body.is_empty() && existing_body == next_body {
            return Ok(exported);
        }
    }

    let seq = OBSIDIAN_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_file = vault_dir.join(format!(".pinlist-sync-{}-{seq}.tmp", std::process::id()));
    fs::write(&tmp_file, md.as_bytes())
        .map_err(|e| format!("Failed to write temp {}: {e}", tmp_file.display()))?;
    replace_file_atomic(&tmp_file, &sync_file).map_err(|e| {
        let _ = fs::remove_file(&tmp_file);
        format!("Failed to commit {}: {e}", sync_file.display())
    })?;
    Ok(exported)
}

fn next_top_sort_order(tasks: &[TaskItem]) -> Option<i64> {
    tasks
        .iter()
        .filter(|t| !t.completed)
        .filter_map(|t| t.sort_order)
        .min()
        .map(|min_ord| min_ord - 1000)
}

pub fn sync_obsidian_state(mut state: AppStateData) -> Result<SyncResult, String> {
    let vault_raw = state.settings.integrations.obsidian_vault_path.trim().to_string();
    if vault_raw.is_empty() {
        return Err("Obsidian vault path is not configured".to_string());
    }
    let vault_dir = PathBuf::from(&vault_raw);
    if !vault_dir.exists() || !vault_dir.is_dir() {
        return Err(format!("Obsidian vault directory not found: {}", vault_dir.display()));
    }

    let sync_file = vault_dir.join("Pinlist.md");
    let mut imported = 0usize;
    let mut updated = 0usize;
    let now = now_ms();

    if sync_file.exists() {
        if let Ok(content) = fs::read_to_string(&sync_file) {
            let mut current_list_name = "Obsidian".to_string();
            let mut last_task_id: Option<String> = None;

            for raw_line in content.lines() {
                let trimmed = raw_line.trim();
                if let Some(heading) = trimmed.strip_prefix("## ") {
                    let h = heading.trim();
                    if !h.is_empty() && !h.eq_ignore_ascii_case("For future agent") {
                        current_list_name = h.to_string();
                    }
                    last_task_id = None;
                    continue;
                }

                let is_indented = raw_line.starts_with("  ") || raw_line.starts_with(char::from(9));
                let parsed_check = parse_checkbox_line(trimmed);

                if let Some((checked, body)) = parsed_check {
                    let marker_id = extract_marker_id(body);
                    let clean_title = strip_pinlist_tag(&strip_marker(body));
                    if clean_title.is_empty() {
                        continue;
                    }

                    if is_indented {
                        if let Some(parent_id) = &last_task_id {
                            if let Some(parent) = state.tasks.iter_mut().find(|t| &t.id == parent_id) {
                                if let Some(sub) = parent
                                    .subtasks
                                    .iter_mut()
                                    .find(|s| s.title.eq_ignore_ascii_case(&clean_title))
                                {
                                    if sub.completed != checked {
                                        sub.completed = checked;
                                        sub.status = if checked { "done".into() } else { "pending".into() };
                                        parent.updated_at = now;
                                        updated += 1;
                                    }
                                } else {
                                    parent.subtasks.push(Subtask {
                                        id: format!("sub-obs-{}-{}", now % 100000, parent.subtasks.len()),
                                        title: clean_title,
                                        completed: checked,
                                        status: if checked { "done".into() } else { "pending".into() },
                                        note: None,
                                    });
                                    parent.updated_at = now;
                                    updated += 1;
                                }
                            }
                        }
                        continue;
                    }

                    if let Some(tid) = marker_id {
                        if let Some(existing) = state.tasks.iter_mut().find(|t| t.id == tid) {
                            if existing.completed != checked {
                                existing.completed = checked;
                                existing.completed_at = if checked { Some(now) } else { None };
                                existing.progress = if checked { 100 } else { existing.progress.min(90) };
                                existing.updated_at = now;
                                updated += 1;
                            }
                            last_task_id = Some(tid);
                            continue;
                        }
                    }

                    let already_by_title = state
                        .tasks
                        .iter()
                        .find(|t| t.title.eq_ignore_ascii_case(&clean_title))
                        .map(|t| t.id.clone());
                    if let Some(tid) = already_by_title {
                        last_task_id = Some(tid);
                        continue;
                    }

                    let list_id = find_or_create_list(&mut state, &current_list_name, "violet");
                    let new_id = format!("task-obs-{}-{}", now % 1000000, imported);
                    let top_ord = if checked { None } else { next_top_sort_order(&state.tasks) };
                    state.tasks.insert(
                        0,
                        TaskItem {
                            id: new_id.clone(),
                            list_id,
                            title: clean_title,
                            completed: checked,
                            progress: if checked { 100 } else { 0 },
                            subtasks: vec![],
                            created_at: now,
                            completed_at: if checked { Some(now) } else { None },
                            updated_at: now,
                            priority: "normal".into(),
                            due_at: None,
                            reminder_at: None,
                            reminder_fired: false,
                            recurrence: "none".into(),
                            notes: String::new(),
                            next_step: String::new(),
                            source: "obsidian".into(),
                            source_meta: Some("Pinlist.md".into()),
                            calendar_event_id: None,
                            pinned_focus: false,
                            hidden: false,
                            sort_order: top_ord,
                            progress_log: vec![ProgressEntry {
                                id: format!("log-obs-{}", imported),
                                timestamp: now,
                                text: "Obsidian Pinlist.md dosyasından içe aktarıldı".into(),
                                author: "obsidian".into(),
                            }],
                        },
                    );
                    last_task_id = Some(new_id);
                    imported += 1;
                }
            }
        }
    }

    // Selectively import ONLY explicitly tagged `#pinlist` checkbox lines from other vault notes.
    // Regular Obsidian notes without `#pinlist` are never imported.
    let mut vault_md_files = Vec::new();
    collect_tagged_vault_files(&vault_dir, &vault_dir, 0, &mut vault_md_files);
    for md_path in vault_md_files {
        let Ok(content) = fs::read_to_string(&md_path) else {
            continue;
        };
        if !content.to_ascii_lowercase().contains("#pinlist") {
            continue;
        }
        let rel_path = md_path
            .strip_prefix(&vault_dir)
            .unwrap_or(&md_path)
            .to_string_lossy()
            .replace('\\', "/");
        for raw_line in content.lines() {
            let trimmed = raw_line.trim();
            let Some((checked, body)) = parse_checkbox_line(trimmed) else {
                continue;
            };
            if !has_pinlist_tag(body) {
                continue;
            }
            let marker_id = extract_marker_id(body);
            let clean_title = strip_pinlist_tag(&strip_marker(body));
            if clean_title.is_empty() {
                continue;
            }
            if let Some(tid) = marker_id {
                if let Some(existing) = state.tasks.iter_mut().find(|t| t.id == tid) {
                    if checked && !existing.completed {
                        existing.completed = true;
                        existing.completed_at = Some(now);
                        existing.progress = 100;
                        existing.updated_at = now;
                        updated += 1;
                    }
                    continue;
                }
            }
            if let Some(existing) = state
                .tasks
                .iter_mut()
                .find(|t| t.title.eq_ignore_ascii_case(&clean_title))
            {
                if checked && !existing.completed {
                    existing.completed = true;
                    existing.completed_at = Some(now);
                    existing.progress = 100;
                    existing.updated_at = now;
                    updated += 1;
                }
                continue;
            }
            let list_id = find_or_create_list(&mut state, "Obsidian", "violet");
            let new_id = format!("task-obs-{}-{}", now % 1000000, imported);
            let top_ord = if checked { None } else { next_top_sort_order(&state.tasks) };
            state.tasks.insert(
                0,
                TaskItem {
                    id: new_id,
                    list_id,
                    title: clean_title,
                    completed: checked,
                    progress: if checked { 100 } else { 0 },
                    subtasks: vec![],
                    created_at: now,
                    completed_at: if checked { Some(now) } else { None },
                    updated_at: now,
                    priority: "normal".into(),
                    due_at: None,
                    reminder_at: None,
                    reminder_fired: false,
                    recurrence: "none".into(),
                    notes: String::new(),
                    next_step: String::new(),
                    source: "obsidian".into(),
                    source_meta: Some(rel_path.clone()),
                    calendar_event_id: None,
                    pinned_focus: false,
                    hidden: false,
                    sort_order: top_ord,
                    progress_log: vec![ProgressEntry {
                        id: format!("log-obs-{}", imported),
                        timestamp: now,
                        text: format!("Obsidian ({rel_path}) #pinlist etiketinden içe aktarıldı"),
                        author: "obsidian".into(),
                    }],
                },
            );
            imported += 1;
        }
    }

    let exported = export_obsidian_board(&state)?;

    Ok(SyncResult {
        ok: true,
        imported,
        updated,
        exported,
        message: format!("Obsidian Pinlist.md eşitlendi ({exported} görev yazıldı, {imported} yeni, {updated} güncellendi)"),
        state: Some(state),
    })
}

fn parse_rfc3339_to_ms(input: &str) -> Option<i64> {
    let s = input.trim();
    if !s.is_ascii() || s.len() < 10 {
        return None;
    }
    let year: i64 = s[0..4].parse().ok()?;
    let month: i64 = s[5..7].parse().ok()?;
    let day: i64 = s[8..10].parse().ok()?;
    let (hour, min, sec, tz_offset_sec) = if s.len() >= 19 && (s.as_bytes()[10] == b'T' || s.as_bytes()[10] == b' ') {
        let h: i64 = s[11..13].parse().ok()?;
        let m: i64 = s[14..16].parse().ok()?;
        let sc: i64 = s[17..19].parse().ok()?;
        let rest = &s[19..];
        let tz = if let Some(pos) = rest.find(['+', '-']) {
            let sign = if rest.as_bytes()[pos] == b'+' { 1 } else { -1 };
            let tzs = &rest[pos + 1..];
            if tzs.len() >= 5 && tzs.as_bytes()[2] == b':' {
                let th: i64 = tzs[0..2].parse().unwrap_or(0);
                let tm: i64 = tzs[3..5].parse().unwrap_or(0);
                sign * (th * 3600 + tm * 60)
            } else if tzs.len() >= 4 {
                let th: i64 = tzs[0..2].parse().unwrap_or(0);
                let tm: i64 = tzs[2..4].parse().unwrap_or(0);
                sign * (th * 3600 + tm * 60)
            } else {
                0
            }
        } else {
            0
        };
        (h, m, sc, tz)
    } else {
        (9, 0, 0, 3 * 3600)
    };

    let days = days_from_civil(year, month, day);
    let epoch_sec = days * 86400 + hour * 3600 + min * 60 + sec - tz_offset_sec;
    Some(epoch_sec * 1000)
}

fn parse_ics_datetime_to_ms(raw: &str) -> Option<i64> {
    let val = raw.trim();
    let digits: String = val.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() < 8 {
        return None;
    }
    let year: i64 = digits[0..4].parse().ok()?;
    let month: i64 = digits[4..6].parse().ok()?;
    let day: i64 = digits[6..8].parse().ok()?;
    let (hour, min, sec) = if digits.len() >= 14 {
        (
            digits[8..10].parse().unwrap_or(9),
            digits[10..12].parse().unwrap_or(0),
            digits[12..14].parse().unwrap_or(0),
        )
    } else {
        (9, 0, 0)
    };
    let tz_offset_sec = if val.ends_with('Z') { 0 } else { 3 * 3600 };
    let days = days_from_civil(year, month, day);
    let epoch_sec = days * 86400 + hour * 3600 + min * 60 + sec - tz_offset_sec;
    Some(epoch_sec * 1000)
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn format_iso_utc(ms: i64) -> String {
    let secs = ms / 1000;
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let h = rem / 3600;
    let m = (rem % 3600) / 60;
    let s = rem % 60;
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = mp + if mp < 10 { 3 } else { -9 };
    let yr = y + if mo <= 2 { 1 } else { 0 };
    format!("{yr:04}-{mo:02}-{d:02}T{h:02}:{m:02}:{s:02}Z")
}

fn upsert_calendar_event(
    state: &mut AppStateData,
    list_id: &str,
    event_id: &str,
    title: &str,
    due_ms: Option<i64>,
    notes: &str,
    source_label: &str,
) -> (usize, usize) {
    let now = now_ms();
    let reminder_ms = due_ms.map(|d| d - 15 * 60 * 1000);
    if let Some(existing) = state
        .tasks
        .iter_mut()
        .find(|t| t.calendar_event_id.as_deref() == Some(event_id))
    {
        let mut changed = false;
        if existing.title != title {
            existing.title = title.to_string();
            changed = true;
        }
        if existing.due_at != due_ms {
            existing.due_at = due_ms;
            existing.reminder_at = reminder_ms;
            existing.reminder_fired = false;
            changed = true;
        }
        if !notes.is_empty() && existing.notes != notes {
            existing.notes = notes.to_string();
            changed = true;
        }
        if changed {
            existing.updated_at = now;
            return (0, 1);
        }
        return (0, 0);
    }

    let top_ord = next_top_sort_order(&state.tasks);
    state.tasks.insert(
        0,
        TaskItem {
            id: format!("task-cal-{}-{}", now % 1000000, state.tasks.len()),
            list_id: list_id.to_string(),
            title: title.to_string(),
            completed: false,
            progress: 0,
            subtasks: vec![],
            created_at: now,
            completed_at: None,
            updated_at: now,
            priority: "normal".into(),
            due_at: due_ms,
            reminder_at: reminder_ms,
            reminder_fired: false,
            recurrence: "none".into(),
            notes: notes.to_string(),
            next_step: String::new(),
            source: "calendar".into(),
            source_meta: Some(source_label.to_string()),
            calendar_event_id: Some(event_id.to_string()),
            pinned_focus: false,
            hidden: false,
            sort_order: top_ord,
            progress_log: vec![],
        },
    );
    (1, 0)
}

fn refresh_google_access_token(token_path: &Path) -> Result<String, String> {
    let raw = fs::read_to_string(token_path)
        .map_err(|e| format!("Failed to read Google token {}: {e}", token_path.display()))?;
    let mut json: Value = serde_json::from_str(&raw)
        .map_err(|e| format!("Invalid Google token JSON: {e}"))?;

    let refresh_token = json
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let client_id = json
        .get("client_id")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let client_secret = json
        .get("client_secret")
        .and_then(|v| v.as_str())
        .unwrap_or_default()
        .to_string();
    let token_uri = json
        .get("token_uri")
        .and_then(|v| v.as_str())
        .unwrap_or("https://oauth2.googleapis.com/token")
        .to_string();

    if !refresh_token.is_empty() && !client_id.is_empty() && !client_secret.is_empty() {
        let cid_arg = format!("client_id={client_id}");
        let sec_arg = format!("client_secret={client_secret}");
        let tok_arg = format!("refresh_token={refresh_token}");
        if let Ok(resp) = run_hidden_command(
            "curl.exe",
            &[
                "-sS",
                "-k",
                "-X",
                "POST",
                "--data-urlencode",
                &cid_arg,
                "--data-urlencode",
                &sec_arg,
                "--data-urlencode",
                &tok_arg,
                "--data-urlencode",
                "grant_type=refresh_token",
                &token_uri,
            ],
        ) {
            if let Ok(val) = serde_json::from_str::<Value>(&resp) {
                if let Some(tok) = val.get("access_token").and_then(|v| v.as_str()) {
                    if let Some(obj) = json.as_object_mut() {
                        obj.insert("token".to_string(), Value::String(tok.to_string()));
                        let _ = fs::write(token_path, serde_json::to_string_pretty(&json).unwrap_or_default());
                    }
                    return Ok(tok.to_string());
                }
            }
        }
    }

    json.get("token")
        .or_else(|| json.get("access_token"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "No access token found in Google token JSON".to_string())
}

fn parse_ics_events(ics_text: &str) -> Vec<(String, String, Option<i64>, String)> {
    let mut events = Vec::new();
    let mut in_event = false;
    let mut fields: HashMap<String, String> = HashMap::new();
    let mut last_key: Option<String> = None;

    for raw_line in ics_text.lines() {
        let line = raw_line.trim_end_matches('\r');
        if line.starts_with(' ') || line.starts_with(char::from(9)) {
            if let Some(ref k) = last_key {
                if let Some(v) = fields.get_mut(k) {
                    v.push_str(line.trim_start());
                }
            }
            continue;
        }
        if line == "BEGIN:VEVENT" {
            in_event = true;
            fields.clear();
            last_key = None;
            continue;
        }
        if line == "END:VEVENT" {
            in_event = false;
            let summary = fields.get("SUMMARY").cloned().unwrap_or_default();
            if !summary.is_empty() {
                let uid = fields
                    .get("UID")
                    .cloned()
                    .unwrap_or_else(|| format!("ics-{}", summary));
                let due = fields
                    .get("DTSTART")
                    .and_then(|d| parse_ics_datetime_to_ms(d));
                let desc = fields
                    .get("DESCRIPTION")
                    .cloned()
                    .unwrap_or_default()
                    .replace("\\n", "\n");
                events.push((uid, summary, due, desc));
            }
            fields.clear();
            last_key = None;
            continue;
        }
        if in_event {
            if let Some((k_part, v_part)) = line.split_once(':') {
                let key = k_part.split(';').next().unwrap_or(k_part).to_uppercase();
                fields.insert(key.clone(), v_part.to_string());
                last_key = Some(key);
            }
        }
    }
    events
}

pub fn sync_calendar_state(mut state: AppStateData) -> Result<SyncResult, String> {
    let cfg = state.settings.integrations.clone();
    let mut imported = 0usize;
    let mut updated = 0usize;
    let mut sources_used = Vec::new();

    let list_name = if state.settings.language == "tr" {
        "Takvim"
    } else {
        "Calendar"
    };

    let now = now_ms();
    let horizon_ms = now + 14 * 86400 * 1000;
    let past_window_ms = now - 86400 * 1000;

    if cfg.google_calendar_enabled && !cfg.google_token_path.trim().is_empty() {
        let token_path = PathBuf::from(cfg.google_token_path.trim());
        let access_token = refresh_google_access_token(&token_path)?;
        let cal_id = if cfg.google_calendar_id.trim().is_empty() {
            "primary"
        } else {
            cfg.google_calendar_id.trim()
        };
        let time_min = format_iso_utc(past_window_ms);
        let time_max = format_iso_utc(horizon_ms);
        let url = format!(
            "https://www.googleapis.com/calendar/v3/calendars/{cal_id}/events?singleEvents=true&orderBy=startTime&maxResults=30&timeMin={time_min}&timeMax={time_max}"
        );
        let auth_header = format!("Authorization: Bearer {access_token}");
        let raw = run_hidden_command("curl.exe", &["-sS", "-k", "-H", &auth_header, &url])?;
        let parsed: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("Failed to parse Google Calendar response: {e}"))?;
        if let Some(err) = parsed.get("error") {
            return Err(format!("Google Calendar API error: {err}"));
        }
        if let Some(items) = parsed.get("items").and_then(|v| v.as_array()) {
            let list_id = find_or_create_list(&mut state, list_name, "sky");
            for item in items {
                let status = item.get("status").and_then(|v| v.as_str()).unwrap_or("");
                if status == "cancelled" {
                    continue;
                }
                let summary = item
                    .get("summary")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Untitled Event")
                    .trim();
                if summary.is_empty() {
                    continue;
                }
                let ev_id = item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or(summary);
                let start_str = item
                    .get("start")
                    .and_then(|s| s.get("dateTime").or_else(|| s.get("date")))
                    .and_then(|v| v.as_str());
                let due_ms = start_str.and_then(parse_rfc3339_to_ms);
                let location = item.get("location").and_then(|v| v.as_str()).unwrap_or("");
                let desc = item.get("description").and_then(|v| v.as_str()).unwrap_or("");
                let notes = if !location.is_empty() && !desc.is_empty() {
                    format!("{location}
{desc}")
                } else if !location.is_empty() {
                    location.to_string()
                } else {
                    desc.to_string()
                };
                let (imp, upd) = upsert_calendar_event(
                    &mut state,
                    &list_id,
                    &format!("gcal:{ev_id}"),
                    summary,
                    due_ms,
                    &notes,
                    "Google Calendar",
                );
                imported += imp;
                updated += upd;
            }
            sources_used.push("Google Calendar");
        }
    }

    if !cfg.ics_feed_url.trim().is_empty() {
        let feed = cfg.ics_feed_url.trim();
        let ics_content = if feed.starts_with("http://") || feed.starts_with("https://") {
            run_hidden_command("curl.exe", &["-sS", "-k", "-L", feed])?
        } else {
            fs::read_to_string(feed)
                .map_err(|e| format!("Failed to read local ICS file {feed}: {e}"))?
        };
        let events = parse_ics_events(&ics_content);
        if !events.is_empty() {
            let list_id = find_or_create_list(&mut state, list_name, "sky");
            for (uid, summary, due_ms, desc) in events {
                if let Some(d) = due_ms {
                    if d < past_window_ms || d > horizon_ms {
                        continue;
                    }
                }
                let (imp, upd) = upsert_calendar_event(
                    &mut state,
                    &list_id,
                    &format!("ics:{uid}"),
                    &summary,
                    due_ms,
                    &desc,
                    "ICS Feed",
                );
                imported += imp;
                updated += upd;
            }
            sources_used.push("ICS");
        }
    }

    if sources_used.is_empty() {
        return Err("No active calendar source configured (enable Google Calendar token or set an ICS feed URL)".to_string());
    }

    Ok(SyncResult {
        ok: true,
        imported,
        updated,
        exported: 0,
        message: format!(
            "{} eşitlendi ({imported} yeni etkinlik, {updated} güncellendi)",
            sources_used.join(" + ")
        ),
        state: Some(state),
    })
}

const EMBEDDED_MCP_SCRIPT: &str = include_str!("../../mcp/pinlist_mcp.py");

fn normalize_lf(s: &str) -> String {
    s.replace("\r\n", "\n")
}

pub fn ensure_embedded_mcp_script(state_path: &Path) -> Option<PathBuf> {
    let base_dir = state_path.parent()?;
    let mcp_dir = base_dir.join("mcp");
    let target = mcp_dir.join("pinlist_mcp.py");
    let embedded_lf = normalize_lf(EMBEDDED_MCP_SCRIPT);
    let needs_write = match fs::read_to_string(&target) {
        Ok(existing) => normalize_lf(&existing) != embedded_lf,
        Err(_) => true,
    };
    if needs_write {
        if let Err(err) = fs::create_dir_all(&mcp_dir) {
            eprintln!("[pinlist] failed to create mcp dir {}: {err}", mcp_dir.display());
            return None;
        }
        let tmp = mcp_dir.join(format!("pinlist_mcp.{}.tmp", std::process::id()));
        match fs::write(&tmp, embedded_lf.as_bytes()) {
            Ok(()) => {
                if let Err(replace_err) = replace_file_atomic(&tmp, &target) {
                    eprintln!(
                        "[pinlist] failed to deploy MCP script to {}: {replace_err}",
                        target.display()
                    );
                    let _ = fs::remove_file(&tmp);
                }
            }
            Err(err) => {
                eprintln!("[pinlist] failed to stage MCP script {}: {err}", tmp.display());
            }
        }
    }
    if target.exists() {
        Some(target)
    } else {
        None
    }
}

pub fn detect_integration_info(state_path: &Path) -> IntegrationInfo {
    let ensured_mcp = ensure_embedded_mcp_script(state_path);
    let mut candidates = Vec::new();
    if let Some(p) = ensured_mcp {
        candidates.push(p);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("mcp").join("pinlist_mcp.py"));
            candidates.push(dir.join("resources").join("mcp").join("pinlist_mcp.py"));
            candidates.push(dir.join("..").join("mcp").join("pinlist_mcp.py"));
            candidates.push(dir.join("..").join("..").join("..").join("mcp").join("pinlist_mcp.py"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("mcp").join("pinlist_mcp.py"));
    }
    if let Some(parent) = state_path.parent() {
        candidates.push(parent.join("mcp").join("pinlist_mcp.py"));
    }

    let mcp_path = candidates
        .into_iter()
        .find(|p| p.exists())
        .unwrap_or_else(|| PathBuf::from("mcp/pinlist_mcp.py"));

    let python_available = run_hidden_command("python", &["--version"])
        .or_else(|_| run_hidden_command("python3", &["--version"]))
        .is_ok();

    let mut detected_google_token = None;
    if let Ok(home) = std::env::var("USERPROFILE") {
        let probe = PathBuf::from(&home).join(".hermes").join("google_token.json");
        let probe2 = PathBuf::from(&home)
            .join("AppData")
            .join("Local")
            .join("hermes")
            .join("google_token.json");
        let probe3 = PathBuf::from(&home)
            .join("AppData")
            .join("Local")
            .join("hermes")
            .join("credentials")
            .join("google_token.json");
        for p in [probe2, probe3, probe] {
            if p.exists() {
                detected_google_token = Some(p.to_string_lossy().to_string());
                break;
            }
        }
    }

    let detected_wallpaper = crate::wallpaper::get_windows_wallpaper_path()
        .ok()
        .map(|p| p.to_string_lossy().to_string());

    IntegrationInfo {
        state_path: state_path.to_string_lossy().to_string(),
        mcp_script_path: mcp_path.to_string_lossy().to_string(),
        mcp_script_exists: mcp_path.exists(),
        python_available,
        detected_google_token,
        detected_wallpaper,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ics_and_syncs_obsidian_roundtrip() {
        let ics = "BEGIN:VCALENDAR
BEGIN:VEVENT
UID:evt-1
SUMMARY:Sprint Review
DTSTART:20261218T140000Z
DESCRIPTION:Team demo
END:VEVENT
END:VCALENDAR";
        let events = parse_ics_events(ics);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].1, "Sprint Review");
        assert!(events[0].2.is_some());

        let tmp_vault = std::env::temp_dir().join(format!("pinlist_obs_test_{}", now_ms()));
        fs::create_dir_all(tmp_vault.join("wiki/projects")).unwrap();
        fs::write(
            tmp_vault.join("Pinlist.md"),
            "## Odak
- [ ] Test Obsidian Task
  - [x] Done sub
",
        )
        .unwrap();
        fs::write(
            tmp_vault.join("wiki/projects/RegularNote.md"),
            "## Notes
- [ ] Should NOT be imported because no tag
- [ ] Tagged vault task #pinlist
",
        )
        .unwrap();
        let mut st = AppStateData::default();
        st.settings.integrations.obsidian_enabled = true;
        st.settings.integrations.obsidian_vault_path = tmp_vault.to_string_lossy().to_string();
        let res = sync_obsidian_state(st).unwrap();
        assert!(res.ok);
        assert_eq!(res.imported, 2);
        assert_eq!(res.exported, 2);
        let synced_state = res.state.unwrap();
        assert!(synced_state.tasks.iter().any(|t| t.title == "Tagged vault task"));
        assert!(!synced_state.tasks.iter().any(|t| t.title.contains("Should NOT be imported")));
        let written_md = fs::read_to_string(tmp_vault.join("Pinlist.md")).unwrap();
        assert!(written_md.contains("ai-first: true"));
        assert!(written_md.contains("date: "));
        assert!(written_md.contains("Tagged vault task"));

        let state_path = tmp_vault.join("state.json");
        let mcp_path = ensure_embedded_mcp_script(&state_path).expect("embedded mcp written");
        assert!(mcp_path.ends_with(Path::new("mcp").join("pinlist_mcp.py")));
        assert!(fs::read_to_string(&mcp_path).unwrap().contains("pinlist-mcp"));
        let _ = fs::remove_dir_all(&tmp_vault);
    }

    #[test]
    fn rfc3339_parser_handles_offsets_and_non_ascii_safely() {
        let a = parse_rfc3339_to_ms("2026-12-23T12:00:00+03:00").unwrap();
        let b = parse_rfc3339_to_ms("2026-12-23T12:00:00+0300").unwrap();
        let c = parse_rfc3339_to_ms("2026-12-23T09:00:00Z").unwrap();
        assert_eq!(a, b);
        assert_eq!(a, c);
        assert!(parse_rfc3339_to_ms("2026-Şub-23T12:00:00Z").is_none());
    }
}

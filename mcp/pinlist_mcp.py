#!/usr/bin/env python3
"""Zero-dependency stdio MCP server for Pinlist desktop task widget.

Reads and writes Pinlist's state.json atomically (with .json.bak backup) so any
MCP-compatible AI agent (Hermes, Claude Code, Codex, Antigravity) can track
tasks, subtasks, progress logs, reminders, and focus items live.
"""

from __future__ import annotations

import datetime
import json
import os
import re
import shutil
import sys
import time
import uuid
from pathlib import Path
from typing import Any


def now_ms() -> int:
    return int(time.time() * 1000)


def today_utc() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")


def resolve_state_path() -> Path:
    env_path = os.environ.get("PINLIST_STATE_PATH")
    if env_path:
        return Path(env_path)
    appdata = os.environ.get("APPDATA")
    if appdata:
        return Path(appdata) / "dev.pinlist.desktop" / "state.json"
    return Path.home() / ".local" / "share" / "dev.pinlist.desktop" / "state.json"


ALL_LISTS_ID = "__all__"


def default_state() -> dict[str, Any]:
    ts = now_ms()
    return {
        "version": 2,
        "activeListId": ALL_LISTS_ID,
        "lists": [
            {"id": "list-focus", "name": "Odak", "color": "amber", "createdAt": ts},
            {"id": "list-ai", "name": "AI", "color": "violet", "createdAt": ts + 1},
        ],
        "tasks": [],
        "settings": {
            "language": "tr",
            "theme": "adaptive",
            "alwaysOnTop": False,
            "closeToTray": True,
            "compactMode": False,
            "density": "comfortable",
            "surfaceStyle": "soft",
            "cornerStyle": "rounded",
            "accentOverride": "theme",
            "adaptiveBase": "dark",
            "adaptivePalette": None,
            "windowMode": "widget",
            "hideTaskbarInWidget": True,
            "widgetChromeMode": "auto_hide",
            "glassEnabled": False,
            "glassOpacity": 54,
            "glassBackdrop": "acrylic",
            "modules": {
                "showFocusBanner": True,
                "showProgressOverview": True,
                "showQuickMetaBar": True,
                "showAiBadges": True,
                "showSoundAlerts": True,
            },
            "integrations": {
                "aiEnabled": True,
                "aiAutoTrack": True,
                "aiIgnoreCron": True,
                "aiDefaultListName": "AI",
                "obsidianEnabled": False,
                "obsidianVaultPath": "",
                "obsidianAutoSync": True,
                "googleCalendarEnabled": False,
                "googleTokenPath": "",
                "googleCalendarId": "primary",
                "icsFeedUrl": "",
            },
        },
    }


def _next_top_sort_order(state: dict[str, Any]) -> int | None:
    orders = [
        t.get("sortOrder")
        for t in state.get("tasks", [])
        if not t.get("completed")
        and isinstance(t.get("sortOrder"), int)
        and not isinstance(t.get("sortOrder"), bool)
    ]
    if not orders:
        return None
    return min(orders) - 1000


def normalize_task(task: dict[str, Any]) -> dict[str, Any]:
    task.setdefault("hidden", False)
    task["hidden"] = bool(task.get("hidden", False))
    if "sortOrder" not in task:
        task["sortOrder"] = None
    subtasks = task.get("subtasks") or []
    for sub in subtasks:
        if sub.get("completed"):
            sub["status"] = "done"
        elif sub.get("status") == "done":
            sub["status"] = "pending"
        elif not sub.get("status"):
            sub["status"] = "pending"
    if subtasks:
        done = sum(1 for s in subtasks if s.get("completed"))
        pct = round((done / len(subtasks)) * 100)
        task["progress"] = 100 if task.get("completed") else pct
    elif task.get("completed"):
        task["progress"] = 100
    else:
        task["progress"] = max(0, min(100, int(task.get("progress", 0))))
    return task


def _replace_with_retry(src: Path, dst: Path) -> None:
    last_err: Exception | None = None
    for attempt in range(6):
        try:
            os.replace(src, dst)
            return
        except PermissionError as exc:
            last_err = exc
            if attempt < 5:
                time.sleep(0.03 * (attempt + 1))
    if last_err is not None:
        raise last_err


def _read_text_with_retry(path: Path) -> str:
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            return path.read_text(encoding="utf-8")
        except PermissionError as exc:
            last_err = exc
            if attempt < 3:
                time.sleep(0.025 * (attempt + 1))
    if last_err is not None:
        raise last_err
    return ""


def load_state(path: Path) -> dict[str, Any]:
    if not path.exists():
        bak = path.with_suffix(".json.bak")
        if bak.exists():
            try:
                return json.loads(_read_text_with_retry(bak))
            except Exception:
                pass
        return default_state()
    raw = _read_text_with_retry(path).strip()
    if not raw:
        bak = path.with_suffix(".json.bak")
        if bak.exists():
            try:
                return json.loads(_read_text_with_retry(bak))
            except Exception:
                pass
        return default_state()
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        bak = path.with_suffix(".json.bak")
        if bak.exists():
            return json.loads(_read_text_with_retry(bak))
        raise


def save_state(path: Path, state: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        try:
            existing_raw = _read_text_with_retry(path).strip()
            if existing_raw:
                json.loads(existing_raw)
                shutil.copy2(path, path.with_suffix(".json.bak"))
        except (OSError, ValueError):
            pass
    tmp = path.parent / f".pinlist-mcp-{os.getpid()}-{uuid.uuid4().hex[:6]}.tmp"
    try:
        tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        _replace_with_retry(tmp, path)
    except Exception:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        raise


_MARKER_RE = re.compile(r"<!--\s*pinlist:([^\s>]+)\s*-->")
_TAG_STRIP_CHARS = ",.;:()[]"


def _has_pinlist_tag(text: str) -> bool:
    return any(tok.strip(_TAG_STRIP_CHARS).lower() == "#pinlist" for tok in text.split())


def _strip_marker_and_tag(text: str) -> str:
    no_marker = _MARKER_RE.sub("", text)
    kept = [tok for tok in no_marker.split() if tok.strip(_TAG_STRIP_CHARS).lower() != "#pinlist"]
    return " ".join(kept).strip()


def export_obsidian_board(state: dict[str, Any], force: bool = False) -> tuple[bool, int]:
    integrations = state.get("settings", {}).get("integrations", {})
    if not force and (not integrations.get("obsidianEnabled") or not integrations.get("obsidianAutoSync", True)):
        return False, 0
    vault_raw = (integrations.get("obsidianVaultPath") or "").strip()
    if not vault_raw:
        return False, 0
    vault_dir = Path(vault_raw)
    if not vault_dir.exists() or not vault_dir.is_dir():
        return False, 0

    lines: list[str] = [
        "---",
        "type: task-board",
        f"date: {today_utc()}",
        "tags: [pinlist, tasks]",
        "ai-first: true",
        "---",
        "",
        "## For future agent",
        "",
        ("Pinlist masaüstü uygulamasının otomatik senkronize edilen görev panosu. "
         "Satır sonundaki `<!-- pinlist:ID -->` işaretleri eşleştirme anahtarıdır. "
         "Kasadaki başka bir nottan Pinlist'e tekil görev göndermek için ilgili görev satırına "
         "`#pinlist` etiketi ekleyin (`- [ ] Görev #pinlist`)."),
        "",
    ]
    exported = 0
    tasks = state.get("tasks", [])
    for lst in state.get("lists", []):
        list_tasks = [t for t in tasks if t.get("listId") == lst.get("id")]
        if not list_tasks:
            continue
        lines.append(f"## {lst.get('name', 'Odak')}")
        lines.append("")
        for task in list_tasks:
            box = "x" if task.get("completed") else " "
            lines.append(f"- [{box}] {task.get('title', '')} <!-- pinlist:{task.get('id', '')} -->")
            for sub in task.get("subtasks", []):
                sbox = "x" if sub.get("completed") else " "
                lines.append(f"  - [{sbox}] {sub.get('title', '')}")
            exported += 1
        lines.append("")

    sync_file = vault_dir / "Pinlist.md"
    rendered = "\n".join(lines).rstrip() + "\n"
    if sync_file.exists():
        try:
            existing = sync_file.read_text(encoding="utf-8").replace("\r\n", "\n")
            marker = "## For future agent"
            if marker in existing and marker in rendered:
                if existing[existing.index(marker):].rstrip() == rendered[rendered.index(marker):].rstrip():
                    return True, exported
        except OSError:
            pass
    tmp = vault_dir / f".pinlist-sync-{os.getpid()}-{uuid.uuid4().hex[:6]}.tmp"
    try:
        tmp.write_text(rendered, encoding="utf-8")
        _replace_with_retry(tmp, sync_file)
    except Exception:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        raise
    return True, exported


def sync_obsidian_vault(state: dict[str, Any]) -> dict[str, Any]:
    integrations = state.get("settings", {}).get("integrations", {})
    vault_raw = (integrations.get("obsidianVaultPath") or "").strip()
    if not vault_raw:
        return {"ok": False, "error": "Obsidian vault path is not configured"}  
    vault_dir = Path(vault_raw)
    if not vault_dir.exists() or not vault_dir.is_dir():
        return {"ok": False, "error": f"Obsidian vault directory not found: {vault_dir}"}

    ts = now_ms()
    imported = 0
    updated = 0
    tasks = state.setdefault("tasks", [])

    def parse_cb(trimmed: str) -> tuple[bool, str] | None:
        if trimmed.startswith("- [ ] "):
            return False, trimmed[6:]
        if trimmed.startswith("- [x] ") or trimmed.startswith("- [X] "):
            return True, trimmed[6:]
        return None

    sync_file = vault_dir / "Pinlist.md"
    if sync_file.exists():
        current_list = "Obsidian"
        last_task_id: str | None = None
        for raw_line in sync_file.read_text(encoding="utf-8").splitlines():
            trimmed = raw_line.strip()
            if trimmed.startswith("## "):
                h = trimmed[3:].strip()
                if h and h.lower() != "for future agent":
                    current_list = h
                last_task_id = None
                continue
            is_indented = raw_line.startswith("  ") or raw_line.startswith("\t")
            cb = parse_cb(trimmed)
            if not cb:
                continue
            checked, body = cb
            m = _MARKER_RE.search(body)
            marker_id = m.group(1).strip() if m else None
            clean_title = _strip_marker_and_tag(body)
            if not clean_title:
                continue
            if is_indented and last_task_id:
                parent = next((t for t in tasks if t.get("id") == last_task_id), None)
                if parent is not None:
                    subs = parent.setdefault("subtasks", [])
                    sub = next((s for s in subs if s.get("title", "").casefold() == clean_title.casefold()), None)
                    if sub is not None:
                        if bool(sub.get("completed")) != checked:
                            sub["completed"] = checked
                            sub["status"] = "done" if checked else "pending"
                            parent["updatedAt"] = ts
                            normalize_task(parent)
                            updated += 1
                    else:
                        subs.append({
                            "id": f"sub-obs-{uuid.uuid4().hex[:8]}",
                            "title": clean_title,
                            "completed": checked,
                            "status": "done" if checked else "pending",
                            "note": None,
                        })
                        parent["updatedAt"] = ts
                        normalize_task(parent)
                        updated += 1
                continue
            if marker_id:
                existing = next((t for t in tasks if t.get("id") == marker_id), None)
                if existing is not None:
                    if bool(existing.get("completed")) != checked:
                        existing["completed"] = checked
                        existing["completedAt"] = ts if checked else None
                        existing["progress"] = 100 if checked else min(int(existing.get("progress", 0)), 90)
                        existing["updatedAt"] = ts
                        updated += 1
                    last_task_id = marker_id
                    continue
            existing_title = next((t for t in tasks if t.get("title", "").casefold() == clean_title.casefold()), None)
            if existing_title is not None:
                last_task_id = existing_title["id"]
                continue
            list_id = find_or_create_list(state, current_list, None)
            new_id = f"task-obs-{uuid.uuid4().hex[:8]}"
            tasks.insert(0, normalize_task({
                "id": new_id,
                "listId": list_id,
                "title": clean_title,
                "completed": checked,
                "progress": 100 if checked else 0,
                "subtasks": [],
                "createdAt": ts,
                "completedAt": ts if checked else None,
                "updatedAt": ts,
                "priority": "normal",
                "dueAt": None,
                "reminderAt": None,
                "reminderFired": False,
                "recurrence": "none",
                "notes": "",
                "nextStep": "",
                "source": "obsidian",
                "sourceMeta": "Pinlist.md",
                "calendarEventId": None,
                "pinnedFocus": False,
                "hidden": False,
                "sortOrder": None if checked else _next_top_sort_order(state),
                "progressLog": [{"id": f"log-{uuid.uuid4().hex[:8]}", "timestamp": ts, "text": "Obsidian Pinlist.md dosyasından içe aktarıldı", "author": "obsidian"}],
            }))
            last_task_id = new_id
            imported += 1

    # Selective scan: import ONLY checkbox lines explicitly tagged `#pinlist`
    for root_str, dirnames, filenames in os.walk(vault_dir):
        dirnames[:] = [d for d in dirnames if not d.startswith(".") and d.lower() != "node_modules"]
        root_p = Path(root_str)
        if len(root_p.relative_to(vault_dir).parts) > 5:
            dirnames[:] = []
            continue
        for fname in filenames:
            if not fname.lower().endswith(".md"):
                continue
            fpath = root_p / fname
            if fpath.parent == vault_dir and fname.lower() == "pinlist.md":
                continue
            try:
                content = fpath.read_text(encoding="utf-8")
            except Exception:
                continue
            if "#pinlist" not in content.lower():
                continue
            rel = fpath.relative_to(vault_dir).as_posix()
            for raw_line in content.splitlines():
                cb = parse_cb(raw_line.strip())
                if not cb:
                    continue
                checked, body = cb
                if not _has_pinlist_tag(body):
                    continue
                m = _MARKER_RE.search(body)
                marker_id = m.group(1).strip() if m else None
                clean_title = _strip_marker_and_tag(body)
                if not clean_title:
                    continue
                existing = None
                if marker_id:
                    existing = next((t for t in tasks if t.get("id") == marker_id), None)
                if existing is None:
                    existing = next((t for t in tasks if t.get("title", "").casefold() == clean_title.casefold()), None)
                if existing is not None:
                    if checked and not bool(existing.get("completed")):
                        existing["completed"] = True
                        existing["completedAt"] = ts
                        existing["progress"] = 100
                        existing["updatedAt"] = ts
                        updated += 1
                    continue
                list_id = find_or_create_list(state, "Obsidian", None)
                new_id = f"task-obs-{uuid.uuid4().hex[:8]}"
                tasks.insert(0, normalize_task({
                    "id": new_id,
                    "listId": list_id,
                    "title": clean_title,
                    "completed": checked,
                    "progress": 100 if checked else 0,
                    "subtasks": [],
                    "createdAt": ts,
                    "completedAt": ts if checked else None,
                    "updatedAt": ts,
                    "priority": "normal",
                    "dueAt": None,
                    "reminderAt": None,
                    "reminderFired": False,
                    "recurrence": "none",
                    "notes": "",
                    "nextStep": "",
                    "source": "obsidian",
                    "sourceMeta": rel,
                    "calendarEventId": None,
                    "pinnedFocus": False,
                    "hidden": False,
                    "sortOrder": None if checked else _next_top_sort_order(state),
                    "progressLog": [{"id": f"log-{uuid.uuid4().hex[:8]}", "timestamp": ts, "text": f"Obsidian ({rel}) #pinlist etiketinden içe aktarıldı", "author": "obsidian"}],
                }))
                imported += 1

    _, exported = export_obsidian_board(state, force=True)
    return {"ok": True, "imported": imported, "updated": updated, "exported": exported}


RESERVED_ALL_NAMES = {"all", "__all__", "tümü", "tumu"}


def find_existing_list(state: dict[str, Any], list_name: str | None, list_id: str | None) -> str | None:
    lists = state.get("lists", [])
    if list_id:
        if list_id == ALL_LISTS_ID:
            return None
        for lst in lists:
            if lst.get("id") == list_id:
                return list_id
        return None
    if list_name:
        cleaned = list_name.strip()
        for lst in lists:
            if lst.get("name", "").casefold() == cleaned.casefold():
                return lst["id"]
    return None


def find_or_create_list(state: dict[str, Any], list_name: str | None, list_id: str | None) -> str:
    lists = state.setdefault("lists", [])
    if list_id:
        if list_id == ALL_LISTS_ID:
            raise ValueError(f"'{ALL_LISTS_ID}' is the virtual All-lists view, not a real target list")
        for lst in lists:
            if lst.get("id") == list_id:
                return list_id
        raise ValueError(f"List id not found: {list_id}")
    target_name = (list_name or state.get("settings", {}).get("integrations", {}).get("aiDefaultListName") or "AI").strip()
    for lst in lists:
        if lst.get("name", "").casefold() == target_name.casefold():
            return lst["id"]
    if target_name.casefold() in RESERVED_ALL_NAMES:
        raise ValueError(f"'{target_name}' is reserved for the All-lists view; specify an existing list name or a distinct custom list name")
    new_id = f"list-{uuid.uuid4().hex[:8]}"
    lists.append({"id": new_id, "name": target_name, "color": "violet", "createdAt": now_ms()})
    return new_id


TOOLS = [
    {
        "name": "pinlist_get_summary",
        "description": (
            "Get Pinlist board overview: lists (with active/completed counts), default AI list, "
            "focus items, and task counts. Call this directly — do not read state.json."
        ),
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "pinlist_list_tasks",
        "description": (
            "List tasks or projects from Pinlist with optional filters (list_name, status, source, priority). "
            "Omit list_name (or pass 'all') to list across every list."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "list_name": {"type": "string"},
                "status": {"type": "string", "enum": ["active", "completed", "all"]},
                "source": {"type": "string"},
                "priority": {"type": "string"},
                "include_hidden": {"type": "boolean", "default": True},
            },
        },
    },
    {
        "name": "pinlist_add_task",
        "description": (
            "Create a task, project, todo, or reminder card directly in Pinlist (no need to read state.json first). "
            "Pinlist tracks projects and work items as tasks inside lists (defaults to the configured AI list, "
            "or pass list_name such as 'Odak' or any custom list name; supports subtasks, notes, next_step, priority, due_at, reminder_at)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "list_name": {"type": "string"},
                "list_id": {"type": "string"},
                "priority": {"type": "string", "enum": ["low", "normal", "high", "urgent"]},
                "due_at": {"type": "integer"},
                "reminder_at": {"type": "integer"},
                "recurrence": {"type": "string", "enum": ["none", "daily", "weekly", "monthly"]},
                "subtasks": {"type": "array", "items": {"type": "string"}},
                "notes": {"type": "string"},
                "next_step": {"type": "string"},
                "source": {"type": "string", "default": "hermes"},
                "pinned_focus": {"type": "boolean"},
                "is_cron": {"type": "boolean", "default": False},
            },
            "required": ["title"],
        },
    },
    {
        "name": "pinlist_update_task",
        "description": (
            "Update an existing Pinlist task or project card: title, list (list_name/list_id), progress, "
            "notes, next_step, priority, due/reminder, focus flag, or append a progress log entry."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string"},
                "title": {"type": "string"},
                "list_name": {"type": "string"},
                "list_id": {"type": "string"},
                "progress": {"type": "integer", "minimum": 0, "maximum": 100},
                "completed": {"type": "boolean"},
                "priority": {"type": "string", "enum": ["low", "normal", "high", "urgent"]},
                "notes": {"type": "string"},
                "next_step": {"type": "string"},
                "due_at": {"type": "integer"},
                "reminder_at": {"type": "integer"},
                "pinned_focus": {"type": "boolean"},
                "hidden": {"type": "boolean"},
                "log_entry": {"type": "string"},
                "author": {"type": "string", "default": "hermes"},
            },
            "required": ["task_id"],
        },
    },
    {
        "name": "pinlist_update_subtask",
        "description": "Add or update a subtask status (pending, in_progress, blocked, done) on a Pinlist task.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string"},
                "subtask_id": {"type": "string"},
                "title": {"type": "string"},
                "status": {"type": "string", "enum": ["pending", "in_progress", "blocked", "done"]},
                "note": {"type": "string"},
            },
            "required": ["task_id"],
        },
    },
    {
        "name": "pinlist_complete_task",
        "description": "Mark a Pinlist task complete and record an optional completion summary in its progress log.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "string"},
                "summary_note": {"type": "string"},
                "author": {"type": "string", "default": "hermes"},
            },
            "required": ["task_id"],
        },
    },
    {
        "name": "pinlist_delete_task",
        "description": "Delete a task from Pinlist by task_id.",
        "inputSchema": {
            "type": "object",
            "properties": {"task_id": {"type": "string"}},
            "required": ["task_id"],
        },
    },
    {
        "name": "pinlist_sync_obsidian",
        "description": "Run selective two-way sync between Pinlist and the connected Obsidian vault (Pinlist.md + #pinlist tagged lines only).",
        "inputSchema": {"type": "object", "properties": {}},
    },
]


def handle_tool_call(name: str, args: dict[str, Any]) -> dict[str, Any]:
    path = resolve_state_path()
    state = load_state(path)
    integrations = state.get("settings", {}).get("integrations", {})

    if name == "pinlist_get_summary":
        tasks = state.get("tasks", [])
        active = [t for t in tasks if not t.get("completed")]
        done = [t for t in tasks if t.get("completed")]
        focus = [{"id": t["id"], "title": t["title"], "progress": t.get("progress", 0)} for t in active if t.get("pinnedFocus")]
        lists_summary = []
        for l in state.get("lists", []):
            lid = l["id"]
            l_active = sum(1 for t in active if t.get("listId") == lid)
            l_done = sum(1 for t in done if t.get("listId") == lid)
            lists_summary.append({
                "id": lid,
                "name": l["name"],
                "activeCount": l_active,
                "completedCount": l_done,
            })
        hidden_count = sum(1 for t in active if t.get("hidden"))
        return {
            "statePath": str(path),
            "lists": lists_summary,
            "aiDefaultListName": integrations.get("aiDefaultListName", "AI"),
            "activeCount": len(active),
            "hiddenCount": hidden_count,
            "completedCount": len(done),
            "focusTasks": focus,
            "aiEnabled": integrations.get("aiEnabled", True),
            "aiIgnoreCron": integrations.get("aiIgnoreCron", True),
            "obsidianEnabled": bool(integrations.get("obsidianEnabled", False)),
        }

    if name == "pinlist_list_tasks":
        list_name = (args.get("list_name") or "").strip()
        status = args.get("status", "active")
        source = args.get("source")
        priority = args.get("priority")
        include_hidden = bool(args.get("include_hidden", True))
        list_id_filter = None
        if list_name:
            for lst in state.get("lists", []):
                if lst.get("name", "").casefold() == list_name.casefold():
                    list_id_filter = lst["id"]
                    break
            if list_id_filter is None and list_name.casefold() not in RESERVED_ALL_NAMES:
                return {"count": 0, "tasks": [], "note": f"No list named '{list_name}'"}
        result = []
        for t in state.get("tasks", []):
            if list_id_filter and t.get("listId") != list_id_filter:
                continue
            if status == "active" and t.get("completed"):
                continue
            if status == "completed" and not t.get("completed"):
                continue
            if not include_hidden and t.get("hidden"):
                continue
            if source and t.get("source") != source:
                continue
            if priority and t.get("priority") != priority:
                continue
            result.append(t)
        return {"count": len(result), "tasks": result}

    if not integrations.get("aiEnabled", True):
        return {"skipped": True, "reason": "ai_integration_disabled_in_pinlist_settings"}

    if name == "pinlist_add_task":
        if args.get("is_cron") and integrations.get("aiIgnoreCron", True):
            return {"skipped": True, "reason": "ai_ignore_cron_enabled"}
        title = (args.get("title") or "").strip()
        if not title:
            return {"error": "title is required"}
        ts = now_ms()
        list_id = find_or_create_list(state, args.get("list_name"), args.get("list_id"))
        subtasks = [
            {
                "id": f"sub-{uuid.uuid4().hex[:8]}",
                "title": st.strip(),
                "completed": False,
                "status": "pending",
                "note": None,
            }
            for st in (args.get("subtasks") or [])
            if isinstance(st, str) and st.strip()
        ]
        source = args.get("source") or "hermes"
        task = normalize_task({
            "id": f"task-{uuid.uuid4().hex[:8]}",
            "listId": list_id,
            "title": title,
            "completed": False,
            "progress": 0,
            "subtasks": subtasks,
            "createdAt": ts,
            "completedAt": None,
            "updatedAt": ts,
            "priority": args.get("priority") or "normal",
            "dueAt": args.get("due_at"),
            "reminderAt": args.get("reminder_at"),
            "reminderFired": False,
            "recurrence": args.get("recurrence") or "none",
            "notes": args.get("notes") or "",
            "nextStep": args.get("next_step") or "",
            "source": source,
            "sourceMeta": f"MCP:{source}",
            "calendarEventId": None,
            "pinnedFocus": bool(args.get("pinned_focus", False)),
            "hidden": False,
            "sortOrder": _next_top_sort_order(state),
            "progressLog": [
                {
                    "id": f"log-{uuid.uuid4().hex[:8]}",
                    "timestamp": ts,
                    "text": f"{source} tarafından oluşturuldu",
                    "author": source,
                }
            ],
        })
        state.setdefault("tasks", []).insert(0, task)
        save_state(path, state)
        obs_synced, _ = export_obsidian_board(state)
        return {"ok": True, "task": task, "obsidianSynced": obs_synced}

    if name == "pinlist_update_task":
        tid = args.get("task_id")
        task = next((t for t in state.get("tasks", []) if t.get("id") == tid), None)
        if not task:
            return {"error": f"Task not found: {tid}"}
        ts = now_ms()
        if args.get("list_name") or args.get("list_id"):
            target_lid = find_existing_list(state, args.get("list_name"), args.get("list_id"))
            if target_lid is None:
                valid = [l.get("name") for l in state.get("lists", [])]
                return {"error": f"Target list not found (valid lists: {valid})"}
            task["listId"] = target_lid
        for k_arg, k_field in [
            ("title", "title"),
            ("priority", "priority"),
            ("notes", "notes"),
            ("next_step", "nextStep"),
            ("due_at", "dueAt"),
            ("reminder_at", "reminderAt"),
            ("pinned_focus", "pinnedFocus"),
            ("hidden", "hidden"),
        ]:
            if k_arg in args and args[k_arg] is not None:
                task[k_field] = args[k_arg]
        if "progress" in args and args["progress"] is not None:
            task["progress"] = max(0, min(100, int(args["progress"])))
            if task["progress"] == 100:
                task["completed"] = True
                task["completedAt"] = ts
            elif args.get("completed") is None and not task.get("subtasks"):
                task["completed"] = False
                task["completedAt"] = None
        if "completed" in args and args["completed"] is not None:
            task["completed"] = bool(args["completed"])
            task["completedAt"] = ts if task["completed"] else None
        if args.get("log_entry"):
            task.setdefault("progressLog", []).append({
                "id": f"log-{uuid.uuid4().hex[:8]}",
                "timestamp": ts,
                "text": str(args["log_entry"]),
                "author": args.get("author") or "hermes",
            })
        task["updatedAt"] = ts
        normalize_task(task)
        save_state(path, state)
        obs_synced, _ = export_obsidian_board(state)
        return {"ok": True, "task": task, "obsidianSynced": obs_synced}

    if name == "pinlist_update_subtask":
        tid = args.get("task_id")
        task = next((t for t in state.get("tasks", []) if t.get("id") == tid), None)
        if not task:
            return {"error": f"Task not found: {tid}"}
        sub_id = args.get("subtask_id")
        sub_title = (args.get("title") or "").strip()
        status = args.get("status") or "pending"
        done = status == "done"
        subtasks = task.setdefault("subtasks", [])
        target = None
        if sub_id:
            target = next((s for s in subtasks if s.get("id") == sub_id), None)
        if target is None and sub_title:
            target = next((s for s in subtasks if s.get("title", "").casefold() == sub_title.casefold()), None)
        if target is None:
            if not sub_title:
                return {"error": "Provide existing subtask_id or title to create/match subtask"}
            target = {
                "id": f"sub-{uuid.uuid4().hex[:8]}",
                "title": sub_title,
                "completed": done,
                "status": status,
                "note": args.get("note"),
            }
            subtasks.append(target)
        else:
            if sub_title:
                target["title"] = sub_title
            target["status"] = status
            target["completed"] = done
            if "note" in args:
                target["note"] = args["note"]
        all_done = bool(subtasks) and all(s.get("completed") for s in subtasks)
        ts = now_ms()
        task["completed"] = all_done
        task["completedAt"] = ts if all_done else None
        task["updatedAt"] = ts
        normalize_task(task)
        save_state(path, state)
        obs_synced, _ = export_obsidian_board(state)
        return {"ok": True, "task": task, "obsidianSynced": obs_synced}

    if name == "pinlist_complete_task":
        tid = args.get("task_id")
        task = next((t for t in state.get("tasks", []) if t.get("id") == tid), None)
        if not task:
            return {"error": f"Task not found: {tid}"}
        ts = now_ms()
        task["completed"] = True
        task["progress"] = 100
        task["completedAt"] = ts
        task["updatedAt"] = ts
        for s in task.get("subtasks", []):
            s["completed"] = True
            s["status"] = "done"
        if args.get("summary_note"):
            task.setdefault("progressLog", []).append({
                "id": f"log-{uuid.uuid4().hex[:8]}",
                "timestamp": ts,
                "text": str(args["summary_note"]),
                "author": args.get("author") or "hermes",
            })
        save_state(path, state)
        obs_synced, _ = export_obsidian_board(state)
        return {"ok": True, "task": task, "obsidianSynced": obs_synced}

    if name == "pinlist_delete_task":
        tid = args.get("task_id")
        before = len(state.get("tasks", []))
        state["tasks"] = [t for t in state.get("tasks", []) if t.get("id") != tid]
        if len(state["tasks"]) == before:
            return {"error": f"Task not found: {tid}"}
        save_state(path, state)
        obs_synced, _ = export_obsidian_board(state)
        return {"ok": True, "deleted": tid, "obsidianSynced": obs_synced}

    if name == "pinlist_sync_obsidian":
        res = sync_obsidian_vault(state)
        if res.get("ok"):
            save_state(path, state)
        return res

    return {"error": f"Unknown tool: {name}"}


def send_msg(obj: dict[str, Any]) -> None:
    payload = json.dumps(obj, ensure_ascii=False) + "\n"
    buf = getattr(sys.stdout, "buffer", None)
    if buf is not None:
        buf.write(payload.encode("utf-8"))
        buf.flush()
    else:
        print(payload, end="", flush=True)


def _iter_stdin_lines():
    buf = getattr(sys.stdin, "buffer", None)
    if buf is not None:
        for raw_bytes in buf:
            yield raw_bytes.decode("utf-8", errors="replace")
        return
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    for line in sys.stdin:
        yield line


def main() -> None:
    if len(sys.argv) > 1 and sys.argv[1] in ("--version", "-V"):
        print("pinlist-mcp 0.5.3")
        return
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    for line in _iter_stdin_lines():
        raw = line.strip()
        if not raw:
            continue
        try:
            req = json.loads(raw)
        except json.JSONDecodeError:
            continue
        req_id = req.get("id")
        method = req.get("method")
        params = req.get("params") or {}

        if method == "initialize":
            client_proto = params.get("protocolVersion")
            supported = ("2024-11-05", "2025-03-26", "2025-06-18")
            proto = client_proto.strip() if isinstance(client_proto, str) and client_proto.strip() in supported else "2024-11-05"
            send_msg({
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": proto,
                    "capabilities": {"tools": {}},
                    "serverInfo": {"name": "pinlist-mcp", "version": "0.5.3"},
                },
            })
        elif method == "notifications/initialized":
            continue
        elif method == "ping":
            send_msg({"jsonrpc": "2.0", "id": req_id, "result": {}})
        elif method == "tools/list":
            send_msg({"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}})
        elif method == "tools/call":
            tname = params.get("name", "")
            targs = params.get("arguments") or {}
            try:
                res = handle_tool_call(tname, targs)
                send_msg({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}],
                    },
                })
            except Exception as exc:
                send_msg({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "isError": True,
                        "content": [{"type": "text", "text": str(exc)}],
                    },
                })
        elif req_id is not None:
            send_msg({
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Method not found: {method}"},
            })


if __name__ == "__main__":
    main()

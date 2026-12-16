<p align="center">
  <img src="docs/assets/pinlist-banner.png" alt="Pinlist — Finish what you started" width="100%" />
</p>

<h1 align="center">Pinlist</h1>

<p align="center">
  <strong>Finish what you started.</strong><br />
  A lightweight Windows desktop task pinboard built so active commitments stay in sight and never get forgotten — synced live with your AI coding agents (MCP) and Obsidian vault.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows 10/11" />
  <img src="https://img.shields.io/badge/Tauri-v2-FFC131?style=flat-square&logo=tauri&logoColor=black" alt="Tauri v2" />
  <img src="https://img.shields.io/badge/MCP-Stdio%20Bridge-F6541E?style=flat-square" alt="MCP Stdio Bridge" />
  <img src="https://img.shields.io/badge/Obsidian-Selective%20Sync-7C3AED?style=flat-square&logo=obsidian&logoColor=white" alt="Obsidian Selective Sync" />
  <img src="https://img.shields.io/badge/License-MIT-22C55E?style=flat-square" alt="MIT License" />
</p>

---

## Why Pinlist Exists

In the AI era, turning a spark into a prototype takes minutes. With coding agents and LLMs always one prompt away, it is dangerously easy to overthink, spin up new ideas nonstop, jump to the next exciting project before finishing the current one, and eventually forget half-built work altogether.

**Pinlist** was built to solve that exact failure mode:

- Keep only your **active commitments** pinned right on your desktop where you cannot lose sight of them.
- Let your **AI agents** (Hermes, Claude Code, Codex, Antigravity) update subtasks, progress bars, and next steps live while you work.
- Optionally mirror your pinboard to **Obsidian** — without ever flooding your desktop widget with hundreds of unrelated vault notes.

---

## Focus Architecture: Sticky Note to Workspace

<p align="center">
  <img src="docs/assets/pinlist-workspace.png" alt="Pinlist Sticky Mode, Compact Widget, and Expanded Workspace" width="100%" />
</p>

- **Hover-Reveal Sticky Mode (`On Hover`)**: Top titlebar, list tabs, composer, and footer fold smoothly away when your cursor leaves the widget — leaving a clean, distraction-free floating note. Hover over it (or toggle manually with `Alt+H`) to bring controls back instantly.
- **Compact Widget & Expanded Two-Column Workspace**: Stay compact on the corner of your screen (with optional taskbar hiding & system tray support), or expand into a full inspector with subtasks, progress sliders, reminders, recurrence, notes, and timestamped progress logs.
- **Pinned Focus Banner**: Pin your #1 current commitment to the top of the board with its concrete *Next Step* so you always know what to finish before opening a new tab.

---

## 9 Built-In Themes & Liquid Glass (10% – 98% Opacity)

<p align="center">
  <img src="docs/assets/pinlist-themes.png" alt="Pinlist 9 Built-In Architectural Themes" width="100%" />
</p>

- **Wallpaper-Adaptive Default Theme**: On first launch, Pinlist automatically samples your current Windows desktop wallpaper to build a harmonious palette (dark or light base) and dynamically updates its window & tray icon to match.
- **Full Liquid Glass Opacity Control (10% – 98%)**: Dial Liquid Glass smoothly from crystal-clear optical translucency all the way to dense, high-contrast frosted glass — with Windows 11 DWM Acrylic/Mica support and automatic direct-alpha fallback when OS transparency effects are disabled.
- **Included Themes**: **Wallpaper Adaptive (Default)**, **Ember**, **Liquid Glass**, **Paper Note**, **Swiss Mono**, **Ceramic Frost**, **Slate Dark**, **Light**, and **Midnight** — plus accent overrides, 3 density levels, 3 surface styles, and 3 corner radii.

---

## AI Agent MCP Bridge & Selective Obsidian Sync

<p align="center">
  <img src="docs/assets/pinlist-integrations.png" alt="Pinlist AI MCP Bridge and Selective Obsidian Sync" width="100%" />
</p>

### 1. Works Standalone — No Obsidian Required

Out of the box, Pinlist stores your state locally at `%APPDATA%\dev.pinlist.desktop\state.json` using atomic writes with automatic `.json.bak` backups. A zero-polling Windows kernel directory watcher (`FindFirstChangeNotificationW`) updates the desktop UI instantaneously at **0% idle CPU** whenever an external AI agent writes via MCP.

### 2. Selective Two-Way Obsidian Sync (Never Dumps Your Whole Vault)

When you connect an Obsidian vault in **Settings -> Integrations**:

- **Pinlist -> Obsidian**: Every task you create, update, or complete (either in the Pinlist UI or via an AI agent using `pinlist_mcp.py`) is automatically written to a dedicated AI-first board note (`Pinlist.md`) inside your vault with unique `<!-- pinlist:ID -->` anchors.
- **Obsidian -> Pinlist (Selective Only)**: Pinlist **never** imports your regular vault notes. It only reads:
  1. Checkboxes inside `Pinlist.md`, and
  2. Any checkbox line elsewhere in your vault explicitly tagged with **`#pinlist`** (for example: `- [ ] Publish release notes #pinlist`).
- **Paired with a Shared AI Second Brain**: For a full multi-agent Obsidian memory architecture across Hermes, Codex, Google Antigravity, and Claude Code, we recommend pairing Pinlist with **[cross-memory-one-brain (`cm1b`)](https://github.com/canyrtcn/cross-memory-one-brain)**.

### 3. Zero-Dependency MCP Server (`mcp/pinlist_mcp.py`)

Works with any stdio MCP client using standard Python 3.9+ (no `pip install` or virtual environment needed). Pinlist automatically deploys and keeps the server updated at `%APPDATA%/dev.pinlist.desktop/mcp/pinlist_mcp.py` on launch and after in-app updates, so connected agents keep working even if you delete a temporary clone or upgrade the app.

**Available MCP Tools:**

| Tool | Purpose |
| --- | --- |
| `pinlist_get_summary` | Counts, lists, pinned focus items, and Obsidian sync status |
| `pinlist_list_tasks` | Filter tasks by list, status, source agent, or priority |
| `pinlist_add_task` | Add a task with subtasks, priority, due/reminder time, notes, and source badge |
| `pinlist_update_task` | Update progress, next step, notes, priority, focus flag, or append a log entry |
| `pinlist_update_subtask` | Add or cycle subtask status (`pending`, `in_progress`, `blocked`, `done`) |
| `pinlist_complete_task` | Mark task & subtasks done with an optional completion summary |
| `pinlist_delete_task` | Remove a task by ID |
| `pinlist_sync_obsidian` | Run selective two-way sync (`Pinlist.md` + `#pinlist` lines) on demand |

#### One-Command Automated Setup (Any AI Client)

```bash
# Inspect current setup & detected AI clients
python -B scripts/setup.py --status

# Preview changes (replace 'hermes' with codex, claude-code, antigravity, cursor, claude-desktop, or auto)
python -B scripts/setup.py --install-app --client hermes --dry-run

# Install Pinlist, deploy persistent MCP bridge, configure client(s), verify live JSON-RPC, and launch
python -B scripts/setup.py --install-app --client hermes --apply --verify --launch
```

<details>
<summary><strong>Manual MCP Configuration Snippets (Hermes, Codex, Claude Code, Antigravity)</strong></summary>

Replace `<APPDATA>` with your roaming AppData path (e.g. `C:/Users/<you>/AppData/Roaming`), or run `python -B scripts/setup.py --print-mcp-config hermes` to generate an exact snippet for your machine.

#### Hermes (`%LOCALAPPDATA%/hermes/config.yaml` or `~/.hermes/config.yaml`)
```yaml
mcp_servers:
  pinlist:
    command: python
    args:
      - -B
      - <APPDATA>/dev.pinlist.desktop/mcp/pinlist_mcp.py
    enabled: true
```

#### Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.pinlist]
command = "python"
args = ["-B", "<APPDATA>/dev.pinlist.desktop/mcp/pinlist_mcp.py"]
```

#### Claude Code (`~/.claude.json`) / Antigravity (`~/.gemini/config/mcp_config.json`) / Cursor (`~/.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "pinlist": {
      "command": "python",
      "args": ["-B", "<APPDATA>/dev.pinlist.desktop/mcp/pinlist_mcp.py"]
    }
  }
}
```

> Tip: You can also copy the exact snippet with your local script path directly from **Settings -> Integrations** inside Pinlist.

</details>

---

## Additional Capabilities

- **In-App GitHub Releases Updater**: Check all published GitHub releases directly inside **Settings -> Updates** (or click the version badge in the footer), review release notes, and download & apply the Windows installer with automatic relaunch — with automatic GitHub CLI fallback and optional token support for private repositories.
- **Google Calendar & ICS Feed Sync**: Pull upcoming 14-day events from an existing Google OAuth token JSON or any `.ics` URL / local file.
- **Smart Zero-Polling Reminders**: Schedules a single next-due timer instead of polling, with optional gentle audio chime and quick snooze (+15m / +1h).
- **Bilingual Interface**: Instant switch between **English** and **Türkçe** right from the footer.
- **Windows Native Polish**: Always-on-top pinning, start with Windows, close-to-tray, hide from taskbar in widget mode, and dynamic theme-matched tray icons.

---

## Installation (Windows)

### Option 1 — Install & Connect with Your AI Agent (One Prompt)

Pinlist includes a zero-dependency installer (`scripts/setup.py` + `scripts/install.ps1`) and a dedicated AI agent playbook ([`docs/AGENT_SETUP.md`](docs/AGENT_SETUP.md)) so your coding agent can install the app, deploy the persistent MCP bridge to `%APPDATA%/dev.pinlist.desktop/mcp/pinlist_mcp.py`, wire up its own config with a backup, and verify the live JSON-RPC handshake.

Just tell **Hermes**, **Claude Code**, **Codex**, **Antigravity**, or **Cursor**:

> *"Install Pinlist from https://github.com/canyrtcn/Pinlist and connect it to Hermes."*

Or run the PowerShell bootstrap directly:

```powershell
$tmp = Join-Path $env:TEMP "pinlist-install.ps1"
Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/canyrtcn/Pinlist/main/scripts/install.ps1 -OutFile $tmp
powershell -NoProfile -ExecutionPolicy Bypass -File $tmp -Client hermes -Verify -Launch
```

*(Replace `hermes` with `codex`, `claude-code`, `antigravity`, `cursor`, `claude-desktop`, `auto`, or a comma-separated list like `hermes,codex`.)*

#### Instructions for AI Agents

If you are an AI coding agent asked to install Pinlist or manage tasks through it, follow [`docs/AGENT_SETUP.md`](docs/AGENT_SETUP.md) and these core rules:

1. **Inspect before changing**: Run `python -B scripts/setup.py --status --json` (or `--dry-run`) first.
2. **Install & wire safely**: Run `python -B scripts/setup.py --install-app --client <CLIENT> --apply --verify --launch` (never edit client configs by hand when `setup.py` can back up, validate, and patch them atomically).
3. **Hermes live-session shortcut**: Inside Hermes with `manage_connections` available, run `python -B scripts/setup.py --install-app --apply --verify --launch --json`, then call `manage_connections(action="install", connectors=[{"name": "pinlist", "mcp": true, "command": "<resolved_python>", "args": ["-B", "<mcp_script.path>"]}])` so tools are immediately callable in the active session.
4. **Always use the persistent MCP path & `-B`**: Point clients to `%APPDATA%/dev.pinlist.desktop/mcp/pinlist_mcp.py` (never a temporary clone) with `args: ["-B", "<path>"]`.
5. **Task hygiene**: Always use the `pinlist_*` MCP tools (never edit `state.json` directly), set `source` to your agent name (`"Hermes"`, `"Codex"`, `"Claude"`, `"Antigravity"`), track real multi-step commitments, and keep `next_step` / subtasks updated.

### Option 2 — Manual Windows Download

Download the latest Windows build from **[Releases](../../releases/latest)**:

- **Installer**: `Pinlist_0.5.2_x64-setup.exe` (NSIS setup wizard — recommended, supports seamless in-app updates and auto-deploys `mcp/pinlist_mcp.py`)
- **Portable**: `Pinlist-v0.5.2-windows-x64-portable.zip` (contains `Pinlist.exe` + `mcp/pinlist_mcp.py` — extract and run, no installation required)

When connecting AI clients to the portable build, use the persistent `%APPDATA%/dev.pinlist.desktop/mcp/pinlist_mcp.py` path instead of the extracted copy. See the [agent setup guide](docs/AGENT_SETUP.md).

---

## Build From Source

### Prerequisites

- Windows 10 / 11 (x64)
- [Node.js](https://nodejs.org/) 20+
- [Rust toolchain](https://rustup.rs/) (stable MSVC)
- Python 3.10+ (optional, for `mcp/pinlist_mcp.py`)

### Development & Production Build

```bash
npm install
npm run tauri dev      # Live development window
npm run build          # Type-check & build frontend
npm run tauri build    # Produce Windows .exe and NSIS installer
```

### Run Tests

```bash
cd src-tauri
cargo test
```

---

## Tech Stack

- **Desktop Shell & Native Integration**: Tauri v2, Rust, Win32 DWM & Kernel Change Notifications
- **Frontend**: React 19, TypeScript, Vite, zero-runtime-bloat modular CSS
- **AI Bridge**: Pure Python 3 stdio JSON-RPC MCP server (`mcp/pinlist_mcp.py`)

---

## License

MIT — see [LICENSE](LICENSE).

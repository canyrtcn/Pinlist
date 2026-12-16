# AI Agent Installation & MCP Setup Guide

Use this playbook when installing **Pinlist** (`https://github.com/canyrtcn/Pinlist`) and connecting it to an AI coding agent (**Hermes**, **Codex**, **Claude Code**, **Google Antigravity**, **Cursor**, or **Claude Desktop**).

---

## 1. Stable Runtime Paths

- **Desktop App (Windows 10/11 x64)**: Silent NSIS installer (`Pinlist_*_x64-setup.exe /S`) or portable archive (`Pinlist-*-windows-x64-portable.zip`).
- **State Store**: `%APPDATA%/dev.pinlist.desktop/state.json` (atomic writes + `.json.bak` backups). Pinlist watches this folder with a zero-polling Win32 kernel watcher (`FindFirstChangeNotificationW`), so MCP updates appear in the widget immediately.
- **Persistent MCP Server**: `%APPDATA%/dev.pinlist.desktop/mcp/pinlist_mcp.py`
  - Pure Python 3.9+ stdlib only (no `pip install`, no virtualenv needed).
  - Deployed by `scripts/setup.py` and automatically refreshed by `Pinlist.exe` on launch and after in-app updates.
  - Always configure clients against this stable `%APPDATA%` path rather than a temporary clone directory.

---

## 2. Automated Setup Flow (`scripts/setup.py`)

```bash
# 1. Inspect current app, Python, MCP script, and detected AI clients
python -B scripts/setup.py --status --json

# 2. Preview planned changes without touching disk
python -B scripts/setup.py --install-app --client hermes --dry-run

# 3. Install/upgrade Pinlist, deploy MCP server, configure client(s), verify handshake, and launch
python -B scripts/setup.py --install-app --client hermes --apply --verify --launch
```

Supported `--client` values: `hermes`, `codex`, `claude-code`, `antigravity`, `cursor`, `claude-desktop`, `auto` (every client whose config exists on the host), `all`, or comma-separated lists like `hermes,codex`.

`scripts/setup.py` verifies downloaded release assets against SHA-256 digests (`asset.digest` / `SHA256SUMS.txt` when published), creates timestamped `.bak` backups before modifying client configs, preserves sibling MCP servers and extra per-server keys (`env`, `timeout`, `enabled: false`), runs a dry validation pass across all requested clients before writing any file, and checks generated configs with `json.loads`, `tomllib` (Python 3.11+), and PyYAML (when installed).

### No-Clone Windows PowerShell Bootstrap

```powershell
$tmp = Join-Path $env:TEMP "pinlist-install.ps1"
Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/canyrtcn/Pinlist/main/scripts/install.ps1 -OutFile $tmp
powershell -NoProfile -ExecutionPolicy Bypass -File $tmp -Client hermes -Verify -Launch
```

*(Works under default Windows `Restricted` execution policy; supports comma-separated clients such as `-Client hermes,codex`.)*

---

## 3. Client-Specific Setup

### Hermes Agent

- **Live in-session connect (when running inside Hermes with `manage_connections`)**:
  1. Install the app and deploy the persistent MCP script:
     ```bash
     python -B scripts/setup.py --install-app --apply --verify --launch --json
     ```
  2. Register `pinlist` directly using `resolved_python` and `mcp_script.path` from the output:
     ```python
     manage_connections(
       action="install",
       connectors=[{
         "name": "pinlist",
         "mcp": True,
         "command": "<resolved_python>",
         "args": ["-X", "utf8", "-B", "<mcp_script.path>"]
       }]
     )
     ```
- **Config-file connect (any agent configuring Hermes)**:
  ```bash
  python -B scripts/setup.py --install-app --client hermes --dry-run
  python -B scripts/setup.py --install-app --client hermes --apply --verify --launch
  ```
  Resolves `HERMES_HOME/config.yaml` (`%LOCALAPPDATA%\hermes\config.yaml` on Windows, `~/.hermes/config.yaml` on Unix; override with `--hermes-home <DIR>`), writes a timestamped `.bak` backup, preserves comments, indentation, sibling servers, extra keys (`env`, `timeout`), and `enabled: false` if an existing entry was disabled.

### Codex CLI / Codex Desktop

```bash
python -B scripts/setup.py --install-app --client codex --apply --verify --launch
```
Updates `[mcp_servers.pinlist]` in `~/.codex/config.toml` while preserving extra keys (`enabled`, `env`, timeouts) and validating with `tomllib` on Python 3.11+. Equivalent CLI command:
```bash
codex mcp add pinlist -- <resolved_python> -X utf8 -B <APPDATA>/dev.pinlist.desktop/mcp/pinlist_mcp.py
```

### Claude Code

```bash
python -B scripts/setup.py --install-app --client claude-code --apply --verify --launch
```
Updates `mcpServers.pinlist` in `~/.claude.json`. Equivalent CLI command:
```bash
claude mcp add --scope user pinlist -- <resolved_python> -B <APPDATA>/dev.pinlist.desktop/mcp/pinlist_mcp.py
```

### Google Antigravity, Cursor, Claude Desktop, or Generic Stdio Clients

- **Antigravity**: `--client antigravity` -> auto-detects `~/.gemini/config/mcp_config.json` (falling back to `~/.gemini/antigravity/mcp_config.json` or `~/.gemini/antigravity-ide/mcp_config.json` if present)
- **Cursor**: `--client cursor` -> `~/.cursor/mcp.json`
- **Claude Desktop**: `--client claude-desktop` -> `%APPDATA%/Claude/claude_desktop_config.json`
- **Print config snippet**: `python -B scripts/setup.py --print-mcp-config json` (also supports `hermes`, `codex`, `claude-code`, `antigravity`, `cursor`, `claude-desktop`)

---

## 4. Agent Tool Usage Best Practices

- Pass your agent name in `source` (`"Hermes"`, `"Codex"`, `"Claude"`, `"Antigravity"`) so task badges show who updated each item.
- Track real multi-step user commitments; avoid spamming trivial one-turn queries.
- Keep `next_step`, subtask statuses (`pinlist_update_subtask`), and short `log_entry` lines updated as milestones finish, then close with `pinlist_complete_task`.
- Use the MCP tools rather than editing `state.json` directly.

---

## 5. Verification Checklist

`python -B scripts/setup.py --verify` tests `initialize`, `ping`, `tools/list` (all 8 `pinlist_*` tools), and `tools/call` (`pinlist_get_summary`) against an isolated temporary `PINLIST_STATE_PATH` so real user tasks are never touched.

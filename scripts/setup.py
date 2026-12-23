#!/usr/bin/env python3
"""Zero-dependency installer, MCP deployer, and AI-client configurator for Pinlist.

Designed for both humans and AI coding agents (Hermes, Codex, Claude Code,
Google Antigravity, Cursor, Claude Desktop). Uses Python 3 stdlib only.

Typical agent workflow:
  python -B scripts/setup.py --status --json
  python -B scripts/setup.py --install-app --client hermes --dry-run
  python -B scripts/setup.py --install-app --client hermes --apply --verify --launch
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import platform
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

REPO = "canyrtcn/Pinlist"
API_RELEASES_URL = f"https://api.github.com/repos/{REPO}/releases"
EXPECTED_MCP_TOOLS = [
    "pinlist_get_summary",
    "pinlist_list_tasks",
    "pinlist_add_task",
    "pinlist_update_task",
    "pinlist_update_subtask",
    "pinlist_complete_task",
    "pinlist_delete_task",
    "pinlist_sync_obsidian",
]
ALL_CLIENTS = (
    "hermes",
    "codex",
    "claude-code",
    "antigravity",
    "cursor",
    "claude-desktop",
)
CLIENT_ALIASES = {
    "hermes": "hermes",
    "hermes-agent": "hermes",
    "codex": "codex",
    "codex-cli": "codex",
    "claude": "claude-code",
    "claude-code": "claude-code",
    "claudecode": "claude-code",
    "antigravity": "antigravity",
    "agy": "antigravity",
    "google-antigravity": "antigravity",
    "cursor": "cursor",
    "claude-desktop": "claude-desktop",
}
PRINT_CONFIG_FORMATS = set(ALL_CLIENTS) | set(CLIENT_ALIASES.keys()) | {"json"}


def norm_posix(path: Path | str) -> str:
    return str(path).replace("\\", "/")


def normalize_lf_bytes(data: bytes) -> bytes:
    return data.replace(b"\r\n", b"\n")


def default_app_data_dir() -> Path:
    appdata = os.environ.get("APPDATA")
    if appdata:
        return Path(appdata) / "dev.pinlist.desktop"
    return Path.home() / ".local" / "share" / "dev.pinlist.desktop"


def state_dir() -> Path:
    env_path = os.environ.get("PINLIST_STATE_PATH")
    if env_path:
        return Path(env_path).expanduser().resolve().parent
    return default_app_data_dir()


def stable_mcp_path() -> Path:
    return default_app_data_dir() / "mcp" / "pinlist_mcp.py"


def raw_mcp_url(release_tag: str | None = None) -> str:
    ref = release_tag.strip() if release_tag and release_tag.strip() else "main"
    return f"https://raw.githubusercontent.com/{REPO}/{ref}/mcp/pinlist_mcp.py"


def repo_mcp_path() -> Path | None:
    here = Path(__file__).resolve().parent
    candidates = [
        here.parent / "mcp" / "pinlist_mcp.py",
        Path.cwd() / "mcp" / "pinlist_mcp.py",
    ]
    for cand in candidates:
        if cand.is_file():
            return cand
    return None


def find_installed_app() -> Path | None:
    candidates: list[Path] = []
    local_app = os.environ.get("LOCALAPPDATA")
    if local_app:
        candidates.append(Path(local_app) / "Pinlist" / "Pinlist.exe")
        candidates.append(Path(local_app) / "Programs" / "Pinlist" / "Pinlist.exe")
    for env_key in ("ProgramFiles", "ProgramFiles(x86)"):
        base = os.environ.get(env_key)
        if base:
            candidates.append(Path(base) / "Pinlist" / "Pinlist.exe")
    for cand in candidates:
        if cand.is_file():
            return cand
    return None


def parse_semver(ver: str | None) -> tuple[int, ...] | None:
    if not ver:
        return None
    cleaned = ver.strip().lstrip("vV")
    m = re.match(r"^(\d+(?:\.\d+)*)", cleaned)
    if not m:
        return None
    parts = [int(x) for x in m.group(1).split(".")]
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts[:3])


def get_installed_app_version(exe_path: Path) -> str | None:
    if platform.system() != "Windows" or not exe_path.is_file():
        return None
    try:
        ps_path = str(exe_path).replace("'", "''")
        proc = subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-Command",
                f"(Get-Item -LiteralPath '{ps_path}').VersionInfo.ProductVersion",
            ],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if proc.returncode == 0:
            val = proc.stdout.strip()
            if val:
                return val
    except Exception:
        pass
    return None


def is_pinlist_running() -> bool:
    if platform.system() != "Windows":
        return False
    try:
        proc = subprocess.run(
            [
                "powershell.exe",
                "-NoProfile",
                "-Command",
                "if (Get-Process -Name 'Pinlist' -ErrorAction SilentlyContinue) { 'RUNNING' }",
            ],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        return "RUNNING" in proc.stdout
    except Exception:
        return False


def _probe_python(exe: str) -> tuple[bool, str]:
    if not exe:
        return False, ""
    low = exe.lower()
    if "windowsapps\\python" in low or "windowsapps/python" in low:
        return False, ""
    try:
        proc = subprocess.run(
            [exe, "-c", "import sys; print(f'{sys.version_info[0]}.{sys.version_info[1]}.{sys.version_info[2]}|{sys.executable}')"],
            capture_output=True,
            text=True,
            timeout=8,
            check=False,
        )
        if proc.returncode != 0:
            return False, ""
        out = proc.stdout.strip().splitlines()[-1]
        ver_str, real_exe = out.split("|", 1)
        parts = tuple(int(x) for x in ver_str.split(".")[:2])
        if parts < (3, 9):
            return False, ""
        return True, real_exe.strip()
    except Exception:
        return False, ""


def resolve_stable_python(explicit: str | None = None) -> str:
    if explicit:
        ok, real_exe = _probe_python(explicit)
        if not ok:
            raise RuntimeError(f"Provided --python is not a working Python 3.9+ executable: {explicit}")
        return norm_posix(real_exe)

    candidates: list[str] = []
    if platform.system() == "Windows":
        py_launcher = shutil.which("py")
        if py_launcher:
            try:
                proc = subprocess.run(
                    [py_launcher, "-3", "-c", "import sys; print(sys.executable)"],
                    capture_output=True,
                    text=True,
                    timeout=8,
                    check=False,
                )
                if proc.returncode == 0 and proc.stdout.strip():
                    candidates.append(proc.stdout.strip().splitlines()[-1])
            except Exception:
                pass
        try:
            proc = subprocess.run(
                ["where.exe", "python"],
                capture_output=True,
                text=True,
                timeout=8,
                check=False,
            )
            if proc.returncode == 0:
                candidates.extend(line.strip() for line in proc.stdout.splitlines() if line.strip())
        except Exception:
            pass
    else:
        for name in ("python3", "python"):
            found = shutil.which(name)
            if found:
                candidates.append(found)

    candidates.append(sys.executable)

    def score(path_str: str) -> tuple[int, str]:
        low = path_str.lower().replace("\\", "/")
        if "windowsapps/" in low:
            return (99, low)
        if "/programs/python/" in low or "/program files/python" in low:
            return (0, low)
        if "/hermes/tools/python" in low:
            return (1, low)
        if "/venv/" in low or "/.venv/" in low or "/hermes/installs/" in low:
            return (3, low)
        return (2, low)

    seen: set[str] = set()
    ordered: list[str] = []
    for cand in sorted(candidates, key=score):
        key = cand.lower()
        if key not in seen:
            seen.add(key)
            ordered.append(cand)

    for cand in ordered:
        ok, real_exe = _probe_python(cand)
        if ok:
            return norm_posix(real_exe)

    return norm_posix(sys.executable)


def resolve_hermes_config(explicit_home: str | None = None) -> Path:
    if explicit_home:
        base = Path(explicit_home).expanduser()
        return base if base.name.endswith((".yaml", ".yml")) else base / "config.yaml"
    env_home = os.environ.get("HERMES_HOME")
    if env_home:
        return Path(env_home).expanduser() / "config.yaml"
    local_app = os.environ.get("LOCALAPPDATA")
    win_cfg = Path(local_app) / "hermes" / "config.yaml" if local_app else None
    dot_cfg = Path.home() / ".hermes" / "config.yaml"
    if win_cfg and win_cfg.exists():
        return win_cfg
    if dot_cfg.exists():
        return dot_cfg
    if platform.system() == "Windows" and win_cfg:
        return win_cfg
    return dot_cfg


def resolve_antigravity_config() -> Path:
    home = Path.home()
    candidates = [
        home / ".gemini" / "config" / "mcp_config.json",
        home / ".gemini" / "antigravity" / "mcp_config.json",
        home / ".gemini" / "antigravity-ide" / "mcp_config.json",
    ]
    for cand in candidates:
        if cand.is_file() and cand.stat().st_size > 0:
            return cand
    for cand in candidates:
        if cand.is_file():
            return cand
    return candidates[0]


def client_config_path(client: str, hermes_home: str | None = None) -> Path:
    home = Path.home()
    appdata = Path(os.environ.get("APPDATA", str(home / "AppData" / "Roaming")))
    if client == "hermes":
        return resolve_hermes_config(hermes_home)
    if client == "codex":
        return home / ".codex" / "config.toml"
    if client == "claude-code":
        return home / ".claude.json"
    if client == "antigravity":
        return resolve_antigravity_config()
    if client == "cursor":
        return home / ".cursor" / "mcp.json"
    if client == "claude-desktop":
        return appdata / "Claude" / "claude_desktop_config.json"
    raise ValueError(f"Unsupported client: {client}")


class _SafeAuthRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Strip Authorization header when a redirect crosses hosts (e.g. GitHub -> S3)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new_req = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new_req is None:
            return None
        old_host = (urllib.parse.urlparse(req.full_url).hostname or "").lower()
        new_host = (urllib.parse.urlparse(newurl).hostname or "").lower()
        if old_host != new_host:
            new_req.headers.pop("Authorization", None)
            new_req.unredirected_hdrs.pop("Authorization", None)
            new_req.headers.pop("authorization", None)
            new_req.unredirected_hdrs.pop("authorization", None)
        return new_req


def http_get_bytes(
    url: str,
    github_token: str | None = None,
    accept: str | None = None,
    insecure_tls: bool = False,
) -> bytes:
    headers = {
        "User-Agent": "Pinlist-Setup/0.5.3",
        "Accept": accept or ("application/vnd.github+json" if "api.github.com" in url else "*/*"),
    }
    if github_token:
        headers["Authorization"] = f"Bearer {github_token}"
    req = urllib.request.Request(url, headers=headers)
    ctx = ssl._create_unverified_context() if insecure_tls else ssl.create_default_context()
    opener = urllib.request.build_opener(
        _SafeAuthRedirectHandler(),
        urllib.request.HTTPSHandler(context=ctx),
    )
    with opener.open(req, timeout=60) as resp:
        return resp.read()


def fetch_release_metadata(
    tag: str | None,
    github_token: str | None,
    insecure_tls: bool = False,
) -> dict[str, Any]:
    url = f"{API_RELEASES_URL}/tags/{tag}" if tag else f"{API_RELEASES_URL}/latest"
    try:
        raw = http_get_bytes(url, github_token=github_token, insecure_tls=insecure_tls)
        return json.loads(raw.decode("utf-8"))
    except Exception as api_err:
        gh = shutil.which("gh")
        if not gh:
            raise RuntimeError(f"Failed to query GitHub Releases ({url}): {api_err}") from api_err
        endpoint = f"repos/{REPO}/releases/tags/{tag}" if tag else f"repos/{REPO}/releases/latest"
        proc = subprocess.run([gh, "api", endpoint], capture_output=True, text=True, timeout=30, check=False)
        if proc.returncode != 0:
            raise RuntimeError(f"GitHub API and gh fallback both failed: {proc.stderr.strip() or api_err}")
        return json.loads(proc.stdout)


def _expected_asset_sha256(
    release: dict[str, Any],
    asset: dict[str, Any],
    github_token: str | None,
    insecure_tls: bool,
) -> tuple[str | None, str | None]:
    digest = asset.get("digest")
    if isinstance(digest, str) and digest.lower().startswith("sha256:"):
        hex_val = digest.split(":", 1)[1].strip().lower()
        if re.fullmatch(r"[0-9a-f]{64}", hex_val):
            return hex_val, "asset-digest"

    assets = release.get("assets") or []
    sums_asset = next(
        (a for a in assets if str(a.get("name", "")).lower() in ("sha256sums.txt", "sha256sums")),
        None,
    )
    if not sums_asset:
        return None, None

    target_name = str(asset.get("name", ""))
    try:
        if github_token and sums_asset.get("url"):
            raw = http_get_bytes(
                sums_asset["url"],
                github_token=github_token,
                accept="application/octet-stream",
                insecure_tls=insecure_tls,
            )
        else:
            raw = http_get_bytes(
                sums_asset["browser_download_url"],
                github_token=None,
                insecure_tls=insecure_tls,
            )
        text = raw.decode("utf-8", errors="replace")
        for line in text.splitlines():
            parts = line.strip().split()
            if len(parts) >= 2 and re.fullmatch(r"[0-9a-fA-F]{64}", parts[0]):
                fname = parts[-1].lstrip("*")
                if fname == target_name:
                    return parts[0].lower(), "sha256sums"
    except Exception:
        pass
    return None, None


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest().lower()


def download_release_asset(
    release: dict[str, Any],
    asset_name: str,
    dest: Path,
    github_token: str | None,
    insecure_tls: bool = False,
) -> tuple[Path, dict[str, Any]]:
    assets = release.get("assets") or []
    match = next((a for a in assets if a.get("name") == asset_name), None)
    if not match:
        raise RuntimeError(f"Asset '{asset_name}' not found in release {release.get('tag_name')}")

    dest.parent.mkdir(parents=True, exist_ok=True)
    downloaded: Path
    try:
        if github_token and match.get("url"):
            data = http_get_bytes(
                match["url"],
                github_token=github_token,
                accept="application/octet-stream",
                insecure_tls=insecure_tls,
            )
        else:
            data = http_get_bytes(
                match["browser_download_url"],
                github_token=None,
                insecure_tls=insecure_tls,
            )
        dest.write_bytes(data)
        downloaded = dest
    except Exception as dl_err:
        gh = shutil.which("gh")
        if not gh:
            raise RuntimeError(f"Failed to download {asset_name}: {dl_err}") from dl_err
        tag = release.get("tag_name")
        proc = subprocess.run(
            [gh, "release", "download", str(tag), "--repo", REPO, "--pattern", asset_name, "--dir", str(dest.parent), "--clobber"],
            capture_output=True,
            text=True,
            timeout=180,
            check=False,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"gh release download failed: {proc.stderr.strip() or dl_err}")
        downloaded = dest.parent / asset_name

    actual_sha = sha256_file(downloaded)
    expected_sha, source = _expected_asset_sha256(release, match, github_token, insecure_tls)
    if expected_sha is not None:
        if actual_sha != expected_sha:
            downloaded.unlink(missing_ok=True)
            raise RuntimeError(
                f"SHA-256 verification failed for {asset_name}: expected {expected_sha}, got {actual_sha}"
            )
    elif insecure_tls and downloaded.suffix.lower() == ".exe":
        downloaded.unlink(missing_ok=True)
        raise RuntimeError(
            f"Refusing to execute {asset_name} downloaded with --insecure-tls because no SHA-256 digest was available."
        )

    return downloaded, {
        "verified": expected_sha is not None,
        "source": source,
        "sha256": actual_sha,
    }


def ensure_mcp_script(
    target_override: str | None,
    apply: bool,
    github_token: str | None,
    release_tag: str | None = None,
    insecure_tls: bool = False,
) -> tuple[Path, str]:
    if target_override:
        p = Path(target_override).expanduser().resolve()
        if not p.is_file():
            raise RuntimeError(f"Explicit --mcp-script does not exist: {p}")
        return p, "explicit"

    target = stable_mcp_path()
    source = repo_mcp_path()
    if source is not None:
        src_lf = normalize_lf_bytes(source.read_bytes())
        same = target.is_file() and normalize_lf_bytes(target.read_bytes()) == src_lf
        action = "up-to-date" if same else "copy-from-repo"
        if apply and action != "up-to-date":
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = target.with_name(f"{target.name}.{os.getpid()}.tmp")
            tmp.write_bytes(src_lf)
            os.replace(tmp, target)
        return target, action

    if target.is_file():
        return target, "existing"

    if not apply:
        return target, "download-from-github"

    data = normalize_lf_bytes(
        http_get_bytes(raw_mcp_url(release_tag), github_token=github_token, insecure_tls=insecure_tls)
    )
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f"{target.name}.{os.getpid()}.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, target)
    return target, "downloaded-from-github"


def backup_file(path: Path) -> Path | None:
    if not path.is_file():
        return None
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    bak = path.with_name(f"{path.name}.pinlist-{stamp}.bak")
    shutil.copy2(path, bak)
    return bak


def yaml_quote_if_needed(value: str) -> str:
    if any(ch in value for ch in (" ", ":", "#", "'", '"', "[", "]", "{", "}", "\\")):
        return json.dumps(value, ensure_ascii=False)
    return value


def _strip_yaml_comment(val: str) -> str:
    in_sq = False
    in_dq = False
    for idx, ch in enumerate(val):
        if ch == "'" and not in_dq:
            in_sq = not in_sq
        elif ch == '"' and not in_sq:
            in_dq = not in_dq
        elif ch == "#" and not in_sq and not in_dq:
            if idx == 0 or val[idx - 1].isspace():
                return val[:idx].strip()
    return val.strip()


def _find_hermes_mcp_section(lines: list[str]) -> tuple[list[int], int | None, int]:
    headers = [i for i, ln in enumerate(lines) if re.match(r"^mcp_servers:\s*", ln)]
    if not headers:
        return [], None, len(lines)
    mcp_idx = headers[0]
    end_idx = len(lines)
    for idx in range(mcp_idx + 1, len(lines)):
        line = lines[idx]
        if line.strip() and not line.lstrip().startswith("#") and not line[0].isspace():
            end_idx = idx
            break
    return headers, mcp_idx, end_idx


def update_hermes_yaml(path: Path, python_exe: str, mcp_script: str, apply: bool) -> dict[str, Any]:
    existed = path.is_file()
    original = path.read_text(encoding="utf-8-sig") if existed else ""
    lines = original.splitlines()

    pyyaml_mod = None
    try:
        import yaml as _yaml  # type: ignore
        pyyaml_mod = _yaml
    except ImportError:
        pyyaml_mod = None

    prev_servers: set[str] = set()
    if pyyaml_mod is not None and original.strip():
        try:
            orig_parsed = pyyaml_mod.safe_load(original)
        except Exception as exc:
            raise RuntimeError(f"Existing Hermes YAML ({path}) is invalid: {exc}") from exc
        if orig_parsed is not None and not isinstance(orig_parsed, dict):
            raise RuntimeError(f"Expected top-level YAML mapping in {path}")
        if isinstance(orig_parsed, dict):
            prev_mcp = orig_parsed.get("mcp_servers")
            if isinstance(prev_mcp, dict):
                prev_servers = set(str(k) for k in prev_mcp.keys())

    headers, mcp_idx, end_idx = _find_hermes_mcp_section(lines)
    if len(headers) > 1:
        raise RuntimeError(
            f"Multiple top-level 'mcp_servers:' keys found in {path}; resolve duplicates manually before running setup.py."
        )

    def make_entry(server_indent: int, prop_indent: int, include_enabled: bool = True) -> list[str]:
        sp = " " * server_indent
        pp = " " * prop_indent
        ap = " " * (prop_indent + 2)
        out = [
            f"{sp}pinlist:",
            f"{pp}command: {yaml_quote_if_needed(python_exe)}",
            f"{pp}args:",
            f"{ap}- -X",
            f"{ap}- utf8",
            f"{ap}- -B",
            f"{ap}- {yaml_quote_if_needed(mcp_script)}",
        ]
        if include_enabled:
            out.append(f"{pp}enabled: true")
        return out

    if mcp_idx is None:
        new_lines = list(lines)
        if new_lines and new_lines[-1].strip():
            new_lines.append("")
        new_lines.append("mcp_servers:")
        new_lines.extend(make_entry(2, 4, include_enabled=True))
        action = "create-section"
    else:
        header_rest = lines[mcp_idx].split(":", 1)[1]
        inline_val = _strip_yaml_comment(header_rest)
        working_lines = list(lines)
        if inline_val:
            if inline_val in ("{}", "null", "~"):
                working_lines[mcp_idx] = "mcp_servers:"
            else:
                raise RuntimeError(
                    f"Top-level mcp_servers in {path} uses inline flow mapping ({inline_val}); "
                    "expand it to block YAML before running setup.py so existing servers are preserved."
                )

        # Detect child indent of existing entries under mcp_servers.
        child_indent: int | None = None
        for idx in range(mcp_idx + 1, end_idx):
            ln = working_lines[idx]
            if not ln.strip() or ln.lstrip().startswith("#"):
                continue
            if ln[0] == "\t":
                raise RuntimeError(f"Tab indentation detected under mcp_servers in {path}; convert to spaces first.")
            child_indent = len(ln) - len(ln.lstrip(" "))
            break
        if child_indent is None or child_indent == 0:
            child_indent = 2

        # Detect grandchild (property) indent from any existing server under mcp_servers.
        prop_indent: int | None = None
        for idx in range(mcp_idx + 1, end_idx):
            ln = working_lines[idx]
            if not ln.strip() or ln.lstrip().startswith("#"):
                continue
            ind = len(ln) - len(ln.lstrip(" "))
            if ind > child_indent:
                prop_indent = ind
                break
        if prop_indent is None:
            prop_indent = child_indent + 2

        pin_start: int | None = None
        pin_indent = child_indent
        for idx in range(mcp_idx + 1, end_idx):
            m = re.match(r"^( +)pinlist:\s*(#.*)?$", working_lines[idx])
            if m and len(m.group(1)) == child_indent:
                pin_start = idx
                pin_indent = len(m.group(1))
                break

        if pin_start is not None:
            pin_end = end_idx
            for idx in range(pin_start + 1, end_idx):
                ln = working_lines[idx]
                if not ln.strip() or ln.lstrip().startswith("#"):
                    continue
                ind = len(ln) - len(ln.lstrip(" "))
                if ind <= pin_indent:
                    pin_end = idx
                    break

            # Trim trailing blank lines from pin_end so spacing between servers stays intact.
            block_end = pin_end
            while block_end > pin_start + 1 and not working_lines[block_end - 1].strip():
                block_end -= 1

            body = working_lines[pin_start + 1 : block_end]
            # Determine property indent inside pinlist itself.
            pin_prop_indent: int | None = None
            for ln in body:
                if not ln.strip() or ln.lstrip().startswith("#"):
                    continue
                pin_prop_indent = len(ln) - len(ln.lstrip(" "))
                break
            if pin_prop_indent is None:
                pin_prop_indent = prop_indent
            pp = " " * pin_prop_indent
            ap = " " * (pin_prop_indent + 2)

            # Walk child keys inside pinlist:, preserving extra keys (env, timeout, enabled, comments).
            new_body: list[str] = []
            seen_cmd = False
            seen_args = False
            seen_enabled = False
            i = 0
            while i < len(body):
                ln = body[i]
                stripped = ln.strip()
                if not stripped or stripped.startswith("#"):
                    new_body.append(ln)
                    i += 1
                    continue
                ind = len(ln) - len(ln.lstrip(" "))
                if ind == pin_prop_indent:
                    km = re.match(r"^ +([A-Za-z0-9_-]+)\s*:", ln)
                    key = km.group(1) if km else None
                    # Collect continuation lines belonging to this key (more indented than pin_prop_indent).
                    j = i + 1
                    while j < len(body):
                        nxt = body[j]
                        if not nxt.strip():
                            j += 1
                            continue
                        nxt_ind = len(nxt) - len(nxt.lstrip(" "))
                        if nxt_ind > pin_prop_indent:
                            j += 1
                        else:
                            break
                    if key == "command":
                        if not seen_cmd:
                            new_body.append(f"{pp}command: {yaml_quote_if_needed(python_exe)}")
                            seen_cmd = True
                    elif key == "args":
                        if not seen_args:
                            new_body.extend([
                                f"{pp}args:",
                                f"{ap}- -X",
                                f"{ap}- utf8",
                                f"{ap}- -B",
                                f"{ap}- {yaml_quote_if_needed(mcp_script)}",
                            ])
                            seen_args = True
                    else:
                        if key == "enabled":
                            seen_enabled = True
                        new_body.extend(body[i:j])
                    i = j
                else:
                    new_body.append(ln)
                    i += 1

            prefix_adds: list[str] = []
            if not seen_cmd:
                prefix_adds.append(f"{pp}command: {yaml_quote_if_needed(python_exe)}")
            if not seen_args:
                prefix_adds.extend([
                    f"{pp}args:",
                    f"{ap}- -X",
                    f"{ap}- utf8",
                    f"{ap}- -B",
                    f"{ap}- {yaml_quote_if_needed(mcp_script)}",
                ])
            final_body = prefix_adds + new_body
            if not seen_enabled:
                final_body.append(f"{pp}enabled: true")

            entry = [working_lines[pin_start]] + final_body
            new_lines = working_lines[:pin_start] + entry + working_lines[block_end:]
            action = "update-in-place"
        else:
            if "pinlist" in prev_servers:
                raise RuntimeError(
                    f"Existing 'pinlist' entry under mcp_servers in {path} uses inline/quoted syntax; "
                    "convert it to a plain block 'pinlist:' entry before running setup.py."
                )
            insert_at = end_idx
            while insert_at > mcp_idx + 1 and not working_lines[insert_at - 1].strip():
                insert_at -= 1
            entry = make_entry(child_indent, prop_indent, include_enabled=True)
            new_lines = working_lines[:insert_at] + entry + working_lines[insert_at:]
            action = "insert-entry"

    rendered = "\n".join(new_lines).rstrip() + "\n"
    rendered_headers, _, _ = _find_hermes_mcp_section(rendered.splitlines())
    if len(rendered_headers) != 1:
        raise RuntimeError("Generated Hermes YAML failed structural check: duplicate or missing mcp_servers:")

    warning: str | None = None
    if pyyaml_mod is not None:
        try:
            parsed = pyyaml_mod.safe_load(rendered)
        except Exception as exc:
            raise RuntimeError(f"Generated Hermes YAML failed PyYAML validation: {exc}") from exc
        if not isinstance(parsed, dict) or not isinstance(parsed.get("mcp_servers"), dict):
            raise RuntimeError("Generated Hermes YAML failed validation: mcp_servers mapping missing")
        new_keys = set(str(k) for k in parsed["mcp_servers"].keys())
        if "pinlist" not in new_keys:
            raise RuntimeError("Generated Hermes YAML failed validation: mcp_servers.pinlist missing")
        lost = prev_servers - new_keys
        if lost:
            raise RuntimeError(
                f"Refusing to write Hermes YAML because existing mcp_servers keys would be lost: {sorted(lost)}"
            )
    elif existed:
        warning = "PyYAML is not installed in this Python interpreter; full YAML parse validation was skipped."

    changed = rendered != (original.rstrip() + "\n" if original else "")
    bak: Path | None = None
    if apply and changed:
        path.parent.mkdir(parents=True, exist_ok=True)
        bak = backup_file(path)
        tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
        tmp.write_text(rendered, encoding="utf-8")
        os.replace(tmp, path)

    res: dict[str, Any] = {
        "client": "hermes",
        "path": norm_posix(path),
        "action": "noop" if not changed else action,
        "changed": changed,
        "backup": norm_posix(bak) if bak else None,
        "applied": bool(apply and changed),
    }
    if warning:
        res["warning"] = warning
    return res


def toml_str(val: str) -> str:
    return json.dumps(val, ensure_ascii=False)


def update_codex_toml(path: Path, python_exe: str, mcp_script: str, apply: bool) -> dict[str, Any]:
    existed = path.is_file()
    original = path.read_text(encoding="utf-8-sig") if existed else ""
    lines = original.splitlines()

    tomllib_mod = None
    try:
        import tomllib as _tomllib
        tomllib_mod = _tomllib
    except ImportError:
        tomllib_mod = None

    prev_servers: set[str] = set()
    if tomllib_mod is not None and original.strip():
        try:
            orig_parsed = tomllib_mod.loads(original)
        except Exception as exc:
            raise RuntimeError(f"Existing Codex TOML ({path}) is invalid: {exc}") from exc
        prev_mcp = orig_parsed.get("mcp_servers")
        if isinstance(prev_mcp, dict):
            prev_servers = set(str(k) for k in prev_mcp.keys())

    cmd_line = f"command = {toml_str(python_exe)}"
    args_line = f'args = ["-X", "utf8", "-B", {toml_str(mcp_script)}]'

    sec_start: int | None = None
    for idx, line in enumerate(lines):
        if re.match(r"^\s*\[mcp_servers\.pinlist\]\s*(#.*)?$", line):
            sec_start = idx
            break

    if sec_start is not None:
        sec_end = len(lines)
        for idx in range(sec_start + 1, len(lines)):
            if re.match(r"^\s*\[.+\]\s*(#.*)?$", lines[idx]):
                sec_end = idx
                break

        block_end = sec_end
        while block_end > sec_start + 1 and not lines[block_end - 1].strip():
            block_end -= 1

        body = lines[sec_start + 1 : block_end]
        new_body: list[str] = []
        seen_cmd = False
        seen_args = False
        i = 0
        while i < len(body):
            ln = body[i]
            if re.match(r"^\s*command\s*=", ln):
                if not seen_cmd:
                    new_body.append(cmd_line)
                    seen_cmd = True
                i += 1
                continue
            if re.match(r"^\s*args\s*=", ln):
                # Consume multi-line array if brackets don't close on the same line.
                j = i + 1
                rhs = ln.split("=", 1)[1]
                depth = rhs.count("[") - rhs.count("]")
                while depth > 0 and j < len(body):
                    depth += body[j].count("[") - body[j].count("]")
                    j += 1
                if not seen_args:
                    new_body.append(args_line)
                    seen_args = True
                i = j
                continue
            new_body.append(ln)
            i += 1

        prefix: list[str] = []
        if not seen_cmd:
            prefix.append(cmd_line)
        if not seen_args:
            prefix.append(args_line)

        entry = [lines[sec_start]] + prefix + new_body
        new_lines = lines[:sec_start] + entry + lines[block_end:]
        action = "update-in-place"
    else:
        # Guard against dotted-key style (mcp_servers.pinlist.command = ...) colliding with [mcp_servers.pinlist].
        if re.search(r"^\s*mcp_servers\.pinlist\b", original, re.MULTILINE):
            raise RuntimeError(
                f"Dotted TOML keys for mcp_servers.pinlist found in {path}; convert them to a [mcp_servers.pinlist] table first."
            )
        new_lines = list(lines)
        if new_lines and new_lines[-1].strip():
            new_lines.append("")
        new_lines.extend(["[mcp_servers.pinlist]", cmd_line, args_line])
        action = "append-section"

    rendered = "\n".join(new_lines).rstrip() + "\n"
    warning: str | None = None
    if tomllib_mod is not None:
        try:
            parsed = tomllib_mod.loads(rendered)
        except Exception as exc:
            raise RuntimeError(f"Generated Codex TOML failed validation: {exc}") from exc
        new_mcp = parsed.get("mcp_servers") or {}
        if "pinlist" not in new_mcp:
            raise RuntimeError("Generated Codex TOML failed validation: mcp_servers.pinlist missing")
        lost = prev_servers - set(str(k) for k in new_mcp.keys())
        if lost:
            raise RuntimeError(f"Refusing to write Codex TOML because existing servers would be lost: {sorted(lost)}")
    elif existed:
        warning = "Python 3.11+ tomllib not available; TOML parse validation was skipped."

    changed = rendered != (original.rstrip() + "\n" if original else "")
    bak: Path | None = None
    if apply and changed:
        path.parent.mkdir(parents=True, exist_ok=True)
        bak = backup_file(path)
        tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
        tmp.write_text(rendered, encoding="utf-8")
        os.replace(tmp, path)

    res: dict[str, Any] = {
        "client": "codex",
        "path": norm_posix(path),
        "action": "noop" if not changed else action,
        "changed": changed,
        "backup": norm_posix(bak) if bak else None,
        "applied": bool(apply and changed),
    }
    if warning:
        res["warning"] = warning
    return res


def update_json_mcp_client(client: str, path: Path, python_exe: str, mcp_script: str, apply: bool) -> dict[str, Any]:
    existed = path.is_file()
    data: dict[str, Any] = {}
    if existed:
        raw = path.read_text(encoding="utf-8-sig").strip()
        if raw:
            try:
                loaded = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise RuntimeError(f"Invalid JSON in {path}: {exc}") from exc
            if not isinstance(loaded, dict):
                raise RuntimeError(f"Expected JSON object in {path}")
            data = loaded

    servers = data.get("mcpServers")
    if servers is None:
        servers = {}
        data["mcpServers"] = servers
    elif not isinstance(servers, dict):
        raise RuntimeError(f"Expected 'mcpServers' in {path} to be a JSON object, got {type(servers).__name__}")

    desired = {
        "command": python_exe,
        "args": ["-X", "utf8", "-B", mcp_script],
    }
    existing_entry = servers.get("pinlist")
    if isinstance(existing_entry, dict):
        merged = dict(existing_entry)
        merged["command"] = python_exe
        merged["args"] = ["-X", "utf8", "-B", mcp_script]
        changed = merged != existing_entry
        servers["pinlist"] = merged
        action = "update-in-place" if changed else "noop"
    else:
        servers["pinlist"] = desired
        changed = True
        action = "insert-entry"

    bak: Path | None = None
    if apply and changed:
        path.parent.mkdir(parents=True, exist_ok=True)
        bak = backup_file(path)
        tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp, path)

    return {
        "client": client,
        "path": norm_posix(path),
        "action": action,
        "changed": changed,
        "backup": norm_posix(bak) if bak else None,
        "applied": bool(apply and changed),
    }


def inspect_client(client: str, hermes_home: str | None = None) -> dict[str, Any]:
    path = client_config_path(client, hermes_home=hermes_home)
    exists = path.is_file()
    configured = False
    if exists:
        try:
            text = path.read_text(encoding="utf-8-sig", errors="replace")
            if client == "hermes":
                try:
                    import yaml  # type: ignore
                    parsed = yaml.safe_load(text)
                    configured = isinstance(parsed, dict) and isinstance(parsed.get("mcp_servers"), dict) and "pinlist" in parsed["mcp_servers"]
                except ImportError:
                    lines = text.splitlines()
                    _, mcp_idx, end_idx = _find_hermes_mcp_section(lines)
                    if mcp_idx is not None:
                        configured = any(
                            re.match(r"^ +pinlist:\s*($|#)", lines[i])
                            for i in range(mcp_idx + 1, end_idx)
                        )
            elif client == "codex":
                configured = bool(re.search(r"^\s*\[mcp_servers\.pinlist\]", text, re.MULTILINE))
            else:
                parsed = json.loads(text) if text.strip() else {}
                configured = isinstance(parsed, dict) and "pinlist" in (parsed.get("mcpServers") or {})
        except Exception:
            configured = False
    return {
        "client": client,
        "config_path": norm_posix(path),
        "config_exists": exists,
        "pinlist_configured": configured,
    }


def launch_windows_detached(exe_path: Path) -> None:
    """Launch Pinlist.exe outside the caller's job object so closing a shell/agent never kills it."""
    # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB
    full_flags = 0x00000008 | 0x00000200 | 0x01000000
    fallback_flags = 0x00000008 | 0x00000200
    try:
        subprocess.Popen(
            [str(exe_path)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=full_flags,
            close_fds=True,
        )
        return
    except OSError:
        pass
    try:
        subprocess.Popen(
            ["explorer.exe", str(exe_path)],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=fallback_flags,
            close_fds=True,
        )
        return
    except OSError:
        pass
    subprocess.Popen(
        [str(exe_path)],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=fallback_flags,
        close_fds=True,
    )


def verify_mcp_server(python_exe: str, mcp_script: Path) -> dict[str, Any]:
    if not mcp_script.is_file():
        return {"ok": False, "error": f"MCP script missing: {mcp_script}"}

    utf8_probe = "Kolay Ekonometri Arayüzü — şğüıöç İŞĞÜÖÇ"
    with tempfile.TemporaryDirectory(prefix="pinlist_mcp_verify_") as tmpdir:
        state_file = Path(tmpdir) / "state.json"
        env = dict(os.environ)
        env["PINLIST_STATE_PATH"] = str(state_file)
        # Deliberately remove PYTHONUTF8/PYTHONIOENCODING to prove pinlist_mcp.py handles UTF-8 natively.
        env.pop("PYTHONUTF8", None)
        env.pop("PYTHONIOENCODING", None)
        requests = [
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "pinlist-setup-verify", "version": "1.0"},
                },
            },
            {"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}},
            {"jsonrpc": "2.0", "id": 2, "method": "ping", "params": {}},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/list", "params": {}},
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "pinlist_get_summary", "arguments": {}},
            },
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "pinlist_add_task",
                    "arguments": {"title": utf8_probe, "list_name": "AI", "source": "hermes"},
                },
            },
        ]
        payload = ("\n".join(json.dumps(r, ensure_ascii=False) for r in requests) + "\n").encode("utf-8")
        try:
            # Run WITHOUT -X utf8 and without PYTHONUTF8 so verification proves pinlist_mcp.py's
            # binary UTF-8 stdio path works even on legacy client configs.
            proc = subprocess.run(
                [python_exe, "-B", str(mcp_script)],
                input=payload,
                capture_output=True,
                env=env,
                timeout=20,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return {"ok": False, "error": "MCP server timed out during verification handshake (20s)"}

        if proc.returncode != 0:
            return {
                "ok": False,
                "error": f"Server exited with {proc.returncode}: {proc.stderr.decode('utf-8', errors='replace').strip()}",
            }

        responses: dict[int, dict[str, Any]] = {}
        for line in proc.stdout.decode("utf-8", errors="replace").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError as exc:
                return {"ok": False, "error": f"Invalid JSON-RPC response from MCP server: {exc}"}
            if "id" in obj:
                responses[obj["id"]] = obj

        init_res = (responses.get(1) or {}).get("result", {})
        server_info = init_res.get("serverInfo", {})
        ping_ok = 2 in responses and "result" in responses[2]
        tools = [t.get("name") for t in ((responses.get(3) or {}).get("result", {}).get("tools") or [])]
        missing_tools = [t for t in EXPECTED_MCP_TOOLS if t not in tools]
        call_res = (responses.get(4) or {}).get("result", {})
        summary_ok = bool(call_res.get("content")) and not call_res.get("isError")
        add_res = (responses.get(5) or {}).get("result", {})
        add_text = ((add_res.get("content") or [{}])[0] or {}).get("text", "")
        disk_ok = False
        if state_file.is_file():
            try:
                saved_data = json.loads(state_file.read_text(encoding="utf-8"))
                saved_titles = [t.get("title") for t in saved_data.get("tasks", [])]
                disk_ok = utf8_probe in saved_titles
            except Exception:
                disk_ok = False
        utf8_ok = (utf8_probe in add_text) and disk_ok

        ok = (
            server_info.get("name") == "pinlist-mcp"
            and ping_ok
            and not missing_tools
            and summary_ok
            and utf8_ok
        )
        return {
            "ok": ok,
            "server_name": server_info.get("name"),
            "server_version": server_info.get("version"),
            "tool_count": len(tools),
            "missing_tools": missing_tools,
            "ping_ok": ping_ok,
            "summary_call_ok": summary_ok,
            "utf8_roundtrip_ok": utf8_ok,
            "python": python_exe,
            "script": norm_posix(mcp_script),
        }


def install_windows_app(
    apply: bool,
    portable_dir: str | None,
    release_tag: str | None,
    force_install: bool,
    launch: bool,
    github_token: str | None,
    insecure_tls: bool = False,
) -> dict[str, Any]:
    if platform.system() != "Windows":
        return {
            "skipped": True,
            "reason": f"Pinlist desktop binary is Windows-only (detected {platform.system()}). MCP bridge can still be installed.",
        }

    existing_exe = find_installed_app()
    existing_ver_str = get_installed_app_version(existing_exe) if existing_exe else None

    release = fetch_release_metadata(release_tag, github_token=github_token, insecure_tls=insecure_tls)
    tag = str(release.get("tag_name") or "latest")
    target_ver = parse_semver(tag)
    installed_ver = parse_semver(existing_ver_str)

    if existing_exe and not force_install and not portable_dir:
        up_to_date = (
            installed_ver is not None
            and target_ver is not None
            and installed_ver >= target_ver
        )
        if up_to_date:
            if apply and launch:
                launch_windows_detached(existing_exe)
            return {
                "action": "already-installed",
                "installed_version": existing_ver_str,
                "target_tag": tag,
                "exe_path": norm_posix(existing_exe),
                "launched": bool(apply and launch),
            }

    assets = release.get("assets") or []

    if portable_dir:
        asset = next((a for a in assets if str(a.get("name", "")).lower().endswith("-portable.zip")), None)
        if not asset:
            raise RuntimeError(f"No portable zip asset found in release {tag}")
        dest_dir = Path(portable_dir).expanduser().resolve()
        if not apply:
            return {
                "action": "would-install-portable",
                "tag": tag,
                "asset": asset["name"],
                "dest_dir": norm_posix(dest_dir),
            }
        with tempfile.TemporaryDirectory(prefix="pinlist_dl_") as tmp:
            zip_path, sha_info = download_release_asset(
                release, asset["name"], Path(tmp) / asset["name"], github_token, insecure_tls=insecure_tls
            )
            dest_dir.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(zip_path, "r") as zf:
                zf.extractall(dest_dir)
        exe_path = next(dest_dir.rglob("Pinlist.exe"), dest_dir / "Pinlist.exe")
        if launch and exe_path.is_file():
            launch_windows_detached(exe_path)
        return {
            "action": "installed-portable",
            "tag": tag,
            "asset": asset["name"],
            "sha256": sha_info,
            "exe_path": norm_posix(exe_path),
            "launched": bool(launch and exe_path.is_file()),
        }

    installer = next((a for a in assets if str(a.get("name", "")).lower().endswith("-setup.exe")), None)
    if not installer:
        raise RuntimeError(f"No NSIS setup installer asset found in release {tag}")
    if not apply:
        return {
            "action": "would-upgrade-nsis" if existing_exe else "would-install-nsis",
            "installed_version": existing_ver_str,
            "tag": tag,
            "asset": installer["name"],
            "command": f"{installer['name']} /S",
        }

    was_running = is_pinlist_running()
    with tempfile.TemporaryDirectory(prefix="pinlist_setup_") as tmp:
        setup_exe, sha_info = download_release_asset(
            release, installer["name"], Path(tmp) / installer["name"], github_token, insecure_tls=insecure_tls
        )
        proc = subprocess.run([str(setup_exe), "/S"], capture_output=True, text=True, timeout=180, check=False)
        if proc.returncode != 0:
            raise RuntimeError(f"NSIS installer failed with exit code {proc.returncode}: {proc.stderr.strip()}")

    installed_exe = find_installed_app()
    should_launch = bool((launch or was_running) and installed_exe and installed_exe.is_file())
    if should_launch and installed_exe:
        launch_windows_detached(installed_exe)
    return {
        "action": "upgraded-nsis" if existing_exe else "installed-nsis",
        "previous_version": existing_ver_str,
        "tag": tag,
        "asset": installer["name"],
        "sha256": sha_info,
        "exe_path": norm_posix(installed_exe) if installed_exe else None,
        "launched": should_launch,
    }


def parse_clients(raw_clients: list[str], hermes_home: str | None) -> list[str]:
    resolved: list[str] = []
    for raw in raw_clients:
        for token in re.split(r"[\s,]+", raw):
            tok = token.strip().lower()
            if not tok:
                continue
            if tok == "all":
                for c in ALL_CLIENTS:
                    if c not in resolved:
                        resolved.append(c)
            elif tok == "auto":
                for c in ALL_CLIENTS:
                    if inspect_client(c, hermes_home=hermes_home)["config_exists"]:
                        if c not in resolved:
                            resolved.append(c)
            elif tok in CLIENT_ALIASES:
                canon = CLIENT_ALIASES[tok]
                if canon not in resolved:
                    resolved.append(canon)
            else:
                valid = ", ".join((*ALL_CLIENTS, "auto", "all"))
                raise ValueError(f"Unknown --client '{token}'. Supported: {valid}")
    return resolved


def render_mcp_snippet(client: str, python_exe: str, mcp_script: str) -> str:
    if client == "hermes":
        return (
            "mcp_servers:\n"
            "  pinlist:\n"
            f"    command: {yaml_quote_if_needed(python_exe)}\n"
            "    args:\n"
            "      - -X\n"
            "      - utf8\n"
            "      - -B\n"
            f"      - {yaml_quote_if_needed(mcp_script)}\n"
            "    enabled: true"
        )
    if client == "codex":
        return (
            "[mcp_servers.pinlist]\n"
            f"command = {toml_str(python_exe)}\n"
            f'args = ["-X", "utf8", "-B", {toml_str(mcp_script)}]'
        )
    return json.dumps(
        {
            "mcpServers": {
                "pinlist": {
                    "command": python_exe,
                    "args": ["-X", "utf8", "-B", mcp_script],
                }
            }
        },
        indent=2,
    )


def _update_one_client(
    client: str,
    hermes_home: str | None,
    python_exe: str,
    mcp_script: str,
    apply: bool,
) -> dict[str, Any]:
    cfg_path = client_config_path(client, hermes_home=hermes_home)
    if client == "hermes":
        return update_hermes_yaml(cfg_path, python_exe, mcp_script, apply=apply)
    if client == "codex":
        return update_codex_toml(cfg_path, python_exe, mcp_script, apply=apply)
    return update_json_mcp_client(client, cfg_path, python_exe, mcp_script, apply=apply)


def _run(args: argparse.Namespace, parser: argparse.ArgumentParser) -> int:
    python_exe = resolve_stable_python(args.python)

    if args.status:
        app_exe = find_installed_app()
        mcp_path = Path(args.mcp_script).expanduser().resolve() if args.mcp_script else stable_mcp_path()
        status_obj = {
            "platform": platform.system(),
            "app_installed": app_exe is not None,
            "app_exe": norm_posix(app_exe) if app_exe else None,
            "app_version": get_installed_app_version(app_exe) if app_exe else None,
            "state_path": norm_posix(state_dir() / "state.json"),
            "state_exists": (state_dir() / "state.json").is_file(),
            "mcp_script": norm_posix(mcp_path),
            "mcp_script_exists": mcp_path.is_file(),
            "resolved_python": python_exe,
            "clients": [inspect_client(c, hermes_home=args.hermes_home) for c in ALL_CLIENTS],
        }
        if args.json:
            print(json.dumps(status_obj, indent=2, ensure_ascii=False))
        else:
            ver_suffix = f" v{status_obj['app_version']}" if status_obj["app_version"] else ""
            app_status = f"installed{ver_suffix} ({status_obj['app_exe']})" if status_obj["app_exe"] else "not installed"
            print(f"Pinlist app:   {app_status}")
            print(f"State file:    {status_obj['state_path']} ({'exists' if status_obj['state_exists'] else 'not created yet'})")
            print(f"MCP script:    {status_obj['mcp_script']} ({'exists' if status_obj['mcp_script_exists'] else 'missing'})")
            print(f"Python:        {python_exe}")
            print("Clients:")
            for c in status_obj["clients"]:
                state_label = "CONNECTED" if c["pinlist_configured"] else ("config found" if c["config_exists"] else "not detected")
                print(f"  - {c['client']:15s} {state_label:13s} ({c['config_path']})")
        return 0

    if args.print_mcp_config:
        fmt = args.print_mcp_config.strip().lower()
        if fmt not in PRINT_CONFIG_FORMATS:
            valid = ", ".join(sorted((*ALL_CLIENTS, "json")))
            raise ValueError(f"Unknown --print-mcp-config format '{args.print_mcp_config}'. Supported: {valid}")
        if fmt in CLIENT_ALIASES:
            fmt = CLIENT_ALIASES[fmt]
        mcp_target = Path(args.mcp_script).expanduser().resolve() if args.mcp_script else stable_mcp_path()
        print(render_mcp_snippet(fmt, python_exe, norm_posix(mcp_target)))
        return 0

    apply = bool(args.apply and not args.dry_run)
    has_work = bool(args.install_app or args.portable_dir or args.client or args.verify)
    if not has_work:
        parser.print_help()
        return 0

    result: dict[str, Any] = {
        "ok": True,
        "mode": "apply" if apply else "dry-run",
        "resolved_python": python_exe,
        "app": None,
        "mcp_script": None,
        "clients": [],
        "verification": None,
    }

    clients = parse_clients(args.client, hermes_home=args.hermes_home)

    if args.install_app or args.portable_dir:
        result["app"] = install_windows_app(
            apply=apply,
            portable_dir=args.portable_dir,
            release_tag=args.release_tag,
            force_install=args.force_install,
            launch=args.launch,
            github_token=args.github_token,
            insecure_tls=args.insecure_tls,
        )

    mcp_path, mcp_action = ensure_mcp_script(
        args.mcp_script,
        apply=apply,
        github_token=args.github_token,
        release_tag=args.release_tag,
        insecure_tls=args.insecure_tls,
    )
    result["mcp_script"] = {
        "path": norm_posix(mcp_path),
        "action": mcp_action,
        "exists": mcp_path.is_file(),
    }

    # Dry-pass all client configs first so a syntax error in one client aborts cleanly before any file is modified.
    mcp_norm = norm_posix(mcp_path)
    dry_results = [
        _update_one_client(c, args.hermes_home, python_exe, mcp_norm, apply=False)
        for c in clients
    ]
    if apply:
        result["clients"] = [
            _update_one_client(c, args.hermes_home, python_exe, mcp_norm, apply=True)
            for c in clients
        ]
    else:
        result["clients"] = dry_results

    if args.verify:
        verify_target = mcp_path if mcp_path.is_file() else (repo_mcp_path() or mcp_path)
        result["verification"] = verify_mcp_server(python_exe, verify_target)
        if not result["verification"].get("ok"):
            result["ok"] = False

    if args.json:
        print(json.dumps(result, indent=2, ensure_ascii=False))
    else:
        print(f"Mode:       {result['mode']}")
        print(f"Python:     {python_exe}")
        if result["app"]:
            print(f"App:        {json.dumps(result['app'], ensure_ascii=False)}")
        print(f"MCP script: {result['mcp_script']['path']} ({result['mcp_script']['action']})")
        if result["clients"]:
            print("Clients:")
            for c in result["clients"]:
                bak_note = f" [backup: {c['backup']}]" if c.get("backup") else ""
                warn_note = f" [WARN: {c['warning']}]" if c.get("warning") else ""
                print(f"  - {c['client']:15s} {c['action']:16s} -> {c['path']}{bak_note}{warn_note}")
        if result["verification"]:
            v = result["verification"]
            if v["ok"]:
                print(f"Verified:   OK ({v['server_name']} {v['server_version']}, {v['tool_count']} tools)")
            else:
                print(f"Verified:   FAILED ({v})")
        if not apply and (args.install_app or args.portable_dir or args.client):
            print("\nDry-run only. Re-run with --apply to make these changes.")

    return 0 if result["ok"] else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Install Pinlist on Windows and connect its stdio MCP server to AI coding agents.",
    )
    parser.add_argument("--status", action="store_true", help="Inspect current Pinlist & AI client setup without making changes.")
    parser.add_argument("--install-app", action="store_true", help="Download and install/upgrade the latest Pinlist Windows release.")
    parser.add_argument("--force-install", action="store_true", help="Re-download and install even if Pinlist.exe is already up to date.")
    parser.add_argument("--portable-dir", help="Extract portable Pinlist zip into this directory instead of running the NSIS installer.")
    parser.add_argument("--release-tag", help="Specific GitHub release tag (e.g. v0.5.2). Defaults to latest.")
    parser.add_argument("--launch", action="store_true", help="Launch Pinlist.exe after installation.")
    parser.add_argument(
        "--client",
        action="append",
        default=[],
        help="AI client(s) to connect: hermes, codex, claude-code, antigravity, cursor, claude-desktop, auto, all. Repeatable or comma-separated.",
    )
    parser.add_argument("--hermes-home", help="Explicit Hermes profile directory (containing config.yaml).")
    parser.add_argument("--python", help="Explicit Python 3.9+ executable to embed in MCP client configs.")
    parser.add_argument("--mcp-script", help="Use an explicit pinlist_mcp.py path instead of deploying to %%APPDATA%%/dev.pinlist.desktop/mcp/pinlist_mcp.py.")
    parser.add_argument("--dry-run", action="store_true", help="Preview planned changes without writing files or running installers.")
    parser.add_argument("--apply", action="store_true", help="Apply changes (install app, deploy MCP script, update client configs).")
    parser.add_argument("--verify", action="store_true", help="Verify live stdio JSON-RPC handshake and tools/call against an isolated temporary state.")
    parser.add_argument("--print-mcp-config", nargs="?", const="json", metavar="CLIENT", help="Print ready-to-paste MCP config (json, hermes, codex, claude-code, antigravity, cursor, claude-desktop).")
    parser.add_argument("--github-token", default=os.environ.get("GITHUB_TOKEN"), help="Optional GitHub token for private repos or higher API rate limits.")
    parser.add_argument("--insecure-tls", action="store_true", help="Allow unverified TLS certificates (for broken AV/corporate proxies; use only on trusted networks).")
    parser.add_argument("--json", action="store_true", help="Output machine-readable JSON.")
    args = parser.parse_args(argv)

    try:
        return _run(args, parser)
    except Exception as exc:
        if args.json:
            print(json.dumps({"ok": False, "error": str(exc)}, indent=2, ensure_ascii=False))
        else:
            print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

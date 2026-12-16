use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;
#[cfg(windows)]
const DETACHED_PROCESS: u32 = 0x00000008;
#[cfg(windows)]
const CREATE_NEW_PROCESS_GROUP: u32 = 0x00000200;
#[cfg(windows)]
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x01000000;

pub const GITHUB_REPO: &str = "canyrtcn/Pinlist";
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseAssetInfo {
    pub id: u64,
    pub name: String,
    pub size: u64,
    pub download_url: String,
    pub api_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitHubReleaseInfo {
    pub tag_name: String,
    pub version: String,
    pub name: String,
    pub body: String,
    pub published_at: String,
    pub html_url: String,
    pub prerelease: bool,
    pub is_current: bool,
    pub is_newer: bool,
    pub installer_asset: Option<ReleaseAssetInfo>,
    pub portable_asset: Option<ReleaseAssetInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseCheckResult {
    pub ok: bool,
    pub current_version: String,
    pub repo: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub auth_mode: String,
    pub releases: Vec<GitHubReleaseInfo>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstallResult {
    pub ok: bool,
    pub tag_name: String,
    pub installer_path: String,
    pub relaunch_scheduled: bool,
    pub message: String,
}

pub fn normalize_version(raw: &str) -> String {
    raw.trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string()
}

pub fn parse_semver_tuple(raw: &str) -> Option<(u64, u64, u64)> {
    let clean = normalize_version(raw);
    let core = clean.split('-').next().unwrap_or(&clean);
    let core = core.split('+').next().unwrap_or(core);
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_version_newer(candidate: &str, current: &str) -> bool {
    match (parse_semver_tuple(candidate), parse_semver_tuple(current)) {
        (Some(c), Some(cur)) => c > cur,
        _ => false,
    }
}

pub fn is_version_equal(candidate: &str, current: &str) -> bool {
    match (parse_semver_tuple(candidate), parse_semver_tuple(current)) {
        (Some(c), Some(cur)) => c == cur,
        _ => normalize_version(candidate).eq_ignore_ascii_case(&normalize_version(current)),
    }
}

fn run_hidden(program: &str, args: &[&str]) -> Result<(i32, String, String), String> {
    let mut cmd = Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = match cmd.output() {
        Ok(o) => o,
        Err(first_err) if program == "gh" => {
            let fallback = PathBuf::from(r"C:\Program Files\GitHub CLI\gh.exe");
            if fallback.exists() {
                let mut fb = Command::new(&fallback);
                fb.args(args);
                #[cfg(windows)]
                fb.creation_flags(CREATE_NO_WINDOW);
                fb.output()
                    .map_err(|e| format!("Failed to invoke gh: {e}"))?
            } else {
                return Err(format!("Failed to invoke {program}: {first_err}"));
            }
        }
        Err(e) => return Err(format!("Failed to invoke {program}: {e}")),
    };
    let code = out.status.code().unwrap_or(-1);
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    Ok((code, stdout, stderr))
}

fn curl_get_with_status(url: &str, token: Option<&str>) -> Result<(u16, String), String> {
    let mut args: Vec<String> = vec![
        "-sS".into(),
        "-k".into(),
        "-L".into(),
        "--connect-timeout".into(),
        "12".into(),
        "--max-time".into(),
        "25".into(),
        "-H".into(),
        "Accept: application/vnd.github+json".into(),
        "-H".into(),
        "User-Agent: Pinlist-Desktop-Updater".into(),
        "-w".into(),
        "\n%{http_code}".into(),
    ];
    if let Some(tok) = token.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("-H".into());
        args.push(format!("Authorization: Bearer {tok}"));
    }
    args.push(url.into());
    let arg_refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let (code, stdout, stderr) = run_hidden("curl.exe", &arg_refs)?;
    if code != 0 {
        return Err(format!("Network request failed ({code}): {}", stderr.trim()));
    }
    let trimmed = stdout.trim_end_matches(|c| c == '\r' || c == '\n');
    let Some(pos) = trimmed.rfind('\n') else {
        return Err("Unexpected HTTP response format from GitHub API".to_string());
    };
    let body = trimmed[..pos].to_string();
    let status_str = trimmed[pos + 1..].trim();
    let status = status_str.parse::<u16>().unwrap_or(0);
    Ok((status, body))
}

pub fn parse_releases_json(raw: &str, current_version: &str) -> Result<Vec<GitHubReleaseInfo>, String> {
    let parsed: Value = serde_json::from_str(raw)
        .map_err(|e| format!("Failed to parse GitHub releases JSON: {e}"))?;
    let Some(arr) = parsed.as_array() else {
        let msg = parsed
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Unexpected non-array response from GitHub API");
        return Err(format!("GitHub API error: {msg}"));
    };

    let mut releases = Vec::new();
    for item in arr {
        if item.get("draft").and_then(|v| v.as_bool()).unwrap_or(false) {
            continue;
        }
        let tag_name = item
            .get("tag_name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if tag_name.is_empty() {
            continue;
        }
        let version = normalize_version(&tag_name);
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&tag_name)
            .to_string();
        let body = item
            .get("body")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let published_at = item
            .get("published_at")
            .or_else(|| item.get("created_at"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let html_url = item
            .get("html_url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let prerelease = item
            .get("prerelease")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        let mut installer_asset: Option<ReleaseAssetInfo> = None;
        let mut portable_asset: Option<ReleaseAssetInfo> = None;

        if let Some(assets) = item.get("assets").and_then(|v| v.as_array()) {
            for a in assets {
                let aname = a
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let dl_url = a
                    .get("browser_download_url")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let api_url = a
                    .get("url")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let size = a.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                let id = a.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
                if aname.is_empty() || dl_url.is_empty() {
                    continue;
                }
                let low = aname.to_ascii_lowercase();
                let info = ReleaseAssetInfo {
                    id,
                    name: aname,
                    size,
                    download_url: dl_url,
                    api_url,
                };
                if low.ends_with("-setup.exe") || low.ends_with("_setup.exe") {
                    installer_asset = Some(info);
                } else if low.ends_with(".exe") && installer_asset.is_none() {
                    installer_asset = Some(info);
                } else if low.ends_with(".zip") && low.contains("portable") {
                    portable_asset = Some(info);
                }
            }
        }

        let is_current = is_version_equal(&version, current_version);
        let is_newer = is_version_newer(&version, current_version);

        releases.push(GitHubReleaseInfo {
            tag_name,
            version,
            name,
            body,
            published_at,
            html_url,
            prerelease,
            is_current,
            is_newer,
            installer_asset,
            portable_asset,
        });
    }

    Ok(releases)
}

pub fn check_github_releases(github_token: Option<String>) -> Result<ReleaseCheckResult, String> {
    let api_url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases?per_page=15");
    let explicit_token = github_token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let (raw_json, auth_mode) = if let Some(ref tok) = explicit_token {
        let (status, body) = curl_get_with_status(&api_url, Some(tok))?;
        if status != 200 {
            return Err(format!("GitHub API returned HTTP {status}. Verify token permissions or network access."));
        }
        (body, "token".to_string())
    } else {
        let (status, body) = curl_get_with_status(&api_url, None)?;
        if status == 200 {
            (body, "public".to_string())
        } else if status == 404 || status == 401 || status == 403 {
            // Fallback to authenticated GitHub CLI if installed on the user's machine (e.g. private repo)
            let endpoint = format!("repos/{GITHUB_REPO}/releases?per_page=15");
            match run_hidden("gh", &["api", &endpoint]) {
                Ok((0, stdout, _)) if !stdout.trim().is_empty() => (stdout, "gh-cli".to_string()),
                _ => {
                    return Err(format!(
                        "GitHub API returned HTTP {status}. If {GITHUB_REPO} is private, sign into GitHub CLI or enter a token in Updates settings."
                    ));
                }
            }
        } else {
            return Err(format!("GitHub API returned HTTP {status}."));
        }
    };

    let releases = parse_releases_json(&raw_json, CURRENT_VERSION)?;
    let latest = releases.iter().find(|r| !r.prerelease).or_else(|| releases.first());
    let latest_version = latest.map(|r| r.version.clone());
    let update_available = latest.map(|r| r.is_newer).unwrap_or(false);

    let message = if let Some(ref lv) = latest_version {
        if update_available {
            format!("v{lv} available (current v{CURRENT_VERSION})")
        } else {
            format!("Up to date (v{CURRENT_VERSION})")
        }
    } else {
        "No published releases found".to_string()
    };

    Ok(ReleaseCheckResult {
        ok: true,
        current_version: CURRENT_VERSION.to_string(),
        repo: GITHUB_REPO.to_string(),
        latest_version,
        update_available,
        auth_mode,
        releases,
        message,
    })
}

fn sanitize_segment(input: &str) -> Result<String, String> {
    let trimmed = input.trim();
    if trimmed.is_empty()
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains(':')
    {
        return Err(format!("Invalid release identifier or file name: {input}"));
    }
    Ok(trimmed.to_string())
}

fn verify_pe_installer(path: &Path) -> Result<(), String> {
    let meta = fs::metadata(path)
        .map_err(|e| format!("Downloaded installer not found: {e}"))?;
    if meta.len() < 200_000 {
        return Err(format!("Downloaded file is too small ({} bytes) — likely not a valid Windows installer.", meta.len()));
    }
    let bytes = fs::read(path)
        .map_err(|e| format!("Failed to read downloaded installer: {e}"))?;
    if bytes.len() < 2 || &bytes[0..2] != b"MZ" {
        return Err("Downloaded file is not a valid Windows executable (missing MZ header).".to_string());
    }
    Ok(())
}

fn download_installer_file(
    tag_name: &str,
    asset_name: &str,
    download_url: &str,
    api_url: &str,
    github_token: Option<&str>,
    dest_dir: &Path,
    dest_file: &Path,
) -> Result<(), String> {
    fs::create_dir_all(dest_dir)
        .map_err(|e| format!("Failed to create updater cache directory: {e}"))?;
    let dest_str = dest_file.to_string_lossy().to_string();
    let dir_str = dest_dir.to_string_lossy().to_string();

    let token = github_token.map(str::trim).filter(|s| !s.is_empty());

    // 1. Explicit token via GitHub API asset octet-stream endpoint (works for private & public repos)
    if let Some(tok) = token {
        let target = if !api_url.trim().is_empty() {
            api_url.trim()
        } else {
            download_url.trim()
        };
        let auth_hdr = format!("Authorization: Bearer {tok}");
        let (code, _, stderr) = run_hidden(
            "curl.exe",
            &[
                "-sS",
                "-k",
                "-L",
                "-f",
                "--max-time",
                "180",
                "-H",
                "Accept: application/octet-stream",
                "-H",
                "User-Agent: Pinlist-Desktop-Updater",
                "-H",
                &auth_hdr,
                "-o",
                &dest_str,
                target,
            ],
        )?;
        if code == 0 && verify_pe_installer(dest_file).is_ok() {
            return Ok(());
        }
        let _ = fs::remove_file(dest_file);
        return Err(format!("Token download failed: {}", stderr.trim()));
    }

    // 2. Standard public release download via curl
    if !download_url.trim().is_empty() {
        let (code, _, _) = run_hidden(
            "curl.exe",
            &[
                "-sS",
                "-k",
                "-L",
                "-f",
                "--max-time",
                "180",
                "-H",
                "User-Agent: Pinlist-Desktop-Updater",
                "-o",
                &dest_str,
                download_url.trim(),
            ],
        )?;
        if code == 0 && verify_pe_installer(dest_file).is_ok() {
            return Ok(());
        }
        let _ = fs::remove_file(dest_file);
    }

    // 3. Fallback to authenticated GitHub CLI (`gh release download`) for private repos
    let (code, _, stderr) = run_hidden(
        "gh",
        &[
            "release",
            "download",
            tag_name,
            "--repo",
            GITHUB_REPO,
            "--pattern",
            asset_name,
            "--dir",
            &dir_str,
            "--clobber",
        ],
    )?;
    if code == 0 {
        verify_pe_installer(dest_file)?;
        return Ok(());
    }

    let _ = fs::remove_file(dest_file);
    Err(format!(
        "Failed to download {asset_name} for {tag_name}: {}",
        stderr.trim()
    ))
}

pub fn download_and_schedule_install(
    tag_name: &str,
    asset_name: &str,
    download_url: &str,
    api_url: &str,
    github_token: Option<String>,
) -> Result<UpdateInstallResult, String> {
    let safe_tag = sanitize_segment(tag_name)?;
    let safe_asset = sanitize_segment(asset_name)?;
    if !safe_asset.to_ascii_lowercase().ends_with(".exe") {
        return Err("Only Windows .exe installers can be launched automatically.".to_string());
    }

    let base_dir = std::env::temp_dir().join("Pinlist-Updater").join(&safe_tag);
    let dest_file = base_dir.join(&safe_asset);

    download_installer_file(
        &safe_tag,
        &safe_asset,
        download_url,
        api_url,
        github_token.as_deref(),
        &base_dir,
        &dest_file,
    )?;

    // Determine installed executable path to relaunch after silent NSIS update
    let local_app_exe = std::env::var("LOCALAPPDATA")
        .map(|d| PathBuf::from(d).join("Pinlist").join("pinlist.exe"))
        .ok();
    let current_exe = std::env::current_exe().ok();
    let primary_exe = local_app_exe
        .clone()
        .or(current_exe.clone())
        .unwrap_or_else(|| PathBuf::from("pinlist.exe"));
    let fallback_exe = current_exe.unwrap_or_else(|| primary_exe.clone());

    let helper_cmd = base_dir.join("apply_pinlist_update.cmd");
    let script = format!(
        "@echo off\r\nping 127.0.0.1 -n 4 >NUL\r\nstart \"\" /wait \"{}\" /S\r\nif exist \"{}\" (explorer.exe \"{}\") else if exist \"{}\" (explorer.exe \"{}\")\r\n",
        dest_file.display(),
        primary_exe.display(),
        primary_exe.display(),
        fallback_exe.display(),
        fallback_exe.display()
    );
    fs::write(&helper_cmd, script.as_bytes())
        .map_err(|e| format!("Failed to write update helper script: {e}"))?;

    let spawn_helper = |flags: u32| -> std::io::Result<std::process::Child> {
        let mut cmd = Command::new("cmd.exe");
        cmd.args(["/C", &helper_cmd.to_string_lossy()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        cmd.creation_flags(flags);
        cmd.spawn()
    };

    #[cfg(windows)]
    {
        spawn_helper(
            CREATE_NO_WINDOW
                | DETACHED_PROCESS
                | CREATE_NEW_PROCESS_GROUP
                | CREATE_BREAKAWAY_FROM_JOB,
        )
        .or_else(|_| spawn_helper(CREATE_NO_WINDOW | DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP))
        .map_err(|e| format!("Failed to launch update installer: {e}"))?;
    }
    #[cfg(not(windows))]
    {
        spawn_helper(0).map_err(|e| format!("Failed to launch update installer: {e}"))?;
    }

    Ok(UpdateInstallResult {
        ok: true,
        tag_name: safe_tag.clone(),
        installer_path: dest_file.to_string_lossy().to_string(),
        relaunch_scheduled: true,
        message: format!("Installing {safe_tag} and restarting Pinlist..."),
    })
}

pub fn open_https_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("Only https:// URLs can be opened.".to_string());
    }
    let mut cmd = Command::new("cmd.exe");
    cmd.args(["/C", "start", "", trimmed])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.spawn()
        .map_err(|e| format!("Failed to open browser URL: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_works() {
        assert!(is_version_newer("v0.5.0", "0.4.0"));
        assert!(is_version_newer("1.0.0", "0.9.9"));
        assert!(!is_version_newer("v0.4.0", "0.4.0"));
        assert!(!is_version_newer("0.3.9", "0.4.0"));
        assert!(is_version_equal("v0.5.0", "0.5.0"));
    }

    #[test]
    fn parses_github_releases_and_assets() {
        let sample = r#"[
          {
            "tag_name": "v0.5.0",
            "name": "Pinlist v0.5.0 — Windows x64",
            "body": "- Added in-app GitHub Releases updater",
            "draft": false,
            "prerelease": false,
            "published_at": "2026-12-16T04:00:00Z",
            "html_url": "https://github.com/canyrtcn/Pinlist/releases/tag/v0.5.0",
            "assets": [
              {
                "id": 101,
                "name": "Pinlist_0.5.0_x64-setup.exe",
                "size": 2551152,
                "browser_download_url": "https://github.com/canyrtcn/Pinlist/releases/download/v0.5.0/Pinlist_0.5.0_x64-setup.exe",
                "url": "https://api.github.com/repos/canyrtcn/Pinlist/releases/assets/101"
              },
              {
                "id": 102,
                "name": "Pinlist-v0.5.0-windows-x64-portable.zip",
                "size": 3378950,
                "browser_download_url": "https://github.com/canyrtcn/Pinlist/releases/download/v0.5.0/Pinlist-v0.5.0-windows-x64-portable.zip",
                "url": "https://api.github.com/repos/canyrtcn/Pinlist/releases/assets/102"
              }
            ]
          },
          {
            "tag_name": "v0.4.0",
            "name": "Pinlist v0.4.0",
            "body": "Initial release",
            "draft": false,
            "prerelease": false,
            "published_at": "2026-12-15T10:00:00Z",
            "html_url": "https://github.com/canyrtcn/Pinlist/releases/tag/v0.4.0",
            "assets": []
          }
        ]"#;
        let list = parse_releases_json(sample, "0.4.0").unwrap();
        assert_eq!(list.len(), 2);
        assert!(list[0].is_newer);
        assert!(!list[0].is_current);
        assert_eq!(list[0].installer_asset.as_ref().unwrap().name, "Pinlist_0.5.0_x64-setup.exe");
        assert_eq!(list[0].portable_asset.as_ref().unwrap().name, "Pinlist-v0.5.0-windows-x64-portable.zip");
        assert!(list[1].is_current);
        assert!(!list[1].is_newer);
    }
}

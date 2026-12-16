mod icon_gen;
mod integrations;
mod models;
mod storage;
mod updater;
mod wallpaper;
mod win_native;

use std::fs::OpenOptions;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Position, RunEvent, Size, State, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

use crate::icon_gen::{build_icon_palette, preset_palette, render_theme_icon_rgba, IconPalette};
use crate::integrations::{
    detect_integration_info, ensure_embedded_mcp_script, export_obsidian_board, sync_calendar_state,
    sync_obsidian_state, IntegrationInfo, SyncResult,
};
use crate::models::{AdaptivePalette, AppSettings, AppStateData};
use crate::storage::{
    get_file_mtime_ms, load_state_from_path, save_state_to_path, state_file_path,
};
use crate::updater::{
    check_github_releases as fetch_releases_blocking,
    download_and_schedule_install as install_release_blocking,
    open_https_url, ReleaseCheckResult, UpdateInstallResult, CURRENT_VERSION,
};
use crate::wallpaper::extract_current_wallpaper_palette;
use crate::win_native::{
    acquire_single_instance_or_focus, apply_window_backdrop, watch_directory_events,
};

const MAIN_TRAY_ID: &str = "main-tray";
const MAX_LOG_BYTES: u64 = 128 * 1024;

struct RuntimeState {
    close_to_tray: AtomicBool,
    hide_taskbar_in_widget: AtomicBool,
    window_mode_expanded: AtomicBool,
    explicit_quit: AtomicBool,
    window_visible: Arc<AtomicBool>,
    pending_sync: Arc<AtomicBool>,
    last_known_mtime: Arc<AtomicU64>,
}

fn fallback_log_path() -> Option<PathBuf> {
    if let Ok(appdata) = std::env::var("APPDATA") {
        return Some(PathBuf::from(appdata).join("dev.pinlist.desktop").join("pinlist.log"));
    }
    None
}

fn append_lifecycle_log(path: &std::path::Path, msg: &str) {
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.len() > MAX_LOG_BYTES {
            let _ = std::fs::write(path, b"");
        }
    }
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "[{ts}] pid={} {msg}", std::process::id());
    }
}

fn log_app_event(app: &AppHandle, msg: &str) {
    let path = app
        .path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("pinlist.log"))
        .or_else(fallback_log_path);
    if let Some(p) = path {
        append_lifecycle_log(&p, msg);
    }
}

fn resolve_state_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;
    Ok(state_file_path(&dir))
}

fn is_light_theme(settings: &AppSettings) -> bool {
    match settings.theme.as_str() {
        "light" | "paper-note" | "ceramic-frost" => true,
        "adaptive" => settings
            .adaptive_palette
            .as_ref()
            .map(|p| p.mode.eq_ignore_ascii_case("light"))
            .unwrap_or_else(|| settings.adaptive_base.eq_ignore_ascii_case("light")),
        _ => false,
    }
}

fn ensure_window_on_screen(window: &WebviewWindow) {
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let Ok(monitors) = window.available_monitors() else {
        return;
    };
    if monitors.is_empty() {
        return;
    }
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.outer_size() else {
        return;
    };
    let cx = pos.x + (size.width as i32) / 2;
    let cy = pos.y + (size.height as i32) / 2;
    let on_any = monitors.iter().any(|m| {
        let mp = m.position();
        let ms = m.size();
        cx >= mp.x
            && cx <= mp.x + ms.width as i32
            && cy >= mp.y
            && cy <= mp.y + ms.height as i32
    });
    if !on_any {
        if let Some(primary) = window.primary_monitor().ok().flatten().or_else(|| monitors.into_iter().next()) {
            let mp = primary.position();
            let ms = primary.size();
            let target_x = mp.x + (ms.width as i32 - size.width as i32 - 32).max(24);
            let target_y = mp.y + 40;
            let _ = window.set_position(Position::Physical(PhysicalPosition {
                x: target_x,
                y: target_y,
            }));
        }
    }
}

fn apply_window_mode_and_taskbar(app: &AppHandle, mode: &str, hide_taskbar_in_widget: bool) {
    let is_expanded = mode == "expanded";
    app.state::<RuntimeState>()
        .window_mode_expanded
        .store(is_expanded, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("main") {
        let (w, h) = if is_expanded {
            (860.0, 700.0)
        } else {
            (420.0, 680.0)
        };
        let _ = window.set_size(Size::Logical(LogicalSize {
            width: w,
            height: h,
        }));
        let _ = window.set_skip_taskbar(!is_expanded && hide_taskbar_in_widget);
        ensure_window_on_screen(&window);
    }
}

fn apply_icon_palette(app: &AppHandle, pal: IconPalette) {
    if let Some(window) = app.get_webview_window("main") {
        let rgba64 = render_theme_icon_rgba(64, pal);
        let _ = window.set_icon(Image::new_owned(rgba64, 64, 64));
    }
    if let Some(tray) = app.tray_by_id(MAIN_TRAY_ID) {
        let rgba32 = render_theme_icon_rgba(32, pal);
        let _ = tray.set_icon(Some(Image::new_owned(rgba32, 32, 32)));
    }
}

fn apply_settings_visuals(app: &AppHandle, settings: &AppSettings) {
    let is_light = is_light_theme(settings);
    let use_glass = settings.theme == "liquid-glass" || settings.glass_enabled;
    let backdrop = if use_glass {
        settings.glass_backdrop.as_str()
    } else {
        "none"
    };
    let corner = if settings.theme == "swiss-mono" {
        "sharp"
    } else {
        settings.corner_style.as_str()
    };
    if let Some(window) = app.get_webview_window("main") {
        apply_window_backdrop(&window, backdrop, !is_light, corner);
    }
    let pal = if settings.theme == "adaptive" {
        if let Some(ref ap) = settings.adaptive_palette {
            build_icon_palette(&ap.canvas, &ap.surface, &ap.accent, &ap.accent_strong, is_light)
        } else {
            preset_palette("ember", &settings.accent_override)
        }
    } else {
        preset_palette(&settings.theme, &settings.accent_override)
    };
    apply_icon_palette(app, pal);
}

fn ensure_adaptive_palette_if_needed(path: &std::path::Path, data: &mut AppStateData) {
    if data.settings.theme == "adaptive" && data.settings.adaptive_palette.is_none() {
        if let Ok(pal) = extract_current_wallpaper_palette(&data.settings.adaptive_base) {
            data.settings.adaptive_palette = Some(pal);
            let _ = save_state_to_path(path, data);
        }
    }
}

#[tauri::command]
fn load_state(app: AppHandle, rt: State<'_, RuntimeState>) -> Result<AppStateData, String> {
    let path = resolve_state_path(&app)?;
    let mut data = load_state_from_path(&path)?;
    ensure_adaptive_palette_if_needed(&path, &mut data);
    rt.last_known_mtime
        .store(get_file_mtime_ms(&path), Ordering::Relaxed);
    rt.close_to_tray
        .store(data.settings.close_to_tray, Ordering::Relaxed);
    rt.hide_taskbar_in_widget
        .store(data.settings.hide_taskbar_in_widget, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_always_on_top(data.settings.always_on_top);
    }
    apply_window_mode_and_taskbar(
        &app,
        &data.settings.window_mode,
        data.settings.hide_taskbar_in_widget,
    );
    apply_settings_visuals(&app, &data.settings);
    Ok(data)
}

#[tauri::command]
fn save_state(
    app: AppHandle,
    rt: State<'_, RuntimeState>,
    data: AppStateData,
) -> Result<(), String> {
    let path = resolve_state_path(&app)?;
    rt.close_to_tray
        .store(data.settings.close_to_tray, Ordering::Relaxed);
    rt.hide_taskbar_in_widget
        .store(data.settings.hide_taskbar_in_widget, Ordering::Relaxed);
    let saved = save_state_to_path(&path, &data)?;
    rt.last_known_mtime
        .store(get_file_mtime_ms(&path), Ordering::Relaxed);
    if saved.settings.integrations.obsidian_enabled
        && saved.settings.integrations.obsidian_auto_sync
        && !saved.settings.integrations.obsidian_vault_path.trim().is_empty()
    {
        let _ = export_obsidian_board(&saved);
    }
    Ok(())
}

#[tauri::command]
fn set_always_on_top(app: AppHandle, enabled: bool) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_always_on_top(enabled)
            .map_err(|e| format!("Failed to set always on top: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn set_window_mode(
    app: AppHandle,
    rt: State<'_, RuntimeState>,
    mode: String,
) -> Result<(), String> {
    let hide_tb = rt.hide_taskbar_in_widget.load(Ordering::Relaxed);
    apply_window_mode_and_taskbar(&app, &mode, hide_tb);
    Ok(())
}

#[tauri::command]
fn set_hide_taskbar_in_widget(
    app: AppHandle,
    rt: State<'_, RuntimeState>,
    enabled: bool,
    window_mode: String,
) -> Result<(), String> {
    rt.hide_taskbar_in_widget.store(enabled, Ordering::Relaxed);
    if let Some(window) = app.get_webview_window("main") {
        let skip = window_mode != "expanded" && enabled;
        let _ = window.set_skip_taskbar(skip);
    }
    Ok(())
}

#[tauri::command]
fn set_window_appearance(
    app: AppHandle,
    backdrop: String,
    is_dark: bool,
    corner_style: String,
) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        apply_window_backdrop(&window, &backdrop, is_dark, &corner_style);
    }
    Ok(())
}

#[tauri::command]
fn set_theme_icon(
    app: AppHandle,
    bg: String,
    surface: String,
    accent: String,
    accent_bright: String,
    is_light: bool,
) -> Result<(), String> {
    let pal = build_icon_palette(&bg, &surface, &accent, &accent_bright, is_light);
    apply_icon_palette(&app, pal);
    Ok(())
}

#[tauri::command]
fn extract_wallpaper_palette(base_mode: String) -> Result<AdaptivePalette, String> {
    extract_current_wallpaper_palette(&base_mode)
}

#[tauri::command]
fn get_integration_info(app: AppHandle) -> Result<IntegrationInfo, String> {
    let path = resolve_state_path(&app)?;
    Ok(detect_integration_info(&path))
}

#[tauri::command]
fn sync_obsidian(
    app: AppHandle,
    rt: State<'_, RuntimeState>,
    data: AppStateData,
) -> Result<SyncResult, String> {
    let path = resolve_state_path(&app)?;
    let mut result = sync_obsidian_state(data)?;
    if let Some(ref updated_state) = result.state {
        let saved = save_state_to_path(&path, updated_state)?;
        rt.last_known_mtime
            .store(get_file_mtime_ms(&path), Ordering::Relaxed);
        result.state = Some(saved);
    }
    Ok(result)
}

#[tauri::command]
fn sync_calendar(
    app: AppHandle,
    rt: State<'_, RuntimeState>,
    data: AppStateData,
) -> Result<SyncResult, String> {
    let path = resolve_state_path(&app)?;
    let mut result = sync_calendar_state(data)?;
    if let Some(ref updated_state) = result.state {
        let saved = save_state_to_path(&path, updated_state)?;
        rt.last_known_mtime
            .store(get_file_mtime_ms(&path), Ordering::Relaxed);
        result.state = Some(saved);
    }
    Ok(result)
}

#[tauri::command]
fn get_autostart_enabled(app: AppHandle) -> Result<bool, String> {
    app.autolaunch()
        .is_enabled()
        .map_err(|e| format!("Failed to query autostart: {e}"))
}

#[tauri::command]
fn set_autostart_enabled(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|e| format!("Failed to enable autostart: {e}"))?;
    } else {
        manager
            .disable()
            .map_err(|e| format!("Failed to disable autostart: {e}"))?;
    }
    manager
        .is_enabled()
        .map_err(|e| format!("Failed to verify autostart: {e}"))
}

#[tauri::command]
fn hide_window(app: AppHandle, rt: State<'_, RuntimeState>) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        rt.window_visible.store(false, Ordering::Relaxed);
        window
            .hide()
            .map_err(|e| format!("Failed to hide window: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn minimize_window(app: AppHandle, rt: State<'_, RuntimeState>) -> Result<(), String> {
    let is_expanded = rt.window_mode_expanded.load(Ordering::Relaxed);
    let skip_tb = !is_expanded && rt.hide_taskbar_in_widget.load(Ordering::Relaxed);
    if skip_tb && rt.close_to_tray.load(Ordering::Relaxed) {
        hide_main_window(&app);
        return Ok(());
    }
    if let Some(window) = app.get_webview_window("main") {
        window
            .minimize()
            .map_err(|e| format!("Failed to minimize window: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn get_app_version() -> String {
    CURRENT_VERSION.to_string()
}

#[tauri::command]
async fn check_github_releases(github_token: Option<String>) -> Result<ReleaseCheckResult, String> {
    tauri::async_runtime::spawn_blocking(move || fetch_releases_blocking(github_token))
        .await
        .map_err(|e| format!("Updater task failed: {e}"))?
}

#[tauri::command]
async fn install_github_release(
    app: AppHandle,
    tag_name: String,
    asset_name: String,
    download_url: String,
    api_url: String,
    github_token: Option<String>,
) -> Result<UpdateInstallResult, String> {
    let res = tauri::async_runtime::spawn_blocking(move || {
        install_release_blocking(&tag_name, &asset_name, &download_url, &api_url, github_token)
    })
    .await
    .map_err(|e| format!("Installer download task failed: {e}"))??;

    // Exit cleanly right after returning so the NSIS installer can overwrite pinlist.exe and relaunch
    app.state::<RuntimeState>()
        .explicit_quit
        .store(true, Ordering::SeqCst);
    log_app_event(&app, "updater scheduled exit");
    let exit_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(450));
        exit_handle.exit(0);
    });

    Ok(res)
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    open_https_url(&url)
}

#[tauri::command]
fn quit_app(app: AppHandle, rt: State<'_, RuntimeState>) {
    rt.explicit_quit.store(true, Ordering::SeqCst);
    log_app_event(&app, "explicit quit command");
    app.exit(0);
}

fn flush_pending_sync(app: &AppHandle) {
    let rt = app.state::<RuntimeState>();
    if rt.pending_sync.swap(false, Ordering::Relaxed) {
        if let Ok(path) = resolve_state_path(app) {
            let current = get_file_mtime_ms(&path);
            if let Ok(fresh) = load_state_from_path(&path) {
                rt.last_known_mtime.store(current, Ordering::Relaxed);
                let _ = app.emit("pinlist://state-updated", fresh);
            }
        }
    }
}

fn show_main_window(app: &AppHandle) {
    let rt = app.state::<RuntimeState>();
    if let Some(window) = app.get_webview_window("main") {
        rt.window_visible.store(true, Ordering::Relaxed);
        let _ = window.show();
        let _ = window.unminimize();
        ensure_window_on_screen(&window);
        let _ = window.set_focus();
        flush_pending_sync(app);
    }
}

fn hide_main_window(app: &AppHandle) {
    let rt = app.state::<RuntimeState>();
    if let Some(window) = app.get_webview_window("main") {
        rt.window_visible.store(false, Ordering::Relaxed);
        let _ = window.hide();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        if !visible || minimized {
            show_main_window(app);
        } else {
            hide_main_window(app);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _single_instance = match acquire_single_instance_or_focus() {
        Some(guard) => guard,
        None => return,
    };

    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(path) = fallback_log_path() {
            append_lifecycle_log(&path, &format!("PANIC: {info}"));
        }
        prev_hook(info);
    }));

    let last_known_mtime = Arc::new(AtomicU64::new(0));
    let watcher_mtime = Arc::clone(&last_known_mtime);
    let window_visible = Arc::new(AtomicBool::new(true));
    let watcher_visible = Arc::clone(&window_visible);
    let pending_sync = Arc::new(AtomicBool::new(false));
    let watcher_pending = Arc::clone(&pending_sync);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .manage(RuntimeState {
            close_to_tray: AtomicBool::new(true),
            hide_taskbar_in_widget: AtomicBool::new(true),
            window_mode_expanded: AtomicBool::new(false),
            explicit_quit: AtomicBool::new(false),
            window_visible,
            pending_sync,
            last_known_mtime,
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            log_app_event(&handle, &format!("startup v{CURRENT_VERSION}"));

            let show_item =
                MenuItem::with_id(app, "show", "Show Pinlist", true, None::<&str>)?;
            let hide_item =
                MenuItem::with_id(app, "hide", "Hide to Tray", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &hide_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id(MAIN_TRAY_ID)
                .menu(&menu)
                .tooltip("Pinlist")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "hide" => hide_main_window(app),
                    "quit" => {
                        app.state::<RuntimeState>()
                            .explicit_quit
                            .store(true, Ordering::SeqCst);
                        log_app_event(app, "tray menu quit");
                        app.exit(0);
                    }
                    _ => {},
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }

            tray_builder.build(app)?;

            if let Ok(path) = resolve_state_path(&handle) {
                let _ = ensure_embedded_mcp_script(&path);
                if let Ok(mut data) = load_state_from_path(&path) {
                    ensure_adaptive_palette_if_needed(&path, &mut data);
                    let rt = app.state::<RuntimeState>();
                    rt.close_to_tray
                        .store(data.settings.close_to_tray, Ordering::Relaxed);
                    rt.hide_taskbar_in_widget
                        .store(data.settings.hide_taskbar_in_widget, Ordering::Relaxed);
                    watcher_mtime.store(get_file_mtime_ms(&path), Ordering::Relaxed);
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.set_always_on_top(data.settings.always_on_top);
                    }
                    apply_window_mode_and_taskbar(
                        &handle,
                        &data.settings.window_mode,
                        data.settings.hide_taskbar_in_widget,
                    );
                    apply_settings_visuals(&handle, &data.settings);
                }

                if let Some(parent_dir) = path.parent().map(|p| p.to_path_buf()) {
                    let watch_handle = handle.clone();
                    let watch_path = path.clone();
                    let watch_mtime = Arc::clone(&watcher_mtime);
                    let watch_vis = Arc::clone(&watcher_visible);
                    let watch_pend = Arc::clone(&watcher_pending);
                    std::thread::spawn(move || {
                        watch_directory_events(&parent_dir, move || {
                            let current = get_file_mtime_ms(&watch_path);
                            let known = watch_mtime.load(Ordering::Relaxed);
                            if current > 0 && current != known {
                                if !watch_vis.load(Ordering::Relaxed) {
                                    watch_pend.store(true, Ordering::Relaxed);
                                    return;
                                }
                                if let Ok(fresh) = load_state_from_path(&watch_path) {
                                    watch_mtime.store(current, Ordering::Relaxed);
                                    let _ = watch_handle.emit("pinlist://state-updated", fresh);
                                }
                            }
                        });
                    });
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                let rt = window.state::<RuntimeState>();
                if rt.close_to_tray.load(Ordering::Relaxed)
                    && !rt.explicit_quit.load(Ordering::SeqCst)
                {
                    api.prevent_close();
                    rt.window_visible.store(false, Ordering::Relaxed);
                    let _ = window.hide();
                } else {
                    rt.explicit_quit.store(true, Ordering::SeqCst);
                }
            }
            WindowEvent::Focused(true) => {
                let rt = window.state::<RuntimeState>();
                rt.window_visible.store(true, Ordering::Relaxed);
                flush_pending_sync(window.app_handle());
            }
            WindowEvent::Focused(false) => {
                let _ = window.emit("pinlist://window-blur", ());
            }
            _ => {},
        })
        .invoke_handler(tauri::generate_handler![
            load_state,
            save_state,
            set_always_on_top,
            set_window_mode,
            set_hide_taskbar_in_widget,
            set_window_appearance,
            set_theme_icon,
            extract_wallpaper_palette,
            get_integration_info,
            sync_obsidian,
            sync_calendar,
            get_autostart_enabled,
            set_autostart_enabled,
            get_app_version,
            check_github_releases,
            install_github_release,
            open_external_url,
            hide_window,
            minimize_window,
            quit_app
        ])
        .build(tauri::generate_context!())
        .expect("error while building Pinlist");

    app.run(|app_handle, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            let rt = app_handle.state::<RuntimeState>();
            let has_main_window = app_handle.get_webview_window("main").is_some();
            if code.is_none()
                && has_main_window
                && !rt.explicit_quit.load(Ordering::SeqCst)
                && rt.close_to_tray.load(Ordering::Relaxed)
            {
                api.prevent_exit();
                log_app_event(app_handle, "prevented unexpected exit_requested (tray keep-alive)");
            } else {
                log_app_event(
                    app_handle,
                    &format!("exit_requested allowed code={code:?} has_main_window={has_main_window}"),
                );
            }
        }
        RunEvent::Exit => {
            log_app_event(app_handle, "process exit");
        }
        _ => {},
    });
}

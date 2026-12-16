use std::path::Path;
use tauri::WebviewWindow;

#[cfg(windows)]
#[repr(C)]
struct Margins {
    cx_left_width: i32,
    cx_right_width: i32,
    cy_top_height: i32,
    cy_bottom_height: i32,
}

#[cfg(windows)]
#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(
        hwnd: isize,
        dw_attribute: u32,
        pv_attribute: *const std::ffi::c_void,
        cb_attribute: u32,
    ) -> i32;
    fn DwmExtendFrameIntoClientArea(hwnd: isize, p_mar_inset: *const Margins) -> i32;
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn FindFirstChangeNotificationW(
        lp_path_name: *const u16,
        b_watch_subtree: i32,
        dw_notify_filter: u32,
    ) -> isize;
    fn FindNextChangeNotification(h_change_handle: isize) -> i32;
    fn FindCloseChangeNotification(h_change_handle: isize) -> i32;
    fn WaitForSingleObject(h_handle: isize, dw_milliseconds: u32) -> u32;
}

#[cfg(windows)]
const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
#[cfg(windows)]
const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
#[cfg(windows)]
const DWMWA_SYSTEMBACKDROP_TYPE: u32 = 38;

#[cfg(windows)]
const DWMWCP_DONOTROUND: i32 = 1;
#[cfg(windows)]
const DWMWCP_ROUND: i32 = 2;

#[cfg(windows)]
const DWMSBT_NONE: i32 = 1;
#[cfg(windows)]
const DWMSBT_MAINWINDOW: i32 = 2;
#[cfg(windows)]
const DWMSBT_TRANSIENTWINDOW: i32 = 3;

#[cfg(windows)]
const INVALID_HANDLE_VALUE: isize = -1;
#[cfg(windows)]
const INFINITE: u32 = 0xFFFF_FFFF;
#[cfg(windows)]
const WAIT_OBJECT_0: u32 = 0;
#[cfg(windows)]
const FILE_NOTIFY_CHANGE_FILE_NAME: u32 = 0x0000_0001;
#[cfg(windows)]
const FILE_NOTIFY_CHANGE_SIZE: u32 = 0x0000_0008;
#[cfg(windows)]
const FILE_NOTIFY_CHANGE_LAST_WRITE: u32 = 0x0000_0010;

#[cfg(windows)]
pub fn is_windows_transparency_enabled() -> bool {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(key) = hkcu.open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize") else {
        return true;
    };
    let val: u32 = key.get_value("EnableTransparency").unwrap_or(1);
    val != 0
}

#[cfg(not(windows))]
pub fn is_windows_transparency_enabled() -> bool {
    true
}

#[cfg(windows)]
fn resolve_effective_backdrop_type(backdrop: &str, windows_transparency_enabled: bool) -> i32 {
    // When Windows Personalization > Transparency effects (EnableTransparency) is 0,
    // Windows 11 DWM replaces DWMSBT_TRANSIENTWINDOW (Acrylic) and DWMSBT_MAINWINDOW (Mica)
    // with an OPAQUE solid fallback brush that overrides even WebView2 per-pixel alpha.
    // Falling back to DWMSBT_NONE preserves full DirectComposition per-pixel translucency
    // regardless of the OS setting so Windows never overrides Pinlist's own transparency.
    if !windows_transparency_enabled {
        return DWMSBT_NONE;
    }
    match backdrop {
        "acrylic" => DWMSBT_TRANSIENTWINDOW,
        "mica" => DWMSBT_MAINWINDOW,
        _ => DWMSBT_NONE,
    }
}

#[cfg(windows)]
pub fn apply_window_backdrop(
    window: &WebviewWindow,
    backdrop: &str,
    is_dark: bool,
    corner_style: &str,
) {
    let Ok(hwnd_raw) = window.hwnd() else {
        return;
    };
    let hwnd = hwnd_raw.0 as isize;
    let dark_val: i32 = if is_dark { 1 } else { 0 };
    let corner_val: i32 = if corner_style.eq_ignore_ascii_case("sharp") {
        DWMWCP_DONOTROUND
    } else {
        DWMWCP_ROUND
    };
    let win_transparency_on = is_windows_transparency_enabled();
    let backdrop_val: i32 = resolve_effective_backdrop_type(backdrop, win_transparency_on);
    // Keep full sheet-of-glass margins (-1) on our transparent WebView2 window so
    // per-pixel CSS alpha (DWMSBT_NONE) composites cleanly over the desktop even when
    // Windows EnableTransparency is 0, while opaque themes render fully solid via CSS.
    let margins = Margins {
        cx_left_width: -1,
        cx_right_width: -1,
        cy_top_height: -1,
        cy_bottom_height: -1,
    };

    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            (&dark_val as *const i32).cast(),
            std::mem::size_of::<i32>() as u32,
        );
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            (&corner_val as *const i32).cast(),
            std::mem::size_of::<i32>() as u32,
        );
        let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE,
            (&backdrop_val as *const i32).cast(),
            std::mem::size_of::<i32>() as u32,
        );
    }
}

#[cfg(not(windows))]
pub fn apply_window_backdrop(
    _window: &WebviewWindow,
    _backdrop: &str,
    _is_dark: bool,
    _corner_style: &str,
) {
}

/// Event-driven directory watcher that sleeps inside the OS kernel (0% CPU)
/// until a file inside `dir` changes, then invokes `on_change`.
#[cfg(windows)]
pub fn watch_directory_events<F>(dir: &Path, mut on_change: F)
where
    F: FnMut(),
{
    use std::os::windows::ffi::OsStrExt;
    let _ = std::fs::create_dir_all(dir);
    let wide: Vec<u16> = dir
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let filter =
        FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_SIZE | FILE_NOTIFY_CHANGE_LAST_WRITE;
    let handle = unsafe { FindFirstChangeNotificationW(wide.as_ptr(), 0, filter) };
    if handle == INVALID_HANDLE_VALUE || handle == 0 {
        loop {
            std::thread::sleep(std::time::Duration::from_millis(2500));
            on_change();
        }
    }
    loop {
        let status = unsafe { WaitForSingleObject(handle, INFINITE) };
        if status != WAIT_OBJECT_0 {
            break;
        }
        // Short coalesce window so atomic write + rename completes cleanly
        std::thread::sleep(std::time::Duration::from_millis(75));
        on_change();
        let ok = unsafe { FindNextChangeNotification(handle) };
        if ok == 0 {
            break;
        }
    }
    unsafe {
        let _ = FindCloseChangeNotification(handle);
    }
}

#[cfg(not(windows))]
pub fn watch_directory_events<F>(_dir: &Path, mut on_change: F)
where
    F: FnMut(),
{
    loop {
        std::thread::sleep(std::time::Duration::from_millis(2500));
        on_change();
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn windows_transparency_off_bypasses_opaque_dwm_fallback() {
        assert_eq!(resolve_effective_backdrop_type("acrylic", false), DWMSBT_NONE);
        assert_eq!(resolve_effective_backdrop_type("mica", false), DWMSBT_NONE);
        assert_eq!(resolve_effective_backdrop_type("none", false), DWMSBT_NONE);
    }

    #[test]
    fn windows_transparency_on_uses_native_dwm_backdrop() {
        assert_eq!(resolve_effective_backdrop_type("acrylic", true), DWMSBT_TRANSIENTWINDOW);
        assert_eq!(resolve_effective_backdrop_type("mica", true), DWMSBT_MAINWINDOW);
        assert_eq!(resolve_effective_backdrop_type("none", true), DWMSBT_NONE);
    }
}

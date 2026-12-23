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
    fn CreateMutexW(
        lp_mutex_attributes: *const std::ffi::c_void,
        b_initial_owner: i32,
        lp_name: *const u16,
    ) -> isize;
    fn GetLastError() -> u32;
    fn CloseHandle(h_object: isize) -> i32;
    fn OpenProcess(dw_desired_access: u32, b_inherit_handle: i32, dw_process_id: u32) -> isize;
    fn QueryFullProcessImageNameW(
        h_process: isize,
        dw_flags: u32,
        lp_exe_name: *mut u16,
        lpdw_size: *mut u32,
    ) -> i32;
    fn GetCurrentProcessId() -> u32;
    fn MoveFileExW(
        lp_existing_file_name: *const u16,
        lp_new_file_name: *const u16,
        dw_flags: u32,
    ) -> i32;
}

#[cfg(windows)]
#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        hwnd: isize,
        lp_operation: *const u16,
        lp_file: *const u16,
        lp_parameters: *const u16,
        lp_directory: *const u16,
        n_show_cmd: i32,
    ) -> isize;
}

#[cfg(windows)]
#[link(name = "user32")]
extern "system" {
    fn EnumWindows(
        lp_enum_func: unsafe extern "system" fn(isize, isize) -> i32,
        l_param: isize,
    ) -> i32;
    fn GetWindowTextW(hwnd: isize, lp_string: *mut u16, n_max_count: i32) -> i32;
    fn GetWindowThreadProcessId(hwnd: isize, lpdw_process_id: *mut u32) -> u32;
    fn ShowWindow(hwnd: isize, n_cmd_show: i32) -> i32;
    fn SetForegroundWindow(hwnd: isize) -> i32;
    fn IsIconic(hwnd: isize) -> i32;
    fn BringWindowToTop(hwnd: isize) -> i32;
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

#[cfg(windows)]
const ERROR_ALREADY_EXISTS: u32 = 183;
#[cfg(windows)]
const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
#[cfg(windows)]
const SW_SHOW: i32 = 5;
#[cfg(windows)]
const SW_RESTORE: i32 = 9;

/// Holds the OS single-instance mutex for the lifetime of the application.
pub struct SingleInstanceGuard {
    #[cfg(windows)]
    handle: isize,
}

#[cfg(windows)]
impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        if self.handle != 0 && self.handle != INVALID_HANDLE_VALUE {
            unsafe {
                let _ = CloseHandle(self.handle);
            }
        }
    }
}

#[cfg(windows)]
unsafe extern "system" fn focus_existing_pinlist_enum(hwnd: isize, l_param: isize) -> i32 {
    let current_pid = l_param as u32;
    let mut title_buf = [0u16; 64];
    let title_len = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), title_buf.len() as i32);
    if title_len <= 0 {
        return 1;
    }
    let title = String::from_utf16_lossy(&title_buf[..title_len as usize]);
    if title != "Pinlist" {
        return 1;
    }
    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, &mut pid);
    if pid == 0 || pid == current_pid {
        return 1;
    }
    let proc_handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if proc_handle == 0 {
        return 1;
    }
    let mut path_buf = [0u16; 512];
    let mut path_len = path_buf.len() as u32;
    let ok = QueryFullProcessImageNameW(proc_handle, 0, path_buf.as_mut_ptr(), &mut path_len);
    let _ = CloseHandle(proc_handle);
    if ok == 0 || path_len == 0 {
        return 1;
    }
    let exe_path = String::from_utf16_lossy(&path_buf[..path_len as usize]).to_ascii_lowercase();
    if !exe_path.ends_with("\\pinlist.exe") {
        return 1;
    }
    let _ = ShowWindow(hwnd, SW_SHOW);
    if IsIconic(hwnd) != 0 {
        let _ = ShowWindow(hwnd, SW_RESTORE);
    }
    let _ = BringWindowToTop(hwnd);
    let _ = SetForegroundWindow(hwnd);
    0
}

/// Acquires the single-instance mutex. If another Pinlist instance is already running,
/// brings its main window to the foreground (even if hidden in tray) and returns `None`.
#[cfg(windows)]
pub fn acquire_single_instance_or_focus() -> Option<SingleInstanceGuard> {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = std::ffi::OsStr::new("Local\\PinlistDesktopSingleInstance_v1")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let handle = unsafe { CreateMutexW(std::ptr::null(), 0, wide.as_ptr()) };
    if handle == 0 {
        return Some(SingleInstanceGuard { handle: 0 });
    }
    let last_err = unsafe { GetLastError() };
    if last_err == ERROR_ALREADY_EXISTS {
        unsafe {
            let my_pid = GetCurrentProcessId();
            let _ = EnumWindows(focus_existing_pinlist_enum, my_pid as isize);
            let _ = CloseHandle(handle);
        }
        return None;
    }
    Some(SingleInstanceGuard { handle })
}

#[cfg(not(windows))]
pub fn acquire_single_instance_or_focus() -> Option<SingleInstanceGuard> {
    Some(SingleInstanceGuard {})
}

/// Event-driven directory watcher that sleeps inside the OS kernel (0% CPU)
/// until a file inside `dir` changes, then invokes `on_change`. Automatically
/// re-arms its OS handle if invalidated (e.g. after sleep/wake).
#[cfg(windows)]
pub fn watch_directory_events<F>(dir: &Path, mut on_change: F)
where
    F: FnMut(),
{
    use std::os::windows::ffi::OsStrExt;
    let filter =
        FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_SIZE | FILE_NOTIFY_CHANGE_LAST_WRITE;
    let mut rearmed = false;
    loop {
        let _ = std::fs::create_dir_all(dir);
        let wide: Vec<u16> = dir
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let handle = unsafe { FindFirstChangeNotificationW(wide.as_ptr(), 0, filter) };
        if handle == INVALID_HANDLE_VALUE || handle == 0 {
            std::thread::sleep(std::time::Duration::from_millis(2500));
            on_change();
            continue;
        }
        if rearmed {
            on_change();
        }
        rearmed = true;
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
        std::thread::sleep(std::time::Duration::from_secs(1));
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

#[cfg(windows)]
const MOVEFILE_REPLACE_EXISTING: u32 = 0x0000_0001;
#[cfg(windows)]
const MOVEFILE_WRITE_THROUGH: u32 = 0x0000_0008;
#[cfg(windows)]
const ERROR_ACCESS_DENIED: u32 = 5;
#[cfg(windows)]
const ERROR_SHARING_VIOLATION: u32 = 32;
#[cfg(windows)]
const ERROR_LOCK_VIOLATION: u32 = 33;

/// Atomically replaces `dst` with `tmp` on Windows via `MoveFileExW` without ever
/// deleting `dst` first, retrying briefly on transient antivirus/reader sharing locks.
#[cfg(windows)]
pub fn replace_file_atomic(tmp: &Path, dst: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    let src_w: Vec<u16> = tmp.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let dst_w: Vec<u16> = dst.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let flags = MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH;
    let mut last_err: u32 = 0;
    for attempt in 0..6u64 {
        let ok = unsafe { MoveFileExW(src_w.as_ptr(), dst_w.as_ptr(), flags) };
        if ok != 0 {
            return Ok(());
        }
        last_err = unsafe { GetLastError() };
        if matches!(
            last_err,
            ERROR_ACCESS_DENIED | ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION
        ) && attempt < 5
        {
            std::thread::sleep(std::time::Duration::from_millis(25 * (attempt + 1)));
            continue;
        }
        break;
    }
    Err(format!(
        "MoveFileExW failed (win32 error {last_err}) replacing {}",
        dst.display()
    ))
}

#[cfg(not(windows))]
pub fn replace_file_atomic(tmp: &Path, dst: &Path) -> Result<(), String> {
    std::fs::rename(tmp, dst)
        .map_err(|e| format!("Failed to replace {}: {e}", dst.display()))
}

/// Opens an https:// URL directly via Win32 ShellExecuteW (no cmd.exe shell parsing).
#[cfg(windows)]
pub fn open_url_native(url: &str) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    let op_w: Vec<u16> = std::ffi::OsStr::new("open")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let url_w: Vec<u16> = std::ffi::OsStr::new(url)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let res = unsafe {
        ShellExecuteW(
            0,
            op_w.as_ptr(),
            url_w.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOW,
        )
    };
    if res <= 32 {
        return Err(format!("ShellExecuteW failed with code {res}"));
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn open_url_native(url: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map_err(|e| format!("Failed to open browser URL: {e}"))?;
    Ok(())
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

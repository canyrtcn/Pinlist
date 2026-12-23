use serde::{Deserialize, Serialize};

fn default_version() -> u32 {
    2
}

fn default_language() -> String {
    "tr".to_string()
}

fn default_theme() -> String {
    "adaptive".to_string()
}

fn default_true() -> bool {
    true
}

fn default_list_color() -> String {
    "amber".to_string()
}

fn default_priority() -> String {
    "normal".to_string()
}

fn default_recurrence() -> String {
    "none".to_string()
}

fn default_source() -> String {
    "user".to_string()
}

fn default_subtask_status() -> String {
    "pending".to_string()
}

fn default_density() -> String {
    "comfortable".to_string()
}

fn default_surface_style() -> String {
    "soft".to_string()
}

fn default_corner_style() -> String {
    "rounded".to_string()
}

fn default_accent_override() -> String {
    "theme".to_string()
}

fn default_adaptive_base() -> String {
    "dark".to_string()
}

fn default_window_mode() -> String {
    "widget".to_string()
}

fn default_widget_chrome_mode() -> String {
    "auto_hide".to_string()
}

fn default_glass_opacity() -> u8 {
    54
}

fn default_glass_backdrop() -> String {
    "acrylic".to_string()
}

fn default_ai_list_name() -> String {
    "AI".to_string()
}

fn default_calendar_id() -> String {
    "primary".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Subtask {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub completed: bool,
    #[serde(default = "default_subtask_status")]
    pub status: String,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEntry {
    pub id: String,
    pub timestamp: i64,
    pub text: String,
    #[serde(default = "default_source")]
    pub author: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskItem {
    pub id: String,
    pub list_id: String,
    pub title: String,
    #[serde(default)]
    pub completed: bool,
    #[serde(default)]
    pub progress: u8,
    #[serde(default)]
    pub subtasks: Vec<Subtask>,
    pub created_at: i64,
    #[serde(default)]
    pub completed_at: Option<i64>,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default = "default_priority")]
    pub priority: String,
    #[serde(default)]
    pub due_at: Option<i64>,
    #[serde(default)]
    pub reminder_at: Option<i64>,
    #[serde(default)]
    pub reminder_fired: bool,
    #[serde(default = "default_recurrence")]
    pub recurrence: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub next_step: String,
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub source_meta: Option<String>,
    #[serde(default)]
    pub calendar_event_id: Option<String>,
    #[serde(default)]
    pub pinned_focus: bool,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub sort_order: Option<i64>,
    #[serde(default)]
    pub progress_log: Vec<ProgressEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskList {
    pub id: String,
    pub name: String,
    #[serde(default = "default_list_color")]
    pub color: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdaptivePalette {
    pub canvas: String,
    pub surface: String,
    pub surface_elevated: String,
    pub surface_hover: String,
    pub input: String,
    pub accent: String,
    pub accent_strong: String,
    pub accent_soft: String,
    pub text_primary: String,
    pub text_secondary: String,
    pub text_muted: String,
    pub border_subtle: String,
    pub border_strong: String,
    pub wallpaper_path: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetModules {
    #[serde(default = "default_true")]
    pub show_focus_banner: bool,
    #[serde(default = "default_true")]
    pub show_progress_overview: bool,
    #[serde(default = "default_true")]
    pub show_quick_meta_bar: bool,
    #[serde(default = "default_true")]
    pub show_ai_badges: bool,
    #[serde(default = "default_true")]
    pub show_sound_alerts: bool,
}

impl Default for WidgetModules {
    fn default() -> Self {
        Self {
            show_focus_banner: true,
            show_progress_overview: true,
            show_quick_meta_bar: true,
            show_ai_badges: true,
            show_sound_alerts: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IntegrationSettings {
    #[serde(default = "default_true")]
    pub ai_enabled: bool,
    #[serde(default = "default_true")]
    pub ai_auto_track: bool,
    #[serde(default = "default_true")]
    pub ai_ignore_cron: bool,
    #[serde(default = "default_ai_list_name")]
    pub ai_default_list_name: String,
    #[serde(default)]
    pub obsidian_enabled: bool,
    #[serde(default)]
    pub obsidian_vault_path: String,
    #[serde(default = "default_true")]
    pub obsidian_auto_sync: bool,
    #[serde(default)]
    pub google_calendar_enabled: bool,
    #[serde(default)]
    pub google_token_path: String,
    #[serde(default = "default_calendar_id")]
    pub google_calendar_id: String,
    #[serde(default)]
    pub ics_feed_url: String,
}

impl Default for IntegrationSettings {
    fn default() -> Self {
        Self {
            ai_enabled: true,
            ai_auto_track: true,
            ai_ignore_cron: true,
            ai_default_list_name: default_ai_list_name(),
            obsidian_enabled: false,
            obsidian_vault_path: String::new(),
            obsidian_auto_sync: true,
            google_calendar_enabled: false,
            google_token_path: String::new(),
            google_calendar_id: default_calendar_id(),
            ics_feed_url: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub always_on_top: bool,
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    #[serde(default)]
    pub compact_mode: bool,
    #[serde(default = "default_density")]
    pub density: String,
    #[serde(default = "default_surface_style")]
    pub surface_style: String,
    #[serde(default = "default_corner_style")]
    pub corner_style: String,
    #[serde(default = "default_accent_override")]
    pub accent_override: String,
    #[serde(default = "default_adaptive_base")]
    pub adaptive_base: String,
    #[serde(default)]
    pub adaptive_palette: Option<AdaptivePalette>,
    #[serde(default = "default_window_mode")]
    pub window_mode: String,
    #[serde(default = "default_true")]
    pub hide_taskbar_in_widget: bool,
    #[serde(default = "default_widget_chrome_mode")]
    pub widget_chrome_mode: String,
    #[serde(default)]
    pub glass_enabled: bool,
    #[serde(default = "default_glass_opacity")]
    pub glass_opacity: u8,
    #[serde(default = "default_glass_backdrop")]
    pub glass_backdrop: String,
    #[serde(default)]
    pub widget_bounds: Option<WindowBounds>,
    #[serde(default)]
    pub modules: WidgetModules,
    #[serde(default)]
    pub integrations: IntegrationSettings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            language: default_language(),
            theme: default_theme(),
            always_on_top: false,
            close_to_tray: true,
            compact_mode: false,
            density: default_density(),
            surface_style: default_surface_style(),
            corner_style: default_corner_style(),
            accent_override: default_accent_override(),
            adaptive_base: default_adaptive_base(),
            adaptive_palette: None,
            window_mode: default_window_mode(),
            hide_taskbar_in_widget: true,
            widget_chrome_mode: default_widget_chrome_mode(),
            glass_enabled: false,
            glass_opacity: default_glass_opacity(),
            glass_backdrop: default_glass_backdrop(),
            widget_bounds: None,
            modules: WidgetModules::default(),
            integrations: IntegrationSettings::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppStateData {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub active_list_id: String,
    #[serde(default)]
    pub lists: Vec<TaskList>,
    #[serde(default)]
    pub tasks: Vec<TaskItem>,
    #[serde(default)]
    pub settings: AppSettings,
}

impl Default for AppStateData {
    fn default() -> Self {
        let focus_list = TaskList {
            id: "list-focus".to_string(),
            name: "Odak".to_string(),
            color: "amber".to_string(),
            created_at: 1700000000000,
        };
        let ai_list = TaskList {
            id: "list-ai".to_string(),
            name: "AI".to_string(),
            color: "violet".to_string(),
            created_at: 1700000000001,
        };
        Self {
            version: default_version(),
            active_list_id: "__all__".to_string(),
            lists: vec![focus_list, ai_list],
            tasks: Vec::new(),
            settings: AppSettings::default(),
        }
    }
}

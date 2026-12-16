use std::path::{Path, PathBuf};

use crate::models::AdaptivePalette;

#[cfg(windows)]
pub fn get_windows_wallpaper_path() -> Result<PathBuf, String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let desktop = hkcu
        .open_subkey(r"Control Panel\Desktop")
        .map_err(|e| format!("Failed to open Desktop registry key: {e}"))?;
    let path_str: String = desktop
        .get_value("WallPaper")
        .map_err(|e| format!("Failed to read WallPaper registry value: {e}"))?;
    let trimmed = path_str.trim();
    if trimmed.is_empty() {
        return Err("No desktop wallpaper path configured in Windows registry".to_string());
    }
    let pb = PathBuf::from(trimmed);
    if !pb.exists() {
        return Err(format!("Wallpaper file not found: {}", pb.display()));
    }
    Ok(pb)
}

#[cfg(not(windows))]
pub fn get_windows_wallpaper_path() -> Result<PathBuf, String> {
    Err("Wallpaper detection is only supported on Windows".to_string())
}

fn rgb_to_hsl(r: u8, g: u8, b: u8) -> (f32, f32, f32) {
    let rf = r as f32 / 255.0;
    let gf = g as f32 / 255.0;
    let bf = b as f32 / 255.0;
    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let l = (max + min) / 2.0;
    if (max - min).abs() < f32::EPSILON {
        return (0.0, 0.0, l);
    }
    let d = max - min;
    let s = if l > 0.5 {
        d / (2.0 - max - min)
    } else {
        d / (max + min)
    };
    let mut h = if (max - rf).abs() < f32::EPSILON {
        (gf - bf) / d + if gf < bf { 6.0 } else { 0.0 }
    } else if (max - gf).abs() < f32::EPSILON {
        (bf - rf) / d + 2.0
    } else {
        (rf - gf) / d + 4.0
    };
    h /= 6.0;
    (h * 360.0, s, l)
}

fn hue_to_rgb(p: f32, q: f32, mut t: f32) -> f32 {
    if t < 0.0 {
        t += 1.0;
    }
    if t > 1.0 {
        t -= 1.0;
    }
    if t < 1.0 / 6.0 {
        return p + (q - p) * 6.0 * t;
    }
    if t < 0.5 {
        return q;
    }
    if t < 2.0 / 3.0 {
        return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
    }
    p
}

fn hsl_to_rgb(h_deg: f32, s: f32, l: f32) -> (u8, u8, u8) {
    let h = ((h_deg % 360.0) + 360.0) % 360.0 / 360.0;
    let s = s.clamp(0.0, 1.0);
    let l = l.clamp(0.0, 1.0);
    if s <= f32::EPSILON {
        let v = (l * 255.0).round() as u8;
        return (v, v, v);
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let r = (hue_to_rgb(p, q, h + 1.0 / 3.0) * 255.0).round() as u8;
    let g = (hue_to_rgb(p, q, h) * 255.0).round() as u8;
    let b = (hue_to_rgb(p, q, h - 1.0 / 3.0) * 255.0).round() as u8;
    (r, g, b)
}

fn hex_rgb(rgb: (u8, u8, u8)) -> String {
    format!("#{:02x}{:02x}{:02x}", rgb.0, rgb.1, rgb.2)
}

fn rgba_str(rgb: (u8, u8, u8), alpha: f32) -> String {
    format!("rgba({}, {}, {}, {:.2})", rgb.0, rgb.1, rgb.2, alpha)
}

pub fn build_palette_from_image(path: &Path, base_mode: &str) -> Result<AdaptivePalette, String> {
    let img = image::open(path)
        .map_err(|e| format!("Failed to decode wallpaper {}: {e}", path.display()))?;
    let small = img
        .resize_exact(48, 48, image::imageops::FilterType::Triangle)
        .to_rgb8();

    let mut hue_bins = [0.0f32; 36];
    let mut hue_sat_sum = [0.0f32; 36];
    let mut hue_lum_sum = [0.0f32; 36];
    let mut hue_weight_sum = [0.0f32; 36];

    let mut bg_r_sum = 0.0f64;
    let mut bg_g_sum = 0.0f64;
    let mut bg_b_sum = 0.0f64;
    let mut total_pixels = 0.0f64;

    for px in small.pixels() {
        let (r, g, b) = (px[0], px[1], px[2]);
        bg_r_sum += r as f64;
        bg_g_sum += g as f64;
        bg_b_sum += b as f64;
        total_pixels += 1.0;

        let (h, s, l) = rgb_to_hsl(r, g, b);
        if s > 0.18 && l > 0.12 && l < 0.88 {
            let bin = ((h / 10.0).floor() as usize) % 36;
            let lum_factor = 1.0 - ((l - 0.5).abs() * 1.4).min(0.8);
            let weight = s * s * lum_factor + 0.05;
            hue_bins[bin] += weight;
            hue_sat_sum[bin] += s * weight;
            hue_lum_sum[bin] += l * weight;
            hue_weight_sum[bin] += weight;
        }
    }

    let avg_r = (bg_r_sum / total_pixels.max(1.0)).round() as u8;
    let avg_g = (bg_g_sum / total_pixels.max(1.0)).round() as u8;
    let avg_b = (bg_b_sum / total_pixels.max(1.0)).round() as u8;
    let (base_h, base_s, _base_l) = rgb_to_hsl(avg_r, avg_g, avg_b);

    let mut best_bin = 0usize;
    let mut best_score = 0.0f32;
    for (idx, &score) in hue_bins.iter().enumerate() {
        if score > best_score {
            best_score = score;
            best_bin = idx;
        }
    }

    let (accent_h, accent_s) = if best_score > 0.01 && hue_weight_sum[best_bin] > 0.0 {
        let h = best_bin as f32 * 10.0 + 5.0;
        let s = (hue_sat_sum[best_bin] / hue_weight_sum[best_bin]).clamp(0.58, 0.92);
        (h, s)
    } else {
        (if base_s > 0.08 { base_h } else { 20.0 }, 0.78)
    };

    let tint_h = if base_s > 0.08 { base_h } else { accent_h };
    let is_light = base_mode.eq_ignore_ascii_case("light");

    if is_light {
        let canvas = hsl_to_rgb(tint_h, 0.16, 0.955);
        let surface = hsl_to_rgb(tint_h, 0.12, 0.99);
        let surface_elevated = hsl_to_rgb(tint_h, 0.14, 0.97);
        let surface_hover = hsl_to_rgb(tint_h, 0.16, 0.935);
        let input = hsl_to_rgb(tint_h, 0.08, 1.0);
        let accent = hsl_to_rgb(accent_h, accent_s.min(0.86), 0.44);
        let accent_strong = hsl_to_rgb(accent_h, accent_s.min(0.92), 0.37);
        let text_primary = hsl_to_rgb(tint_h, 0.24, 0.11);
        let text_secondary = hsl_to_rgb(tint_h, 0.18, 0.27);
        let text_muted = hsl_to_rgb(tint_h, 0.14, 0.43);
        let border_base = hsl_to_rgb(tint_h, 0.22, 0.18);

        Ok(AdaptivePalette {
            canvas: hex_rgb(canvas),
            surface: hex_rgb(surface),
            surface_elevated: hex_rgb(surface_elevated),
            surface_hover: hex_rgb(surface_hover),
            input: hex_rgb(input),
            accent: hex_rgb(accent),
            accent_strong: hex_rgb(accent_strong),
            accent_soft: rgba_str(accent, 0.12),
            text_primary: hex_rgb(text_primary),
            text_secondary: hex_rgb(text_secondary),
            text_muted: hex_rgb(text_muted),
            border_subtle: rgba_str(border_base, 0.12),
            border_strong: rgba_str(border_base, 0.22),
            wallpaper_path: path.to_string_lossy().to_string(),
            mode: "light".to_string(),
        })
    } else {
        let canvas = hsl_to_rgb(tint_h, 0.22, 0.065);
        let surface = hsl_to_rgb(tint_h, 0.20, 0.105);
        let surface_elevated = hsl_to_rgb(tint_h, 0.20, 0.138);
        let surface_hover = hsl_to_rgb(tint_h, 0.22, 0.172);
        let input = hsl_to_rgb(tint_h, 0.22, 0.085);
        let accent = hsl_to_rgb(accent_h, accent_s, 0.54);
        let accent_strong = hsl_to_rgb(accent_h, (accent_s + 0.06).min(0.96), 0.62);
        let text_primary = hsl_to_rgb(tint_h, 0.14, 0.95);
        let text_secondary = hsl_to_rgb(tint_h, 0.12, 0.80);
        let text_muted = hsl_to_rgb(tint_h, 0.10, 0.60);
        let border_base = hsl_to_rgb(tint_h, 0.18, 0.72);

        Ok(AdaptivePalette {
            canvas: hex_rgb(canvas),
            surface: hex_rgb(surface),
            surface_elevated: hex_rgb(surface_elevated),
            surface_hover: hex_rgb(surface_hover),
            input: hex_rgb(input),
            accent: hex_rgb(accent),
            accent_strong: hex_rgb(accent_strong),
            accent_soft: rgba_str(accent, 0.16),
            text_primary: hex_rgb(text_primary),
            text_secondary: hex_rgb(text_secondary),
            text_muted: hex_rgb(text_muted),
            border_subtle: rgba_str(border_base, 0.14),
            border_strong: rgba_str(border_base, 0.26),
            wallpaper_path: path.to_string_lossy().to_string(),
            mode: "dark".to_string(),
        })
    }
}

pub fn extract_current_wallpaper_palette(base_mode: &str) -> Result<AdaptivePalette, String> {
    let path = get_windows_wallpaper_path()?;
    build_palette_from_image(&path, base_mode)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

    #[test]
    fn extracts_ember_like_palette_from_synthetic_image() {
        let mut img = RgbImage::new(32, 32);
        for y in 0..32 {
            for x in 0..32 {
                if x > 12 && x < 24 && y > 8 && y < 24 {
                    img.put_pixel(x, y, Rgb([245, 92, 16]));
                } else {
                    img.put_pixel(x, y, Rgb([20, 14, 12]));
                }
            }
        }
        let tmp = std::env::temp_dir().join("pinlist_wp_test.png");
        img.save(&tmp).unwrap();
        let dark_pal = build_palette_from_image(&tmp, "dark").unwrap();
        assert!(dark_pal.accent.starts_with('#'));
        assert_eq!(dark_pal.mode, "dark");
        let light_pal = build_palette_from_image(&tmp, "light").unwrap();
        assert_eq!(light_pal.mode, "light");
        let _ = std::fs::remove_file(&tmp);
    }
}

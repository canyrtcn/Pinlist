/// Fast pure-Rust SDF renderer for Pinlist's live theme-reactive window & tray icons.
/// Renders crisp, layered, anti-aliased RGBA icons in ~1-2 ms so switching themes
/// updates both the window icon and Windows system tray icon immediately with zero restart.

#[derive(Debug, Clone, Copy)]
pub struct IconPalette {
    pub bg_top: (f32, f32, f32),
    pub bg_bot: (f32, f32, f32),
    pub card_top: (f32, f32, f32),
    pub card_bot: (f32, f32, f32),
    pub accent: (f32, f32, f32),
    pub accent_bright: (f32, f32, f32),
    pub is_light: bool,
}

#[inline]
fn clamp(x: f32, lo: f32, hi: f32) -> f32 {
    x.max(lo).min(hi)
}

#[inline]
fn smoothstep(e0: f32, e1: f32, x: f32) -> f32 {
    let t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[inline]
fn mix_rgb(c1: (f32, f32, f32), c2: (f32, f32, f32), t: f32) -> (f32, f32, f32) {
    (
        c1.0 + (c2.0 - c1.0) * t,
        c1.1 + (c2.1 - c1.1) * t,
        c1.2 + (c2.2 - c1.2) * t,
    )
}

#[inline]
fn alpha_over(dst: (f32, f32, f32, f32), src: (f32, f32, f32), src_a: f32) -> (f32, f32, f32, f32) {
    let sa = clamp(src_a, 0.0, 1.0);
    let da = dst.3;
    let out_a = sa + da * (1.0 - sa);
    if out_a <= 1e-6 {
        return (0.0, 0.0, 0.0, 0.0);
    }
    let inv = 1.0 / out_a;
    (
        (src.0 * sa + dst.0 * da * (1.0 - sa)) * inv,
        (src.1 * sa + dst.1 * da * (1.0 - sa)) * inv,
        (src.2 * sa + dst.2 * da * (1.0 - sa)) * inv,
        out_a,
    )
}

#[inline]
fn sd_squircle(px: f32, py: f32, r: f32) -> f32 {
    let ax = px.abs() / r;
    let ay = py.abs() / r;
    let ax4 = ax * ax * ax * ax;
    let ay4 = ay * ay * ay * ay;
    let val = (ax4 + ay4).powf(0.25);
    (val - 1.0) * r
}

#[inline]
fn sd_round_rect(px: f32, py: f32, bx: f32, by: f32, r: f32) -> f32 {
    let qx = px.abs() - bx + r;
    let qy = py.abs() - by + r;
    qx.max(0.0).hypot(qy.max(0.0)) + qx.max(qy).min(0.0) - r
}

#[inline]
fn sd_segment(px: f32, py: f32, ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    let pax = px - ax;
    let pay = py - ay;
    let bax = bx - ax;
    let bay = by - ay;
    let denom = (bax * bax + bay * bay).max(1e-9);
    let h = clamp((pax * bax + pay * bay) / denom, 0.0, 1.0);
    (pax - bax * h).hypot(pay - bay * h)
}

pub fn parse_hex_rgb(hex: &str, fallback: (f32, f32, f32)) -> (f32, f32, f32) {
    let trimmed = hex.trim().trim_start_matches('#');
    if trimmed.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&trimmed[0..2], 16),
            u8::from_str_radix(&trimmed[2..4], 16),
            u8::from_str_radix(&trimmed[4..6], 16),
        ) {
            return (r as f32, g as f32, b as f32);
        }
    }
    fallback
}

pub fn shift_rgb(c: (f32, f32, f32), delta: f32) -> (f32, f32, f32) {
    (
        clamp(c.0 + delta, 0.0, 255.0),
        clamp(c.1 + delta, 0.0, 255.0),
        clamp(c.2 + delta, 0.0, 255.0),
    )
}

pub fn build_icon_palette(
    bg_hex: &str,
    surface_hex: &str,
    accent_hex: &str,
    accent_bright_hex: &str,
    is_light: bool,
) -> IconPalette {
    let bg = parse_hex_rgb(bg_hex, if is_light { (243.0, 245.0, 248.0) } else { (14.0, 9.0, 8.0) });
    let surf = parse_hex_rgb(surface_hex, if is_light { (255.0, 255.0, 255.0) } else { (34.0, 21.0, 17.0) });
    let accent = parse_hex_rgb(accent_hex, (229.0, 77.0, 8.0));
    let accent_bright = parse_hex_rgb(accent_bright_hex, (255.0, 134.0, 58.0));

    if is_light {
        IconPalette {
            bg_top: shift_rgb(bg, 4.0),
            bg_bot: shift_rgb(bg, -14.0),
            card_top: shift_rgb(surf, 2.0),
            card_bot: shift_rgb(surf, -8.0),
            accent,
            accent_bright,
            is_light: true,
        }
    } else {
        IconPalette {
            bg_top: shift_rgb(surf, 6.0),
            bg_bot: shift_rgb(bg, -2.0),
            card_top: shift_rgb(surf, 20.0),
            card_bot: shift_rgb(surf, -4.0),
            accent,
            accent_bright,
            is_light: false,
        }
    }
}

pub fn preset_palette(theme: &str, accent_override: &str) -> IconPalette {
    let (bg, surf, def_acc, def_hi, is_light) = match theme {
        "liquid-glass" => ("#18212f", "#2e3c52", "#0a84ff", "#64d2ff", false),
        "paper-note" => ("#f4ecda", "#fffdf7", "#c2590c", "#ea7a22", true),
        "swiss-mono" => ("#09090b", "#1a1a1f", "#ff4500", "#ff7847", false),
        "ceramic-frost" => ("#e7edf5", "#ffffff", "#2563eb", "#38bdf8", true),
        "dark" => ("#0b0f17", "#162032", "#10b981", "#34d399", false),
        "light" => ("#eef2f6", "#ffffff", "#059669", "#10b981", true),
        "midnight" => ("#070a14", "#131c33", "#0284c7", "#38bdf8", false),
        _ => ("#0e0908", "#221511", "#e54d08", "#ff863a", false),
    };
    let (acc, acc_hi) = match accent_override {
        "ember" => ("#e54d08", "#ff863a"),
        "emerald" => ("#10b981", "#34d399"),
        "sky" => ("#0284c7", "#38bdf8"),
        "violet" => ("#7c3aed", "#a78bfa"),
        "rose" => ("#e11d48", "#fb7185"),
        "amber" => ("#d97706", "#fbbf24"),
        _ => (def_acc, def_hi),
    };
    build_icon_palette(bg, surf, acc, acc_hi, is_light)
}

pub fn render_theme_icon_rgba(size: u32, pal: IconPalette) -> Vec<u8> {
    let mut out = vec![0u8; (size * size * 4) as usize];
    let small = size <= 28;
    let ss: u32 = if size <= 36 { 3 } else { 2 };
    let inv_ss2 = 1.0 / ((ss * ss) as f32);
    let size_f = size as f32;
    let outer_r = if small { 0.485 } else { 0.46 };
    let aa = 1.3 / size_f;

    for y in 0..size {
        for x in 0..size {
            let mut ar = 0.0f32;
            let mut ag = 0.0f32;
            let mut ab = 0.0f32;
            let mut aa_acc = 0.0f32;

            for sy in 0..ss {
                let ny = ((y as f32 + (sy as f32 + 0.5) / ss as f32) / size_f) - 0.5;
                for sx in 0..ss {
                    let nx = ((x as f32 + (sx as f32 + 0.5) / ss as f32) / size_f) - 0.5;
                    let mut col = (0.0f32, 0.0f32, 0.0f32, 0.0f32);

                    let d_outer = sd_squircle(nx, ny, outer_r);
                    let outer_mask = 1.0 - smoothstep(-aa, aa, d_outer);

                    if outer_mask > 0.001 {
                        let grad_t = clamp(
                            (ny + outer_r) / (2.0 * outer_r) * 0.78
                                + (nx + outer_r) / (2.0 * outer_r) * 0.22,
                            0.0,
                            1.0,
                        );
                        let mut base_rgb = mix_rgb(pal.bg_top, pal.bg_bot, grad_t);
                        let bloom_d = ((nx + 0.20) * 1.1).hypot((ny + 0.24) * 1.1);
                        let bloom = (1.0 - smoothstep(0.0, 0.68, bloom_d))
                            * if pal.is_light { 0.14 } else { 0.22 };
                        base_rgb = mix_rgb(base_rgb, pal.accent_bright, bloom);

                        // Crisp perimeter stroke so dark icons stand out on dark taskbar
                        // and light icons anchor crisply on light Explorer/taskbar.
                        let rim_w = if small { 0.068 } else { 0.036 };
                        let rim_band = smoothstep(-rim_w, -0.004, d_outer);
                        if pal.is_light {
                            let border_col = (24.0, 34.0, 50.0);
                            base_rgb = mix_rgb(
                                base_rgb,
                                border_col,
                                rim_band * if small { 0.36 } else { 0.24 },
                            );
                        } else {
                            let top_bias = clamp((-ny + 0.22) / 0.72, 0.0, 1.0);
                            let rim_tint = mix_rgb((255.0, 255.0, 255.0), pal.accent_bright, 0.28);
                            let rim_strength = if small {
                                0.30 + 0.22 * top_bias
                            } else {
                                0.14 + 0.24 * top_bias
                            };
                            base_rgb = mix_rgb(base_rgb, rim_tint, rim_band * rim_strength);
                        }

                        col = alpha_over(col, base_rgb, outer_mask);

                        // Soft drop shadow for inner floating note card
                        if !small {
                            let d_sh = sd_round_rect(nx, ny - 0.032, 0.295, 0.295, 0.095);
                            let sh_a = (1.0 - smoothstep(-0.01, 0.10, d_sh))
                                * if pal.is_light { 0.16 } else { 0.42 };
                            if sh_a > 0.001 {
                                col = alpha_over(col, (0.0, 0.0, 0.0), sh_a * outer_mask);
                            }
                        }

                        // Inner floating note card
                        let card_half = if small { 0.31 } else { 0.295 };
                        let d_card = sd_round_rect(nx, ny - 0.005, card_half, card_half, 0.092);
                        let card_mask = 1.0 - smoothstep(-aa, aa, d_card);
                        if card_mask > 0.001 {
                            let ct = clamp((ny + 0.30) / 0.60, 0.0, 1.0);
                            let mut c_rgb = mix_rgb(pal.card_top, pal.card_bot, ct);
                            let c_rim = smoothstep(-0.028, -0.004, d_card)
                                * clamp((-ny + 0.12) / 0.45, 0.0, 1.0);
                            c_rgb = mix_rgb(
                                c_rgb,
                                (255.0, 255.0, 255.0),
                                c_rim * if pal.is_light { 0.55 } else { 0.20 },
                            );
                            if nx < -0.225 {
                                let strip_a = 1.0 - smoothstep(-0.236, -0.220, nx);
                                let s_col = mix_rgb(pal.accent_bright, pal.accent, ct);
                                c_rgb = mix_rgb(c_rgb, s_col, strip_a * 0.94);
                            }
                            col = alpha_over(col, c_rgb, card_mask * outer_mask);
                        }

                        // Top-center pin emblem
                        let pin_y = if small { -0.305 } else { -0.285 };
                        let d_pin_c = nx.hypot(ny - pin_y);
                        if !small {
                            let pin_glow = (1.0 - smoothstep(0.02, 0.12, d_pin_c)) * 0.34;
                            if pin_glow > 0.001 {
                                col = alpha_over(col, pal.accent_bright, pin_glow * outer_mask);
                            }
                        }
                        let pin_r = if small { 0.052 } else { 0.048 };
                        let pin_mask = 1.0 - smoothstep(-aa, aa, d_pin_c - pin_r);
                        if pin_mask > 0.001 {
                            let pt = clamp((ny - pin_y + pin_r) / (2.0 * pin_r), 0.0, 1.0);
                            let p_rgb = mix_rgb((255.0, 248.0, 240.0), pal.accent, pt * 0.80);
                            col = alpha_over(col, p_rgb, pin_mask * outer_mask);
                        }

                        // Sculpted rounded checkmark
                        let stroke_r = if small { 0.046 } else { 0.039 };
                        let d_c1 = sd_segment(nx, ny, -0.135, 0.004, -0.032, 0.102);
                        let d_c2 = sd_segment(nx, ny, -0.032, 0.102, 0.162, -0.095);
                        let d_chk = d_c1.min(d_c2) - stroke_r;
                        if !small {
                            let chk_glow = (1.0 - smoothstep(0.0, 0.085, d_chk)) * 0.22;
                            if chk_glow > 0.001 {
                                col = alpha_over(col, pal.accent_bright, chk_glow * outer_mask);
                            }
                        }
                        let chk_mask = 1.0 - smoothstep(-aa, aa, d_chk);
                        if chk_mask > 0.001 {
                            let kt = clamp((nx + 0.15) / 0.32, 0.0, 1.0);
                            let mut k_rgb = mix_rgb(pal.accent, pal.accent_bright, kt);
                            if small && !pal.is_light {
                                k_rgb = mix_rgb(k_rgb, (255.0, 255.0, 255.0), 0.14);
                            } else {
                                let k_hi = smoothstep(-stroke_r * 0.9, -stroke_r * 0.2, d_chk) * 0.18;
                                k_rgb = mix_rgb(k_rgb, (255.0, 255.0, 255.0), k_hi);
                            }
                            col = alpha_over(col, k_rgb, chk_mask * outer_mask);
                        }

                        // Bottom progress indicator pill (omit on tiny <=20px to keep silhouette clean)
                        if size > 20 {
                            let d_track = sd_round_rect(nx, ny - 0.205, 0.175, 0.024, 0.024);
                            let tr_mask = 1.0 - smoothstep(-aa, aa, d_track);
                            if tr_mask > 0.001 {
                                let tr_col = if pal.is_light {
                                    (30.0, 41.0, 59.0)
                                } else {
                                    (255.0, 255.0, 255.0)
                                };
                                col = alpha_over(
                                    col,
                                    tr_col,
                                    tr_mask * if pal.is_light { 0.14 } else { 0.18 } * outer_mask,
                                );
                            }
                            let d_fill = sd_round_rect(nx + 0.048, ny - 0.205, 0.127, 0.024, 0.024);
                            let fl_mask = 1.0 - smoothstep(-aa, aa, d_fill);
                            if fl_mask > 0.001 {
                                let ft = clamp((nx + 0.175) / 0.255, 0.0, 1.0);
                                let fl_rgb = mix_rgb(pal.accent, pal.accent_bright, ft);
                                col = alpha_over(col, fl_rgb, fl_mask * outer_mask);
                            }
                        }
                    }

                    ar += col.0 * col.3;
                    ag += col.1 * col.3;
                    ab += col.2 * col.3;
                    aa_acc += col.3;
                }
            }

            let idx = ((y * size + x) * 4) as usize;
            let a_final = aa_acc * inv_ss2;
            if a_final > 1e-6 {
                out[idx] = clamp(ar / aa_acc, 0.0, 255.0).round() as u8;
                out[idx + 1] = clamp(ag / aa_acc, 0.0, 255.0).round() as u8;
                out[idx + 2] = clamp(ab / aa_acc, 0.0, 255.0).round() as u8;
                out[idx + 3] = clamp(a_final * 255.0, 0.0, 255.0).round() as u8;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_distinct_live_theme_icons_fast() {
        let ember = render_theme_icon_rgba(32, preset_palette("ember", "theme"));
        let glass = render_theme_icon_rgba(32, preset_palette("liquid-glass", "theme"));
        let paper = render_theme_icon_rgba(32, preset_palette("paper-note", "theme"));
        assert_eq!(ember.len(), 32 * 32 * 4);
        assert_eq!(glass.len(), 32 * 32 * 4);
        assert_eq!(paper.len(), 32 * 32 * 4);
        assert_ne!(ember, glass);
        assert_ne!(ember, paper);
        // Center pixel should be opaque
        let center = ((16 * 32 + 16) * 4) as usize;
        assert!(ember[center + 3] > 240);
        // Corner pixel should be transparent (squircle)
        assert_eq!(ember[3], 0);
    }
}

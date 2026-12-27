//! Hinweis im Spiel: kurzer Ton und/oder kleine Einblendung oben in der Mitte.
//!
//! Die Einblendung nimmt weder Fokus noch Klicks an und ist von Bildschirmaufnahmen
//! ausgenommen, landet also nicht im Clip. Über einem Spiel im exklusiven Vollbild zeigt
//! Windows sie nicht; dafür gibt es den Ton.

use std::{
    cell::RefCell,
    sync::{mpsc, OnceLock},
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Foundation::{COLORREF, HWND, LPARAM, LRESULT, RECT, WPARAM},
        Graphics::Gdi::{
            BeginPaint, CreateFontW, CreateSolidBrush, DeleteObject, DrawTextW, EndPaint, FillRect, InvalidateRect, SelectObject, SetBkMode, SetTextColor,
            CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DT_LEFT, DT_SINGLELINE, DT_VCENTER, FW_SEMIBOLD, OUT_DEFAULT_PRECIS, PAINTSTRUCT, TRANSPARENT,
        },
        Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT},
        System::LibraryLoader::GetModuleHandleW,
        UI::{
            HiDpi::GetDpiForSystem,
            WindowsAndMessaging::{
                CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetClientRect, GetSystemMetrics, PeekMessageW, RegisterClassW,
                SetLayeredWindowAttributes, SetWindowDisplayAffinity, ShowWindow, LWA_ALPHA, MSG, PM_REMOVE, SM_CXSCREEN, SW_SHOWNOACTIVATE,
                WDA_EXCLUDEFROMCAPTURE, WM_PAINT, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
            },
        },
    },
};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Off,
    Sound,
    Overlay,
    Both,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Kill,
    Death,
    /// Der Clip ist gespeichert.
    Saved,
    /// Die Aufnahme ist stehen geblieben und startet neu.
    Stopped,
}

impl Kind {
    fn text(self) -> &'static str {
        match self {
            Kind::Kill => "Kill erkannt",
            Kind::Death => "Tod erkannt",
            Kind::Saved => "Clip gespeichert",
            Kind::Stopped => "Aufnahme angehalten, startet neu",
        }
    }

    /// Farbe des Streifens als 0x00BBGGRR.
    fn color(self) -> u32 {
        match self {
            Kind::Kill => 0x00FF_840A,
            Kind::Death => 0x0098_8E8E,
            Kind::Saved => 0x0058_D130,
            Kind::Stopped => 0x003A_45FF,
        }
    }

    /// Töne als (Hertz, Millisekunden).
    fn tones(self) -> &'static [(f32, u32)] {
        match self {
            Kind::Kill => &[(880.0, 90)],
            Kind::Death => &[(440.0, 90)],
            Kind::Saved => &[(660.0, 70), (990.0, 110)],
            Kind::Stopped => &[(520.0, 140), (390.0, 140), (290.0, 220)],
        }
    }
}

const RATE: u32 = 22_050;
const VOLUME: f32 = 0.22;
const SHOW_FOR: Duration = Duration::from_millis(1800);

/// Kleine WAV-Datei im Speicher: 16 Bit, mono. Weich ein- und ausgeblendet, sonst knackt es.
fn wav(tones: &[(f32, u32)]) -> Vec<u8> {
    let mut samples: Vec<i16> = Vec::new();
    for &(hertz, millis) in tones {
        let count = RATE * millis / 1000;
        for i in 0..count {
            let edge = (i.min(count - i) as f32 / (RATE as f32 * 0.008)).min(1.0);
            let wave = (i as f32 / RATE as f32 * hertz * std::f32::consts::TAU).sin();
            samples.push((wave * edge * VOLUME * i16::MAX as f32) as i16);
        }
    }
    let size = samples.len() as u32 * 2;
    let mut out = Vec::with_capacity(44 + size as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + size).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&RATE.to_le_bytes());
    out.extend_from_slice(&(RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&size.to_le_bytes());
    out.extend(samples.iter().flat_map(|s| s.to_le_bytes()));
    out
}

fn play(kind: Kind) {
    // Windows spielt im Hintergrund weiter: Die Daten müssen dauerhaft liegen bleiben.
    static SOUNDS: OnceLock<[Vec<u8>; 4]> = OnceLock::new();
    let sounds = SOUNDS.get_or_init(|| [Kind::Kill, Kind::Death, Kind::Saved, Kind::Stopped].map(|kind| wav(kind.tones())));
    unsafe {
        let _ = PlaySoundW(PCWSTR(sounds[kind as usize].as_ptr().cast()), None, SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
    }
}

pub fn show(mode: Mode, kind: Kind) {
    if matches!(mode, Mode::Sound | Mode::Both) {
        play(kind);
    }
    if matches!(mode, Mode::Overlay | Mode::Both) {
        static OVERLAY: OnceLock<Option<mpsc::Sender<Kind>>> = OnceLock::new();
        let sender = OVERLAY.get_or_init(|| {
            let (tx, rx) = mpsc::channel();
            thread::Builder::new().name("hinweis".into()).spawn(move || overlay_thread(rx)).ok().map(|_| tx)
        });
        if let Some(sender) = sender {
            let _ = sender.send(kind);
        }
    }
}

thread_local! {
    static CURRENT: RefCell<Kind> = const { RefCell::new(Kind::Kill) };
}

fn scaled(value: i32) -> i32 {
    value * unsafe { GetDpiForSystem() }.max(96) as i32 / 96
}

unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if msg != WM_PAINT {
        return DefWindowProcW(hwnd, msg, wparam, lparam);
    }
    let kind = CURRENT.with(|current| *current.borrow());
    let mut paint = PAINTSTRUCT::default();
    let dc = BeginPaint(hwnd, &mut paint);
    let mut area = RECT::default();
    let _ = GetClientRect(hwnd, &mut area);
    let fill = |rect: &RECT, color: u32| {
        let brush = CreateSolidBrush(COLORREF(color));
        FillRect(dc, rect, brush);
        let _ = DeleteObject(brush.into());
    };
    fill(&area, 0x001E_1C1C);
    fill(&RECT { right: scaled(4), ..area }, kind.color());
    let font = CreateFontW(
        -scaled(16), 0, 0, 0, FW_SEMIBOLD.0 as i32, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, 0, w!("Segoe UI"),
    );
    let previous = SelectObject(dc, font.into());
    SetBkMode(dc, TRANSPARENT);
    SetTextColor(dc, COLORREF(0x00FF_FFFF));
    let mut text: Vec<u16> = kind.text().encode_utf16().collect();
    let mut inner = RECT { left: scaled(18), ..area };
    DrawTextW(dc, &mut text, &mut inner, DT_LEFT | DT_VCENTER | DT_SINGLELINE);
    SelectObject(dc, previous);
    let _ = DeleteObject(font.into());
    let _ = EndPaint(hwnd, &paint);
    LRESULT(0)
}

unsafe fn open_window() -> windows::core::Result<HWND> {
    let instance = GetModuleHandleW(None)?.into();
    let class = w!("FibDesktopHinweis");
    // Beim zweiten Mal gibt es die Klasse schon – der Fehler ist dann egal.
    RegisterClassW(&WNDCLASSW { lpfnWndProc: Some(window_proc), hInstance: instance, lpszClassName: class, ..Default::default() });
    let (width, height) = (scaled(300), scaled(44));
    let hwnd = CreateWindowExW(
        WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED,
        class, w!("FIB Hinweis"), WS_POPUP, (GetSystemMetrics(SM_CXSCREEN) - width) / 2, scaled(48), width, height, None, None, Some(instance), None,
    )?;
    let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 235, LWA_ALPHA);
    let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    Ok(hwnd)
}

/// Das Fenster gibt es nur, solange etwas zu sehen ist: Eines, das keine Nachrichten
/// abholt, bremst andere Programme aus.
fn overlay_thread(notices: mpsc::Receiver<Kind>) {
    while let Ok(first) = notices.recv() {
        CURRENT.with(|current| *current.borrow_mut() = first);
        unsafe {
            let Ok(hwnd) = open_window() else { continue };
            let mut until = Instant::now() + SHOW_FOR;
            while Instant::now() < until {
                if let Ok(next) = notices.try_recv() {
                    CURRENT.with(|current| *current.borrow_mut() = next);
                    until = Instant::now() + SHOW_FOR;
                    let _ = InvalidateRect(Some(hwnd), None, true);
                }
                let mut message = MSG::default();
                while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                    DispatchMessageW(&message);
                }
                thread::sleep(Duration::from_millis(30));
            }
            let _ = DestroyWindow(hwnd);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_is_well_formed_and_quiet() {
        let data = wav(Kind::Saved.tones());
        assert_eq!((&data[..4], &data[8..16], &data[36..40]), (&b"RIFF"[..], &b"WAVEfmt "[..], &b"data"[..]));
        assert_eq!(u32::from_le_bytes(data[4..8].try_into().unwrap()) as usize, data.len() - 8);
        assert_eq!(u32::from_le_bytes(data[40..44].try_into().unwrap()) as usize, data.len() - 44);
        let peak = data[44..].chunks(2).map(|b| i16::from_le_bytes([b[0], b[1]]).unsigned_abs()).max().unwrap();
        assert!((5000..8000).contains(&peak), "{peak}");
        // Beginnt und endet leise, sonst knackt es.
        assert_eq!(&data[44..46], &[0, 0]);
    }
}

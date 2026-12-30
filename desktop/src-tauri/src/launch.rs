//! Spielstart per Knopf: bremsende Programme schließen, dann Self-Clip, Discord und
//! FiveM starten.

use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use windows::{
    core::BOOL,
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, WPARAM},
        System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE},
        UI::WindowsAndMessaging::{EnumWindows, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, WM_CLOSE},
    },
};

use crate::{recorder, resources, settings::Clipper, AppState};

/// Läuft meist nur unsichtbar neben der Uhr, bremst aber trotzdem.
const BACKGROUND: [&str; 9] =
    ["medal.exe", "wallpaper32.exe", "wallpaper64.exe", "ms-teams.exe", "spotify.exe", "battle.net.exe", "eadesktop.exe", "upc.exe", "galaxyclient.exe"];

/// Nie anbieten: Windows selbst, das Spiel und was es braucht (Launcher, Sprachchat, Grafiktreiber).
const PROTECTED: [&str; 20] = [
    "fib-desktop", "explorer", "applicationframehost", "systemsettings", "textinputhost", "searchhost", "startmenuexperiencehost",
    "shellexperiencehost", "lockapp", "taskmgr", "msedgewebview2", "fivem", "discord", "steam", "epicgames", "rockstar", "launcher.exe",
    "nvidia", "radeonsoftware", "ffmpeg",
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Program {
    exe: String,
    memory_bytes: u64,
}

#[derive(Debug, Serialize)]
pub struct Step {
    label: String,
    ok: bool,
    note: String,
}

fn step(label: &str, ok: bool, note: impl Into<String>) -> Step {
    Step { label: label.into(), ok, note: note.into() }
}

fn is_protected(exe: &str, clipper: Clipper) -> bool {
    PROTECTED.iter().any(|name| exe.starts_with(name))
        || exe.starts_with("ts3client")
        || exe.starts_with("teamspeak")
        || (clipper == Clipper::Medal && exe.starts_with("medal"))
}

/// Sichtbare Fenster mit Titel und ihr Prozess.
fn windows() -> Vec<(HWND, u32)> {
    unsafe extern "system" fn visit(window: HWND, list: LPARAM) -> BOOL {
        let list = unsafe { &mut *(list.0 as *mut Vec<(HWND, u32)>) };
        if unsafe { IsWindowVisible(window).as_bool() && GetWindowTextLengthW(window) > 0 } {
            let mut pid = 0;
            unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
            list.push((window, pid));
        }
        true.into()
    }
    let mut list: Vec<(HWND, u32)> = Vec::new();
    let _ = unsafe { EnumWindows(Some(visit), LPARAM(&mut list as *mut _ as isize)) };
    list
}

/// Laufende Prozesse als (ID, kleingeschriebener Dateiname).
fn processes() -> Vec<(u32, String)> {
    resources::processes().into_iter().map(|p| (p.pid, p.name.to_ascii_lowercase())).collect()
}

/// Programme, die gerade laufen und geschlossen werden dürfen; die größten zuerst.
pub fn programs(clipper: Clipper) -> Vec<Program> {
    let shown: HashSet<u32> = windows().into_iter().map(|(_, pid)| pid).collect();
    let all = processes();
    let names: HashSet<&String> =
        all.iter().filter(|(pid, exe)| (shown.contains(pid) || BACKGROUND.contains(&exe.as_str())) && !is_protected(exe, clipper)).map(|(_, exe)| exe).collect();
    let mut memory: HashMap<&String, u64> = HashMap::new();
    for (pid, exe) in all.iter().filter(|(_, exe)| names.contains(exe)) {
        *memory.entry(exe).or_default() += resources::times_and_memory(*pid).map_or(0, |(_, bytes)| bytes);
    }
    let mut programs: Vec<Program> = memory.into_iter().map(|(exe, memory_bytes)| Program { exe: exe.clone(), memory_bytes }).collect();
    programs.sort_by_key(|program| std::cmp::Reverse(program.memory_bytes));
    programs
}

/// Bittet Programme, sich zu schließen, und liefert die, die danach noch laufen (meist wegen
/// einer Rückfrage). Beendet wird nur, was von Anfang an kein Fenster hatte oder als reines
/// Hintergrundprogramm bekannt ist: Alles andere könnte gerade noch speichern.
fn close(wanted: &HashSet<String>) -> Vec<String> {
    let running = || processes().into_iter().filter(|(_, exe)| wanted.contains(exe)).collect::<Vec<_>>();
    let targets: HashSet<u32> = running().into_iter().map(|(pid, _)| pid).collect();
    let before = windows();
    let had_window: HashSet<String> = running().into_iter().filter(|(pid, _)| before.iter().any(|(_, other)| other == pid)).map(|(_, exe)| exe).collect();
    for (window, pid) in before {
        if targets.contains(&pid) {
            let _ = unsafe { PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)) };
        }
    }
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(6) && !running().is_empty() {
        thread::sleep(Duration::from_millis(250));
    }
    let left = running();
    let shown: HashSet<u32> = windows().into_iter().map(|(_, pid)| pid).collect();
    let may_end = |exe: &String| !had_window.contains(exe) || BACKGROUND.contains(&exe.as_str());
    let mut open: Vec<String> = left.iter().filter(|(pid, exe)| shown.contains(pid) || !may_end(exe)).map(|(_, exe)| exe.clone()).collect();
    for (pid, exe) in &left {
        if open.contains(exe) {
            continue;
        }
        let ended = unsafe {
            OpenProcess(PROCESS_TERMINATE, false, *pid).is_ok_and(|process| {
                let ended = TerminateProcess(process, 0).is_ok();
                let _ = CloseHandle(process);
                ended
            })
        };
        // Kann sich inzwischen selbst beendet haben; das ist kein Fehler.
        if !ended && processes().iter().any(|(other, name)| other == pid && name == exe) {
            open.push(exe.clone());
        }
    }
    open.sort();
    open.dedup();
    open
}

fn classes(path: &str) -> Option<winreg::RegKey> {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(format!(r"Software\Classes\{path}")).ok()
}

/// Programmpfad aus einem Registry-Befehl wie `"C:\…\FiveM.exe" "%1"`.
fn command_path(command: &str) -> Option<PathBuf> {
    let path = command.strip_prefix('"')?.split('"').next()?;
    path.to_ascii_lowercase().ends_with(".exe").then(|| PathBuf::from(path))
}

fn fivem_path() -> Option<PathBuf> {
    let registered = classes(r"fivem\shell\open\command").and_then(|key| key.get_value::<String, _>("").ok()).and_then(|command| command_path(&command));
    let default = std::env::var_os("LOCALAPPDATA").map(|dir| PathBuf::from(dir).join(r"FiveM\FiveM.exe"));
    [registered, default].into_iter().flatten().find(|path| path.is_file())
}

pub fn start(app: &AppHandle, exes: Vec<String>) -> Vec<Step> {
    let state = app.state::<AppState>();
    let settings = state.settings.lock().unwrap().clone();
    let mut steps = Vec::new();

    let wanted: HashSet<String> = exes.into_iter().map(|exe| exe.to_ascii_lowercase()).filter(|exe| !is_protected(exe, settings.clipper)).collect();
    if !wanted.is_empty() {
        let open = close(&wanted);
        let note = if open.is_empty() { "geschlossen".into() } else { format!("Noch offen: {}. Bitte selbst schließen.", open.join(", ")) };
        steps.push(step("Andere Programme", open.is_empty(), note));
    }

    steps.push(if settings.clipper != Clipper::SelfClip {
        step("FIB Self-Clip", true, "Sie nutzen ein anderes Clip-Programm")
    } else if state.recorder.is_running(app) {
        step("FIB Self-Clip", true, "läuft")
    } else if !recorder::ffmpeg_path(app).is_some_and(|path| path.exists()) {
        step("FIB Self-Clip", false, "Bitte zuerst in den Einstellungen einrichten.")
    } else {
        match state.recorder.start(app, &settings.self_clip) {
            Ok(_) => step("FIB Self-Clip", true, "gestartet"),
            Err(error) => step("FIB Self-Clip", false, error),
        }
    });

    let running = processes();
    let is_running = |name: &str| running.iter().any(|(_, exe)| exe == name);
    let opened = |result: Result<(), tauri_plugin_opener::Error>, label| match result {
        Ok(()) => step(label, true, "gestartet"),
        Err(error) => step(label, false, error.to_string()),
    };
    steps.push(if is_running("discord.exe") {
        step("Discord", true, "läuft")
    } else if classes("discord").is_none() {
        step("Discord", false, "nicht installiert")
    } else {
        opened(app.opener().open_url("discord://", None::<&str>), "Discord")
    });
    steps.push(if is_running("fivem.exe") {
        step("FiveM", true, "läuft")
    } else {
        match fivem_path() {
            Some(path) => opened(app.opener().open_path(path.to_string_lossy(), None::<&str>), "FiveM"),
            None => step("FiveM", false, "nicht gefunden"),
        }
    });
    steps
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_offers_what_the_game_needs() {
        for exe in ["explorer.exe", "fivem_b3889_gtaprocess.exe", "discord.exe", "steamwebhelper.exe", "ts3client_win64.exe", "fib-desktop.exe", "launcher.exe"] {
            assert!(is_protected(exe, Clipper::SelfClip), "{exe}");
        }
        assert!(is_protected("medal.exe", Clipper::Medal) && !is_protected("medal.exe", Clipper::SelfClip) && !is_protected("chrome.exe", Clipper::Medal));
    }

    #[test]
    fn reads_the_program_from_a_registry_command() {
        assert_eq!(command_path(r#""C:\Spiele\FiveM.exe" "%1""#), Some(PathBuf::from(r"C:\Spiele\FiveM.exe")));
        assert_eq!(command_path("cmd /c x"), None);
    }

    /// Schließt nur das selbst gestartete Testprogramm: eine Kopie von `ping.exe` ohne Fenster.
    #[test]
    fn ends_only_the_chosen_background_program() {
        use std::os::windows::process::CommandExt;
        let copy = std::env::temp_dir().join(format!("fib-close-test-{}.exe", std::process::id()));
        std::fs::copy(r"C:\Windows\System32\ping.exe", &copy).unwrap();
        let mut child = std::process::Command::new(&copy).args(["-n", "60", "127.0.0.1"]).creation_flags(0x0800_0000).spawn().unwrap();
        let name = copy.file_name().unwrap().to_string_lossy().to_ascii_lowercase();
        assert!(close(&HashSet::from([name])).is_empty());
        assert!(child.try_wait().unwrap().is_some() || child.wait().is_ok());
        let _ = std::fs::remove_file(copy);
    }

    #[test]
    #[ignore]
    fn lists_running_programs() {
        println!("{:#?} FiveM gefunden: {}", programs(Clipper::SelfClip), fivem_path().is_some());
    }
}

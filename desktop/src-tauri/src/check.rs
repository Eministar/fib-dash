//! PC-Check: testet die ganze Kette der Kill-Clips (Aufnahme, Ton, Schnitt, Erkennung,
//! Upload) mit einer echten kurzen Aufnahme und sagt, was nicht stimmt. Veröffentlicht nichts.

use std::{
    path::{Path, PathBuf},
    sync::{atomic::Ordering, Arc},
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    api,
    killclip::{self, ocr, plan, render, screen},
    media, recorder,
    settings::{Clipper, Settings},
    AppState,
};

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Ok,
    Warn,
    Error,
}

#[derive(Clone, Debug, Serialize)]
pub struct Step {
    id: &'static str,
    title: &'static str,
    state: State,
    text: String,
}

type Outcome = (State, String);

const TEST_SECONDS: u32 = 6;

/// Prüft alles nacheinander; jedes Ergebnis geht sofort als `pc-check` ans Fenster.
pub fn run(app: &AppHandle) -> Result<Vec<Step>, String> {
    let state = app.state::<AppState>();
    if state.capturing.swap(true, Ordering::SeqCst) {
        return Err("Gerade wird ein Clip gespeichert. Bitte gleich noch einmal versuchen.".into());
    }
    let settings = state.settings.lock().unwrap().clone();
    let recording = record(app, &settings);
    state.capturing.store(false, Ordering::SeqCst);

    let mut steps = Vec::new();
    let mut report = |id, title, (state, text): Outcome| {
        let step = Step { id, title, state, text };
        let _ = app.emit("pc-check", &step);
        steps.push(step);
    };
    let clip = match recording {
        Ok((clip, outcome)) => {
            report("recording", "Aufnahme", outcome);
            Some(clip)
        }
        Err(error) => {
            report("recording", "Aufnahme", (State::Error, error));
            None
        }
    };
    const SKIPPED: &str = "Nicht geprüft, weil die Testaufnahme fehlt.";
    report("sound", "Ton", clip.as_ref().map_or((State::Warn, SKIPPED.into()), |clip| sound(app, &settings, clip)));
    let cut = clip.as_ref().map(|clip| cut(clip));
    report("cut", "Schnitt", match &cut {
        None => (State::Warn, SKIPPED.into()),
        Some(Ok((_, took))) => (State::Ok, format!("Drei Sekunden Video in {} geschnitten.", seconds(*took))),
        Some(Err(error)) => (State::Error, format!("Windows kann den Clip nicht schneiden: {error}")),
    });
    report("detection", "Erkennung", detection(app, &settings).unwrap_or_else(|error| (State::Error, error)));
    let sample = cut.and_then(Result::ok).map(|(path, _)| path);
    let uploaded = tauri::async_runtime::block_on(upload(app, sample.as_deref()));
    report("upload", "Upload", uploaded.unwrap_or_else(|error| (State::Error, explain_upload_error(error))));

    if let Some(sample) = sample {
        let _ = std::fs::remove_file(sample);
    }
    // Self-Clip schreibt genau diese Datei; Aufnahmen anderer Programme rührt der Check nicht an.
    if let (Some(clip), Clipper::SelfClip) = (clip, settings.clipper) {
        let _ = std::fs::remove_file(clip);
    }
    Ok(steps)
}

fn seconds(duration: Duration) -> String {
    format!("{:.1} s", duration.as_secs_f64()).replace('.', ",")
}

fn record(app: &AppHandle, settings: &Settings) -> Result<(PathBuf, Outcome), String> {
    if settings.clipper != Clipper::SelfClip {
        let program = match settings.clipper {
            Clipper::Nvidia => "NVIDIA Instant Replay",
            Clipper::Amd => "AMD Instant Replay",
            _ => "Medal",
        };
        let clip = crate::save_clip_now(app, settings).map_err(|error| {
            format!("{program} hat keinen Clip gespeichert. Läuft die Aufnahme dort, und stimmt die Speichertaste in den Einstellungen? ({error})")
        })?;
        return match media::duration_seconds(&clip) {
            Some(length) if length >= 4.0 => Ok((clip, (State::Ok, format!("{program} speichert ({length:.0} s). Die Testaufnahme liegt in Ihrem Clip-Ordner.")))),
            _ => Err(format!("Die Aufnahme von {program} ist leer oder nicht lesbar.")),
        };
    }

    let recorder = &app.state::<AppState>().recorder;
    let status = recorder.status(app);
    if !status.installed {
        return Err("FIB Self-Clip ist noch nicht eingerichtet. Das geht in den Einstellungen unter „Bodycam“.".into());
    }
    if !status.running {
        return Err(format!("FIB Self-Clip nimmt nicht auf. {}", status.error.unwrap_or_default()));
    }
    // Kurz nach dem Start ist der Puffer noch leer.
    let deadline = Instant::now() + Duration::from_secs(15);
    while recorder.status(app).buffered_seconds < TEST_SECONDS + 4 && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(500));
    }
    let (clip, end) = recorder.save(app, TEST_SECONDS, &std::env::temp_dir().join("fib-pc-check"))?;
    let length = media::duration_seconds(&clip).ok_or("Die Testaufnahme ist nicht lesbar.")?;
    let encoder = status.encoder.unwrap_or_default();
    // Beim Speichern wartet die App, bis die Aufnahme aufgeholt hat. Schafft sie das nicht, hinkt sie hinterher.
    let behind = end.elapsed().unwrap_or_default();
    let outcome = if length < TEST_SECONDS as f64 - 2.0 || behind > Duration::from_secs(8) {
        (State::Warn, format!("Die Aufnahme kommt nicht hinterher ({encoder}). Wählen Sie eine niedrigere Aufnahmequalität oder lassen Sie die automatische Qualität eingeschaltet."))
    } else if !recorder.uses_hardware() {
        (State::Warn, "Es nimmt der Prozessor auf, weil die Grafikkarte keinen passenden Encoder bietet. Das kostet im Spiel Leistung. Oft hilft ein neuer Grafiktreiber.".into())
    } else if let Some(reduced) = status.reduced {
        (State::Warn, format!("Läuft über {encoder}. Die Qualität wurde automatisch auf {reduced} gesenkt, weil der PC nicht mitkam."))
    } else {
        (State::Ok, format!("Läuft über {encoder}."))
    };
    Ok((clip, outcome))
}

/// Lautester Wert in dB aus der Ausgabe von ffmpegs `volumedetect`.
fn max_volume(log: &str) -> Option<f64> {
    log.lines().rev().find_map(|line| line.split("max_volume:").nth(1)?.trim().strip_suffix("dB")?.trim().parse().ok())
}

fn sound(app: &AppHandle, settings: &Settings, clip: &Path) -> Outcome {
    if settings.clipper == Clipper::SelfClip && !settings.self_clip.audio {
        return (State::Warn, "„Spielton aufnehmen“ ist ausgeschaltet. In Ihren Clips fehlt der Ton aus dem Spiel.".into());
    }
    if !render::has_audio(clip) {
        return (State::Error, "Die Aufnahme hat keine Tonspur.".into());
    }
    let Some(ffmpeg) = recorder::ffmpeg_path(app).filter(|path| path.exists()) else {
        return (State::Ok, "Tonspur vorhanden. Die Lautstärke lässt sich nur mit FIB Self-Clip messen.".into());
    };
    let game = recorder::find_game_pid().is_some();
    let source = app.state::<AppState>().recorder.status(app).audio_source.filter(|_| settings.clipper == Clipper::SelfClip);
    match recorder::measure_volume(&ffmpeg, clip).as_deref().and_then(max_volume) {
        Some(volume) if volume > -60.0 => (State::Ok, format!("Ton ist zu hören{}.", source.map(|s| format!(" (Quelle: {s})")).unwrap_or_default())),
        Some(_) if game => (State::Warn, "Die Tonspur ist still. Ist das Spiel stumm geschaltet oder gerade nichts zu hören?".into()),
        Some(_) => (State::Warn, "Die Tonspur ist still. Starten Sie FiveM und prüfen Sie noch einmal, während im Spiel etwas zu hören ist.".into()),
        None => (State::Warn, "Die Lautstärke war nicht messbar.".into()),
    }
}

fn cut(clip: &Path) -> Result<(PathBuf, Duration), String> {
    let length = media::duration_seconds(clip).ok_or("Länge nicht lesbar")?;
    let output = plan::Output { ranges: vec![((length - 3.0).max(0.0), length)], kills: 1, video_bitrate: 4_000_000, height: 720, fps: 30 };
    let started = Instant::now();
    let path = render::render(clip, length, &output, &std::env::temp_dir().join("fib-pc-check"), "schnitt.mp4")?;
    Ok((path, started.elapsed()))
}

fn detection(app: &AppHandle, settings: &Settings) -> Result<Outcome, String> {
    let config = &settings.kill_clip;
    let Some(region) = config.killfeed else {
        return Ok(if config.use_marker {
            (State::Warn, "Es zählt nur der Kill-Marker am Fadenkreuz. Mit eingerichtetem Kill-Feed ist die Erkennung zuverlässiger und kennt die Namen.".into())
        } else {
            (State::Error, "Der Kill-Feed ist noch nicht eingerichtet.".into())
        });
    };
    let ocr = ocr::Ocr::new()?;
    let shot = screen::with_screen(|screen| screen.screenshot());
    if !app.state::<AppState>().kill_clips.is_watching() {
        screen::release();
    }
    let shot = shot.map_err(|error| format!("Der Bildschirm ist nicht lesbar: {error}"))?;
    if shot.bgra.chunks_exact(4).all(|pixel| pixel[..3].iter().all(|&value| value < 8)) {
        return Ok((State::Error, "Windows liefert nur ein schwarzes Bild. Stellen Sie FiveM auf „Randloses Fenster“.".into()));
    }
    if let Some(saved) = killclip::saved_reference(app) {
        if (saved.width, saved.height) != (shot.width, shot.height) {
            return Ok((State::Error, format!(
                "Eingerichtet wurde bei {}×{}, der Bildschirm hat jetzt {}×{}. Bitte richten Sie den Kill-Feed neu ein.",
                saved.width, saved.height, shot.width, shot.height
            )));
        }
        if killclip::test_killfeed(app, region)?.kills.is_empty() {
            return Ok((State::Warn, "Auf dem Bild Ihrer Einrichtung ist keine Kill-Meldung lesbar. Bitte richten Sie den Kill-Feed neu ein.".into()));
        }
    }
    let crop = shot.crop(region).ok_or("Der Kill-Feed-Bereich liegt außerhalb des Bildschirms. Bitte neu einrichten.")?;
    let started = Instant::now();
    ocr.read_feed(&crop)?;
    let took = started.elapsed();
    Ok(if took > Duration::from_millis(900) {
        (State::Warn, format!("Funktioniert, aber das Lesen dauert {}. Kurz sichtbare Meldungen können verloren gehen.", seconds(took)))
    } else if recorder::find_game_pid().is_none() {
        (State::Ok, "Kill-Feed ist lesbar. FiveM läuft gerade nicht, gezählt wird erst im Spiel.".into())
    } else {
        (State::Ok, "Kill-Feed ist lesbar, FiveM läuft.".into())
    })
}

async fn upload(app: &AppHandle, sample: Option<&Path>) -> Result<Outcome, String> {
    let client = app.state::<AppState>().client.clone();
    let target = killclip::fetch_target(&client).await?;
    let Some(channel) = target.channel else {
        return Ok((State::Error, target.reason.unwrap_or_else(|| "Es gibt noch kein Ziel für Ihre Clips.".into())));
    };
    let Some(sample) = sample else {
        return Ok((State::Warn, format!("Das Ziel „{}“ ist erreichbar. Der Upload selbst braucht eine Testaufnahme.", channel.name)));
    };
    let started = Instant::now();
    let upload_id = api::upload_file(&client, sample, Arc::default(), |_| {}).await?;
    let took = started.elapsed();
    let result: Value = api::call(&client, "POST", "/api/desktop/kill-clips/test", Some(json!({ "uploadId": upload_id }))).await?;
    let megabytes = result.get("bytes").and_then(Value::as_f64).unwrap_or(0.0) / 1_048_576.0;
    let speed = megabytes / took.as_secs_f64().max(0.1);
    let text = format!("Testupload klappt ({} für {megabytes:.1} MB), Ziel: {}. Veröffentlicht wurde nichts.", seconds(took), channel.name);
    Ok(if speed < 0.15 { (State::Warn, format!("{text} Die Verbindung ist langsam, große Clips brauchen einige Minuten.")) } else { (State::Ok, text) })
}

fn explain_upload_error(error: String) -> String {
    match error.as_str() {
        api::UNAUTHORIZED => "Sie sind nicht mehr angemeldet. Bitte melden Sie sich neu an.".into(),
        "Keine Berechtigung" => "Ihr Konto darf keine Clips hochladen. Ein Admin muss Ihnen im Dashboard das Recht zum Verwalten von Ermittlungen geben.".into(),
        _ => error,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_loudest_value() {
        let log = "[Parsed_volumedetect_0 @ 0x1] mean_volume: -30.1 dB\n[Parsed_volumedetect_0 @ 0x1] max_volume: -12.4 dB\n[x] histogram_12db: 3\n";
        assert_eq!(max_volume(log), Some(-12.4));
        assert_eq!(max_volume("max_volume: -91.0 dB"), Some(-91.0));
        assert_eq!(max_volume("nichts"), None);
    }

    #[test]
    fn upload_errors_say_what_to_do() {
        assert!(explain_upload_error("Keine Berechtigung".into()).contains("Admin"));
        assert_eq!(explain_upload_error("Dashboard nicht erreichbar".into()), "Dashboard nicht erreichbar");
    }
}

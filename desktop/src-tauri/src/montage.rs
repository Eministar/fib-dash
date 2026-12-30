//! Montage: schneidet Kill-Clips hochkant (1080 × 1920) auf ein Lied. Jeder Clip läuft
//! normal und wird genau beim Kill – der auf einem Beat liegt – zur Zeitlupe. Auch die
//! Kamerawechsel des Intros liegen auf Beats. So lang wie nötig, damit alle Kills hineinpassen.

use std::{
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    },
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::media;

const FPS: f64 = 60.0;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
const INTRO: &[u8] = include_bytes!("../assets/fib-intro.mp4");
const LOGO: &[u8] = include_bytes!("../icons/icon.png");

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub path: PathBuf,
    pub kills: u32,
    pub agent: String,
    pub badge: Option<String>,
    /// Uhrzeit des ersten Kills in Millisekunden seit 1970.
    pub started_at: i64,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Request {
    pub clips: Vec<Source>,
    pub music: PathBuf,
    pub intro: bool,
    /// Dienstnummer und Name des Agents einblenden.
    pub names: bool,
    /// Wie von einer Bodycam: gewölbt, mit laufender Uhr, Dienstnummer und Logo.
    pub bodycam: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct Finished {
    pub path: String,
    pub seconds: f64,
    pub used: usize,
    pub kills: usize,
    /// Clips, in denen der Kill nicht zu erkennen war; sie fehlen.
    pub unclear: usize,
}

// ── Lied von YouTube ─────────────────────────────────────────────────

const YT_DLP_URL: &str = "https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp.exe";
const YT_DLP_SHA256: &str = "622ed48023cac1daa52a3bf3a6ac38f03514de214b5f0fa069389fd0f6d17e5c";

#[derive(Clone, Debug, Serialize)]
pub struct Song {
    pub path: String,
    pub title: String,
}

/// Nur Links zu YouTube; `https://` darf fehlen.
fn youtube_url(link: &str) -> Option<reqwest::Url> {
    let link = link.trim();
    let link = if link.contains("://") { link.to_string() } else { format!("https://{link}") };
    let url = reqwest::Url::parse(&link).ok()?;
    let known = matches!(url.host_str()?, "youtube.com" | "www.youtube.com" | "m.youtube.com" | "music.youtube.com" | "youtu.be");
    (known && matches!(url.scheme(), "https" | "http")).then_some(url)
}

/// Lädt den Ton eines YouTube-Videos nach `dir`. yt-dlp kommt beim ersten Mal nach `tools`.
pub async fn song(client: &reqwest::Client, tools: &Path, dir: &Path, link: &str) -> Result<Song, String> {
    let url = youtube_url(link).ok_or("Das ist kein YouTube-Link.")?;
    let program = tools.join("yt-dlp.exe");
    if !program.exists() {
        let failed = |e: reqwest::Error| format!("yt-dlp ließ sich nicht herunterladen: {e}");
        let response = client.get(YT_DLP_URL).timeout(std::time::Duration::from_secs(300)).send().await.and_then(|r| r.error_for_status()).map_err(failed)?;
        let data = response.bytes().await.map_err(failed)?;
        if Sha256::digest(&data).iter().map(|b| format!("{b:02x}")).collect::<String>() != YT_DLP_SHA256 {
            return Err("yt-dlp ist beschädigt oder wurde verändert (Prüfsumme falsch).".into());
        }
        std::fs::create_dir_all(tools).map_err(|e| e.to_string())?;
        let partial = tools.join("yt-dlp.exe.part");
        std::fs::write(&partial, data).map_err(|e| e.to_string())?;
        std::fs::rename(&partial, &program).map_err(|e| e.to_string())?;
    }
    let dir = dir.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        fetch_song(&program, &dir, url.as_str()).or_else(|_| {
            // YouTube ändert sich oft: einmal aktualisieren (yt-dlp prüft das selbst), dann noch ein Versuch.
            let _ = run(command(&program).args(["--ignore-config", "-U"]));
            fetch_song(&program, &dir, url.as_str())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// shortcut: läuft ohne JavaScript-Programm, was YouTube nur noch duldet; klappt das nicht
/// mehr, muss Deno mitgeladen werden (`--js-runtimes`).
fn fetch_song(program: &Path, dir: &Path, url: &str) -> Result<Song, String> {
    let output = command(program)
        .args(["--ignore-config", "--no-playlist", "--no-warnings", "--no-progress", "--encoding", "utf-8", "--socket-timeout", "20"])
        .args(["--match-filter", "!is_live & duration<=1200", "-f", "ba[ext=m4a]/ba/b", "--no-simulate"])
        .args(["--print", "title", "--print", "after_move:filepath", "-o"])
        .arg(dir.join("%(id)s.%(ext)s"))
        .args(["--", url])
        .output()
        .map_err(|e| format!("yt-dlp startet nicht: {e}"))?;
    let log = String::from_utf8_lossy(&output.stderr);
    if !output.status.success() {
        let reason = log.lines().rev().find(|line| line.starts_with("ERROR:")).unwrap_or("unbekannter Fehler");
        return Err(format!("Das Lied ließ sich nicht laden: {}", reason.trim_start_matches("ERROR: ")));
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut lines = text.lines();
    match (lines.next(), lines.next()) {
        (Some(title), Some(path)) => Ok(Song { path: path.into(), title: title.into() }),
        _ => Err("Livestreams und Videos über 20 Minuten gehen nicht.".into()),
    }
}

// ── Kills im Clip ────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq)]
struct Moment {
    clip: usize,
    /// Zeitpunkt des Kills im Clip.
    at: f64,
    /// So viel Clip kommt danach noch.
    left: f64,
    /// Mittlere Helligkeit, 0 bis 255.
    light: f64,
    /// Im Bild erkannt, nicht nur geschätzt.
    seen: bool,
}

const LOOK_W: usize = 160;
const LOOK_H: usize = 90;
const LOOK_FPS: f64 = 30.0;
/// Unter dem verkleinerten Bild hängt in voller Auflösung (720p) die Stelle, an der das Spiel
/// oben links „Du hast … getötet“ meldet.
const MESSAGE_H: usize = 300;
const MESSAGE_AT: &str = "16:130";

/// Wie türkis der Bildrand gegenüber dem Bild direkt daneben ist. Beim Kill leuchtet er im Spiel
/// eine halbe Sekunde lang auf. Es zählt die schwächste der vier Seiten, damit weder Himmel noch
/// Anzeigen dafür gehalten werden.
fn border_glow(frame: &[u8]) -> f64 {
    let median = |xs: std::ops::Range<usize>, ys: std::ops::Range<usize>| {
        let mut values: Vec<i32> = ys
            .flat_map(|y| xs.clone().map(move |x| (y * LOOK_W + x) * 3))
            .map(|i| frame[i + 1].min(frame[i + 2]) as i32 - frame[i] as i32)
            .collect();
        let middle = values.len() / 2;
        *values.select_nth_unstable(middle).1
    };
    let (w, h) = (LOOK_W, LOOK_H);
    [
        median(0..w, 0..1) - median(0..w, 4..7),
        median(0..w, h - 1..h) - median(0..w, h - 7..h - 4),
        median(0..1, 0..h) - median(4..7, 0..h),
        median(w - 1..w, 0..h) - median(w - 7..w - 4, 0..h),
    ]
    .into_iter()
    .min()
    .unwrap() as f64
}

/// Wie hell die dunkelsten Stellen sind. Manche haben beim Kill statt des Rands einen weißen
/// Nebel über dem ganzen Bild eingestellt.
fn darkest(frame: &[u8]) -> f64 {
    let mut light: Vec<u32> = frame.chunks_exact(3).map(|p| p.iter().map(|v| *v as u32).sum()).collect();
    let tenth = light.len() / 10;
    *light.select_nth_unstable(tenth).1 as f64 / 3.0
}

/// Länge aller grünen Zeitbalken unter den Kill-Meldungen, in Pixeln. Sie beginnen immer genau
/// an derselben Stelle, anders als Grünes im Spiel dahinter. Eigene Tode haben rote.
fn message_bars(area: &[u8]) -> usize {
    let green = |x: usize, y: usize| {
        let i = (y * LOOK_W + x) * 3;
        let (r, g, b) = (area[i] as i32, area[i + 1] as i32, area[i + 2] as i32);
        g > 130 && g - r > 55 && g - b > 25
    };
    let bar = |y: usize| {
        let clear = |y: usize| (8..20).filter(|x| green(*x, y)).count() < 3;
        let starts = !(1..4).any(|x| green(x, y)) && (8..12).all(|x| green(x, y));
        if starts && clear(y - 5) && clear(y + 5) { (8..LOOK_W).take_while(|x| green(*x, y)).count() } else { 0 }
    };
    (5..MESSAGE_H - 5).filter(|y| bar(*y) > 0 && (*y == 5 || bar(y - 1) == 0)).map(|y| bar(y).max(bar((y + 1).min(MESSAGE_H - 6)))).sum()
}

/// Beginn und Stärke jedes Abschnitts über `limit`.
fn flashes(values: &[f64], limit: f64) -> Vec<(usize, f64)> {
    let mut found: Vec<(usize, f64)> = Vec::new();
    let mut last_lit = None;
    for (i, &value) in values.iter().enumerate().filter(|(_, value)| **value > limit) {
        match found.last_mut() {
            Some(flash) if last_lit.is_some_and(|last| i - last <= 5) => flash.1 = flash.1.max(value),
            _ => found.push((i, value)),
        }
        last_lit = Some(i);
    }
    found
}

/// In welchen Bildern ein Kill aufleuchtet. Die Meldung haben alle, sie kommt aber etwas später;
/// Rand und Nebel sind genau, aber abschaltbar. Dazu, ob dabei Nebel aufzieht.
fn kill_frames(glow: &[f64], fog: &[f64], bars: &[usize], kills: usize) -> Vec<(usize, bool)> {
    // Wie viel es gegenüber der letzten halben Sekunde mehr wurde.
    let grown = |values: &[f64], back: usize| -> Vec<f64> {
        (0..values.len()).map(|i| values[i] - values[i.saturating_sub(back)..i.saturating_sub(1).max(1).min(values.len())].iter().copied().fold(f64::MIN, f64::max)).collect()
    };
    // Eine Meldung steht länger als ein Bild.
    let bars: Vec<f64> = (0..bars.len()).map(|i| bars[i].min(*bars.get(i + 1).unwrap_or(&0)) as f64).collect();
    let rim: Vec<usize> = flashes(glow, 12.0).into_iter().map(|(i, _)| i).collect();
    let mist: Vec<usize> = flashes(&grown(fog, 6), 30.0).into_iter().map(|(i, _)| i).collect();
    let lights: Vec<usize> = rim.iter().chain(&mist).copied().collect();
    let mut messages: Vec<usize> = Vec::new();
    for (i, _) in flashes(&grown(&bars, 15), 70.0) {
        if messages.last().is_none_or(|last| i - last > 15) {
            messages.push(i);
        }
    }
    // (Bild, ob es dabei leuchtet)
    let mut found: Vec<(usize, bool)> = messages
        .into_iter()
        .map(|message| match lights.iter().filter(|light| **light <= message + 2 && message <= **light + 20).max() {
            Some(light) => (*light, true),
            None => (message.saturating_sub(2), false),
        })
        .collect();
    for light in rim {
        if found.iter().all(|(i, _)| i.abs_diff(light) > 20) {
            found.push((light, true));
        }
    }
    // Leuchtet es schon ganz am Anfang, war der Kill vor dem Clip.
    found.retain(|(i, _)| *i as f64 > 0.4 * LOOK_FPS);
    found.sort_by_key(|(i, lit)| (!lit, *i));
    found.truncate(kills);
    let mut frames: Vec<(usize, bool)> = found.into_iter().map(|(i, _)| (i, mist.contains(&i))).collect();
    frames.sort();
    frames
}

/// Nichts zu erkennen: Die Kill-Meldung liegt immer gleich weit
/// vor dem Ende des Clips, der Kill kurz davor.
fn guessed_moment(duration: f64, kills: u32) -> f64 {
    let after = if duration / kills as f64 > 11.0 { 5.0 } else { 3.0 };
    (duration - after - 0.5).max(duration / 2.0 - 0.5)
}

/// Der Schuss zum Aufleuchten bei `glow`: Es folgt etwa eine Achtelsekunde später. Gesucht wird
/// der lauteste Knall in diesem Fenster, sonst gilt der übliche Abstand.
fn shot_before(sound: &[[f32; 2]], glow: f64) -> f64 {
    let step = SOUND_RATE as usize / 200;
    let level: Vec<f64> = sound.chunks_exact(step).map(|c| 10.0 * (c.iter().map(|v| (v[0] as f64).powi(2)).sum::<f64>() / step as f64 + 1e-7).log10()).collect();
    let rise = |i: usize| level[i..i + 3].iter().copied().fold(f64::MIN, f64::max) - level[i - 6..i].iter().sum::<f64>() / 6.0;
    let index = |time: f64| (time * 200.0).max(6.0) as usize;
    (index(glow - 0.2)..index(glow - 0.05).min(level.len().saturating_sub(3)))
        .map(|i| (i, rise(i)))
        .filter(|(_, rise)| *rise > 9.0)
        .max_by(|a, b| a.1.total_cmp(&b.1))
        .map_or(glow - 0.125, |(i, _)| i as f64 / 200.0)
}

fn find_kills(ffmpeg: &Path, clip: usize, source: &Source) -> Vec<Moment> {
    let duration = media::duration_seconds(&source.path).unwrap_or(0.0);
    if source.kills == 0 || duration < 1.5 {
        return Vec::new();
    }
    let look = format!(
        "[0:v]fps={LOOK_FPS},scale=1280:720,split[a][b];[a]scale={LOOK_W}:{LOOK_H}:flags=area[small];[b]crop={LOOK_W}:{MESSAGE_H}:{MESSAGE_AT}[text];[small][text]vstack,format=rgb24"
    );
    let output = command(ffmpeg).args(["-hide_banner", "-loglevel", "error", "-i"]).arg(&source.path).args(["-an", "-filter_complex", &look, "-f", "rawvideo", "-"]).output();
    let output = output.map(|o| o.stdout).unwrap_or_default();
    let (frames, texts): (Vec<&[u8]>, Vec<&[u8]>) = output.chunks_exact(LOOK_W * (LOOK_H + MESSAGE_H) * 3).map(|frame| frame.split_at(LOOK_W * LOOK_H * 3)).unzip();
    let glow: Vec<f64> = frames.iter().map(|frame| border_glow(frame)).collect();
    let fog: Vec<f64> = frames.iter().map(|frame| darkest(frame)).collect();
    let bars: Vec<usize> = texts.iter().map(|text| message_bars(text)).collect();
    let found = kill_frames(&glow, &fog, &bars, source.kills as usize);
    let sound = if found.is_empty() { Vec::new() } else { decode(ffmpeg, &source.path, 0.0, duration) };
    let mut times: Vec<f64> = found
        .into_iter()
        // Der Nebel überstrahlt alles: In der Zeitlupe käme er sonst sichtbar nach dem Beat.
        .map(|(i, misty)| if misty { i as f64 / LOOK_FPS } else { shot_before(&sound, i as f64 / LOOK_FPS) })
        .collect();

    let seen = !times.is_empty();
    if !seen {
        times.push(guessed_moment(duration, source.kills));
    }
    times
        .into_iter()
        .map(|at| {
            let light = frames.get(((at - 0.3).max(0.0) * LOOK_FPS) as usize).map_or(90.0, |f| f.iter().map(|v| *v as f64).sum::<f64>() / f.len() as f64);
            Moment { clip, at, left: (duration - at).max(0.0), light, seen }
        })
        .collect()
}

// ── Beats ────────────────────────────────────────────────────────────

const RATE: usize = 12_000;
/// 100 Werte je Sekunde.
const HOP: usize = RATE / 100;

struct Music {
    /// Beats in Sekunden.
    beats: Vec<f64>,
    /// Wie deutlich auf jedem Beat etwas einsetzt.
    strength: Vec<f64>,
    /// Lautstärke je Hundertstelsekunde.
    energy: Vec<f64>,
    /// Der wievielte Beat (0 bis 3) die erste Eins ist.
    bar: usize,
}

/// Wie stark an jeder Stelle etwas einsetzt; Bässe zählen doppelt, dort sitzt die Kick.
fn onsets(samples: &[f32]) -> (Vec<f64>, Vec<f64>, Vec<f64>) {
    let smooth = 1.0 - (-2.0 * std::f64::consts::PI * 150.0 / RATE as f64).exp();
    let (mut low, mut lower) = (0.0, 0.0);
    let (mut full_energy, mut low_energy) = (Vec::new(), Vec::new());
    for hop in samples.chunks_exact(HOP) {
        let (mut full, mut bass) = (0.0, 0.0);
        for &sample in hop {
            low += smooth * (sample as f64 - low);
            lower += smooth * (low - lower);
            full += (sample as f64).powi(2);
            bass += lower * lower;
        }
        full_energy.push(full / HOP as f64);
        low_energy.push(bass / HOP as f64);
    }
    let rise = |energy: &[f64], i: usize| ((1.0 + 1e4 * energy[i]).ln() - (1.0 + 1e4 * energy[i - 1]).ln()).max(0.0);
    let raw: Vec<f64> = (0..full_energy.len()).map(|i| if i == 0 { 0.0 } else { 2.0 * rise(&low_energy, i) + rise(&full_energy, i) }).collect();
    // Gegen den örtlichen Durchschnitt, sonst übertönen laute Stellen die leisen.
    let mut sums = vec![0.0];
    for value in &raw {
        sums.push(sums.last().unwrap() + value);
    }
    let mut onset: Vec<f64> = (0..raw.len())
        .map(|i| {
            let (from, to) = (i.saturating_sub(50), (i + 50).min(raw.len()));
            (raw[i] - (sums[to] - sums[from]) / (to - from) as f64).max(0.0)
        })
        .collect();
    let deviation = (onset.iter().map(|v| v * v).sum::<f64>() / onset.len().max(1) as f64).sqrt();
    if deviation > 0.0 {
        onset.iter_mut().for_each(|v| *v /= deviation);
    }
    (onset, full_energy, low_energy)
}

/// Abstand der Beats in Hundertstelsekunden (60 bis 200 BPM), bevorzugt um 120 BPM.
/// Auch zwei, vier und acht Beats müssen sich wiederholen: Bei versetzten Rhythmen wäre sonst
/// oft der Abstand von anderthalb Beats der stärkste.
fn beat_period(onset: &[f64]) -> f64 {
    // Leicht geglättet: Schläge sitzen selten auf die Hundertstelsekunde genau.
    let onset: Vec<f64> = (0..onset.len()).map(|i| (onset[i.saturating_sub(1)] + 2.0 * onset[i] + onset[(i + 1).min(onset.len() - 1)]) / 4.0).collect();
    let mean = onset.iter().sum::<f64>() / onset.len() as f64;
    let similar: Vec<f64> = (0..=802.min(onset.len() - 1))
        .map(|lag| onset.iter().zip(&onset[lag..]).map(|(a, b)| (a - mean) * (b - mean)).sum::<f64>() / (onset.len() - lag) as f64)
        .collect();
    let at = |lag: f64| {
        let i = lag as usize;
        let part = lag.fract();
        similar.get(i + 1).map_or(0.0, |next| similar[i] * (1.0 - part) + next * part)
    };
    let score = |period: f64| [1.0, 2.0, 4.0, 8.0].map(|beats| at(period * beats)).iter().sum::<f64>() * (-0.5 * (period / 50.0).log2().powi(2)).exp();
    (300..=1000).map(|tenth| tenth as f64 / 10.0).max_by(|a, b| score(*a).total_cmp(&score(*b))).unwrap()
}

/// Beat-Suche nach Ellis (2007): die Kette von Einsätzen, die stark und gleichmäßig ist.
fn track_beats(onset: &[f64]) -> Vec<f64> {
    if onset.len() < 300 || onset.iter().all(|v| *v == 0.0) {
        return Vec::new();
    }
    let period = beat_period(onset);
    let (near, far) = ((period / 2.0).round() as usize, (period * 2.0).round() as usize);
    let mut score = onset.to_vec();
    let mut previous = vec![None; onset.len()];
    for i in near..onset.len() {
        let best = (i.saturating_sub(far)..=i - near)
            .map(|p| (p, score[p] - 100.0 * ((i - p) as f64 / period).ln().powi(2)))
            .max_by(|a, b| a.1.total_cmp(&b.1));
        if let Some((p, value)) = best.filter(|(_, value)| *value > 0.0) {
            score[i] += value;
            previous[i] = Some(p);
        }
    }
    let mut at = (onset.len().saturating_sub(far)..onset.len()).max_by(|&a, &b| score[a].total_cmp(&score[b]));
    let mut beats = Vec::new();
    while let Some(i) = at {
        beats.push(i as f64 / 100.0);
        at = previous[i];
    }
    beats.reverse();
    beats
}

/// Fast alle Lieder haben ein festes Tempo, die gefundenen Beats folgen aber jedem verspielten
/// Schlag. Darum das starre Raster suchen, das die Einsätze am besten trifft. `None`, wenn das
/// Lied sein Tempo ändert.
fn steady_beats(onset: &[f64], tracked: &[f64]) -> Option<Vec<f64>> {
    if tracked.len() < 16 {
        return None;
    }
    let smooth: Vec<f64> = (0..onset.len())
        .map(|i| [(0, 1.0), (1, 0.7), (2, 0.3)].iter().map(|&(d, w)| w * onset.get(i + d).copied().unwrap_or(0.0).max(if i >= d { onset[i - d] } else { 0.0 })).fold(0.0, f64::max))
        .collect();
    let at = |time: f64| {
        let i = time.max(0.0) as usize;
        smooth.get(i + 1).map_or(0.0, |next| smooth[i] + (next - smooth[i]) * time.max(0.0).fract())
    };
    let count = onset.len() as f64;
    let comb = |period: f64, phase: f64| {
        let hits = ((count - phase) / period) as usize;
        (0..hits).map(|k| at(phase + k as f64 * period)).sum::<f64>() / hits.max(1) as f64
    };
    // Über je acht Beats, damit sich das Wackeln einzelner aufhebt.
    let mut gaps: Vec<f64> = tracked.windows(9).map(|w| (w[8] - w[0]) * 12.5).collect();
    gaps.sort_by(f64::total_cmp);
    let guess = gaps[gaps.len() / 2];
    // So fein, dass das Raster bis zum Ende des Lieds höchstens zwei Hundertstel wandert.
    let step = 2.0 * guess / count;
    let (mut best, mut period, mut phase) = (0.0, guess, 0.0);
    for i in 0..(0.08 * guess / step) as usize {
        let p = guess * 0.96 + i as f64 * step;
        for f in 0..(p / 1.5) as usize {
            let score = comb(p, f as f64 * 1.5);
            if score > best {
                (best, period, phase) = (score, p, f as f64 * 1.5);
            }
        }
    }
    for (p, f) in (-10..=10).flat_map(|i| (-15..=15).map(move |j| (i, j))).map(|(i, j)| (period + i as f64 * step / 10.0, phase + j as f64 / 10.0)).collect::<Vec<_>>() {
        if f >= 0.0 && comb(p, f) > best {
            (best, period, phase) = (comb(p, f), p, f);
        }
    }
    let loose = tracked.iter().map(|beat| at(beat * 100.0)).sum::<f64>() / tracked.len() as f64;
    // Ein Einsatz steht einen knappen Hundertstel nach dem hörbaren Anschlag im Verlauf.
    (best >= 0.4 * loose).then(|| (0..).map(|k| (phase + k as f64 * period - 0.8) / 100.0).skip_while(|t| *t < 0.0).take_while(|t| t * 100.0 < count).collect())
}

/// Setzt die Beats bis zum Anfang des Lieds fort, auch wenn es still beginnt.
fn from_start(mut beats: Vec<f64>) -> Vec<f64> {
    if let [first, second, ..] = beats[..] {
        let period = second - first;
        let missing = (first / period) as usize;
        beats.splice(0..0, (1..=missing).rev().map(|i| first - i as f64 * period));
    }
    beats
}

/// Welcher von vier Beats die Eins ist: Ein Lied ändert sich fast immer am Taktanfang.
fn first_of_bar(beats: &[f64], full: &[f64], low: &[f64]) -> usize {
    let levels = |energy: &[f64]| -> Vec<f64> {
        beats
            .windows(2)
            .map(|w| {
                let part = &energy[((w[0] * 100.0) as usize).min(energy.len())..((w[1] * 100.0) as usize).min(energy.len())];
                (part.iter().sum::<f64>() / part.len().max(1) as f64 + 1e-5).ln()
            })
            .collect()
    };
    let mut change = [0.0; 4];
    for level in [levels(full), levels(low)] {
        for i in 4..level.len().saturating_sub(3) {
            let mean = |from: usize| level[from..from + 4].iter().sum::<f64>() / 4.0;
            change[i % 4] += (mean(i) - mean(i - 4)).powi(2);
        }
    }
    (0..4).max_by(|&a, &b| change[a].total_cmp(&change[b]).then(b.cmp(&a))).unwrap()
}

fn analyze(ffmpeg: &Path, music: &Path) -> Result<Music, String> {
    let output = command(ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-i"])
        .arg(music)
        // Zehn Minuten reichen für jedes Lied; eine Stunde Mix würde nur Speicher füllen.
        .args(["-map", "0:a:0", "-t", "600", "-ac", "1", "-ar", &RATE.to_string(), "-f", "f32le", "-"])
        .stderr(Stdio::piped())
        .stdout(Stdio::piped())
        .output()
        .map_err(|e| format!("ffmpeg startet nicht: {e}"))?;
    let samples: Vec<f32> = output.stdout.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
    if !output.status.success() || samples.is_empty() {
        return Err("Das Lied lässt sich nicht lesen. Nehmen Sie eine MP3-, WAV- oder M4A-Datei.".into());
    }
    let (onset, energy, low) = onsets(&samples);
    let tracked = track_beats(&onset);
    let beats = from_start(steady_beats(&onset, &tracked).unwrap_or(tracked));
    if beats.len() < 8 {
        return Err("In diesem Lied sind keine Beats zu erkennen. Bitte nehmen Sie ein anderes oder längeres.".into());
    }
    let bar = first_of_bar(&beats, &energy, &low);
    let strength = beats
        .iter()
        .map(|beat| {
            let i = ((beat * 100.0) as usize).min(onset.len());
            onset[i.saturating_sub(3)..(i + 5).min(onset.len())].iter().copied().fold(0.0, f64::max)
        })
        .collect();
    Ok(Music { beats, strength, energy, bar })
}

/// Der früheste Beat, mit dem die Clips losgehen können: die erste Eins, vor der `lead` Beats
/// fürs Intro bleiben.
fn first_cut(bar: usize, lead: usize) -> usize {
    (lead..).find(|i| i % 4 == bar).unwrap()
}

/// Ob das Lied ab `cut` schon einen deutlichen Beat hat, auf den die ersten Kills fallen können.
/// Viele Lieder beginnen ruhig, dort läge der Schnitt neben der Musik.
fn has_beat(strength: &[f64], cut: usize) -> bool {
    let mean = |part: &[f64]| part.iter().sum::<f64>() / part.len().max(1) as f64;
    mean(&strength[cut..(cut + 16).min(strength.len())]) >= 0.6 * mean(strength)
}

/// Der Beat, mit dem die Clips losgehen, wenn der Anfang des Lieds nicht passt: Danach soll es laut sein und direkt davor leiser,
/// das ist meist der Drop. Er liegt auf einer Eins, und davor bleiben mindestens `lead` Beats
/// fürs Intro.
fn find_drop(music: &Music, seconds: f64, lead: usize) -> usize {
    let mut sums = vec![0.0];
    for value in &music.energy {
        sums.push(sums.last().unwrap() + value);
    }
    let end = music.energy.len() as f64 / 100.0;
    let mean = |from: f64, to: f64| {
        let index = |time: f64| ((time.max(0.0) * 100.0) as usize).min(music.energy.len());
        (sums[index(to)] - sums[index(from)]) / (index(to) - index(from)).max(1) as f64
    };
    let score = |i: usize| {
        let at = music.beats[i];
        mean(at, at + seconds) + 0.5 * (mean(at, at + 4.0) - mean(at - 4.0, at))
    };
    let first = first_cut(music.bar, lead);
    (first..music.beats.len())
        .step_by(4)
        .take_while(|&i| i == first || music.beats[i] + seconds <= end)
        // Bei Gleichstand die frühere Stelle.
        .max_by(|&a, &b| score(a).total_cmp(&score(b)).then(b.cmp(&a)))
        .unwrap_or(lead)
}

// ── Tempo ────────────────────────────────────────────────────────────

/// Tempo eines Stücks: (Dauer im Ergebnis, Geschwindigkeit), der Reihe nach.
type Speeds = Vec<(f64, f64)>;

const SLOW: f64 = 0.3;
/// So lange dauert der weiche Wechsel in die Zeitlupe und zurück.
const RAMP: f64 = 0.3;

/// Der Lauf eines Stücks: normales Tempo, weich in die Zeitlupe, die beim Kill erreicht ist, und
/// weich zurück. Nie schneller als echt. `at` und `left` sagen, wie viel Clip vor und nach dem
/// Kill da ist; reicht das nicht, läuft der Teil entsprechend langsamer.
fn velocity(kill: f64, slow_end: f64, end: f64, at: f64, left: f64) -> Speeds {
    let part = |length: f64, available: f64, speed: &dyn Fn(f64) -> f64| -> Speeds {
        let count = (length * 30.0).ceil().max(1.0);
        let slice = length / count;
        let speeds: Speeds = (0..count as usize).map(|i| (slice, speed((i as f64 + 0.5) * slice))).collect();
        let fit = (available / source_at(&speeds, f64::MAX)).clamp(0.05, 1.0);
        speeds.into_iter().map(|(length, speed)| (length, speed * fit)).collect()
    };
    let eased = |time_to_slow: f64| {
        let x = (time_to_slow / RAMP).clamp(0.0, 1.0);
        SLOW + (1.0 - SLOW) * x * x * (3.0 - 2.0 * x)
    };
    let mut speeds = part(kill, at, &|t| eased(kill - t));
    speeds.extend(part(end - kill, left, &|t| eased(t + kill - slow_end)));
    speeds
}

/// Welche Stelle der Quelle nach `time` Sekunden im Ergebnis zu sehen ist.
fn source_at(speeds: &Speeds, time: f64) -> f64 {
    let (mut left, mut source) = (time, 0.0);
    for &(length, speed) in speeds {
        let part = left.min(length);
        source += part * speed;
        left -= part;
    }
    source
}

/// ffmpeg-Ausdruck für setpts: Zeit in der Quelle → Zeit im Ergebnis. Eine Summe, denn für
/// verschachtelte `if` sind es zu viele Abschnitte.
fn retime(speeds: &Speeds) -> String {
    let mut source = 0.0;
    let parts: Vec<String> = speeds
        .iter()
        .enumerate()
        .map(|(i, &(length, speed))| {
            let from = source;
            source += length * speed;
            let until = if i + 1 == speeds.len() { 1e6 } else { length * speed };
            format!("clip(T-{from:.5},0,{until:.5})/{speed:.5}")
        })
        .collect();
    format!("setpts='({})/TB'", parts.join("+"))
}

// ── Schnittplan ──────────────────────────────────────────────────────

/// So lange geht das Intro in den ersten Clip über.
const BLEND: f64 = 0.4;

#[derive(Clone, Debug, PartialEq)]
struct Shot {
    clip: usize,
    /// Beginn im Clip.
    from: f64,
    speeds: Speeds,
    /// Kill und Ende der Zeitlupe, ab Beginn des Stücks.
    kill: f64,
    slow_end: f64,
    /// Abstand der Beats.
    beat: f64,
    frames: u32,
    light: f64,
}

/// So viele Beats bekommt jeder Kill: mindestens zweieinhalb Sekunden, außer das Lied (`beats`)
/// ist für so viele Kills zu kurz.
fn shot_beats(kills: usize, period: f64, beats: usize) -> usize {
    let mut size = [2, 4, 8].into_iter().find(|n| *n as f64 * period >= 2.5).unwrap_or(16);
    while kills * size > beats && (size / 2) as f64 * period >= 1.3 {
        size /= 2;
    }
    size
}

/// Verteilt die Kills auf die Beats, `size` für jeden. Mit `blend` beginnt das erste Stück so
/// viel früher.
fn plan(moments: &[Moment], beats: &[f64], size: usize, blend: f64) -> Vec<Shot> {
    if moments.is_empty() || beats.len() <= size {
        return Vec::new();
    }
    let last = beats.len() - 1;
    let period = (beats[last] - beats[0]) / last as f64;
    let count = (last / size).min(moments.len());
    let time = |beat: f64| {
        let i = (beat as usize).min(last - 1);
        ((beats[i] + (beats[i + 1] - beats[i]) * (beat - i as f64) - beats[0]) * FPS).round() / FPS
    };
    (0..count)
        .map(|i| {
            // Passen nicht alle hinein, gleichmäßig über die Auswahl verteilt auslassen.
            let moment = moments[i * moments.len() / count];
            let cut = (i * size) as f64;
            let begin = time(cut) - if i == 0 { blend } else { 0.0 };
            // Der Kill kommt zur Hälfte, bei acht Beats also auf der nächsten Eins. Hat der Clip
            // dafür zu wenig Vorlauf, kommt er früher.
            let kill_after = |beats: usize| time(cut + beats as f64) - begin;
            let lead = (1..=size / 2).rev().find(|beats| moment.at >= 0.8 * kill_after(*beats)).unwrap_or(1);
            let kill = kill_after(lead);
            let end = time(cut + size as f64) - begin;
            let slow_end = time(cut + size as f64 * 0.75) - begin;
            let speeds = velocity(kill, slow_end, end, moment.at, moment.left);
            Shot { clip: moment.clip, from: (moment.at - source_at(&speeds, kill)).max(0.0), speeds, kill, slow_end, beat: period, frames: (end * FPS).round() as u32, light: moment.light }
        })
        .collect()
}

/// Einschnitte im Intro: Kamerawechsel, Kamerawechsel, Einschlag des Logos, Ende.
const INTRO_MARKS: [f64; 5] = [0.0, 1.0, 2.0, 3.25, 4.9];

/// So viele Beats bekommt jeder Abschnitt des Intros, damit sein Tempo etwa bleibt.
fn intro_beats(period: f64) -> [usize; 4] {
    std::array::from_fn(|i| ((INTRO_MARKS[i + 1] - INTRO_MARKS[i]) / period).round().max(1.0) as usize)
}

/// Verlängert das Intro auf `total` Beats, immer dort, wo es gerade am schnellsten läuft.
fn stretch_intro(mut counts: [usize; 4], total: usize) -> [usize; 4] {
    let speed = |counts: &[usize; 4], i: usize| (INTRO_MARKS[i + 1] - INTRO_MARKS[i]) / counts[i] as f64;
    while counts.iter().sum::<usize>() < total {
        let fastest = (0..4).max_by(|&a, &b| speed(&counts, a).total_cmp(&speed(&counts, b))).unwrap();
        counts[fastest] += 1;
    }
    counts
}

/// Dehnt das Intro so, dass seine Einschnitte auf die Beats ab `beats[0]` fallen.
fn intro_speeds(beats: &[f64], counts: [usize; 4]) -> Speeds {
    let mut beat = 0;
    (0..4)
        .map(|i| {
            let length = beats[beat + counts[i]] - beats[beat];
            beat += counts[i];
            (length, (INTRO_MARKS[i + 1] - INTRO_MARKS[i]) / length)
        })
        .collect()
}

// ── Ton ──────────────────────────────────────────────────────────────

const SOUND_RATE: f64 = 48_000.0;

fn decode(ffmpeg: &Path, path: &Path, from: f64, seconds: f64) -> Vec<[f32; 2]> {
    let output = command(ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-ss", &format!("{from:.4}"), "-t", &format!("{seconds:.4}"), "-i"])
        .arg(path)
        .args(["-map", "0:a:0", "-ac", "2", "-ar", "48000", "-f", "f32le", "-"])
        .output();
    // Clips ohne Tonspur bleiben stumm.
    let bytes = output.map(|o| o.stdout).unwrap_or_default();
    bytes.as_chunks::<8>().0.iter().map(|b| [f32::from_le_bytes([b[0], b[1], b[2], b[3]]), f32::from_le_bytes([b[4], b[5], b[6], b[7]])]).collect()
}

/// Faktor, der `sound` im Mittel auf `level` dB bringt.
fn gain_to(sound: &[[f32; 2]], level: f64, max: f64) -> f32 {
    let power = sound.iter().flatten().map(|v| (*v as f64).powi(2)).sum::<f64>() / (sound.len() * 2).max(1) as f64;
    (10f64.powf(level / 20.0) / power.sqrt().max(1e-4)).min(max) as f32
}

/// Mischt Lied und Spielton. `start`: wann das erste Stück beginnt. Bis `muffled_until` und in
/// jeder Zeitlupe klingt das Lied gedämpft, wie durch eine Wand, danach macht es auf. Der Spielton
/// wird in der Zeitlupe mit langsamer und tiefer.
fn mix(song: &[[f32; 2]], game: &[Vec<[f32; 2]>], shots: &[Shot], start: f64, muffled_until: f64) -> Vec<[f32; 2]> {
    let samples = |time: f64| (time * SOUND_RATE).round() as usize;
    let total = samples(start) + shots.iter().map(|shot| samples(shot.frames as f64 / FPS)).sum::<usize>();
    let mut out = vec![[0f32; 2]; total];
    let mut muffled = vec![0f32; total];
    muffled[..samples(muffled_until).min(total)].fill(0.85);

    let mut begin = samples(start);
    for (shot, sound) in shots.iter().zip(game) {
        let length = samples(shot.frames as f64 / FPS);
        let (kill, slow_end) = (samples(shot.kill), samples(shot.slow_end));
        // Kurz nach dem Kill, damit der Schlag auf dem Beat noch voll zu hören ist.
        muffled[(begin + kill + samples(0.12)).min(total)..(begin + slow_end).min(total)].fill(1.0);
        let gain = gain_to(sound, -23.0, 6.0);
        let mut position = 0f64;
        let mut segment = shot.speeds.iter().flat_map(|&(length, speed)| std::iter::repeat_n(speed, samples(length)));
        for i in 0..length {
            let index = position as usize;
            let speed = segment.next().unwrap_or(1.0);
            if index + 1 < sound.len() {
                let part = position.fract() as f32;
                // An den Schnitten weich, sonst knackt es; in der Zeitlupe lauter.
                let edge = (i.min(length - i) as f32 / 1200.0).min(1.0);
                let level = gain * edge * if (kill..slow_end).contains(&i) { 1.7 } else { 1.0 };
                for side in 0..2 {
                    out[begin + i][side] = (sound[index][side] * (1.0 - part) + sound[index + 1][side] * part) * level;
                }
            }
            position += speed;
        }
        begin += length;
    }

    let gain = gain_to(song, -13.0, 5.0);
    let close = 1.0 - (-2.0 * std::f32::consts::PI * 420.0 / SOUND_RATE as f32).exp();
    let (mut amount, mut low, mut lower) = (muffled.first().copied().unwrap_or(0.0), [0f32; 2], [0f32; 2]);
    let (fade_in, fade_out) = (samples(0.25) as f32, samples(1.2) as f32);
    for i in 0..total.min(song.len()) {
        // Zu geht es weich, auf schlagartig.
        amount += (muffled[i] - amount) * if muffled[i] > amount { 0.0004 } else { 0.004 };
        let fade = (i as f32 / fade_in).min((total - i) as f32 / fade_out).min(1.0);
        for side in 0..2 {
            low[side] += close * (song[i][side] - low[side]);
            lower[side] += close * (low[side] - lower[side]);
            out[i][side] += (song[i][side] * (1.0 - amount) + lower[side] * amount) * gain * fade;
        }
    }
    out
}

// ── ffmpeg ───────────────────────────────────────────────────────────

/// Hardware zuerst, die CPU nur als Notlösung. Ohne B-Bilder lassen sich die Stücke
/// verlustfrei aneinanderhängen.
const ENCODERS: [(&str, &[&str]); 4] = [
    ("h264_nvenc", &["-preset", "p5"]),
    ("h264_amf", &["-quality", "quality"]),
    ("h264_qsv", &["-preset", "medium"]),
    ("libx264", &["-preset", "veryfast"]),
];

fn command(ffmpeg: &Path) -> Command {
    let mut command = Command::new(ffmpeg);
    command.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS).stdin(Stdio::null());
    command
}

fn run(command: &mut Command) -> Result<(), String> {
    let output = command.output().map_err(|e| format!("ffmpeg startet nicht: {e}"))?;
    if output.status.success() {
        return Ok(());
    }
    let log = String::from_utf8_lossy(&output.stderr);
    Err(log.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or("ffmpeg ist fehlgeschlagen").to_string())
}

/// Der erste Encoder, der auf diesem PC läuft.
fn find_encoder(ffmpeg: &Path) -> (&'static str, &'static [&'static str]) {
    let works = |(codec, _): &&(&str, &[&str])| {
        run(command(ffmpeg).args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=s=1080x1920:r=60:d=0.1", "-pix_fmt", "yuv420p", "-c:v", codec, "-f", "null", "-"])).is_ok()
    };
    ENCODERS.iter().find(works).copied().unwrap_or(ENCODERS[3])
}

/// Ein Stück: Kill mit Zoom, Wackler und Blitz, Zeitlupe, dann mit Zoom in den Schnitt.
/// `label`: Dateien mit Dienstnummer und Name. `camera`: Eingang des Logos und Datei mit der Uhr.
fn shot_filter(input: usize, shot: &Shot, first: bool, last: bool, label: Option<(&str, &str)>, camera: Option<(usize, &str)>) -> String {
    let (kill, slow_end, end) = (shot.kill, shot.slow_end, shot.frames as f64 / FPS);
    let since = format!("(t-{kill:.4})*gte(t,{kill:.4})");
    let after = format!("gte(t,{kill:.4})");
    let mut zoom = format!("1.02+0.11*exp(-9*{since})*{after}+0.09*min(1,{since}/{:.4})", slow_end - kill);
    if !first {
        zoom += "+0.2*exp(-9*t)";
    }
    if !last {
        zoom += &format!("+0.3*pow(max(0,(t-{:.4})/0.25),3)", end - 0.25);
    }
    // Auf jedem Beat ein kleiner Stoß.
    zoom += &format!("+0.035*exp(-9*mod(t+{:.4},{:.5}))", (shot.beat - kill % shot.beat) % shot.beat, shot.beat);
    let retime = retime(&shot.speeds);
    // Zwischenbilder berechnen dauert, darum nur dort, wo es langsamer als in echt läuft.
    let (mut time, mut calm, mut wild) = (0.0, kill, slow_end);
    for &(length, speed) in &shot.speeds {
        if speed < 0.99 && time < kill {
            calm = calm.min(time);
        }
        time += length;
        if speed < 0.99 && time > slow_end {
            wild = time;
        }
    }
    let (calm, wild) = ((calm * FPS).floor().max(3.0) / FPS, (wild * FPS).ceil().min(shot.frames as f64 - 3.0) / FPS);
    // Für Discord klein gerechnete Clips haben Klötzchen, die vergrößert stark auffallen: glätten,
    // vergrößern, nachschärfen.
    // Dunkle Clips sind auf dem Handy sonst kaum zu erkennen.
    let gamma = (85.0 / shot.light.max(1.0)).powf(0.7).clamp(1.0, 1.6);
    let fade = if last { format!(",fade=t=out:st={:.4}:d=0.7", end - 0.7) } else { String::new() };
    let (saturation, vignette) = if camera.is_some() { (0.78, "PI/4.2") } else { (1.22, "PI/8") };
    let name = label.map_or(String::new(), |(badge, name)| {
        if let Some((logo, clock)) = camera {
            let text = |file: &str, expansion: &str, size: u32, y: u32| {
                format!(
                    ",drawtext=textfile={file}:expansion={expansion}:fontfile='C\\:/Windows/Fonts/consolab.ttf':fontsize={size}:fontcolor=white:\
                     shadowcolor=black@0.7:shadowx=2:shadowy=2:x=w-tw-190:y={y}"
                )
            };
            return format!(
                ",lenscorrection=k1=0.18:k2=0.06:i=bilinear,scale=1146:-2,crop=1080:1920,noise=alls=9:allf=t[cam];\
                 [{logo}:v]scale=120:120[badge];[cam][badge]overlay=x=W-w-48:y=150,\
                 drawbox=x=52:y=172:w=24:h=24:color=red:t=fill:enable='lt(mod(t,1),0.6)'{}{}{}",
                text(clock, "normal", 34, 168),
                text(badge, "none", 34, 212),
                text(name, "none", 26, 256),
            );
        }
        let text = |file: &str, size: u32, color: &str, y: u32| {
            format!(
                ",drawtext=textfile={file}:expansion=none:fontfile='C\\:/Windows/Fonts/bahnschrift.ttf':fontsize={size}:fontcolor={color}:\
                 shadowcolor=black@0.55:shadowx=0:shadowy=2:x=112:y={y}"
            )
        };
        format!(",drawbox=x=84:y=1318:w=5:h=96:color=0xFFC20E:t=fill{}{}", text(badge, 32, "0xFFC20E", 1320), text(name, 54, "white", 1362))
    });
    format!(
        "color=c=black:s=1080x1920:r=60[bg];\
         [{input}:v]settb=1/90000,{retime},crop=trunc(ih*9/32)*2:ih,deblock=filter=strong:block=8:alpha=0.12:beta=0.07,hqdn3d=2:1.5:5:4,split=3[a][b][c];\
         [a]trim=end={calm:.4},fps=60:start_time=0,trim=end={calm:.4}[fast];\
         [b]trim=start={:.4}:end={:.4},minterpolate=fps=60:mi_mode=mci:mc_mode=obmc:me_mode=bilat:search_param=16,\
         fps=60,trim=start={calm:.4}:end={wild:.4},setpts=PTS-STARTPTS[slow];\
         [c]trim=start={wild:.4},fps=60:start_time={wild:.4},setpts=PTS-STARTPTS[out];\
         [fast][slow][out]concat=n=3,\
         eq=contrast=1.08:saturation={saturation}:gamma={gamma:.3},\
         tpad=stop_mode=clone:stop_duration=20,\
         scale=w='trunc(540*({zoom}))*2':h='trunc(960*({zoom}))*2':eval=frame:flags=lanczos,setsar=1[clip];\
         [bg][clip]overlay=x='(W-w)/2+16*exp(-9*{since})*{after}*sin(75*t)':y='(H-h)/2+12*exp(-9*{since})*{after}*cos(88*t)',cas=0.6,\
         rgbashift=rh=7:bh=-7:enable='between(t,{kill:.4},{:.4})',\
         eq=brightness='0.2*exp(-15*{since})*{after}':eval=frame,vignette={vignette}{name}{fade},format=yuv420p,settb=1/60",
        calm - 0.1,
        wild + 0.1,
        kill + 0.13,
    )
}

/// Das Intro auf den Beats; am Ende fliegt die Kamera durchs Logo in den ersten Clip.
fn intro_filter(speeds: &Speeds) -> String {
    let end: f64 = speeds.iter().map(|(length, _)| length).sum();
    let zoom = format!("1+7*pow(max(0,(t-{:.4})/0.7),3)", end - 0.7);
    format!(
        "color=c=black:s=1080x1920:r=60[ibg];\
         [0:v]settb=1/90000,{},fps=60:start_time=0,\
         scale=w='trunc(540*({zoom}))*2':h='trunc(960*({zoom}))*2':eval=frame:flags=bilinear,setsar=1[logo];\
         [ibg][logo]overlay=x=(W-w)/2:y='960-h*(0.5-0.04*min(1,max(0,(t-{:.4})/0.7)))',trim=duration={end:.4},format=yuv420p,settb=1/60",
        retime(speeds),
        end - 0.7,
    )
}

/// Baut die Montage in `out_dir`; `dir` ist ein eigener Arbeitsordner und wird geleert.
pub fn create(ffmpeg: &Path, dir: &Path, out_dir: &Path, request: &Request, on_progress: impl Fn(usize, usize) + Sync) -> Result<Finished, String> {
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let result = build(ffmpeg, dir, out_dir, request, on_progress);
    let _ = std::fs::remove_dir_all(dir);
    result
}

/// Erledigt `work` für 0 bis `count`, mehrere gleichzeitig: Die Zeitlupe rechnet auf der CPU.
fn in_parallel<T: Send>(count: usize, work: impl Fn(usize) -> T + Sync) -> Vec<T> {
    let next = AtomicUsize::new(0);
    let results: Mutex<Vec<(usize, T)>> = Mutex::default();
    let workers = std::thread::available_parallelism().map_or(2, |cores| cores.get() / 3).clamp(2, 5);
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                let i = next.fetch_add(1, Ordering::Relaxed);
                if i >= count {
                    break;
                }
                let result = work(i);
                results.lock().unwrap().push((i, result));
            });
        }
    });
    let mut results = results.into_inner().unwrap();
    results.sort_by_key(|(i, _)| *i);
    results.into_iter().map(|(_, result)| result).collect()
}

fn build(ffmpeg: &Path, dir: &Path, out_dir: &Path, request: &Request, on_progress: impl Fn(usize, usize) + Sync) -> Result<Finished, String> {
    let music = analyze(ffmpeg, &request.music)?;
    let period = (music.beats[music.beats.len() - 1] - music.beats[0]) / (music.beats.len() - 1) as f64;
    let counts = intro_beats(period);
    let lead = if request.intro { counts.iter().sum() } else { 0 };
    if music.beats.len() < lead + 8 {
        return Err("Das Lied ist zu kurz für eine Montage.".into());
    }
    let mut moments: Vec<Moment> = in_parallel(request.clips.len(), |i| find_kills(ffmpeg, i, &request.clips[i])).concat();
    if moments.is_empty() {
        return Err("In den gewählten Clips ist kein Kill.".into());
    }
    // Geschätzte Zeitpunkte liegen oft daneben, etwa wenn der Kill vor dem Clip war. Sie
    // zählen nur, wenn es keine erkannten gibt (Aufleuchten im Spiel abgeschaltet).
    let all = moments.len();
    if moments.iter().any(|moment| moment.seen) {
        moments.retain(|moment| moment.seen);
    }
    let unclear = all - moments.len();
    // Die Länge richtet sich nach den Kills. Bis zur nächsten Eins können drei Beats wegfallen.
    let free = music.beats.len() - lead - 4;
    let size = shot_beats(moments.len(), period, free);
    let needed = (moments.len() * size).min(free);
    // Am liebsten läuft das Lied von Anfang an.
    let opening = first_cut(music.bar, lead);
    let from_opening = has_beat(&music.strength, opening);
    let cut = if from_opening { opening } else { find_drop(&music, needed as f64 * period, lead) };
    let beats = &music.beats[cut..(cut + needed + 1).min(music.beats.len())];
    let blend = match (request.intro, from_opening) {
        (true, _) => BLEND,
        // Ohne Intro zeigt schon der erste Clip den Anfang des Lieds.
        (false, true) => (beats[0] * FPS).round() / FPS,
        (false, false) => 0.0,
    };
    let shots = plan(&moments, beats, size, blend);
    if shots.is_empty() {
        return Err("Das Lied ist zu kurz für eine Montage.".into());
    }

    let steps = shots.len() + 1;
    let done = AtomicUsize::new(0);
    let step = || on_progress(done.fetch_add(1, Ordering::Relaxed) + 1, steps);
    on_progress(0, steps);

    let intro = request.intro.then(|| {
        if from_opening {
            // Das Intro beginnt mit dem Lied, nicht erst mit dessen erstem Beat.
            intro_speeds(&[&[0.0], &music.beats[1..=cut]].concat(), stretch_intro(counts, cut))
        } else {
            intro_speeds(&music.beats[cut - lead..], counts)
        }
    });
    // Bis zum ersten Beat der Clips, auf ganze Bilder.
    let intro_seconds = intro.as_ref().map_or(0.0, |speeds| (speeds.iter().map(|(length, _)| length).sum::<f64>() * FPS).round() / FPS);
    if request.intro {
        std::fs::write(dir.join("intro.mp4"), INTRO).map_err(|e| e.to_string())?;
    }
    if request.bodycam {
        std::fs::write(dir.join("logo.png"), LOGO).map_err(|e| e.to_string())?;
    }
    let (codec, codec_args) = find_encoder(ffmpeg);
    let pieces = in_parallel(shots.len(), |i| -> Result<Vec<[f32; 2]>, String> {
        let shot = &shots[i];
        let source = &request.clips[shot.clip];
        let (badge, name) = (format!("nummer{i}.txt"), format!("name{i}.txt"));
        let clock = format!("uhr{i}.txt");
        let named = request.names || request.bodycam;
        if named {
            let number = source.badge.as_deref();
            let number = if request.bodycam { number.map_or("FIB BODYCAM".into(), |n| format!("FIB BODYCAM  DN {n}")) } else { number.unwrap_or("FIB").to_string() };
            std::fs::write(dir.join(&badge), number).map_err(|e| e.to_string())?;
            std::fs::write(dir.join(&name), source.agent.trim()).map_err(|e| e.to_string())?;
        }
        if request.bodycam {
            // shortcut: Bei „Teil 2“ einer Serie zeigt die Uhr die Zeit von Teil 1; genauer, sobald der Server die Zeit je Teil kennt.
            let first = moments.iter().filter(|m| m.clip == shot.clip).map(|m| m.at).fold(f64::MAX, f64::min);
            let start = source.started_at as f64 / 1000.0 + shot.from - first;
            std::fs::write(dir.join(&clock), format!("%{{pts:localtime:{}}}", start.round() as i64)).map_err(|e| e.to_string())?;
        }
        let label = named.then_some((badge.as_str(), name.as_str()));
        let intro = intro.as_ref().filter(|_| i == 0);
        let camera = request.bodycam.then_some((1 + intro.is_some() as usize, clock.as_str()));
        let mut frames = shot.frames;
        let mut filter = shot_filter(intro.is_some() as usize, shot, i == 0, i + 1 == shots.len(), label, camera);
        let mut piece = command(ffmpeg);
        piece.current_dir(dir).args(["-hide_banner", "-loglevel", "error", "-y"]);
        if let Some(speeds) = intro {
            piece.args(["-i", "intro.mp4"]);
            let blend = intro_seconds - BLEND;
            frames += (blend * FPS).round() as u32;
            filter = format!("{}[intro];{filter}[shot];[intro][shot]xfade=transition=fade:duration={BLEND}:offset={blend:.4}", intro_filter(speeds));
        }
        let needed = source_at(&shot.speeds, f64::MAX) + 0.3;
        run(piece
            .args(["-ss", &format!("{:.4}", shot.from), "-t", &format!("{needed:.4}"), "-i"])
            .arg(&source.path)
            .args(if request.bodycam { &["-i", "logo.png"][..] } else { &[] })
            .args(["-filter_complex", &format!("{filter}[v]"), "-map", "[v]", "-an", "-frames:v", &frames.to_string(), "-pix_fmt", "yuv420p", "-c:v", codec])
            .args(codec_args)
            .args(["-b:v", "14M", "-maxrate", "20M", "-bufsize", "28M", "-bf", "0", "-g", "60", "-video_track_timescale", "15360", &format!("stueck{i}.mp4")]))
        .map_err(|error| format!("Clip von {} ließ sich nicht schneiden: {error}", source.agent))?;
        step();
        Ok(decode(ffmpeg, &source.path, shot.from, needed))
    });
    let game = pieces.into_iter().collect::<Result<Vec<_>, _>>()?;

    let start = if request.intro { intro_seconds - BLEND } else { 0.0 };
    let length = start + shots.iter().map(|shot| shot.frames).sum::<u32>() as f64 / FPS;
    // Vor dem Drop klingt das Lied gedämpft, sein eigener Anfang nicht.
    let (song_from, muffled_until) = if from_opening { (0.0, 0.0) } else { (music.beats[cut] - intro_seconds, intro_seconds) };
    let song = decode(ffmpeg, &request.music, song_from, length);
    let sound: Vec<u8> = mix(&song, &game, &shots, start, muffled_until).iter().flatten().flat_map(|v| v.to_le_bytes()).collect();
    std::fs::write(dir.join("ton.f32"), sound).map_err(|e| e.to_string())?;

    let list: String = (0..shots.len()).map(|i| format!("file 'stueck{i}.mp4'\n")).collect();
    std::fs::write(dir.join("liste.txt"), list).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let target = out_dir.join(format!("Montage {}.mp4", chrono::Local::now().format("%Y-%m-%d %H-%M-%S")));
    run(command(ffmpeg)
        .current_dir(dir)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", "liste.txt"])
        .args(["-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "ton.f32", "-map", "0:v", "-map", "1:a", "-c:v", "copy"])
        .args(["-af", "alimiter=limit=0.84:level=false", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"])
        .arg(&target))
    .map_err(|error| {
        let _ = std::fs::remove_file(&target);
        format!("Montage ließ sich nicht zusammenfügen: {error}")
    })?;
    step();

    let mut used: Vec<usize> = shots.iter().map(|shot| shot.clip).collect();
    used.dedup();
    Ok(Finished { path: target.display().to_string(), seconds: length, used: used.len(), kills: shots.len(), unclear })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Kicks im festen Takt mit leisem Rauschen dazwischen.
    fn kicks(bpm: f64, offset: f64, seconds: usize) -> Vec<f32> {
        let mut noise = 1u32;
        (0..RATE * seconds)
            .map(|i| {
                let time = i as f64 / RATE as f64 - offset;
                noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let hiss = (noise >> 16) as f64 / 65_536.0 * 0.02 - 0.01;
                let since = time.rem_euclid(60.0 / bpm);
                let kick = if time >= 0.0 { (-since * 25.0).exp() * (since * 60.0 * 2.0 * std::f64::consts::PI).sin() } else { 0.0 };
                (kick * 0.8 + hiss) as f32
            })
            .collect()
    }

    #[test]
    fn beats_match_the_kicks() {
        for (bpm, offset) in [(90.0, 0.3), (128.0, 0.11), (150.0, 0.2)] {
            let beats = track_beats(&onsets(&kicks(bpm, offset, 30)).0);
            let step = 60.0 / bpm;
            assert!((beats.len() as f64 - 30.0 / step).abs() <= 3.0, "{bpm} BPM: {} Beats", beats.len());
            for beat in &beats[1..beats.len() - 1] {
                let off = (beat - offset + step / 2.0).rem_euclid(step) - step / 2.0;
                assert!(off.abs() <= 0.03, "{bpm} BPM: Beat bei {beat} liegt {off} daneben");
            }
        }
    }

    #[test]
    fn syncopation_does_not_fool_the_tempo() {
        // Halbtakt bei 174 BPM: Kick auf 1 und versetzt, Snare auf 3, leise Hi-Hats.
        let sixteenth = 6000.0 / 174.0 / 4.0;
        let mut onset = vec![0.0; 6000];
        for step in 0..(6000.0 / sixteenth) as usize {
            onset[(step as f64 * sixteenth) as usize] = match step % 16 {
                0 | 6 | 8 | 14 => 3.0,
                n if n % 4 == 0 => 1.0,
                _ => 0.0,
            };
        }
        let beats = beat_period(&onset) / (sixteenth * 4.0);
        assert!((beats - 1.0).abs() < 0.02 || (beats - 2.0).abs() < 0.02, "Abstand {beats} Beats");
    }

    #[test]
    fn silence_has_no_beats() {
        assert!(track_beats(&onsets(&vec![0.0; RATE * 10]).0).is_empty());
    }

    #[test]
    fn turquoise_border_marks_the_kill() {
        let frame = |border: [u8; 3]| -> Vec<u8> {
            (0..LOOK_W * LOOK_H)
                .flat_map(|i| {
                    let (x, y) = (i % LOOK_W, i / LOOK_W);
                    if x == 0 || y == 0 || x == LOOK_W - 1 || y == LOOK_H - 1 { border } else { [90, 100, 110] }
                })
                .collect()
        };
        assert!(border_glow(&frame([40, 180, 170])) > 12.0);
        assert!(border_glow(&frame([90, 100, 110])) <= 12.0);
        // Türkiser Himmel nur oben zählt nicht.
        let mut sky = frame([90, 100, 110]);
        sky[..LOOK_W * 3 * 20].chunks_exact_mut(3).for_each(|p| p.copy_from_slice(&[40, 180, 170]));
        assert!(border_glow(&sky) <= 12.0);

        let mut glow = vec![0.0; 100];
        glow[20..35].fill(50.0);
        glow[27] = 0.0; // Ein Aussetzer trennt nicht.
        glow[70..80].fill(30.0);
        assert_eq!(flashes(&glow, 12.0), [(20, 50.0), (70, 30.0)]);
    }

    #[test]
    fn message_finds_the_kill_without_any_glow() {
        let mut area = vec![40u8; LOOK_W * MESSAGE_H * 3];
        let mut paint = |x: std::ops::Range<usize>, y: usize| x.for_each(|x| area[(y * LOOK_W + x) * 3..][..3].copy_from_slice(&[60, 210, 120]));
        // Balken der Meldung, darunter ein grüner Zaun quer durchs Bild.
        (70..73).for_each(|y| paint(6..146, y));
        (200..203).for_each(|y| paint(0..160, y));
        assert_eq!(message_bars(&area), 138);

        let dark = vec![0.0; 300];
        // Meldungen in Bild 60 und (darunter, während die erste noch läuft) 150; kurz verdeckt bei 100.
        let bars: Vec<usize> = (0..300).map(|i| if i == 100 { 0 } else { [60, 150].iter().filter(|m| i >= **m).map(|m| 140usize.saturating_sub(i - m)).sum() }).collect();
        assert_eq!(kill_frames(&dark, &dark, &bars, 9), [(58, false), (148, false)]);
        // Ein einzelnes grünes Bild ist keine Meldung.
        assert!(kill_frames(&dark, &dark, &(0..300).map(|i| if i == 90 { 123 } else { 0 }).collect::<Vec<_>>(), 9).is_empty());
        // Der Nebel bei 147 ist genauer als die Meldung; Nebel ohne Meldung zählt nicht.
        let fog: Vec<f64> = (0..300).map(|i| if (147..165).contains(&i) || (240..250).contains(&i) { 120.0 } else { 10.0 }).collect();
        assert_eq!(kill_frames(&dark, &fog, &bars, 9), [(58, false), (147, true)]);
        assert_eq!(kill_frames(&dark, &fog, &bars, 1), [(147, true)]);
        // Schon im ersten Bild da: Der Kill war vor dem Clip.
        assert!(kill_frames(&dark, &dark, &bars[62..140], 9).is_empty());
    }

    /// Kills in echten Clips: `FIB_FFMPEG`, `FIB_CLIPS` (Ordner).
    #[test]
    #[ignore]
    fn lists_kills_of_real_clips() {
        let ffmpeg = PathBuf::from(std::env::var("FIB_FFMPEG").unwrap());
        let mut paths: Vec<PathBuf> = std::fs::read_dir(std::env::var("FIB_CLIPS").unwrap()).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "mp4")).collect();
        paths.sort();
        for path in paths {
            let found = find_kills(&ffmpeg, 0, &Source { path: path.clone(), kills: 20, agent: String::new(), badge: None, started_at: 0 });
            println!("KILLS {} {:?} {}", path.file_name().unwrap().to_string_lossy(), found.iter().map(|m| (m.at * 100.0).round() / 100.0).collect::<Vec<_>>(), if found[0].seen { "" } else { "geschätzt" });
        }
    }

    #[test]
    fn every_kill_lands_on_a_beat() {
        let beats: Vec<f64> = (0..=200).map(|i| 10.0 + i as f64 * 0.47).collect();
        for (count, at, left, blend) in [(1, 5.7, 3.3, BLEND), (5, 2.7, 3.3, BLEND), (14, 2.7, 3.3, 0.0), (40, 1.2, 4.0, BLEND), (9, 0.5, 1.0, BLEND), (9, 5.7, 0.4, 0.0)] {
            let moments: Vec<Moment> = (0..count).map(|clip| Moment { clip, at, left, light: 80.0, seen: true }).collect();
            let shots = plan(&moments, &beats, shot_beats(count, 0.47, 200), blend);
            // Alle Kills kommen vor.
            assert_eq!(shots.len(), count);
            let mut start = -blend;
            for shot in &shots {
                let shown = shot.from + source_at(&shot.speeds, shot.kill);
                assert!((shown - at).abs() < 0.02, "Kill bei {at}, gezeigt wird {shown}");
                assert!(shot.from + source_at(&shot.speeds, f64::MAX) <= at + left + 0.1, "über das Clipende hinaus");
                let nearest = beats.iter().map(|b| (b - beats[0] - start - shot.kill).abs()).fold(f64::MAX, f64::min);
                assert!(nearest <= 1.0 / FPS, "{count} Clips: Kill liegt {nearest} s neben dem Beat");
                let length: f64 = shot.speeds.iter().map(|(length, _)| length).sum();
                assert!((length - shot.frames as f64 / FPS).abs() < 0.02);
                start += shot.frames as f64 / FPS;
            }
        }
    }

    #[test]
    fn length_follows_the_kills() {
        assert_eq!(shot_beats(10, 0.47, 400), 8);
        assert_eq!(shot_beats(10, 0.69, 400), 4);
        // Zu viele für das Lied: kürzere Stücke, aber nie unter 1,3 Sekunden.
        assert_eq!(shot_beats(80, 0.47, 400), 4);
        assert_eq!(shot_beats(800, 0.47, 400), 4);
    }

    #[test]
    fn only_the_kill_is_slow_and_nothing_is_sped_up() {
        let speeds = velocity(2.0, 3.0, 4.0, 2.6, 3.3);
        let at = |time: f64| (source_at(&speeds, time + 0.02) - source_at(&speeds, time - 0.02)) / 0.04;
        assert!(speeds.iter().all(|(_, speed)| *speed <= 1.0));
        assert!((at(0.1) - 1.0).abs() < 1e-6 && (at(3.9) - 1.0).abs() < 1e-6);
        assert!(at(1.97) < 0.35 && (at(2.5) - SLOW).abs() < 1e-6);
    }

    #[test]
    fn steady_grid_removes_the_wobble() {
        let period = 60.0 / 113.97;
        let mut onset = vec![0.0; 20_000];
        let hits: Vec<f64> = (0..).map(|i| 0.2 + i as f64 * period).take_while(|t| *t < 199.0).collect();
        hits.iter().for_each(|t| onset[(t * 100.0) as usize] = 1.0);
        let wobbly: Vec<f64> = hits.iter().enumerate().map(|(i, t)| t + [0.0, 0.04, -0.03, 0.02][i % 4]).collect();
        let grid = steady_beats(&onset, &wobbly).unwrap();
        for hit in &hits {
            let off = grid.iter().map(|beat| (beat - hit).abs()).fold(f64::MAX, f64::min);
            assert!(off < 0.02, "{hit}: {off} daneben");
        }
        // Schneller werdendes Lied: kein Raster.
        let mut onset = vec![0.0; 20_000];
        let rushing: Vec<f64> = (0..300).map(|i| i as f64 * 0.6 - (i * i) as f64 * 0.0004).collect();
        rushing.iter().for_each(|t| onset[(t * 100.0) as usize] = 1.0);
        assert!(steady_beats(&onset, &rushing).is_none());
    }

    #[test]
    fn bar_starts_where_the_song_changes() {
        let beats: Vec<f64> = (0..64).map(|i| i as f64 * 0.5).collect();
        // Ab dem dritten Beat alle 16 Beats laut oder leise.
        let energy: Vec<f64> = (0..3200).map(|i| if (i / 50 + 14) / 16 % 2 == 0 { 1.0 } else { 0.1 }).collect();
        assert_eq!(first_of_bar(&beats, &energy, &energy), 2);
    }

    #[test]
    fn the_bang_before_the_glow_is_the_kill() {
        let mut sound = vec![[0.001f32; 2]; 96_000];
        sound[(0.89 * SOUND_RATE) as usize..][..4000].fill([0.5; 2]);
        assert!((shot_before(&sound, 1.0) - 0.89).abs() < 0.012);
        assert_eq!(shot_before(&vec![[0.0; 2]; 96_000], 1.0), 0.875);
        assert_eq!(shot_before(&[], 1.0), 0.875);
    }

    #[test]
    fn intro_marks_land_on_beats() {
        for period in [0.3, 0.47, 0.69, 1.0] {
            let beats: Vec<f64> = (0..40).map(|i| 5.0 + i as f64 * period).collect();
            let counts = intro_beats(period);
            let speeds = intro_speeds(&beats, counts);
            let mut beat = 0;
            for (i, count) in counts.iter().enumerate() {
                beat += count;
                assert!((source_at(&speeds, beats[beat] - beats[0]) - INTRO_MARKS[i + 1]).abs() < 1e-6);
                assert!((0.6..=1.7).contains(&speeds[i].1), "{period}: Tempo {}", speeds[i].1);
            }
        }
    }

    #[test]
    fn intro_covers_the_beginning_of_the_song() {
        // Beats reichen bis zum Anfang, auch wenn der erste erkannte spät kommt.
        let beats = from_start(vec![5.2, 5.7, 6.2]);
        assert!((beats[0] - 0.2).abs() < 1e-9 && beats.len() == 13);
        assert!(from_start(Vec::new()).is_empty());

        for (period, bar) in [0.3, 0.47, 0.69, 1.0].into_iter().flat_map(|period| (0..4).map(move |bar| (period, bar))) {
            let beats: Vec<f64> = (0..60).map(|i| 0.2 + i as f64 * period).collect();
            let counts = intro_beats(period);
            let lead = counts.iter().sum();
            let cut = first_cut(bar, lead);
            assert!(cut % 4 == bar && (lead..lead + 4).contains(&cut));
            let speeds = intro_speeds(&[&[0.0], &beats[1..=cut]].concat(), stretch_intro(counts, cut));
            // Das Intro füllt genau die Zeit von null bis zum ersten Schnitt.
            assert!((speeds.iter().map(|(length, _)| length).sum::<f64>() - beats[cut]).abs() < 1e-9);
            assert!((source_at(&speeds, beats[cut]) - INTRO_MARKS[4]).abs() < 1e-6);
            assert!(speeds.iter().all(|(_, speed)| (0.4..=1.7).contains(speed)), "{period}/{bar}: {speeds:?}");
        }
    }

    #[test]
    fn drop_after_a_quiet_part_is_chosen() {
        let energy: Vec<f64> = (0..6000).map(|i| if (3000..4500).contains(&i) { 1.0 } else { 0.1 }).collect();
        let music = Music { beats: (0..120).map(|i| i as f64 * 0.5).collect(), strength: Vec::new(), energy, bar: 0 };
        assert_eq!(music.beats[find_drop(&music, 15.0, 10)], 30.0);
        // Nur auf einer Eins.
        assert_eq!(find_drop(&Music { bar: 2, beats: music.beats.clone(), strength: Vec::new(), energy: music.energy.clone() }, 15.0, 10) % 4, 2);
        // Lied kürzer als gewünscht: gleich nach dem Platz fürs Intro.
        assert_eq!(find_drop(&music, 300.0, 10), 12);
    }

    #[test]
    fn song_starts_at_its_beginning_only_with_a_beat() {
        assert!(has_beat(&[3.0; 100], 8));
        // Ruhiger Anfang, der Beat setzt erst bei 32 ein.
        let late: Vec<f64> = (0..100).map(|i| if i < 32 { 1.0 } else { 4.0 }).collect();
        assert!(!has_beat(&late, 8));
    }

    #[test]
    fn slow_motion_muffles_the_song_and_slows_the_game() {
        let tone = |hz: f64, seconds: f64| -> Vec<[f32; 2]> { (0..(seconds * SOUND_RATE) as usize).map(|i| [(i as f64 / SOUND_RATE * hz * 2.0 * std::f64::consts::PI).sin() as f32; 2]).collect() };
        let crossings = |part: &[[f32; 2]]| part.windows(2).filter(|w| w[0][0] < 0.0 && w[1][0] >= 0.0).count() as f64;
        let loud = |part: &[[f32; 2]]| part.iter().map(|v| v[0].abs()).fold(0.0, f32::max);
        let shot = Shot { clip: 0, from: 0.0, speeds: vec![(1.0, 1.0), (1.0, 0.25), (1.0, 1.0)], kill: 1.0, slow_end: 2.0, beat: 0.5, frames: 180, light: 80.0 };
        let at = |time: f64| (time * SOUND_RATE) as usize;

        let song = mix(&tone(6000.0, 3.0), &[Vec::new()], std::slice::from_ref(&shot), 0.0, 0.0);
        assert_eq!(song.len(), at(3.0));
        assert!(loud(&song[at(1.6)..at(1.9)]) < 0.2 * loud(&song[at(0.6)..at(0.9)]));

        let game = mix(&[], &[tone(400.0, 3.0)], &[shot], 0.0, 0.0);
        let (normal, slow) = (crossings(&game[at(0.3)..at(0.8)]), crossings(&game[at(1.3)..at(1.8)]));
        assert!((normal / slow - 4.0).abs() < 0.2, "{normal} zu {slow}");
    }

    #[test]
    fn only_youtube_links_are_accepted() {
        for link in ["https://www.youtube.com/watch?v=abc", "youtu.be/abc", " https://music.youtube.com/watch?v=abc "] {
            assert!(youtube_url(link).is_some(), "{link}");
        }
        for link in ["https://youtube.com.example.org/x", "https://example.org/youtube.com", "file://youtube.com/c:/x", "--exec=calc", "C:\\Musik\\lied.mp3", ""] {
            assert!(youtube_url(link).is_none(), "{link}");
        }
    }

    /// Lädt yt-dlp und ein freies Lied wirklich herunter.
    #[test]
    #[ignore]
    fn loads_a_real_song() {
        let base = std::env::temp_dir().join("fib-montage-test");
        let load = |link: &'static str| tauri::async_runtime::block_on(song(&crate::api::client(), &base.join("tools"), &base.join("lieder"), link));
        let done = load("https://youtu.be/K4DyBUG242c").unwrap();
        println!("{done:?}");
        assert!(std::fs::metadata(&done.path).unwrap().len() > 1_000_000 && done.title.contains("Jéja"));
        println!("{}", load("https://youtu.be/xxxxxxxxxxx").unwrap_err());
    }

    /// Schreibt die Beats aller Lieder in `FIB_SONGS` zum Nachprüfen neben die Dateien.
    #[test]
    #[ignore]
    fn lists_beats_of_real_songs() {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} setzen"));
        for song in std::fs::read_dir(var("FIB_SONGS")).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e != "txt")) {
            let beats = analyze(Path::new(&var("FIB_FFMPEG")), &song).unwrap().beats;
            std::fs::write(song.with_extension("txt"), beats.iter().map(|b| format!("{b}\n")).collect::<String>()).unwrap();
        }
    }

    /// Echte Montage: `FIB_FFMPEG`, `FIB_CLIPS` (Ordner), `FIB_MUSIC`; `FIB_COUNT` nimmt nur die neuesten Clips, `FIB_BODYCAM` schaltet den Look ein.
    #[test]
    #[ignore]
    fn builds_a_real_montage() {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} setzen"));
        let mut paths: Vec<PathBuf> = std::fs::read_dir(var("FIB_CLIPS")).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "mp4")).collect();
        paths.sort();
        let count = std::env::var("FIB_COUNT").map_or(paths.len(), |n| n.parse().unwrap());
        paths.drain(..paths.len().saturating_sub(count));
        let clips = paths.into_iter().map(|path| Source { kills: (media::duration_seconds(&path).unwrap() / 6.0).round().max(1.0) as u32, path, agent: "Max Mustermann".into(), badge: Some("07".into()), started_at: 1_798_584_450_000 }).collect();
        let base = std::env::temp_dir().join("fib-montage-test");
        let request = Request { clips, music: var("FIB_MUSIC").into(), intro: true, names: true, bodycam: std::env::var("FIB_BODYCAM").is_ok() };
        let started = std::time::Instant::now();
        let done = create(Path::new(&var("FIB_FFMPEG")), &base.join("arbeit"), &base.join("fertig"), &request, |done, total| println!("{done}/{total}")).unwrap();
        println!("{done:?} in {:?}", started.elapsed());
        let duration = media::duration_seconds(Path::new(&done.path)).unwrap();
        assert!((duration - done.seconds).abs() < 0.1, "{duration} statt {}", done.seconds);
        assert!(!base.join("arbeit").exists());
    }
}

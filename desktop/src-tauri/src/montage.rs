//! Montage: schneidet Kill-Clips hochkant (1080 × 1920) auf ein Lied. Geschnitten wird auf
//! den Beats, und jeder Kill fällt genau auf einen Beat.

use std::{
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::media;

const FPS: f64 = 60.0;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
const INTRO: &[u8] = include_bytes!("../assets/fib-intro.mp4");

#[derive(Clone, Debug, Deserialize)]
pub struct Source {
    pub path: PathBuf,
    pub kills: u32,
    pub agent: String,
    pub badge: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Request {
    pub clips: Vec<Source>,
    pub music: PathBuf,
    /// Länge ohne Intro.
    pub seconds: u32,
    pub intro: bool,
    /// Dienstnummer und Name des Agents einblenden.
    pub names: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct Finished {
    pub path: String,
    pub seconds: f64,
    pub used: usize,
    pub kills: usize,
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

/// Zeitpunkte der Kills. Der Katalog kennt nur ihre Zahl, aber jeder Kill hat gleich viel
/// Vor- und Nachlauf (2, 3 oder 5 s).
/// shortcut: Liegen Kills dicht beieinander, sind nur der erste und der letzte bekannt;
/// genauer wird es erst, wenn die App die Zeitpunkte beim Hochladen mitschickt.
fn kill_moments(kills: u32, duration: f64) -> Vec<f64> {
    if kills == 0 || duration < 1.0 {
        return Vec::new();
    }
    if kills == 1 {
        return vec![duration / 2.0];
    }
    if let Some(pad) = [3.0, 2.0, 5.0].into_iter().find(|pad| (duration - kills as f64 * 2.0 * pad).abs() < 0.6) {
        return (0..kills).map(|i| pad * (2 * i + 1) as f64).collect();
    }
    let first = 3f64.min(duration / 2.0);
    let last = duration - 3.0;
    if last - first >= 2.0 { vec![first, last] } else { vec![first] }
}

// ── Beats ────────────────────────────────────────────────────────────

const RATE: usize = 12_000;
/// 100 Werte je Sekunde.
const HOP: usize = RATE / 100;

struct Music {
    /// Beats in Sekunden.
    beats: Vec<f64>,
    /// Lautstärke je Hundertstelsekunde.
    energy: Vec<f64>,
}

/// Wie stark an jeder Stelle etwas einsetzt; Bässe zählen doppelt, dort sitzt die Kick.
fn onsets(samples: &[f32]) -> (Vec<f64>, Vec<f64>) {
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
    (onset, full_energy)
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
    let (onset, energy) = onsets(&samples);
    let beats = track_beats(&onset);
    if beats.len() < 8 {
        return Err("In diesem Lied sind keine Beats zu erkennen. Bitte nehmen Sie ein anderes oder längeres.".into());
    }
    Ok(Music { beats, energy })
}

/// Der lauteste Abschnitt von `seconds` Länge, meist der Drop. Liefert seine Beats.
fn best_part(music: &Music, seconds: f64) -> &[f64] {
    let mut sums = vec![0.0];
    for value in &music.energy {
        sums.push(sums.last().unwrap() + value);
    }
    let index = |time: f64| ((time * 100.0) as usize).min(music.energy.len());
    let end = music.energy.len() as f64 / 100.0;
    let start = (0..music.beats.len())
        .take_while(|&i| i == 0 || music.beats[i] + seconds <= end)
        .max_by(|&a, &b| {
            let loud = |i: usize| sums[index(music.beats[i] + seconds)] - sums[index(music.beats[i])];
            // Bei Gleichstand die frühere Stelle.
            loud(a).total_cmp(&loud(b)).then(b.cmp(&a))
        })
        .unwrap_or(0);
    let from = music.beats[start];
    let count = music.beats[start..].iter().take_while(|beat| **beat <= from + seconds + 0.05).count();
    &music.beats[start..start + count]
}

// ── Schnittplan ──────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq)]
struct Moment {
    clip: usize,
    at: f64,
}

#[derive(Clone, Debug, PartialEq)]
struct Shot {
    clip: usize,
    /// Beginn im Clip.
    from: f64,
    /// So lange nach Beginn fällt der Kill.
    kill_after: f64,
    frames: u32,
}

/// Verteilt die Kills auf die Beats. Zwischen zwei Schnitten liegen 2, 4, 8 oder 16 Beats:
/// so wenige, dass möglichst alle Kills hineinpassen, aber genug, um die Länge zu füllen.
fn plan(moments: &[Moment], beats: &[f64]) -> Vec<Shot> {
    if moments.is_empty() || beats.len() < 3 {
        return Vec::new();
    }
    let total = beats[beats.len() - 1] - beats[0];
    let period = total / (beats.len() - 1) as f64;
    let sizes: Vec<usize> = [2, 4, 8, 16].into_iter().filter(|n| (1.0..=4.6).contains(&(*n as f64 * period)) && *n < beats.len()).collect();
    let size = sizes
        .iter()
        .copied()
        .find(|n| moments.len() * n >= beats.len() - 1 - (beats.len() - 1) % n)
        .or(sizes.last().copied())
        .unwrap_or(2);
    let count = ((beats.len() - 1) / size).min(moments.len());
    let frame = |beat: usize| ((beats[beat] - beats[0]) * FPS).round();
    (0..count)
        .map(|i| {
            // Passen nicht alle hinein, gleichmäßig über die Auswahl verteilt auslassen.
            let moment = moments[i * moments.len() / count];
            let cut = i * size;
            // Beginnt der Clip zu spät, kommt der Kill einen Beat früher.
            let lead = (0..=size / 2).rev().find(|k| beats[cut + k] - beats[cut] <= moment.at).unwrap_or(0);
            let kill_after = (frame(cut + lead) - frame(cut)) / FPS;
            Shot { clip: moment.clip, from: (moment.at - kill_after).max(0.0), kill_after, frames: (frame(cut + size) - frame(cut)) as u32 }
        })
        .collect()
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

fn encode(ffmpeg: &Path, dir: &Path, input: &[String], filter: &str, frames: u32, encoder: usize, out: &str) -> Result<(), String> {
    let (codec, args) = ENCODERS[encoder];
    run(command(ffmpeg)
        .current_dir(dir)
        .args(["-hide_banner", "-loglevel", "error", "-y"])
        .args(input)
        .args(["-filter_complex", filter, "-map", "[v]", "-an", "-frames:v", &frames.to_string(), "-c:v", codec])
        .args(args)
        .args(["-b:v", "14M", "-maxrate", "20M", "-bufsize", "28M", "-bf", "0", "-g", "60", "-video_track_timescale", "15360", out]))
}

/// Mitte des Bildes hochkant; beim Kill ein kurzer Zoom und ein Aufblitzen.
/// `label`: Dateien mit Dienstnummer und Name.
fn shot_filter(shot: &Shot, label: Option<(&str, &str)>) -> String {
    let kill = shot.kill_after;
    let zoom = format!("(1+0.1*exp(-9*(t-{kill:.4}))*gte(t,{kill:.4}))");
    let name = label.map_or(String::new(), |(badge, name)| {
        let text = |file: &str, size: u32, color: &str, y: u32| {
            format!(
                ",drawtext=textfile={file}:expansion=none:fontfile='C\\:/Windows/Fonts/bahnschrift.ttf':fontsize={size}:fontcolor={color}:\
                 shadowcolor=black@0.55:shadowx=0:shadowy=2:x=112:y={y}"
            )
        };
        format!(",drawbox=x=84:y=1318:w=5:h=96:color=0xFFC20E:t=fill{}{}", text(badge, 32, "0xFFC20E", 1320), text(name, 54, "white", 1362))
    });
    format!(
        // Läuft der Clip vorher aus, bleibt das letzte Bild stehen.
        "color=c=black:s=1080x1920:r=60[bg];\
         [0:v]setpts=PTS-STARTPTS,fps=60,tpad=stop_mode=clone:stop_duration=20,crop=trunc(ih*9/32)*2:ih,\
         scale=w='trunc(540*{zoom})*2':h='trunc(960*{zoom})*2':eval=frame:flags=bicubic,setsar=1[clip];\
         [bg][clip]overlay=x=(W-w)/2:y=(H-h)/2,\
         eq=brightness='0.22*exp(-14*(t-{kill:.4}))*gte(t,{kill:.4})':eval=frame{name},format=yuv420p[v]"
    )
}

/// Baut die Montage in `out_dir`; `dir` ist ein eigener Arbeitsordner und wird geleert.
pub fn create(ffmpeg: &Path, dir: &Path, out_dir: &Path, request: &Request, on_progress: impl Fn(usize, usize)) -> Result<Finished, String> {
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let result = build(ffmpeg, dir, out_dir, request, on_progress);
    let _ = std::fs::remove_dir_all(dir);
    result
}

fn build(ffmpeg: &Path, dir: &Path, out_dir: &Path, request: &Request, on_progress: impl Fn(usize, usize)) -> Result<Finished, String> {
    let moments: Vec<Moment> = request
        .clips
        .iter()
        .enumerate()
        .flat_map(|(clip, source)| kill_moments(source.kills, media::duration_seconds(&source.path).unwrap_or(0.0)).into_iter().map(move |at| Moment { clip, at }))
        .collect();
    if moments.is_empty() {
        return Err("In den gewählten Clips ist kein Kill.".into());
    }
    let music = analyze(ffmpeg, &request.music)?;
    let beats = best_part(&music, request.seconds.clamp(5, 300) as f64);
    let shots = plan(&moments, beats);
    if shots.is_empty() {
        return Err("Das Lied ist zu kurz für eine Montage.".into());
    }

    let steps = shots.len() + 1 + request.intro as usize;
    let mut done = 0;
    let mut step = || {
        done += 1;
        on_progress(done, steps);
    };
    on_progress(0, steps);

    let mut encoder = 0;
    let mut pieces = Vec::new();
    for (i, shot) in shots.iter().enumerate() {
        let source = &request.clips[shot.clip];
        if request.names {
            std::fs::write(dir.join("nummer.txt"), source.badge.as_deref().unwrap_or("FIB")).map_err(|e| e.to_string())?;
            std::fs::write(dir.join("name.txt"), source.agent.trim()).map_err(|e| e.to_string())?;
        }
        let filter = shot_filter(shot, request.names.then_some(("nummer.txt", "name.txt")));
        let input = ["-ss".to_string(), format!("{:.4}", shot.from), "-i".into(), source.path.display().to_string()];
        let piece = format!("stueck{i}.mp4");
        // Welcher Encoder hier geht, zeigt das erste Stück; danach bleibt es dabei.
        loop {
            match encode(ffmpeg, dir, &input, &filter, shot.frames, encoder, &piece) {
                Ok(()) => break,
                Err(_) if i == 0 && encoder + 1 < ENCODERS.len() => encoder += 1,
                Err(error) => return Err(format!("Clip von {} ließ sich nicht schneiden: {error}", source.agent)),
            }
        }
        pieces.push(piece);
        step();
    }

    let mut intro_seconds = 0.0;
    if request.intro {
        std::fs::write(dir.join("intro.mp4"), INTRO).map_err(|e| e.to_string())?;
        let frames = (media::duration_seconds(&dir.join("intro.mp4")).ok_or("Das Intro ist nicht lesbar")? * FPS).floor() as u32;
        intro_seconds = frames as f64 / FPS;
        // Neu kodiert, damit es zu den anderen Stücken passt.
        encode(ffmpeg, dir, &["-i".into(), "intro.mp4".into()], "[0:v]fps=60,setsar=1,format=yuv420p[v]", frames, encoder, "stueck-intro.mp4")?;
        pieces.insert(0, "stueck-intro.mp4".into());
        step();
    }

    let list: String = pieces.iter().map(|piece| format!("file '{piece}'\n")).collect();
    std::fs::write(dir.join("liste.txt"), list).map_err(|e| e.to_string())?;
    let length = shots.iter().map(|shot| shot.frames).sum::<u32>() as f64 / FPS;
    // Lieder sind verschieden laut ausgesteuert: auf die Lautstärke des Intros bringen.
    let part = &music.energy[(beats[0] * 100.0) as usize..((beats[beats.len() - 1] * 100.0) as usize).min(music.energy.len())];
    let gain = (-13.0 - 10.0 * (part.iter().sum::<f64>() / part.len() as f64).max(1e-6).log10()).clamp(-15.0, 15.0);
    let song = format!(
        "[1:a:0]atrim=start={:.4}:duration={length:.4},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,\
         apad=whole_dur={length:.4},afade=t=in:d=0.03,afade=t=out:st={:.4}:d=1.2,volume={gain:.2}dB,alimiter=limit=0.8:level=false",
        beats[0],
        (length - 1.2).max(0.0)
    );
    let mut join = command(ffmpeg);
    join.current_dir(dir).args(["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", "liste.txt", "-i"]).arg(&request.music);
    let sound = if request.intro {
        join.args(["-i", "intro.mp4"]);
        format!("[2:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration={intro_seconds:.4}[i];{song}[m];[i][m]concat=n=2:v=0:a=1[a]")
    } else {
        format!("{song}[a]")
    };
    std::fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
    let target = out_dir.join(format!("Montage {}.mp4", chrono::Local::now().format("%Y-%m-%d %H-%M-%S")));
    run(join
        .args(["-filter_complex", &sound, "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart"])
        .arg(&target))
    .map_err(|error| {
        let _ = std::fs::remove_file(&target);
        format!("Montage ließ sich nicht zusammenfügen: {error}")
    })?;
    step();

    let mut used: Vec<usize> = shots.iter().map(|shot| shot.clip).collect();
    used.dedup();
    Ok(Finished { path: target.display().to_string(), seconds: intro_seconds + length, used: used.len(), kills: shots.len() })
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
    fn kill_moments_follow_the_padding() {
        assert_eq!(kill_moments(1, 6.0), [3.0]);
        assert_eq!(kill_moments(1, 4.0), [2.0]);
        assert_eq!(kill_moments(3, 18.0), [3.0, 9.0, 15.0]);
        assert_eq!(kill_moments(2, 20.0), [5.0, 15.0]);
        // Zusammengefasste Serie: nur Anfang und Ende sind sicher.
        assert_eq!(kill_moments(3, 13.0), [3.0, 10.0]);
        assert_eq!(kill_moments(2, 7.0), [3.0]);
        assert!(kill_moments(0, 6.0).is_empty());
    }

    #[test]
    fn every_kill_lands_on_a_beat() {
        let beats: Vec<f64> = (0..=60).map(|i| 10.0 + i as f64 * 0.47).collect();
        for count in [1, 5, 14, 40, 200] {
            let moments: Vec<Moment> = (0..count).map(|clip| Moment { clip, at: 3.0 }).collect();
            let shots = plan(&moments, &beats);
            assert!(!shots.is_empty() && shots.len() <= count);
            let mut start = 0.0;
            for shot in &shots {
                assert!((shot.from + shot.kill_after - 3.0).abs() < 1e-6);
                let kill = start + shot.kill_after;
                let nearest = beats.iter().map(|b| (b - beats[0] - kill).abs()).fold(f64::MAX, f64::min);
                assert!(nearest <= 1.0 / FPS, "{count} Clips: Kill liegt {nearest} s neben dem Beat");
                start += shot.frames as f64 / FPS;
            }
            // Genug Kills füllen die Länge ganz.
            if count >= 14 {
                assert!(start > 24.0, "{count} Clips: nur {start} s");
            }
        }
    }

    #[test]
    fn kill_right_at_the_start_still_works() {
        let beats: Vec<f64> = (0..=16).map(|i| i as f64 * 0.5).collect();
        let shots = plan(&[Moment { clip: 0, at: 0.6 }], &beats);
        assert_eq!((shots[0].kill_after, shots[0].from), (0.5, 0.09999999999999998));
    }

    #[test]
    fn loudest_part_is_chosen() {
        let energy: Vec<f64> = (0..6000).map(|i| if (3000..4500).contains(&i) { 1.0 } else { 0.1 }).collect();
        let music = Music { beats: (0..120).map(|i| i as f64 * 0.5).collect(), energy };
        let part = best_part(&music, 15.0);
        assert_eq!((part[0], *part.last().unwrap()), (30.0, 45.0));
        // Lied kürzer als gewünscht: alles nehmen.
        assert_eq!(best_part(&music, 300.0).len(), 120);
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

    /// Echte Montage: `FIB_FFMPEG`, `FIB_CLIPS` (Ordner), `FIB_MUSIC`; `FIB_SECONDS` optional.
    #[test]
    #[ignore]
    fn builds_a_real_montage() {
        let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} setzen"));
        let mut paths: Vec<PathBuf> = std::fs::read_dir(var("FIB_CLIPS")).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "mp4")).collect();
        paths.sort();
        let clips = paths.into_iter().map(|path| Source { kills: (media::duration_seconds(&path).unwrap() / 6.0).round().max(1.0) as u32, path, agent: "Max Mustermann".into(), badge: Some("07".into()) }).collect();
        let base = std::env::temp_dir().join("fib-montage-test");
        let request = Request { clips, music: var("FIB_MUSIC").into(), seconds: std::env::var("FIB_SECONDS").map_or(20, |s| s.parse().unwrap()), intro: true, names: true };
        let started = std::time::Instant::now();
        let done = create(Path::new(&var("FIB_FFMPEG")), &base.join("arbeit"), &base.join("fertig"), &request, |done, total| println!("{done}/{total}")).unwrap();
        println!("{done:?} in {:?}", started.elapsed());
        let duration = media::duration_seconds(Path::new(&done.path)).unwrap();
        assert!((duration - done.seconds).abs() < 0.1, "{duration} statt {}", done.seconds);
        assert!(!base.join("arbeit").exists());
    }
}

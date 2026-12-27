//! Kill-Clips: Kills im Spiel erkennen, Clip im Clip-Programm speichern lassen,
//! die Kills (± ein paar Sekunden) herausschneiden, unter das Discord-Limit
//! rendern und als Bot in den eigenen Clips-Channel posten.
//!
//! Zwei Threads: Der Wächter prüft kleine Bildschirmausschnitte und sammelt Kills
//! zu Serien: Kill-Feed 2× pro Sekunde, Marker 10×. Der Arbeiter speichert,
//! schneidet und lädt jede fertige Serie hoch – die Erkennung läuft derweil weiter.

pub mod detect;
mod lifecycle;
pub mod ocr;
mod pixels;
pub mod plan;
pub mod render;
pub mod reference;
pub mod review;
pub mod screen;

use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime},
};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

use crate::{api, clipper, media, notice, AppState};
use detect::{FeedEvent, HitmarkerTracker, KillfeedTracker};
use screen::{Image, Region};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    /// Früher für die Namenssuche nötig – der NERO-V-Kill-Feed sagt „Du hast …“ selbst.
    pub player_name: String,
    pub killfeed: Option<Region>,
    /// Bereich des Kill-Markers; ohne Angabe die Bildschirmmitte (Fadenkreuz).
    pub hitmarker: Option<Region>,
    pub hitmarker_threshold: f32,
    /// Ohne eingerichteten Kill-Feed kurze Kill-Marker-Pulse auswerten.
    pub use_marker: bool,
    /// Kills mit höchstens so viel Abstand landen im selben Video.
    pub merge_seconds: u32,
    pub pre_seconds: f32,
    pub post_seconds: f32,
    /// Länge des Replay-Puffers, wenn das Programm sie nicht verrät (Medal).
    pub replay_seconds: u32,
    /// Nach dem Schneiden die lange Originalaufnahme löschen.
    pub delete_source: bool,
    /// Auch den eigenen Tod aufnehmen.
    pub record_deaths: bool,
    /// Fertige Clips erst zeigen, statt sie sofort hochzuladen.
    pub review: bool,
    /// Hinweis im Spiel bei Kill, gespeichertem Clip und angehaltener Aufnahme.
    pub notice: notice::Mode,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            player_name: String::new(),
            killfeed: None,
            hitmarker: None,
            hitmarker_threshold: 0.25,
            use_marker: true,
            merge_seconds: 60,
            pre_seconds: 3.0,
            post_seconds: 3.0,
            replay_seconds: 60,
            delete_source: true,
            record_deaths: false,
            review: false,
            notice: notice::Mode::Sound,
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub channel: Option<ChannelInfo>,
    /// `channel` ist ein eigener Webhook, kein Clips-Kanal.
    #[serde(default)]
    pub webhook: bool,
    pub limit_bytes: u64,
    pub reason: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ChannelInfo {
    pub name: String,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub running: bool,
    /// "idle" | "watching" | "saving" | "rendering" | "uploading"
    pub phase: String,
    pub pending_kills: usize,
    pub pending_deaths: usize,
    pub target: Option<Target>,
    /// Was die Texterkennung zuletzt im Kill-Feed gelesen hat (zum Einstellen).
    pub last_feed: String,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    kind: &'static str,
    message: String,
    link: Option<String>,
    path: Option<String>,
    /// ms seit 1970
    at: u64,
}

/// Ein erkannter Kill oder eigener Tod; der Name des anderen kommt aus dem Kill-Feed
/// (beim Marker allein unbekannt).
#[derive(Clone, Debug)]
struct Kill {
    at: SystemTime,
    name: Option<String>,
    death: bool,
}

struct Session {
    kills: Vec<Kill>,
}

#[derive(Default)]
pub struct KillClips {
    watcher: Arc<lifecycle::WatchControl>,
    status: Arc<Mutex<Status>>,
    pub review: review::Queue,
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn emit_event(app: &AppHandle, kind: &'static str, message: impl Into<String>, link: Option<String>, path: Option<String>) {
    let _ = app.emit("killclip-event", Event { kind, message: message.into(), link, path, at: millis(SystemTime::now()) });
}

fn update_status(app: &AppHandle, status: &Arc<Mutex<Status>>, change: impl FnOnce(&mut Status)) {
    let snapshot = {
        let mut guard = status.lock().unwrap();
        change(&mut guard);
        guard.clone()
    };
    let _ = app.emit("killclip-status", snapshot);
}

pub fn screenshot_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|dir| dir.join("kill-clip-einrichtung.bmp"))
}

/// Bild mit dem deutlichsten Kill-Marker aus der Einrichtung (kann ein anderes sein als das mit der Meldung).
fn marker_frame_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|dir| dir.join("kill-clip-marker.bmp"))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedReference {
    pub path: String,
    pub marker_path: Option<String>,
    pub width: u32,
    pub height: u32,
    pub hitmarker: Region,
}

/// Bilder der letzten Einrichtung – damit der Dialog beim nächsten Öffnen zeigt, was gilt.
pub fn saved_reference(app: &AppHandle) -> Option<SavedReference> {
    let path = screenshot_path(app)?;
    let shot = Image::load_bmp(&path)?;
    let marker = marker_frame_path(app).filter(|p| p.exists());
    Some(SavedReference {
        path: path.display().to_string(),
        marker_path: marker.map(|p| p.display().to_string()),
        width: shot.width,
        height: shot.height,
        hitmarker: center_region(shot.width, shot.height),
    })
}

/// Bild für den Marker-Probelauf: das Marker-Bild der Einrichtung, sonst das Einrichtungsbild.
fn marker_frame(app: &AppHandle) -> Option<Image> {
    marker_frame_path(app).and_then(|p| Image::load_bmp(&p)).or_else(|| screenshot_path(app).and_then(|p| Image::load_bmp(&p)))
}

pub fn output_dir(app: &AppHandle) -> PathBuf {
    crate::videos_dir(app).join("FIB Kill-Clips")
}

/// Fragt das Dashboard, wohin die Clips gehen und wie groß sie sein dürfen.
pub async fn fetch_target(client: &reqwest::Client) -> Result<Target, String> {
    serde_json::from_value(api::call(client, "GET", "/api/desktop/kill-clips", None).await?)
        .map_err(|_| "Unerwartete Antwort vom Dashboard".to_string())
}

impl KillClips {
    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    pub fn is_watching(&self) -> bool {
        self.watcher.is_active()
    }

    /// Eine Serie wartet noch auf ihren Clip: Der Aufnahmepuffer darf jetzt nicht geleert werden.
    pub fn needs_buffer(&self) -> bool {
        let status = self.status.lock().unwrap();
        status.pending_kills + status.pending_deaths > 0 || status.phase == "saving"
    }

    pub fn stop(&self, app: &AppHandle) {
        self.watcher.stop();
        update_status(app, &self.status, |s| {
            s.running = false;
            if s.phase == "watching" {
                s.phase = "idle".into();
            }
        });
    }

    pub async fn start(&self, app: AppHandle) -> Result<Status, String> {
        if self.status().running {
            return Ok(self.status());
        }
        let lease = self.watcher.acquire().ok_or("Die Kill-Erkennung startet oder beendet sich noch. Bitte kurz warten.")?;
        let state = app.state::<AppState>();
        let settings = state.settings.lock().unwrap().clone();
        let config = settings.kill_clip.clone();
        let has_feed = config.killfeed.is_some();
        if !has_feed && !config.use_marker {
            return Err("Bitte zuerst den Kill-Feed-Bereich festlegen (oder den Kill-Marker einschalten).".into());
        }
        if settings.clipper == crate::settings::Clipper::SelfClip && !state.recorder.is_running(&app) {
            return Err("FIB Self-Clip nimmt gerade nicht auf – bitte in den Einstellungen prüfen.".into());
        }

        let target = fetch_target(&state.client).await?;

        // Bildschirm und Texterkennung vorab prüfen, damit Fehler sofort sichtbar sind.
        if has_feed {
            ocr::Ocr::new()?;
        }
        screen::with_screen(|_| Ok(()))?;

        if !lease.running.load(Ordering::SeqCst) {
            screen::release();
            return Err("Start der Kill-Erkennung abgebrochen".into());
        }
        update_status(&app, &self.status, |s| {
            *s = Status { running: true, phase: "watching".into(), target: Some(target.clone()), ..Default::default() };
        });

        let (tx, rx) = mpsc::channel::<Session>();
        let running = lease.running.clone();
        let status = self.status.clone();
        let watcher_app = app.clone();
        let worker_status = self.status.clone();
        let worker_app = app.clone();
        let on_spawn_error = |error: std::io::Error| {
            self.watcher.stop();
            screen::release();
            update_status(&app, &self.status, |s| {
                s.running = false;
                s.phase = "idle".into();
                s.error = Some(error.to_string());
            });
            error.to_string()
        };
        thread::Builder::new()
            .name("kill-clip-arbeiter".into())
            .spawn(move || work(worker_app, target, worker_status, rx))
            .map_err(&on_spawn_error)?;
        thread::Builder::new()
            .name("kill-clip-waechter".into())
            .spawn(move || {
                let _lease = lease;
                watch(watcher_app, config, running, status, tx);
            })
            .map_err(on_spawn_error)?;
        Ok(self.status())
    }
}

/// Mittlere Helligkeitsänderung – bei 0 hat sich der Kill-Feed nicht bewegt.
fn changed(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return true;
    }
    let sum: u64 = a.iter().zip(b).map(|(x, y)| x.abs_diff(*y) as u64).sum();
    sum as f64 / a.len().max(1) as f64 > 1.0
}

const MARKER_TICK: Duration = Duration::from_millis(100);
// Meldungen bleiben Sekunden sichtbar. Nur der kurze Marker braucht 10 Hz.
const FEED_TICK: Duration = Duration::from_millis(500);
const MIN_PAUSE: Duration = Duration::from_millis(20);

/// Meldet einen Bildschirmfehler erst, wenn er länger als 5 Sekunden anhält.
fn report_screen_error(app: &AppHandle, status: &Arc<Mutex<Status>>, failing_since: &mut Option<Instant>, error: String) {
    let since = *failing_since.get_or_insert_with(Instant::now);
    if since.elapsed() >= Duration::from_secs(5) {
        update_status(app, status, |s| s.error = Some(format!("{error} – die App versucht es weiter.")));
    }
}

/// Ab diesem Wert gilt der Kill-Marker als gesehen (Live-Erkennung, Einrichtung und Probelauf).
pub const MARKER_THRESHOLD: f32 = 0.25;

/// Kill-Feed-Bereich für die Live-Erkennung. Eingerichtet wird an einer einzelnen Meldung:
/// * um die Hälfte nach rechts verbreitert – bei längeren Namen reicht die Box weiter,
///   und „getötet“ fiel am rechten Rand ab;
/// * nach unten über mehrere Plätze verlängert – weitere Meldungen stapeln sich unter
///   der laufenden und wurden sonst nie gesehen (`live_detection_log`).
fn live_feed_region(region: Region, screen_width: u32, screen_height: u32) -> Region {
    let width = (region.width * 3 / 2).min(screen_width.saturating_sub(region.x));
    let height = (region.height * FEED_SLOTS).min(screen_height.saturating_sub(region.y));
    Region { width, height, ..region }
}

/// So viele gestapelte Meldungen deckt der Live-Bereich ab.
const FEED_SLOTS: u32 = 4;

/// Bereich um das Fadenkreuz in der Bildschirmmitte, passend zur Auflösung.
fn center_region(width: u32, height: u32) -> Region {
    let size = ((64.0 * height as f32 / 1080.0).round() as u32).max(48);
    Region { x: (width - size) / 2, y: (height - size) / 2, width: size, height: size }
}

fn watch(
    app: AppHandle,
    config: Config,
    running: Arc<AtomicBool>,
    status: Arc<Mutex<Status>>,
    jobs: mpsc::Sender<Session>,
) {
    // Bewusst normale CPU-Priorität: Mit weniger kam der Wächter neben einem Spiel, das
    // alle Kerne auslastet, zu selten dran und verpasste Meldungen.
    let mut ocr = if config.killfeed.is_some() {
        match ocr::LiveFeedOcr::new() {
            Ok(ocr) => Some(ocr),
            Err(error) => {
                screen::release();
                running.store(false, Ordering::SeqCst);
                update_status(&app, &status, |s| {
                    s.running = false;
                    s.phase = "idle".into();
                    s.error = Some(error);
                });
                return;
            }
        }
    } else {
        None
    };
    let interval = if ocr.is_some() { FEED_TICK } else { MARKER_TICK };

    let replay = {
        let settings = app.state::<AppState>().settings.lock().unwrap().clone();
        match settings.clipper {
            crate::settings::Clipper::SelfClip => settings.self_clip.buffer_seconds,
            other => clipper::replay_seconds(other).unwrap_or(config.replay_seconds),
        }
    } as f64;
    let (pre, post, merge) = (lead_in(&config), config.post_seconds as f64, config.merge_seconds as f64);

    let started = Instant::now();
    // Größe des Monitors, für den `regions` gilt – nach einem Wechsel neu festlegen.
    let mut size: Option<(u32, u32)> = None;
    let mut regions: Vec<Region> = Vec::new();
    let mut feed_index = None;
    let mut marker_index = None;
    let mut feed = KillfeedTracker::default();
    // Feste Schwelle: Ältere Einstellungen enthalten noch Werte früherer Erkennungen.
    let mut marker = HitmarkerTracker::new(MARKER_THRESHOLD);
    let mut last_feed: Vec<u8> = Vec::new();
    let mut last_ocr = f64::MIN;
    let mut session: Vec<Kill> = Vec::new();
    let mut focus = crate::recorder::GameFocus::default();
    // Seit wann der Bildschirm nicht lesbar ist – kurze Aussetzer (Vollbild-Umschaltung) nicht melden.
    let mut failing_since: Option<Instant> = None;

    let flush = |session: &mut Vec<Kill>| {
        if !session.is_empty() {
            let _ = jobs.send(Session { kills: std::mem::take(session) });
        }
    };

    while running.load(Ordering::SeqCst) {
        let tick = Instant::now();

        // Nur FiveM selbst zählt: Im Browser, in Discord oder in einem Stream kann dieselbe
        // Meldung stehen. Serien laufen trotzdem weiter und werden unten abgeschlossen.
        let grabbed = if !focus.is_active() { Ok(None) } else { screen::with_screen(|opened| {
            if size != Some((opened.width, opened.height)) {
                // Bereiche passend zum (evtl. neuen) Monitor festlegen.
                size = Some((opened.width, opened.height));
                regions.clear();
                feed_index = config.killfeed.filter(|_| ocr.is_some()).map(|r| {
                    regions.push(live_feed_region(r, opened.width, opened.height));
                    regions.len() - 1
                });
                // Mit Kill-Feed entscheidet ausschließlich die bestätigte Meldung.
                // Ein türkises Objekt darf die Texterkennung niemals umgehen.
                marker_index = (config.use_marker && config.killfeed.is_none()).then(|| {
                    // Der Marker sitzt immer genau auf dem Fadenkreuz – ein von Hand verrutschter Rahmen zählt nicht.
                    regions.push(center_region(opened.width, opened.height));
                    regions.len() - 1
                });
            }
            opened.grab(&regions, interval)
        }) };
        let mut new_kills: Vec<Kill> = Vec::new();
        let ok = grabbed.is_ok();
        match grabbed {
            Ok(Some(frame)) => {
                let now = frame.at.saturating_duration_since(started).as_secs_f64();
                let sampled_at = SystemTime::now() - frame.at.elapsed();
                let images = frame.images;
                if let Some(i) = marker_index {
                    let image = &images[i];
                    let mask = detect::marker_mask(&image.bgra);
                    let score = detect::marker_score(&mask, image.width as usize, image.height as usize);
                    if let Some(at) = marker.update(score, now) {
                        new_kills.push(Kill { at: sampled_at - Duration::from_secs_f64(now - at), name: None, death: false });
                        emit_event(&app, "kill", "Kill erkannt (Kill-Marker)", None, None);
                        notice::show(config.notice, notice::Kind::Kill);
                    }
                }
                if let (Some(i), Some(ocr)) = (feed_index, &mut ocr) {
                    let gray = images[i].gray();
                    // Auch stehende Meldungen erneut lesen: zur Bestätigung und
                    // damit sie bei einer späteren Animation nicht nochmals zählen.
                    if feed.needs_confirmation() || ocr.needs_retry() || changed(&gray, &last_feed) || now - last_ocr >= 1.5 {
                        last_ocr = now;
                        if let Ok(lines) = ocr.read(&images[i]) {
                            last_feed = gray;
                            // Datiert auf das erste Lesen der Meldung, nicht auf die Bestätigung.
                            let seen_at = |first_seen: f64| sampled_at - Duration::from_secs_f64((now - first_seen).max(0.0));
                            for (event, first_seen) in feed.update_timed(&lines, now) {
                                match event {
                                    FeedEvent::Kill(victim) => {
                                        new_kills.push(Kill { at: seen_at(first_seen), name: Some(victim.clone()), death: false });
                                        emit_event(&app, "kill", format!("Kill: {victim}"), None, None);
                                        notice::show(config.notice, notice::Kind::Kill);
                                    }
                                    FeedEvent::Death(killer) => {
                                        emit_event(&app, "death", format!("Getötet von {killer}"), None, None);
                                        if config.record_deaths {
                                            new_kills.push(Kill { at: seen_at(first_seen), name: Some(killer), death: true });
                                            notice::show(config.notice, notice::Kind::Death);
                                        }
                                    }
                                }
                            }
                            let text = lines.iter().map(|l| l.text()).collect::<Vec<_>>().join(" | ");
                            status.lock().unwrap().last_feed = text;
                        }
                    }
                }
            }
            Ok(None) => {}
            Err(error) => {
                report_screen_error(&app, &status, &mut failing_since, error);
                thread::sleep(Duration::from_secs(1));
                continue;
            }
        }
        // Läuft wieder: eine alte Fehlermeldung verschwinden lassen.
        if ok && failing_since.take().is_some() {
            update_status(&app, &status, |s| s.error = None);
        }

        if !new_kills.is_empty() {
            session.extend(new_kills);
            let deaths = session.iter().filter(|kill| kill.death).count();
            let kills = session.len() - deaths;
            update_status(&app, &status, |s| {
                (s.pending_kills, s.pending_deaths) = (kills, deaths);
                s.error = None;
            });
        }

        // Serie abschließen: lange genug Ruhe – oder der Puffer des Clip-Programms läuft bald über.
        if let (Some(first), Some(last)) = (session.first(), session.last()) {
            let since_last = last.at.elapsed().map(|d| d.as_secs_f64()).unwrap_or(0.0);
            let since_first = first.at.elapsed().map(|d| d.as_secs_f64()).unwrap_or(0.0);
            let buffer_full = since_first + pre + 10.0 >= replay;
            if since_last >= post + 0.5 && (since_last >= merge || buffer_full) {
                flush(&mut session);
                update_status(&app, &status, |s| (s.pending_kills, s.pending_deaths) = (0, 0));
            }
        }

        // Auch wenn ein Durchlauf länger als der Takt braucht: dem Spiel Luft lassen.
        thread::sleep(interval.saturating_sub(tick.elapsed()).max(MIN_PAUSE));
    }

    screen::release();

    // Beim Beenden angefangene Serien nicht verlieren.
    if let Some(last) = session.last() {
        let wait = (post + 0.5 - last.at.elapsed().map(|d| d.as_secs_f64()).unwrap_or(0.0)).max(0.0);
        thread::sleep(Duration::from_secs_f64(wait));
        flush(&mut session);
    }
}

fn work(app: AppHandle, target: Target, status: Arc<Mutex<Status>>, jobs: mpsc::Receiver<Session>) {
    for session in jobs {
        if let Err(error) = process(&app, &target, &status, &session) {
            emit_event(&app, "error", error.clone(), None, None);
            update_status(&app, &status, |s| s.error = Some(error));
        }
        update_status(&app, &status, |s| s.phase = if s.running { "watching".into() } else { "idle".into() });
    }
}

/// Lässt das Clip-Programm speichern und wartet auf die Datei. Liefert dazu die Uhrzeit,
/// zu der die Aufnahme endet. Self-Clip schreibt nur
/// die letzten `seconds` (statt bis zu 10 Minuten Puffer mitten im Spiel auf die Platte).
fn save_replay(app: &AppHandle, seconds: Option<u32>) -> Result<(PathBuf, SystemTime), String> {
    let state = app.state::<AppState>();
    // Bodycam und Kill-Clips teilen sich das Clip-Programm – nie gleichzeitig auslösen.
    while state.capturing.swap(true, Ordering::SeqCst) {
        thread::sleep(Duration::from_millis(200));
    }
    let result = (|| {
        let settings = state.settings.lock().unwrap().clone();
        let saved_at = SystemTime::now();
        if settings.clipper == crate::settings::Clipper::SelfClip {
            let buffer = settings.self_clip.buffer_seconds;
            let seconds = seconds.map_or(buffer, |s| s.min(buffer));
            return state.recorder.save(app, seconds, &crate::effective_clip_dir(app, &settings));
        }
        let keys = clipper::parse_hotkey(&crate::effective_clipper_hotkey(&settings))?;
        clipper::press_hotkey(&keys)?;
        let path = clipper::wait_for_new_clip(&crate::effective_clip_dir(app, &settings), saved_at - Duration::from_secs(1), Duration::from_secs(90))?;
        Ok((path, saved_at))
    })();
    state.capturing.store(false, Ordering::SeqCst);
    result
}

/// Medal und AMD verraten die Länge ihres Puffers nicht – die erste Aufnahme zeigt sie.
/// Gilt ab dem nächsten Start der Erkennung.
fn remember_replay_length(app: &AppHandle, clip_len: f64) {
    let state = app.state::<AppState>();
    let mut settings = state.settings.lock().unwrap();
    let seconds = clip_len.floor() as u32;
    let learns = matches!(settings.clipper, crate::settings::Clipper::Medal | crate::settings::Clipper::Amd);
    if learns && seconds >= 15 && settings.kill_clip.replay_seconds.abs_diff(seconds) > 5 {
        settings.kill_clip.replay_seconds = seconds;
        let _ = crate::settings::save(app, &settings);
    }
}

/// Womit aufgenommen wurde – steht in der Discord-Nachricht. Nur, was die App wirklich
/// weiß: Encoder der laufenden Self-Clip-Aufnahme und Codec aus der Datei.
fn recording_info(app: &AppHandle, source: &std::path::Path) -> serde_json::Value {
    use crate::settings::Clipper;
    let state = app.state::<AppState>();
    let clipper = state.settings.lock().unwrap().clipper;
    let (program, encoder) = match clipper {
        Clipper::SelfClip => ("FIB Self-Clip", state.recorder.active_encoder()),
        // Instant Replay nimmt immer mit NVENC auf; ohne NVIDIA-Einstellungen ist es nicht installiert.
        Clipper::Nvidia => ("NVIDIA Instant Replay", clipper::replay_seconds(clipper).map(|_| "NVIDIA (NVENC)")),
        Clipper::Amd => ("AMD Instant Replay", None),
        Clipper::Medal => ("Medal", None),
    };
    let mut info = json!({ "program": program });
    if let Some(encoder) = encoder {
        info["encoder"] = json!(encoder);
    }
    if let Some(codec) = render::video_codec(source) {
        info["codec"] = json!(codec);
    }
    info
}

/// Die Meldung „Du hast … getötet“ kommt erst nach dem Kill, und die App liest sie noch
/// etwas später. So viel kommt zum eingestellten Vorlauf dazu, damit der Kill selbst drauf ist.
const MESSAGE_DELAY: f64 = 3.0;

fn lead_in(config: &Config) -> f64 {
    config.pre_seconds as f64 + MESSAGE_DELAY
}

fn process(app: &AppHandle, started_with: &Target, status: &Arc<Mutex<Status>>, session: &Session) -> Result<(), String> {
    let config = app.state::<AppState>().settings.lock().unwrap().kill_clip.clone();
    update_status(app, status, |s| s.phase = "saving".into());
    // Vom ersten Kill bis jetzt, plus Vorlauf und zwei Puffer-Stücke Reserve.
    let since_first = session.kills.first().and_then(|k| k.at.elapsed().ok()).map_or(0.0, |d| d.as_secs_f64());
    let needed = (since_first + lead_in(&config) + 6.0).ceil() as u32;
    let (source, saved_at) = save_replay(app, Some(needed))?;
    notice::show(config.notice, notice::Kind::Saved);
    let clip_len = media::duration_seconds(&source).ok_or("Länge der Aufnahme nicht lesbar")?;
    remember_replay_length(app, clip_len);
    let recording = recording_info(app, &source);

    // Kill-Zeitpunkte relativ zur Aufnahme: sie endet beim Speichern.
    let kills: Vec<f64> = session
        .kills
        .iter()
        .map(|kill| clip_len - saved_at.duration_since(kill.at).map(|d| d.as_secs_f64()).unwrap_or(0.0))
        .collect();
    // Das Ziel kann seit dem Start gewechselt haben (eigener Webhook, anderes Größenlimit).
    let client = app.state::<AppState>().client.clone();
    let target = tauri::async_runtime::block_on(fetch_target(&client)).unwrap_or_else(|_| started_with.clone());
    update_status(app, status, |s| s.target = Some(target.clone()));
    let limit = if target.channel.is_some() && target.limit_bytes > 0 { target.limit_bytes } else { 50 * 1024 * 1024 };
    let outputs = plan::plan(&kills, clip_len, lead_in(&config), config.post_seconds as f64, limit);
    if outputs.is_empty() {
        return Err("Die Kills liegen außerhalb der gespeicherten Aufnahme – ist der Replay-Puffer zu kurz?".into());
    }

    update_status(app, status, |s| s.phase = "rendering".into());
    let first = session.kills.first().unwrap().at;
    let last = session.kills.last().unwrap().at;
    let stamp = chrono::DateTime::<chrono::Local>::from(first).format("%Y-%m-%d %H-%M-%S").to_string();
    let label = if session.kills.iter().all(|kill| kill.death) { "Tod-Clip" } else { "Kill-Clip" };
    let utc = |time| chrono::DateTime::<chrono::Utc>::from(time).to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let parts = outputs.len();
    let mut rendered = Vec::new();
    for (index, output) in outputs.iter().enumerate() {
        let name = if parts > 1 { format!("{label} {stamp} Teil {}.mp4", index + 1) } else { format!("{label} {stamp}.mp4") };
        let mut output = output.clone();
        // Der Encoder trifft die Bitrate nicht exakt – zu groß geratene Dateien mit weniger Bitrate wiederholen.
        let path = loop {
            let path = render::render(&source, clip_len, &output, &output_dir(app), &name)?;
            let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            if size <= limit * 97 / 100 {
                break path;
            }
            let _ = std::fs::remove_file(&path);
            output.video_bitrate = (output.video_bitrate as f64 * (limit as f64 * 0.9 / size as f64)) as u32;
            if output.video_bitrate < 600_000 {
                return Err("Das Video passt auch bei niedriger Qualität nicht unter das Discord-Limit.".into());
            }
        };
        // Kills und Tode, die in diesem Video zu sehen sind.
        let shown: Vec<&Kill> = session
            .kills
            .iter()
            .zip(&kills)
            .filter(|(_, at)| output.ranges.iter().any(|(a, b)| **at >= *a && **at <= *b))
            .map(|(kill, _)| kill)
            .collect();
        let names = |death| shown.iter().filter(|kill| kill.death == death).filter_map(|kill| kill.name.clone()).collect::<Vec<_>>();
        let deaths = shown.iter().filter(|kill| kill.death).count();
        let clip = review::Clip {
            path: path.clone(),
            started_at: utc(first),
            ended_at: utc(last),
            kills: shown.len() - deaths,
            deaths,
            victims: names(false),
            killers: names(true),
            part: index + 1,
            parts,
            recording: recording.clone(),
        };
        emit_event(app, "rendered", format!("{name} gespeichert ({})", clip.summary()), None, Some(path.display().to_string()));
        rendered.push(clip);
    }

    if config.delete_source {
        let _ = std::fs::remove_file(&source);
    }

    if config.review {
        return app.state::<AppState>().kill_clips.review.add(app, rendered);
    }
    if target.channel.is_none() {
        return Err(target.reason.clone().unwrap_or_else(|| "Kein Clips-Channel – Videos nur lokal gespeichert.".into()));
    }
    update_status(app, status, |s| s.phase = "uploading".into());
    for clip in &rendered {
        tauri::async_runtime::block_on(review::publish(app, clip, &clip.path))?;
    }
    Ok(())
}

/// Einrichtung: Das Clip-Programm speichert die letzten Sekunden (mit dem Kill darin).
pub fn record_reference(app: &AppHandle) -> Result<(PathBuf, f64), String> {
    let (path, _) = save_replay(app, None)?;
    let duration = media::duration_seconds(&path).ok_or("Länge der Aufnahme nicht lesbar")?;
    Ok((path, duration))
}

/// Einrichtung: sofort den Bildschirm fotografieren (die Meldung steht nur ein paar
/// Sekunden) und darin nach der Kill-Meldung suchen.
pub fn screen_reference(app: &AppHandle) -> Result<Option<reference::Reference>, String> {
    let frame = screenshot_path(app).ok_or("Cache-Ordner fehlt")?;
    let marker = marker_frame_path(app).ok_or("Cache-Ordner fehlt")?;
    let mut shots = Vec::new();
    for round in 0..3 {
        if round > 0 {
            thread::sleep(Duration::from_millis(400));
        }
        // Ein einzelnes misslungenes Bild macht nichts.
        if let Ok(shot) = screen::with_screen(|s| s.screenshot()) {
            shots.push(shot);
        }
    }
    if !app.state::<AppState>().kill_clips.watcher.is_active() {
        screen::release();
    }
    reference::from_screens(&shots, &frame, &marker)
}

/// Einrichtung: Bilder um den markierten Kill auswerten und als Referenz ablegen.
pub fn analyze_reference(app: &AppHandle, clip: &std::path::Path, at: f64) -> Result<reference::Reference, String> {
    let frame = screenshot_path(app).ok_or("Cache-Ordner fehlt")?;
    let marker = marker_frame_path(app).ok_or("Cache-Ordner fehlt")?;
    let result = reference::analyze(clip, at, &frame, &marker);
    // Nur für die Monitorgröße geöffnet – läuft die Erkennung nicht, wieder freigeben.
    if !app.state::<AppState>().kill_clips.watcher.is_active() {
        screen::release();
    }
    result
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedTest {
    pub lines: Vec<String>,
    /// Erkannte eigene Kills (Name des Opfers).
    pub kills: Vec<String>,
    /// Erkannte eigene Tode (Name des Gegners).
    pub deaths: Vec<String>,
}

/// Probelauf der Texterkennung auf dem Screenshot – zeigt, was die App liest.
pub fn test_killfeed(app: &AppHandle, region: Region) -> Result<FeedTest, String> {
    let shot = screenshot_path(app).and_then(|p| Image::load_bmp(&p)).ok_or("Erst einen Kill aufnehmen")?;
    let crop = shot.crop(region).ok_or("Bereich liegt außerhalb des Screenshots")?;
    let lines = ocr::Ocr::new()?.read_feed(&crop)?;
    let events = detect::events(&lines);
    Ok(FeedTest {
        lines: lines.iter().map(|l| l.text()).collect(),
        kills: events.iter().filter_map(|e| if let FeedEvent::Kill(n) = e { Some(n.clone()) } else { None }).collect(),
        deaths: events.iter().filter_map(|e| if let FeedEvent::Death(n) = e { Some(n.clone()) } else { None }).collect(),
    })
}

/// Probelauf des Kill-Markers auf dem Marker-Bild der Einrichtung (Bereich um das Fadenkreuz).
pub fn test_marker(app: &AppHandle) -> Result<f32, String> {
    let shot = marker_frame(app).ok_or("Erst einen Kill aufnehmen")?;
    let crop = shot.crop(center_region(shot.width, shot.height)).ok_or("Bild zu klein")?;
    Ok(detect::marker_score(&detect::marker_mask(&crop.bgra), crop.width as usize, crop.height as usize))
}

#[cfg(test)]
mod tests {
    use super::*;
    use screen::Screen;

    /// Liest ein Kill-Feed-Bild (Pfad in `FIB_KILLFEED_BMP`) mit der Windows-OCR.
    #[test]
    #[ignore]
    fn ocr_reads_nerov_notifications() {
        let path = std::env::var("FIB_KILLFEED_BMP").expect("FIB_KILLFEED_BMP setzen");
        let image = Image::load_bmp(std::path::Path::new(&path)).expect("BMP lesbar");
        let ocr = ocr::Ocr::new().unwrap();
        for scale in [1, 2, 3, 4] {
            for invert in [false, true] {
                let lines = ocr.read_with(&image, scale, invert).unwrap();
                let found = detect::events(&lines);
                println!("Variante {scale}x{}: {found:?}", if invert { " invertiert" } else { "" });
            }
        }
        let started = Instant::now();
        let lines = ocr.read(&image).unwrap();
        println!("OCR in {:?}:", started.elapsed());
        for line in &lines {
            println!("  {:?} → {:?}", line.text(), detect::classify(line));
        }
        let events = detect::events(&lines);
        assert!(events.iter().any(|e| matches!(e, FeedEvent::Kill(_))), "Kill erkannt");
        assert!(events.iter().any(|e| matches!(e, FeedEvent::Death(_))), "Tod erkannt");
    }

    /// CPU-Zeit des ganzen Prozesses (alle Threads, auch die WinRT-Threads der OCR).
    fn process_cpu() -> Duration {
        use windows::Win32::{Foundation::FILETIME, System::Threading::{GetCurrentProcess, GetProcessTimes}};
        let (mut a, mut b, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
        unsafe { GetProcessTimes(GetCurrentProcess(), &mut a, &mut b, &mut kernel, &mut user).unwrap() };
        let ticks = |t: FILETIME| ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64;
        Duration::from_nanos((ticks(kernel) + ticks(user)) * 100)
    }

    /// Kosten der Live-Erkennung messen – Einrichtungsbild aus `FIB_SHOT_BMP`, Bereich
    /// aus `FIB_FEED` ("x,y,w,h"): `cargo test --release -- --ignored measure_watch_costs --nocapture`.
    #[test]
    #[ignore]
    fn measure_watch_costs() {
        let shot = Image::load_bmp(std::path::Path::new(&std::env::var("FIB_SHOT_BMP").expect("FIB_SHOT_BMP"))).unwrap();
        let r: Vec<u32> = std::env::var("FIB_FEED").expect("FIB_FEED").split(',').map(|v| v.parse().unwrap()).collect();
        let crop = shot.crop(Region { x: r[0], y: r[1], width: r[2], height: r[3] }).unwrap();
        let ocr = ocr::Ocr::new().unwrap();
        let _ = ocr.read_with(&crop, 2, false);
        for scale in [1, 2, 3] {
            let (wall, cpu) = (Instant::now(), process_cpu());
            let runs = 20;
            for _ in 0..runs {
                std::hint::black_box(ocr.read_with(&crop, scale, false).unwrap());
            }
            let (wall, cpu) = (wall.elapsed() / runs, (process_cpu() - cpu) / runs);
            println!("OCR {}x{} scale={scale}: {wall:?} Wandzeit, {cpu:?} CPU je Lesung", crop.width, crop.height);
        }
        // Bildschirmerfassung allein, im Takt des Kill-Feeds (2 Hz) und des Markers (10 Hz).
        for (hz, tick) in [(2, FEED_TICK), (10, MARKER_TICK)] {
            let region = [Region { x: r[0], y: r[1], width: r[2], height: r[3] }];
            let (wall, cpu) = (Instant::now(), process_cpu());
            let mut frames = 0;
            while wall.elapsed() < Duration::from_secs(5) {
                if screen::with_screen(|s| s.grab(&region, tick)).unwrap().is_some() {
                    frames += 1;
                }
                thread::sleep(tick);
            }
            println!("Erfassung {hz} Hz: {frames} Bilder, {:?} CPU in 5 s", process_cpu() - cpu);
            screen::release();
        }
    }

    /// Live wie der Wächter: Kill-Feed-Bereich aus den Einstellungen lesen (OCR) und den
    /// Ausschnitt nach `FIB_OUT` speichern: `cargo test --release -- --ignored live_feed --nocapture`.
    #[test]
    #[ignore]
    fn live_feed_reads_like_the_watcher() {
        let r: Vec<u32> = std::env::var("FIB_FEED").expect("FIB_FEED").split(',').map(|v| v.parse().unwrap()).collect();
        let region = [Region { x: r[0], y: r[1], width: r[2], height: r[3] }];
        let mut ocr = ocr::LiveFeedOcr::new().unwrap();
        let mut last = None;
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(5) {
            if let Some(frame) = screen::with_screen(|s| s.grab(&region, FEED_TICK)).unwrap() {
                let lines = ocr.read(&frame.images[0]).unwrap();
                println!("{:.1} s: {:?}", started.elapsed().as_secs_f64(), lines.iter().map(|l| l.text()).collect::<Vec<_>>());
                last = Some(frame.images[0].clone());
            }
            thread::sleep(FEED_TICK);
        }
        screen::release();
        if let (Some(image), Ok(out)) = (last, std::env::var("FIB_OUT")) {
            image.save_bmp(std::path::Path::new(&out)).unwrap();
        }
    }

    /// Diagnose im echten Spiel: dieselbe Schleife wie `watch` (Erfassung, OCR-Bedingungen,
    /// Tracker), jede Runde protokolliert; Ausschnitte mit Text landen in `FIB_OUT_DIR`.
    /// `FIB_FEED="x,y,w,h" FIB_SECONDS=180 cargo test --release -- --ignored live_detection_log --nocapture`
    #[test]
    #[ignore]
    fn live_detection_log() {
        unsafe {
            let _ = windows::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        }
        let r: Vec<u32> = std::env::var("FIB_FEED").expect("FIB_FEED").split(',').map(|v| v.parse().unwrap()).collect();
        let seconds: u64 = std::env::var("FIB_SECONDS").ok().and_then(|s| s.parse().ok()).unwrap_or(60);
        let out_dir = std::env::var("FIB_OUT_DIR").ok().map(PathBuf::from);
        let regions = vec![live_feed_region(Region { x: r[0], y: r[1], width: r[2], height: r[3] }, 1920, 1080)];
        let mut ocr = ocr::LiveFeedOcr::new().unwrap();
        let mut feed = KillfeedTracker::default();
        let (mut last_feed, mut last_ocr) = (Vec::new(), f64::MIN);
        let started = Instant::now();
        let mut saved = 0;
        while started.elapsed() < Duration::from_secs(seconds) {
            let tick = Instant::now();
            let t = started.elapsed().as_secs_f64();
            match screen::with_screen(|s| s.grab(&regions, FEED_TICK)) {
                Err(error) => println!("{t:7.2} FEHLER {error}"),
                Ok(None) => println!("{t:7.2} kein Bild"),
                Ok(Some(frame)) => {
                    let now = frame.at.saturating_duration_since(started).as_secs_f64();
                    let gray = frame.images[0].gray();
                    let run = feed.needs_confirmation() || ocr.needs_retry() || changed(&gray, &last_feed) || now - last_ocr >= 1.5;
                    if !run {
                        println!("{t:7.2} Bild (alt {:.0} ms), unverändert – keine OCR", frame.at.elapsed().as_secs_f64() * 1000.0);
                    } else {
                        last_ocr = now;
                        let read_started = Instant::now();
                        match ocr.read(&frame.images[0]) {
                            Ok(lines) => {
                                last_feed = gray;
                                let events = feed.update(&lines, now);
                                let texts: Vec<String> = lines.iter().map(|l| l.text()).collect();
                                println!("{t:7.2} OCR {:.0} ms: {texts:?} → {:?}", read_started.elapsed().as_secs_f64() * 1000.0, events.iter().map(|e| match e {
                                    FeedEvent::Kill(v) => format!("KILL {v}"),
                                    FeedEvent::Death(k) => format!("TOD {k}"),
                                }).collect::<Vec<_>>());
                                if let (Some(dir), false) = (&out_dir, texts.is_empty()) {
                                    let _ = std::fs::create_dir_all(dir);
                                    let _ = frame.images[0].save_bmp(&dir.join(format!("{saved:04}-{t:.1}s.bmp")));
                                    saved += 1;
                                }
                            }
                            Err(error) => println!("{t:7.2} OCR-FEHLER {error}"),
                        }
                    }
                }
            }
            if let Some(rest) = FEED_TICK.checked_sub(tick.elapsed()) {
                thread::sleep(rest);
            }
        }
        screen::release();
    }

    /// Gespeicherte Ausschnitte (`FIB_BMP_DIR`, Name „NNNN-<Sekunden>s.bmp“) durch die
    /// komplette Live-Kette spielen: Live-OCR, Namenskorrektur, Tracker.
    #[test]
    #[ignore]
    fn replay_saved_crops() {
        let dir = PathBuf::from(std::env::var("FIB_BMP_DIR").expect("FIB_BMP_DIR"));
        let mut files: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).map(|e| e.path()).collect();
        files.sort();
        let mut ocr = ocr::LiveFeedOcr::new().unwrap();
        let mut feed = KillfeedTracker::default();
        for path in files {
            let name = path.file_stem().unwrap().to_string_lossy().to_string();
            let Some(now) = name.split('-').nth(1).and_then(|t| t.trim_end_matches('s').parse::<f64>().ok()) else { continue };
            let lines = ocr.read(&Image::load_bmp(&path).unwrap()).unwrap();
            for (event, first_seen) in feed.update_timed(&lines, now) {
                println!("{now:7.2} (zuerst {first_seen:.2}) {event:?}");
            }
        }
    }

    /// Ein Protokoll von `live_detection_log` (`FIB_LOG`) erneut durch den Tracker spielen.
    #[test]
    #[ignore]
    fn replay_detection_log() {
        let log = std::fs::read_to_string(std::env::var("FIB_LOG").expect("FIB_LOG")).unwrap();
        let mut feed = KillfeedTracker::default();
        for row in log.lines() {
            let Some((time, rest)) = row.trim().split_once(" OCR ") else { continue };
            let Some((_, texts)) = rest.split_once(": ") else { continue };
            let texts = texts.split(" → ").next().unwrap();
            let Ok(texts) = serde_json::from_str::<Vec<String>>(texts) else { continue };
            let lines: Vec<detect::Line> = texts
                .iter()
                .enumerate()
                .map(|(y, text)| detect::Line {
                    words: text.split_whitespace().map(|w| detect::Word { text: w.into(), x0: 0.0, x1: 1.0, y0: y as f32 * 20.0, y1: y as f32 * 20.0 + 10.0 }).collect(),
                })
                .collect();
            for (event, first_seen) in feed.update_timed(&lines, time.parse().unwrap()) {
                println!("{time:>7} (zuerst {first_seen:.2}) {event:?}");
            }
        }
    }

    /// OCR-Varianten auf gespeicherten Ausschnitten (`FIB_BMP_DIR`, aus `live_detection_log`).
    #[test]
    #[ignore]
    fn ocr_variants_on_saved_crops() {
        let dir = PathBuf::from(std::env::var("FIB_BMP_DIR").expect("FIB_BMP_DIR"));
        let filter = std::env::var("FIB_BMP_FILTER").unwrap_or_default();
        let ocr = ocr::Ocr::new().unwrap();
        let mut files: Vec<_> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.to_string_lossy().contains(&filter)).collect();
        files.sort();
        for path in files {
            let image = Image::load_bmp(&path).unwrap();
            println!("{}", path.file_name().unwrap().to_string_lossy());
            let gray = image.gray();
            for threshold in [0u8, 150, 160, 170, 180, 190] {
                // Schwelle 0 = Bild wie bisher; sonst helle Schrift → weiß, Rest → schwarz.
                let prepared = if threshold == 0 {
                    image.clone()
                } else {
                    Image { width: image.width, height: image.height, bgra: gray.iter().flat_map(|&v| { let b = if v > threshold { 255 } else { 0 }; [b, b, b, 255] }).collect() }
                };
                for (scale, invert) in [(3, false), (4, false)] {
                    let lines = ocr.read_with(&prepared, scale, invert).unwrap();
                    let texts: Vec<String> = lines.iter().map(|l| l.text()).filter(|t| t.contains("ast") || t.contains("est") || t.contains("get")).collect();
                    println!("  t={threshold:3} {scale}x{}: {texts:?} → {:?}", if invert { " inv" } else { "    " }, detect::events(&lines));
                }
            }
        }
    }

    /// Wie in der App: Prozess ist Per-Monitor-DPI-bewusst (v2).
    #[test]
    #[ignore]
    fn grabs_with_dpi_awareness_like_the_app() {
        unsafe {
            let _ = windows::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(windows::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        }
        match Screen::open() {
            Ok(mut screen) => {
                let size = (screen.width, screen.height);
                println!("DPI v2: ok {size:?} – {:?}", screen.screenshot().map(|i| i.width));
            }
            Err(error) => println!("DPI v2: FEHLER {error}"),
        }
    }

    /// Läuft die Erkennung, darf der Einrichtungs-Screenshot nicht an „Falscher Parameter“ scheitern.
    #[test]
    #[ignore]
    fn screenshot_while_watching() {
        screen::with_screen(|_| Ok(())).unwrap();
        screen::release();
        let shot = screen::with_screen(|screen| screen.screenshot());
        assert!(shot.is_ok(), "{:?}", shot.err());
        screen::with_screen(|screen| screen.grab(&[Region { x: 0, y: 0, width: 32, height: 32 }], FEED_TICK)).unwrap();
        screen::release();
    }

    /// Echter Bildschirm: Screenshot und kleiner Ausschnitt über WGC.
    #[test]
    #[ignore]
    fn grabs_the_primary_monitor() {
        let mut screen = Screen::open().unwrap();
        let shot = screen.screenshot().unwrap();
        println!("Monitor {}×{}", shot.width, shot.height);
        assert_eq!((shot.width, shot.height), (screen.width, screen.height));
        assert!(shot.bgra.iter().any(|&b| b != 0), "Bild ist schwarz");
        let crop = shot.crop(Region { x: 10, y: 10, width: 64, height: 32 }).unwrap();
        assert_eq!(crop.bgra.len(), 64 * 32 * 4);
    }
}

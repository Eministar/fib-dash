//! FIB Self-Clip: eigene Hintergrundaufnahme wie NVIDIA Instant Replay.
//!
//! ffmpeg nimmt den Hauptmonitor über die Desktop Duplication auf (`ddagrab`)
//! und kodiert direkt auf der Grafikkarte (NVENC, AMF oder Quick Sync) – das
//! Bild verlässt die GPU nicht, das Spiel merkt davon praktisch nichts. Die
//! Aufnahme landet in 2-Sekunden-Stücken in einem Ringpuffer; „Speichern“
//! fügt die letzten Minuten verlustfrei zu einer MP4 zusammen.
//!
//! Den Ton liefert die App selbst (WASAPI-Loopback: was aus den Lautsprechern
//! kommt) über eine Pipe an ffmpeg.

use std::{
    io::Write,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

const FFMPEG_URL: &str = "https://github.com/GyanD/codexffmpeg/releases/download/7.1.1/ffmpeg-7.1.1-essentials_build.zip";
const FFMPEG_SHA256: &str = "04861d3339c5ebe38b56c19a15cf2c0cc97f5de4fa8910e4d47e5e6404e4a2d4";
const FFMPEG_DOWNLOAD_BYTES: u64 = 92_234_348;

const SEGMENT_SECONDS: u32 = 2;
/// Ohne neues fertiges Stück in dieser Zeit steht die Aufnahme. ffmpeg kann dabei noch
/// laufen: Verliert `ddagrab` den Bildschirm (Spielstart, Sperrbildschirm), hängt es oder
/// schreibt nur noch Ton weiter.
const STALL_AFTER: Duration = Duration::from_secs(10);
const WATCH_INTERVAL: Duration = Duration::from_secs(2);
/// So viel später als der Ton darf das erste Bild kommen (Sekunden).
const MAX_VIDEO_DELAY: f64 = 2.0;
/// So lange wartet das Speichern, bis die Aufnahme den gewünschten Zeitpunkt erreicht hat.
const SAVE_WAIT: Duration = Duration::from_secs(8);
/// ffmpeg trägt hier jedes fertige Stück mit Anfang und Ende ein.
const PIECE_LIST: &str = "stuecke.csv";
/// Hier schreibt ffmpeg alle zwei Sekunden, wie viele Bilder es geschafft hat.
const PROGRESS: &str = "fortschritt.txt";
const MAX_LEVEL: u32 = 2;
/// So viele Prüfungen in Folge (je 2 s) muss der PC überlastet sein, bevor die Qualität sinkt.
/// Ladebildschirme dauern kürzer.
const OVERLOAD_CHECKS: u32 = 10;
const MAX_RESTART_DELAY: Duration = Duration::from_secs(60);
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const NORMAL_PRIORITY_CLASS: u32 = 0x0000_0020;
const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    /// So viele Sekunden hält der Ringpuffer vor.
    pub buffer_seconds: u32,
    pub bitrate_mbps: u32,
    pub fps: u32,
    /// Spielton (Lautsprecher) mit aufnehmen.
    pub audio: bool,
    /// Mikrofon dazumischen, solange FiveM läuft.
    pub microphone: bool,
    /// Qualität selbst senken, wenn der PC nicht mitkommt.
    pub auto_quality: bool,
    /// So oft wurde sie schon gesenkt (0 = wie eingestellt).
    pub level: u32,
}

impl Default for Config {
    fn default() -> Self {
        Self { buffer_seconds: 120, bitrate_mbps: 15, fps: 60, audio: true, microphone: false, auto_quality: true, level: 0 }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub installed: bool,
    pub running: bool,
    /// z. B. "NVIDIA (NVENC)"
    pub encoder: Option<String>,
    pub buffered_seconds: u32,
    /// Woher der Ton gerade kommt (FiveM direkt oder Standardgerät).
    pub audio_source: Option<String>,
    pub error: Option<String>,
    /// Automatisch gesenkte Qualität, z. B. „30 fps · 10 Mbit/s“.
    pub reduced: Option<String>,
    pub download_bytes: u64,
}

/// Ein Windows-Job, der ffmpeg beendet, sobald die App endet – auch bei einem Absturz.
struct Job(windows::Win32::Foundation::HANDLE);

unsafe impl Send for Job {}

impl Job {
    fn for_child(child: &Child) -> Option<Job> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        unsafe {
            let job = CreateJobObjectW(None, windows::core::PCWSTR::null()).ok()?;
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
            .ok()?;
            AssignProcessToJobObject(job, windows::Win32::Foundation::HANDLE(child.as_raw_handle())).ok()?;
            Some(Job(job))
        }
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
        }
    }
}

struct Running {
    child: Child,
    _job: Option<Job>,
    audio_stop: Arc<AtomicBool>,
    audio_source: Arc<Mutex<String>>,
    /// Uhrzeit bei Sekunde 0 der Aufnahme; steht fest, sobald ffmpeg liest.
    epoch: Arc<Mutex<Option<SystemTime>>>,
    ring: usize,
    started: Instant,
    encoder: &'static Encoder,
    video: Video,
    level: u32,
    buffer_seconds: u32,
}

#[derive(Default)]
pub struct Recorder {
    /// Start, Stopp und Speichern laufen nie gleichzeitig (der Neustart leert den Puffer).
    lifecycle: Mutex<()>,
    /// Womit aufgenommen werden soll; `None` = bewusst aus. Danach richtet sich der Wächter.
    wanted: Mutex<Option<Config>>,
    running: Mutex<Option<Running>>,
    error: Mutex<Option<String>>,
    encoder: Mutex<Option<&'static Encoder>>,
}

pub struct Encoder {
    codec: &'static str,
    label: &'static str,
    /// Filter nach `ddagrab`, damit der Encoder die GPU-Bilder annimmt.
    filter: &'static str,
    args: &'static [&'static str],
    hardware: bool,
}

/// In dieser Reihenfolge ausprobiert – Hardware zuerst, die CPU nur als Notlösung.
static ENCODERS: [Encoder; 4] = [
    Encoder { codec: "h264_nvenc", label: "NVIDIA (NVENC)", filter: "", args: &["-preset", "p1", "-tune", "ll", "-rc", "cbr", "-bf", "0"], hardware: true },
    Encoder { codec: "h264_amf", label: "AMD (AMF)", filter: "", args: &["-usage", "lowlatency", "-rc", "cbr"], hardware: true },
    Encoder { codec: "h264_qsv", label: "Intel (Quick Sync)", filter: ",hwmap=derive_device=qsv,format=qsv", args: &["-preset", "veryfast"], hardware: true },
    Encoder { codec: "libx264", label: "Prozessor (langsam)", filter: ",hwdownload,format=bgra,scale=-2:{height}:flags=fast_bilinear,format=yuv420p", args: &["-preset", "ultrafast", "-tune", "zerolatency"], hardware: false },
];

pub fn ffmpeg_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|dir| dir.join("ffmpeg").join("ffmpeg.exe"))
}

fn segments_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_cache_dir().map(|dir| dir.join("selfclip")).map_err(|e| e.to_string())
}

fn command(ffmpeg: &Path) -> Command {
    let mut command = Command::new(ffmpeg);
    command.creation_flags(CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS).stdin(Stdio::null()).stdout(Stdio::null());
    command
}

/// Probiert die Encoder mit drei echten Bildern vom Monitor durch.
fn detect_encoder(ffmpeg: &Path) -> Option<&'static Encoder> {
    ENCODERS.iter().find(|encoder| {
        let child = command(ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-filter_complex"])
            .arg(format!("ddagrab=output_idx=0:framerate=30:draw_mouse=0{}", encoder.filter.replace("{height}", "720")))
            .args(["-frames:v", "3", "-c:v", encoder.codec])
            .args(encoder.args)
            .args(["-f", "null", "-"])
            .stderr(Stdio::null())
            .spawn();
        let Ok(mut child) = child else { return false };
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            match child.try_wait() {
                Ok(Some(status)) => return status.success(),
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
                _ => {
                    let _ = child.kill();
                    return false;
                }
            }
        }
    })
}

#[derive(Clone, Copy)]
struct AudioFormat {
    rate: u32,
    channels: u16,
    float: bool,
}

/// Was ffmpeg immer bekommt – egal, woher der Ton gerade kommt.
const AUDIO_FORMAT: AudioFormat = AudioFormat { rate: 48_000, channels: 2, float: false };

impl AudioFormat {
    fn bytes_per_frame(&self) -> usize {
        self.channels as usize * if self.float { 4 } else { 2 }
    }

    fn wave(&self) -> windows::Win32::Media::Audio::WAVEFORMATEX {
        let block = self.bytes_per_frame() as u16;
        windows::Win32::Media::Audio::WAVEFORMATEX {
            wFormatTag: if self.float { 3 } else { 1 },
            nChannels: self.channels,
            nSamplesPerSec: self.rate,
            nAvgBytesPerSec: self.rate * block as u32,
            nBlockAlign: block,
            wBitsPerSample: if self.float { 32 } else { 16 },
            cbSize: 0,
        }
    }
}

/// Eine laufende WASAPI-Aufnahme.
struct Capture {
    client: windows::Win32::Media::Audio::IAudioClient,
    capture: windows::Win32::Media::Audio::IAudioCaptureClient,
}

#[derive(Clone, Copy, PartialEq)]
enum Origin {
    /// Ton eines Prozesses samt Kindprozessen.
    Process,
    /// Alles, was aus dem Standard-Ausgabegerät kommt.
    Output,
    Microphone,
}

impl Drop for Capture {
    fn drop(&mut self) {
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

/// Startet einen Client im festen Format; Windows wandelt selbst um (AUTOCONVERTPCM).
unsafe fn start_client(client: windows::Win32::Media::Audio::IAudioClient, origin: Origin) -> windows::core::Result<Capture> {
    use windows::Win32::{
        Media::Audio::{
            IAudioCaptureClient, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
            AUDCLNT_STREAMFLAGS_LOOPBACK, AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
        },
        System::Threading::CreateEventW,
    };
    let wave = AUDIO_FORMAT.wave();
    let mut flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    if origin != Origin::Microphone {
        flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
    }
    if origin == Origin::Process {
        // Prozess-Loopback verlangt den Ereignis-Modus; abgeholt wird trotzdem im Takt.
        flags |= AUDCLNT_STREAMFLAGS_EVENTCALLBACK;
    }
    // 2 s Puffer: Hängt ffmpeg kurz, geht kein Ton verloren.
    client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 20_000_000, 0, &wave, None)?;
    if origin == Origin::Process {
        let event = CreateEventW(None, false, false, windows::core::PCWSTR::null())?;
        client.SetEventHandle(event)?;
    }
    let capture: IAudioCaptureClient = client.GetService()?;
    client.Start()?;
    Ok(Capture { client, capture })
}

/// Standard-Ausgabegerät (alles, was aus Lautsprechern oder Headset kommt) oder Standard-Mikrofon.
unsafe fn open_device(origin: Origin) -> windows::core::Result<Capture> {
    use windows::Win32::{
        Media::Audio::{eCapture, eCommunications, eConsole, eRender, IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator},
        System::Com::{CoCreateInstance, CLSCTX_ALL},
    };
    let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
    let device = match origin {
        Origin::Microphone => enumerator.GetDefaultAudioEndpoint(eCapture, eCommunications)?,
        _ => enumerator.GetDefaultAudioEndpoint(eRender, eConsole)?,
    };
    let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
    start_client(client, origin)
}

/// Meldet das Ende der asynchronen Aktivierung (muss „agil“ sein, siehe Microsoft-Doku).
#[windows::core::implement(windows::Win32::Media::Audio::IActivateAudioInterfaceCompletionHandler, windows::Win32::System::Com::IAgileObject)]
struct Activated(mpsc::SyncSender<()>);

impl windows::Win32::Media::Audio::IActivateAudioInterfaceCompletionHandler_Impl for Activated_Impl {
    fn ActivateCompleted(&self, _operation: windows::core::Ref<windows::Win32::Media::Audio::IActivateAudioInterfaceAsyncOperation>) -> windows::core::Result<()> {
        let _ = self.0.send(());
        Ok(())
    }
}

impl windows::Win32::System::Com::IAgileObject_Impl for Activated_Impl {}

/// Nur der Ton eines Prozesses samt Kindprozessen (wie OBS „Anwendungsaudio“) –
/// unabhängig davon, auf welchem Gerät das Spiel ihn ausgibt.
unsafe fn open_process_loopback(pid: u32) -> windows::core::Result<Capture> {
    use windows::{
        core::Interface,
        Win32::{
            Media::Audio::{
                ActivateAudioInterfaceAsync, IActivateAudioInterfaceCompletionHandler, IAudioClient, AUDIOCLIENT_ACTIVATION_PARAMS,
                AUDIOCLIENT_ACTIVATION_PARAMS_0, AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK, AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS,
                PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE, VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
            },
            System::{
                Com::{StructuredStorage::PROPVARIANT, BLOB},
                Variant::VT_BLOB,
            },
        },
    };
    let mut params = AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
            ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                TargetProcessId: pid,
                ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            },
        },
    };
    // Nie freigeben: Beim Drop würde PROPVARIANT den Blob mit CoTaskMemFree freigeben –
    // der zeigt aber auf `params` auf dem Stack (das führte zu einer Heap-Beschädigung).
    let mut prop = std::mem::ManuallyDrop::new(PROPVARIANT::default());
    {
        let inner = &mut *prop.Anonymous.Anonymous;
        inner.vt = VT_BLOB;
        inner.Anonymous.blob = BLOB {
            cbSize: std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32,
            pBlobData: (&mut params as *mut AUDIOCLIENT_ACTIVATION_PARAMS).cast(),
        };
    }
    let (done_tx, done_rx) = mpsc::sync_channel(1);
    let handler: IActivateAudioInterfaceCompletionHandler = Activated(done_tx).into();
    let operation = ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, &IAudioClient::IID, Some(&*prop), &handler)?;
    done_rx
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| windows::core::Error::new(windows::core::HRESULT(0x8000_000Au32 as i32), "Aktivierung des Prozess-Tons dauert zu lange"))?;
    let mut result = windows::core::HRESULT(0);
    let mut unknown = None;
    operation.GetActivateResult(&mut result, &mut unknown)?;
    result.ok()?;
    let client: IAudioClient = unknown.ok_or_else(|| windows::core::Error::from_hresult(windows::core::HRESULT(0x8000_4005u32 as i32)))?.cast()?;
    start_client(client, Origin::Process)
}

/// Ruft `visit` für jeden laufenden Prozess mit ID, ID des Elternprozesses und kleingeschriebenem Dateinamen auf.
fn each_process(mut visit: impl FnMut(u32, u32, &str)) {
    use windows::Win32::{
        Foundation::CloseHandle,
        System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS},
    };
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return };
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
                visit(entry.th32ProcessID, entry.th32ParentProcessID, &String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase());
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
    }
}

fn is_game_process(name: &str) -> bool {
    name.starts_with("fivem_") && name.contains("gtaprocess")
}

/// Der Prozess, an dem der ganze Spielton hängt: vom Spiel aus nach oben, solange der
/// Elternprozess auch zu FiveM gehört. Einfach `FiveM.exe` zu nehmen reicht nicht: Davon
/// laufen teils mehrere, und das Spiel ist nicht immer ein Kindprozess davon. Dann käme
/// nur Stille an.
fn audio_root(processes: &[(u32, u32, String)]) -> Option<u32> {
    let find = |id: u32| processes.iter().find(|(pid, ..)| *pid == id);
    let Some(mut current) = processes.iter().find(|(.., name)| is_game_process(name)) else {
        return processes.iter().find(|(.., name)| name == "fivem.exe").map(|(pid, ..)| *pid);
    };
    // Begrenzt: Windows vergibt IDs neu, die Kette könnte im Kreis laufen.
    for _ in 0..8 {
        match find(current.1).filter(|(pid, _, name)| *pid != current.0 && name.starts_with("fivem")) {
            Some(parent) => current = parent,
            None => break,
        }
    }
    Some(current.0)
}

/// Prozess-ID von FiveM für die Tonaufnahme; `None`, wenn es nicht läuft.
pub fn find_game_pid() -> Option<u32> {
    let mut processes = Vec::new();
    each_process(|pid, parent, name| {
        if name.starts_with("fivem") {
            processes.push((pid, parent, name.to_string()));
        }
    });
    audio_root(&processes)
}

/// Erkennt, ob FiveM gerade das Fenster im Vordergrund ist. Die Prozessliste wird nur
/// gelesen, wenn das Fenster zu einem anderen Prozess gehört als beim letzten Mal.
#[derive(Default)]
pub struct GameFocus {
    last: Option<(u32, bool)>,
}

impl GameFocus {
    pub fn is_active(&mut self) -> bool {
        use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid)) };
        if pid == 0 {
            return false;
        }
        if let Some((last, game)) = self.last {
            if last == pid {
                return game;
            }
        }
        let mut game = false;
        each_process(|id, _, name| game |= id == pid && (name == "fivem.exe" || is_game_process(name)));
        self.last = Some((pid, game));
        game
    }
}

const RATE: usize = 48_000;
/// So viel später als aufgenommen geht der Ton an ffmpeg. Kommt ein Paket auf einem
/// ausgelasteten PC verspätet, fällt es dadurch noch an die richtige Stelle.
const AUDIO_DELAY: usize = RATE * 12 / 100;
/// Läuft eine Quelle weiter voraus, wird aufgeholt.
const MAX_AHEAD: usize = AUDIO_DELAY + RATE / 4;

type Frame = [i16; 2];

/// Sammelt den Ton einer Quelle und gibt ihn im Takt der gemeinsamen Uhr ab.
#[derive(Default)]
struct Track {
    queue: std::collections::VecDeque<Frame>,
    flowing: bool,
}

impl Track {
    /// Die nächsten `count` Frames; wo nichts da ist, Stille.
    fn pull(&mut self, count: usize) -> Vec<Frame> {
        let mut out = vec![[0; 2]; count];
        // Nach einer Pause erst wieder Vorrat sammeln, sonst stockt es bei jedem Paket.
        if !self.flowing && self.queue.len() < AUDIO_DELAY {
            return out;
        }
        let available = count.min(self.queue.len());
        for (slot, frame) in out.iter_mut().zip(self.queue.drain(..available)) {
            *slot = frame;
        }
        self.flowing = available == count;
        if self.queue.len() > MAX_AHEAD {
            self.queue.drain(..self.queue.len() - AUDIO_DELAY);
        }
        out
    }
}

/// Entscheidet, ob der Ton vom Spielprozess oder vom Ausgabegerät genommen wird.
/// Bleibt der Prozess stumm, obwohl am Ausgabegerät etwas läuft, kommt sein Ton nicht an.
struct SourceChoice {
    /// Anteil der letzten Sekunden mit hörbarem Ton, 0 bis 1.
    game: f64,
    output: f64,
    use_output: bool,
}

impl Default for SourceChoice {
    fn default() -> Self {
        Self { game: 1.0, output: 0.0, use_output: false }
    }
}

fn audible(frames: &[Frame]) -> bool {
    frames.iter().flatten().any(|sample| sample.unsigned_abs() > 30)
}

impl SourceChoice {
    fn update(&mut self, game: &[Frame], output: &[Frame]) {
        let weight = (game.len() as f64 / (RATE as f64 * 3.0)).min(1.0);
        self.game += (audible(game) as u8 as f64 - self.game) * weight;
        self.output += (audible(output) as u8 as f64 - self.output) * weight;
        // Einzelne Piepser aus dem Spiel dürfen nicht hin und her schalten.
        if self.use_output {
            self.use_output = self.game < 0.4;
        } else {
            self.use_output = self.game < 0.1 && self.output > 0.4;
        }
    }
}

/// Mischt alles zu einer Spur. `blend` läuft beim Quellenwechsel weich von `from` nach `to`.
fn mix(from: &[Frame], to: &[Frame], microphone: &[Frame]) -> Vec<u8> {
    let count = to.len().max(1) as f32;
    let mut out = Vec::with_capacity(to.len() * 4);
    for i in 0..to.len() {
        let blend = i as f32 / count;
        for side in 0..2 {
            let sound = from[i][side] as f32 * (1.0 - blend) + to[i][side] as f32 * blend;
            let sample = (sound + microphone[i][side] as f32).round().clamp(i16::MIN as f32, i16::MAX as f32) as i16;
            out.extend_from_slice(&sample.to_le_bytes());
        }
    }
    out
}

/// Eine Tonquelle, die sich nach Fehlern selbst wieder öffnet.
struct Input {
    capture: Option<Capture>,
    track: Track,
    opened_at: Option<Instant>,
}

impl Input {
    fn new() -> Self {
        Self { capture: None, track: Track::default(), opened_at: None }
    }

    fn close(&mut self) {
        *self = Self::new();
    }

    /// Öffnet die Quelle, falls sie nicht läuft; nach einem Fehlschlag frühestens nach 5 s wieder.
    fn ensure(&mut self, open: impl FnOnce() -> windows::core::Result<Capture>) {
        if self.capture.is_none() && self.opened_at.is_none_or(|at| at.elapsed() >= Duration::from_secs(5)) {
            self.opened_at = Some(Instant::now());
            self.capture = open().ok();
        }
    }

    /// Holt alles ab, was Windows seit dem letzten Mal aufgenommen hat.
    fn collect(&mut self) {
        let Some(Capture { capture: client, .. }) = &self.capture else { return };
        let mut lost = false;
        unsafe {
            loop {
                match client.GetNextPacketSize() {
                    Ok(0) => break,
                    Ok(_) => {}
                    Err(_) => {
                        lost = true;
                        break;
                    }
                }
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0u32, 0u32);
                if client.GetBuffer(&mut data, &mut frames, &mut flags, None, None).is_err() {
                    break;
                }
                // Bit 2 = AUDCLNT_BUFFERFLAGS_SILENT
                if flags & 2 != 0 || data.is_null() {
                    self.track.queue.extend(std::iter::repeat_n([0; 2], frames as usize));
                } else {
                    let bytes = std::slice::from_raw_parts(data, frames as usize * 4);
                    self.track.queue.extend(bytes.as_chunks::<4>().0.iter().map(|b| [i16::from_le_bytes([b[0], b[1]]), i16::from_le_bytes([b[2], b[3]])]));
                }
                let _ = client.ReleaseBuffer(frames);
            }
        }
        // Gerät abgezogen oder umgestellt: gleich neu öffnen.
        if lost {
            self.capture = None;
            self.opened_at = None;
        }
    }
}

/// Schreibt in einem eigenen Thread. Stockt ffmpeg, wartet der Ton hier: Windows hält nur
/// 0,4 bis 2 s vor, bei einer blockierten Aufnahme würde der Rest zu Stille.
/// Hängt ffmpeg ganz, beendet es der Wächter (`STALL_AFTER`), und das Schreiben schlägt fehl.
fn background_writer(mut pipe: impl Write + Send + 'static) -> mpsc::Sender<Vec<u8>> {
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    thread::spawn(move || rx.iter().all(|sound| pipe.write_all(&sound).is_ok()));
    tx
}

/// Schreibt Ton im Takt der Uhr in ffmpeg. Läuft FiveM, kommt der Ton direkt aus dem
/// Spielprozess, sonst (oder wenn von dort nichts ankommt) vom Standard-Ausgabegerät;
/// auf Wunsch mit Mikrofon. Ist nichts zu hören, fließt Stille: So hat jeder Clip eine
/// Tonspur, und Bild und Ton bleiben auf derselben Uhr.
fn audio_thread(
    enabled: bool,
    microphone: bool,
    stop: Arc<AtomicBool>,
    source_label: Arc<Mutex<String>>,
    epoch: Arc<Mutex<Option<SystemTime>>>,
    format_tx: mpsc::SyncSender<AudioFormat>,
    stdin_rx: mpsc::Receiver<ChildStdin>,
) {
    unsafe {
        let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
    }
    // Kaum Arbeit, aber eilig: Auf ausgelasteten PCs käme der Ton sonst zu spät dran.
    unsafe {
        use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_HIGHEST};
        let _ = SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
    }
    let format = AUDIO_FORMAT;
    if format_tx.send(format).is_err() {
        return;
    }
    let Ok(mut stdin) = stdin_rx.recv() else { return };
    let frame_bytes = format.bytes_per_frame();
    // Etwas Stille vorab und warten, bis ffmpeg sie gelesen hat (Flush blockiert so lange).
    // Erst dann läuft die Uhr, sonst läge der Ton um die Startzeit von ffmpeg neben dem Bild.
    let lead_in = format.rate as usize / 10;
    if stdin.write_all(&vec![0; lead_in * frame_bytes]).is_err() {
        return;
    }
    unsafe {
        use std::os::windows::io::AsRawHandle;
        let _ = windows::Win32::Storage::FileSystem::FlushFileBuffers(windows::Win32::Foundation::HANDLE(stdin.as_raw_handle()));
    }
    let writer = background_writer(stdin);
    let started = Instant::now();
    // Der Ton zählt die Zeit der Aufnahme: Sekunde 0 ist der Beginn der Stille von eben.
    *epoch.lock().unwrap() = Some(SystemTime::now() - Duration::from_secs_f64(lead_in as f64 / format.rate as f64));
    let (mut game, mut output, mut voice) = (Input::new(), Input::new(), Input::new());
    let mut choice = SourceChoice::default();
    let mut game_pid = None;
    let mut last_check: Option<Instant> = None;
    let mut written = 0;

    while !stop.load(Ordering::SeqCst) {
        // Alle zwei Sekunden prüfen, ob FiveM (neu) läuft oder beendet wurde.
        if last_check.is_none_or(|at| at.elapsed() >= Duration::from_secs(2)) {
            last_check = Some(Instant::now());
            let pid = (enabled || microphone).then(find_game_pid).flatten();
            if pid != game_pid {
                game_pid = pid;
                game.close();
                choice = SourceChoice::default();
            }
            if enabled {
                if let Some(pid) = pid {
                    game.ensure(|| unsafe { open_process_loopback(pid) });
                }
                output.ensure(|| unsafe { open_device(Origin::Output) });
            }
            // Das Mikrofon ist nur offen, solange gespielt wird.
            if microphone && pid.is_some() {
                voice.ensure(|| unsafe { open_device(Origin::Microphone) });
            } else {
                voice.close();
            }
            let sound = if game.capture.is_some() && !choice.use_output {
                "FiveM (Spielton direkt)"
            } else if output.capture.is_some() {
                "Standard-Ausgabegerät"
            } else {
                "kein Spielton"
            };
            let voice_label = match (microphone, pid.is_some(), voice.capture.is_some()) {
                (false, ..) => "",
                (true, false, _) => " + Mikrofon (sobald FiveM läuft)",
                (true, true, true) => " + Mikrofon",
                (true, true, false) => " (Mikrofon nicht verfügbar)",
            };
            *source_label.lock().unwrap() = format!("{sound}{voice_label}");
        }

        thread::sleep(Duration::from_millis(10));
        for input in [&mut game, &mut output, &mut voice] {
            input.collect();
        }
        let due = ((started.elapsed().as_secs_f64() * RATE as f64) as usize).saturating_sub(AUDIO_DELAY + written);
        if due == 0 {
            continue;
        }
        let (from_game, from_output, from_voice) = (game.track.pull(due), output.track.pull(due), voice.track.pull(due));
        let pick = |use_output: bool| if use_output { &from_output } else { &from_game };
        let before = choice.use_output || game.capture.is_none();
        choice.update(&from_game, &from_output);
        let after = choice.use_output || game.capture.is_none();
        if writer.send(mix(pick(before), pick(after), &from_voice)).is_err() {
            break;
        }
        written += due;
    }
}

/// Alter des zuletzt abgeschlossenen Stücks. Das neueste wird noch beschrieben und zählt
/// nicht: Fällt nur das Bild aus, wächst es mit Ton endlos weiter und sähe frisch aus.
fn last_finished_age(dir: &Path) -> Option<Duration> {
    let mut times: Vec<SystemTime> = segments(dir).into_iter().map(|(time, _)| time).collect();
    times.sort();
    // Uhr zurückgestellt: als frisch behandeln.
    times.iter().rev().nth(1).map(|time| time.elapsed().unwrap_or_default())
}

/// Ein fertiges Stück; Anfang und Ende in Sekunden seit Aufnahmebeginn.
#[derive(Clone, Debug, PartialEq)]
struct Piece {
    name: String,
    start: f64,
    end: f64,
}

/// Liest die Stückliste. Eine halb geschriebene letzte Zeile zählt noch nicht.
fn parse_pieces(list: &str) -> Vec<Piece> {
    let complete = list.rfind('\n').map_or("", |end| &list[..end]);
    complete
        .lines()
        .filter_map(|line| {
            let mut fields = line.trim().rsplitn(3, ',');
            let end = fields.next()?.parse().ok()?;
            let start = fields.next()?.parse().ok()?;
            Some(Piece { name: fields.next()?.to_string(), start, end })
        })
        .collect()
}

/// Die Stücke ab Sekunde `from`. Nur die letzten `ring - 1` Einträge gibt es noch:
/// Die Dateien werden reihum überschrieben, die älteste gerade jetzt.
fn choose_pieces(pieces: &[Piece], from: f64, ring: usize) -> &[Piece] {
    let kept = &pieces[pieces.len().saturating_sub(ring.saturating_sub(1))..];
    &kept[kept.iter().take_while(|piece| piece.end <= from).count()..]
}

/// Wann das Video bei Sekunde 0 war. Die Uhr läuft ab dem ersten Ton, das erste Bild kommt
/// aber erst, wenn Bildschirm und Encoder bereit sind, und zählt trotzdem ab 0. Ohne diese
/// Korrektur begänne ein Kill-Clip um die Startzeit zu spät.
/// `finished`: Ende jedes Stücks in Sekunden und wann seine Datei fertig war. Die Datei ist
/// nie vor ihrem letzten Bild fertig, das schnellste Stück kommt der Wahrheit also am nächsten.
fn video_epoch(epoch: SystemTime, finished: impl Iterator<Item = (f64, SystemTime)>) -> SystemTime {
    let delay = finished
        .filter_map(|(end, at)| Some(at.duration_since(epoch).ok()?.as_secs_f64() - end))
        .reduce(f64::min)
        .unwrap_or(0.0);
    // Mehr ist kein später Start, sondern ein überlasteter Encoder.
    epoch + Duration::from_secs_f64(delay.clamp(0.0, MAX_VIDEO_DELAY))
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Video {
    fps: u32,
    bitrate_mbps: u32,
    /// Nur ohne Hardware-Encoder: Der nimmt sonst die volle Bildschirmgröße auf.
    height: u32,
}

/// Ohne Hardware-Encoder rechnet die CPU mit, die das Spiel braucht: höchstens 30 fps.
/// Jede Stufe von `level` macht weniger Arbeit; am meisten bringen weniger Bilder.
fn video_settings(config: &Config, hardware: bool) -> Video {
    let (max_fps, max_bitrate, height) = match (hardware, config.level.min(MAX_LEVEL)) {
        (true, 0) => (60, 50, 0),
        (true, 1) => (30, 10, 0),
        (true, _) => (20, 6, 0),
        (false, 0) => (30, 6, 720),
        (false, 1) => (20, 4, 720),
        (false, _) => (15, 3, 540),
    };
    Video { fps: config.fps.clamp(24, 60).min(max_fps), bitrate_mbps: config.bitrate_mbps.clamp(4, 50).min(max_bitrate), height }
}

/// Bilder insgesamt und davon nur wiederholte, weil kein neues rechtzeitig fertig war.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Frames {
    total: u64,
    repeated: u64,
}

fn parse_progress(text: &str) -> Option<Frames> {
    // Nur vollständige Blöcke; der letzte wird vielleicht gerade geschrieben.
    let complete = &text[..text.rfind("progress=")?];
    let last = |key: &str| complete.lines().rev().find_map(|line| line.trim().strip_prefix(key)?.trim().parse().ok());
    Some(Frames { total: last("frame=")?, repeated: last("dup_frames=")? })
}

/// Liest nur das Ende: Die Datei wächst, solange die Aufnahme läuft.
fn read_progress(dir: &Path) -> Option<Frames> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(dir.join(PROGRESS)).ok()?;
    let length = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(length.saturating_sub(2048))).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    parse_progress(&String::from_utf8_lossy(&bytes))
}

/// Zählt, wie lange der PC am Stück nicht mitkommt.
#[derive(Default)]
struct Load {
    last: Option<Frames>,
    checks: u32,
}

impl Load {
    /// `lag`: So viele Sekunden hängt das letzte fertige Stück hinter der Uhr. Bis zu
    /// `SEGMENT_SECONDS` sind normal. `true`, sobald die Qualität sinken sollte.
    fn update(&mut self, lag: Option<f64>, frames: Option<Frames>) -> bool {
        let repeated = match (self.last, frames) {
            (Some(before), Some(now)) if now.total > before.total => {
                now.repeated.saturating_sub(before.repeated) as f64 / (now.total - before.total) as f64
            }
            _ => 0.0,
        };
        self.last = frames.or(self.last);
        let overloaded = lag.is_some_and(|lag| lag > 8.0) || repeated > 0.25;
        self.checks = if overloaded { self.checks + 1 } else { 0 };
        self.checks >= OVERLOAD_CHECKS
    }
}

fn is_stalled(running_for: Duration, last_finished: Option<Duration>) -> bool {
    last_finished.unwrap_or(running_for).min(running_for) > STALL_AFTER
}

fn segments(dir: &Path) -> Vec<(SystemTime, PathBuf)> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|e| e == "ts"))
        .filter_map(|path| Some((std::fs::metadata(&path).ok()?.modified().ok()?, path)))
        .collect()
}

impl Recorder {
    /// Räumt ein beendetes ffmpeg weg; sonst gälte die Aufnahme weiter als laufend und beim
    /// Speichern kämen immer wieder dieselben alten Stücke heraus.
    fn reap(&self, app: &AppHandle) {
        let mut guard = self.running.lock().unwrap();
        if let Some(running) = guard.as_mut() {
            if let Ok(Some(exit)) = running.child.try_wait() {
                *self.error.lock().unwrap() = Some(format!("Aufnahme unerwartet beendet ({exit}). {}", last_log_line(app)));
                running.audio_stop.store(true, Ordering::SeqCst);
                *guard = None;
            }
        }
    }

    pub fn status(&self, app: &AppHandle) -> Status {
        self.reap(app);
        let guard = self.running.lock().unwrap();
        Status {
            installed: ffmpeg_path(app).is_some_and(|p| p.exists()),
            running: guard.is_some(),
            encoder: guard
                .as_ref()
                .map(|r| r.encoder.label.to_string())
                // Während der Encoder-Suche ist die Sperre sekundenlang belegt – das Fenster nicht aufhalten.
                .or_else(|| self.encoder.try_lock().ok().and_then(|e| e.map(|e| e.label.to_string()))),
            buffered_seconds: guard.as_ref().map(|r| (r.started.elapsed().as_secs() as u32).min(r.buffer_seconds)).unwrap_or(0),
            audio_source: guard.as_ref().map(|r| r.audio_source.lock().unwrap().clone()),
            error: self.error.lock().unwrap().clone(),
            reduced: guard.as_ref().filter(|r| r.level > 0).map(|r| format!("{} fps · {} Mbit/s", r.video.fps, r.video.bitrate_mbps)),
            download_bytes: FFMPEG_DOWNLOAD_BYTES,
        }
    }

    /// Nimmt die Grafikkarte auf (und nicht der Prozessor)?
    pub fn uses_hardware(&self) -> bool {
        self.running.lock().unwrap().as_ref().is_some_and(|running| running.encoder.hardware)
    }

    /// Wie weit das letzte fertige Stück hinter der Uhr liegt, in Sekunden.
    fn lag(&self, dir: &Path) -> Option<f64> {
        let epoch = (*self.running.lock().unwrap().as_ref()?.epoch.lock().unwrap())?;
        let end = parse_pieces(&std::fs::read_to_string(dir.join(PIECE_LIST)).ok()?).last()?.end;
        Some(epoch.elapsed().ok()?.as_secs_f64() - end)
    }

    /// Senkt die Qualität um eine Stufe und merkt sich das für den nächsten Start.
    fn reduce_quality(&self, app: &AppHandle, mut config: Config) {
        config.level += 1;
        *self.wanted.lock().unwrap() = Some(config.clone());
        {
            let state = app.state::<crate::AppState>();
            let mut settings = state.settings.lock().unwrap();
            settings.self_clip.level = config.level;
            let _ = crate::settings::save(app, &settings);
        }
        let _ = self.restart(app, &config);
        let _ = app.emit("selfclip-status", self.status(app));
    }

    /// Der Encoder, mit dem gerade aufgenommen wird, z. B. „NVIDIA (NVENC)“.
    pub fn active_encoder(&self) -> Option<&'static str> {
        self.running.lock().unwrap().as_ref().map(|running| running.encoder.label)
    }

    pub fn is_running(&self, app: &AppHandle) -> bool {
        self.reap(app);
        self.running.lock().unwrap().is_some()
    }

    pub fn stop(&self) {
        let _lifecycle = self.lifecycle.lock().unwrap();
        *self.wanted.lock().unwrap() = None;
        self.kill();
    }

    fn kill(&self) {
        if let Some(mut running) = self.running.lock().unwrap().take() {
            running.audio_stop.store(true, Ordering::SeqCst);
            let _ = running.child.kill();
            let _ = running.child.wait();
        }
    }

    pub fn start(&self, app: &AppHandle, config: &Config) -> Result<(), String> {
        let _lifecycle = self.lifecycle.lock().unwrap();
        *self.wanted.lock().unwrap() = Some(config.clone());
        self.restart(app, config)
    }

    /// Nur mit gehaltener `lifecycle`-Sperre aufrufen.
    fn restart(&self, app: &AppHandle, config: &Config) -> Result<(), String> {
        self.kill();
        let result = self.spawn(app, config);
        *self.error.lock().unwrap() = result.as_ref().err().cloned();
        result
    }

    /// Läuft, solange die App läuft: startet eine beendete oder hängende Aufnahme neu.
    pub fn watch(&self, app: &AppHandle) {
        let mut delay = WATCH_INTERVAL;
        let mut last_restart: Option<Instant> = None;
        let mut load = Load::default();
        let mut reported = false;
        loop {
            thread::sleep(WATCH_INTERVAL);
            if last_restart.is_some_and(|at| at.elapsed() < delay) {
                continue;
            }
            let _lifecycle = self.lifecycle.lock().unwrap();
            let Some(config) = self.wanted.lock().unwrap().clone() else { continue };
            self.reap(app);
            let running_for = self.running.lock().unwrap().as_ref().map(|r| r.started.elapsed());
            let finished = segments_dir(app).ok().and_then(|dir| last_finished_age(&dir));
            if running_for.is_some_and(|time| !is_stalled(time, finished)) {
                if running_for.is_some_and(|time| time >= MAX_RESTART_DELAY) {
                    delay = WATCH_INTERVAL;
                    reported = false;
                }
                let settled = running_for.is_some_and(|time| time >= Duration::from_secs(20));
                if !settled || !config.auto_quality || config.level >= MAX_LEVEL {
                    load = Load::default();
                    continue;
                }
                let Ok(dir) = segments_dir(app) else { continue };
                // Der Neustart leert den Puffer: erst, wenn kein Kill mehr darin wartet.
                if load.update(self.lag(&dir), read_progress(&dir)) && !app.state::<crate::AppState>().kill_clips.needs_buffer() {
                    load = Load::default();
                    self.reduce_quality(app, config);
                }
                continue;
            }
            load = Load::default();
            let kill_clips = &app.state::<crate::AppState>().kill_clips;
            if kill_clips.status().running && !reported {
                reported = true;
                let mode = app.state::<crate::AppState>().settings.lock().unwrap().kill_clip.notice;
                crate::notice::show(mode, crate::notice::Kind::Stopped);
            }
            // Gesperrter Bildschirm o. Ä.: immer seltener versuchen.
            delay = (delay * 2).min(MAX_RESTART_DELAY);
            let _ = self.restart(app, &config);
            last_restart = Some(Instant::now());
            let _ = app.emit("selfclip-status", self.status(app));
        }
    }

    fn spawn(&self, app: &AppHandle, config: &Config) -> Result<(), String> {
        let ffmpeg = ffmpeg_path(app).filter(|p| p.exists()).ok_or("ffmpeg ist noch nicht installiert")?;
        self.spawn_with(&ffmpeg, &segments_dir(app)?, config)
    }

    fn spawn_with(&self, ffmpeg: &Path, dir: &Path, config: &Config) -> Result<(), String> {
        let ffmpeg = ffmpeg.to_path_buf();
        let dir = dir.to_path_buf();
        let encoder = {
            let mut cached = self.encoder.lock().unwrap();
            if cached.is_none() {
                *cached = detect_encoder(&ffmpeg);
            }
            cached.ok_or("Kein passender Video-Encoder gefunden – ist der Grafiktreiber aktuell?")?
        };

        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

        let video = video_settings(config, encoder.hardware);
        let Video { fps, bitrate_mbps: bitrate, height } = video;
        let filter = encoder.filter.replace("{height}", &height.to_string());
        let buffer = config.buffer_seconds.clamp(15, 600);
        // Reserve, damit beim Warten und Zusammenfügen nichts Benötigtes überschrieben wird.
        let wrap = buffer / SEGMENT_SECONDS + 10;

        let stop = Arc::new(AtomicBool::new(false));
        let (format_tx, format_rx) = mpsc::sync_channel(1);
        let (stdin_tx, stdin_rx) = mpsc::channel();
        let audio_stop = stop.clone();
        let audio_source = Arc::new(Mutex::new(String::from("wird gesucht …")));
        let label = audio_source.clone();
        let (audio, microphone) = (config.audio, config.microphone);
        let epoch = Arc::new(Mutex::new(None));
        let audio_epoch = epoch.clone();
        thread::Builder::new()
            .name("self-clip-ton".into())
            .spawn(move || audio_thread(audio, microphone, audio_stop, label, audio_epoch, format_tx, stdin_rx))
            .map_err(|e| e.to_string())?;
        let format = format_rx.recv_timeout(Duration::from_secs(5)).map_err(|_| "Tonaufnahme startet nicht".to_string())?;

        let log = std::fs::File::create(dir.join("ffmpeg.log")).map_err(|e| e.to_string())?;
        // Den Ton nicht mit der Uhrzeit stempeln (`use_wallclock_as_timestamps`) und nicht per
        // `aresample=async` nachziehen: Jedes Ruckeln beim Lesen der Pipe wurde so zu einem
        // Aussetzer. `audio_thread` liefert lückenlosen Ton, ffmpeg zählt nur die Samples.
        // Mit Hardware-Encoder braucht ffmpeg kaum CPU, darf aber neben dem Spiel nicht verhungern.
        let priority = if encoder.hardware { NORMAL_PRIORITY_CLASS } else { BELOW_NORMAL_PRIORITY_CLASS };
        let mut child = command(&ffmpeg)
            .creation_flags(CREATE_NO_WINDOW | priority)
            .args(["-hide_banner", "-loglevel", "error", "-nostats", "-stats_period", "2", "-progress"])
            .arg(dir.join(PROGRESS))
            .arg("-filter_complex")
            .arg(format!("ddagrab=output_idx=0:framerate={fps}:draw_mouse=0{filter}[v]"))
            .args(["-thread_queue_size", "1024", "-f", if format.float { "f32le" } else { "s16le" }])
            .args(["-ar", &format.rate.to_string(), "-ac", &format.channels.to_string(), "-i", "pipe:0"])
            .args(["-map", "[v]", "-map", "0:a", "-c:v", encoder.codec])
            .args(encoder.args)
            .args(["-b:v", &format!("{bitrate}M"), "-maxrate", &format!("{bitrate}M"), "-bufsize", &format!("{}M", bitrate * 2)])
            .args(["-g", &(fps * SEGMENT_SECONDS).to_string()])
            .args(["-c:a", "aac", "-b:a", "160k", "-ac", "2"])
            .args(["-f", "segment", "-segment_time", &SEGMENT_SECONDS.to_string(), "-segment_wrap", &wrap.to_string()])
            .args(["-reset_timestamps", "1", "-segment_format", "mpegts"])
            .args(["-segment_list_type", "csv", "-segment_list"])
            .arg(dir.join(PIECE_LIST))
            .arg(dir.join("seg%03d.ts"))
            .stdin(Stdio::piped())
            .stderr(Stdio::from(log))
            .spawn()
            .map_err(|e| format!("ffmpeg startet nicht: {e}"))?;
        let job = Job::for_child(&child);
        let stdin = child.stdin.take().ok_or("Keine Verbindung zu ffmpeg")?;
        let _ = stdin_tx.send(stdin);

        *self.running.lock().unwrap() = Some(Running { child, _job: job, audio_stop: stop, audio_source, epoch, ring: wrap as usize, started: Instant::now(), encoder, video, level: config.level, buffer_seconds: buffer });
        Ok(())
    }

    /// Fügt die letzten `seconds` Sekunden zu einer MP4 zusammen. Liefert auch die Uhrzeit,
    /// zu der das Video endet: Auf langsamen PCs hinkt die Aufnahme hinterher, und mit
    /// „endet jetzt“ gerechnet lägen die Kills neben dem Ausschnitt.
    pub fn save(&self, app: &AppHandle, seconds: u32, out_dir: &Path) -> Result<(PathBuf, SystemTime), String> {
        let _lifecycle = self.lifecycle.lock().unwrap();
        if !self.is_running(app) {
            return Err(self.error.lock().unwrap().clone().unwrap_or_else(|| "Self-Clip nimmt gerade nicht auf".into()));
        }
        let ffmpeg = ffmpeg_path(app).ok_or("ffmpeg fehlt")?;
        self.save_from(&ffmpeg, &segments_dir(app)?, seconds, out_dir)
    }

    fn save_from(&self, ffmpeg: &Path, dir: &Path, seconds: u32, out_dir: &Path) -> Result<(PathBuf, SystemTime), String> {
        const NOTHING: &str = "Noch nichts aufgenommen";
        if last_finished_age(dir).is_some_and(|age| age > STALL_AFTER) {
            return Err("Die Aufnahme war stehen geblieben und wird neu gestartet. Dieser Clip konnte nicht gespeichert werden.".into());
        }
        let (epoch, ring) = {
            let guard = self.running.lock().unwrap();
            let running = guard.as_ref().ok_or(NOTHING)?;
            let epoch = *running.epoch.lock().unwrap();
            (epoch.ok_or(NOTHING)?, running.ring)
        };
        let requested_at = SystemTime::now();
        let requested = requested_at.duration_since(epoch).unwrap_or_default().as_secs_f64();
        let deadline = Instant::now() + SAVE_WAIT;
        let pieces = loop {
            let pieces = parse_pieces(&std::fs::read_to_string(dir.join(PIECE_LIST)).unwrap_or_default());
            if pieces.last().is_some_and(|piece| piece.end >= requested) || Instant::now() >= deadline {
                break pieces;
            }
            thread::sleep(Duration::from_millis(100));
        };
        // Das älteste noch vorhandene Stück überschreibt ffmpeg vielleicht gerade.
        let intact = &pieces[pieces.len().saturating_sub(ring.saturating_sub(2))..];
        let epoch = video_epoch(epoch, intact.iter().filter_map(|piece| Some((piece.end, std::fs::metadata(dir.join(&piece.name)).ok()?.modified().ok()?))));
        let requested = requested_at.duration_since(epoch).unwrap_or_default().as_secs_f64();
        let chosen = choose_pieces(&pieces, requested - seconds as f64, ring);
        let end = chosen.last().ok_or(NOTHING)?.end;
        let files: Vec<PathBuf> = chosen.iter().map(|piece| dir.join(&piece.name)).collect();
        Ok((Self::join(ffmpeg, dir, &files, out_dir)?, epoch + Duration::from_secs_f64(end.max(0.0))))
    }

    fn join(ffmpeg: &Path, dir: &Path, chosen: &[PathBuf], out_dir: &Path) -> Result<PathBuf, String> {
        let list = dir.join("speichern.txt");
        let content: String = chosen.iter().map(|p| format!("file '{}'\n", p.display().to_string().replace('\'', "'\\''"))).collect();
        std::fs::write(&list, content).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(out_dir).map_err(|e| e.to_string())?;
        let stamp = chrono::Local::now().format("%Y-%m-%d %H-%M-%S");
        let target = out_dir.join(format!("Self-Clip {stamp}.mp4"));
        let status = command(ffmpeg)
            .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i"])
            .arg(&list)
            .args(["-c", "copy", "-bsf:a", "aac_adtstoasc", "-movflags", "+faststart"])
            .arg(&target)
            .stderr(Stdio::null())
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() || !target.exists() {
            return Err("Aufnahme konnte nicht gespeichert werden".into());
        }
        Ok(target)
    }
}

fn last_log_line(app: &AppHandle) -> String {
    segments_dir(app)
        .ok()
        .and_then(|dir| std::fs::read_to_string(dir.join("ffmpeg.log")).ok())
        .and_then(|log| log.lines().rev().find(|l| !l.trim().is_empty()).map(str::to_string))
        .unwrap_or_default()
}

/// Ausgabe von ffmpegs `volumedetect` für die letzten 20 Sekunden eines Clips.
pub fn measure_volume(ffmpeg: &Path, clip: &Path) -> Option<String> {
    let output = command(ffmpeg)
        .args(["-hide_banner", "-nostats", "-sseof", "-20", "-i"])
        .arg(clip)
        .args(["-vn", "-af", "volumedetect", "-f", "null", "-"])
        .output()
        .ok()?;
    Some(String::from_utf8_lossy(&output.stderr).into_owned())
}

/// Lädt ffmpeg (fest eingestellte Version, per SHA-256 geprüft) einmalig herunter.
pub async fn install(app: &AppHandle, client: &reqwest::Client) -> Result<(), String> {
    let target = ffmpeg_path(app).ok_or("Datenordner fehlt")?;
    let dir = target.parent().unwrap().to_path_buf();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let mut response = client
        .get(FFMPEG_URL)
        .timeout(Duration::from_secs(900))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("Download fehlgeschlagen: {e}"))?;
    let mut data = Vec::with_capacity(FFMPEG_DOWNLOAD_BYTES as usize);
    let mut last_emit = Instant::now();
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("Download abgebrochen: {e}"))? {
        data.extend_from_slice(&chunk);
        if last_emit.elapsed() > Duration::from_millis(200) {
            last_emit = Instant::now();
            let _ = app.emit("selfclip-install", serde_json::json!({ "received": data.len(), "total": FFMPEG_DOWNLOAD_BYTES }));
        }
    }
    let digest = Sha256::digest(&data);
    let hex: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    if hex != FFMPEG_SHA256 {
        return Err("Die heruntergeladene Datei ist beschädigt oder wurde verändert (Prüfsumme falsch).".into());
    }

    let dir_for_unzip = dir.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(data)).map_err(|e| e.to_string())?;
        for (name, file) in [("bin/ffmpeg.exe", "ffmpeg.exe"), ("LICENSE", "LICENSE.txt")] {
            let index = (0..archive.len())
                .find(|&i| archive.by_index(i).map(|f| f.name().ends_with(name)).unwrap_or(false))
                .ok_or_else(|| format!("{name} fehlt im Archiv"))?;
            let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
            let partial = dir_for_unzip.join(format!("{file}.part"));
            let mut out = std::fs::File::create(&partial).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
            drop(out);
            std::fs::rename(&partial, dir_for_unzip.join(file)).map_err(|e| e.to_string())?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())??;
    let _ = app.emit("selfclip-install", serde_json::json!({ "received": FFMPEG_DOWNLOAD_BYTES, "total": FFMPEG_DOWNLOAD_BYTES, "done": true }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn process(pid: u32, parent: u32, name: &str) -> (u32, u32, String) {
        (pid, parent, name.into())
    }

    #[test]
    fn game_sound_is_taken_from_the_tree_that_holds_the_game() {
        // Zwei FiveM.exe: Zum Spiel gehört die zweite.
        let two = [process(10, 1, "fivem.exe"), process(20, 1, "fivem.exe"), process(30, 20, "fivem_b3095_gtaprocess.exe")];
        assert_eq!(audio_root(&two), Some(20));
        // Der Starter ist schon beendet, seine ID gehört niemandem mehr.
        let orphan = [process(10, 1, "fivem.exe"), process(30, 99, "fivem_b3095_gtaprocess.exe")];
        assert_eq!(audio_root(&orphan), Some(30));
        assert_eq!(audio_root(&[process(10, 1, "fivem.exe")]), Some(10));
        assert_eq!(audio_root(&[]), None);
        // Wiederverwendete IDs dürfen keine Endlosschleife ergeben.
        let circle = [process(1, 2, "fivem_gtaprocess.exe"), process(2, 1, "fivem.exe")];
        assert!(audio_root(&circle).is_some());
    }

    /// Spielt `seconds` eines durchgehenden Tons ab. `arrives(t)`: bis wohin der Ton zum
    /// Zeitpunkt t (Frames) abholbar ist. Liefert die fertige Spur.
    fn play(seconds: usize, arrives: impl Fn(usize) -> usize) -> Vec<Frame> {
        let (mut track, mut fed, mut out) = (Track::default(), 0, Vec::new());
        for now in (0..seconds * RATE).step_by(RATE / 100) {
            let until = arrives(now);
            track.queue.extend((fed..until.max(fed)).map(|i| [(i % 20_000 + 1) as i16; 2]));
            fed = fed.max(until);
            let due = now.saturating_sub(AUDIO_DELAY + out.len());
            out.extend(track.pull(due));
        }
        out
    }

    fn gaps(out: &[Frame]) -> usize {
        let first = out.iter().position(|f| f[0] != 0).unwrap();
        out[first..].windows(2).filter(|w| w[1][0] as i32 != w[0][0] as i32 % 20_000 + 1).count()
    }

    #[test]
    fn late_and_uneven_packets_leave_no_gaps() {
        // Pakete kommen nur alle 90 ms und damit bis zu 90 ms zu spät.
        let block = RATE * 9 / 100;
        assert_eq!(gaps(&play(10, |now| now / block * block)), 0);
    }

    #[test]
    fn stalled_ffmpeg_neither_blocks_nor_loses_sound() {
        use std::io::Read;
        let (mut reader, pipe) = std::io::pipe().unwrap();
        let writer = background_writer(pipe);
        let sound: Vec<u8> = (0..RATE * 4 * 5).map(|i| i as u8).collect();
        // Noch liest niemand: Fünf Sekunden Ton müssen trotzdem sofort angenommen werden.
        for part in sound.chunks(1920) {
            writer.send(part.to_vec()).unwrap();
        }
        drop(writer);
        let mut received = Vec::new();
        reader.read_to_end(&mut received).unwrap();
        assert!(received == sound);
    }

    #[test]
    fn sound_stays_in_sync_with_the_picture() {
        let out = play(3, |now| now);
        // Frame i der Spur ist der Ton vom Zeitpunkt i.
        assert_eq!(out[2 * RATE][0] as usize, 2 * RATE % 20_000 + 1);
    }

    #[test]
    fn sound_returns_after_a_pause_without_stutter() {
        let mut track = Track::default();
        assert_eq!(track.pull(480), vec![[0; 2]; 480]);
        track.queue.extend(vec![[5; 2]; AUDIO_DELAY - 1]);
        assert!(track.pull(480).iter().all(|f| f[0] == 0), "erst Vorrat sammeln");
        track.queue.push_back([5; 2]);
        assert!(track.pull(480).iter().all(|f| f[0] == 5));
        track.queue.extend(vec![[5; 2]; RATE]);
        track.pull(480);
        assert_eq!(track.queue.len(), AUDIO_DELAY, "zu viel Vorsprung wird aufgeholt");
    }

    #[test]
    fn silent_game_process_falls_back_to_the_output_device() {
        let (silent, loud) = (vec![[0i16; 2]; 480], vec![[900i16; 2]; 480]);
        let run = |choice: &mut SourceChoice, seconds: usize, game: &[Frame], output: &[Frame]| {
            for _ in 0..seconds * 100 {
                choice.update(game, output);
            }
        };
        let mut choice = SourceChoice::default();
        run(&mut choice, 60, &silent, &silent);
        assert!(!choice.use_output, "überall still: nichts umschalten");
        run(&mut choice, 10, &silent, &loud);
        assert!(choice.use_output);
        // Ein einzelner Knacks schaltet nicht zurück, echter Spielton schon.
        choice.update(&loud, &loud);
        assert!(choice.use_output);
        run(&mut choice, 5, &loud, &loud);
        assert!(!choice.use_output);
    }

    #[test]
    fn microphone_is_mixed_in_without_overflow() {
        let sample = |bytes: Vec<u8>| i16::from_le_bytes([bytes[0], bytes[1]]);
        assert_eq!(sample(mix(&[[100; 2]], &[[100; 2]], &[[50; 2]])), 150);
        assert_eq!(sample(mix(&[[30_000; 2]], &[[30_000; 2]], &[[30_000; 2]])), i16::MAX);
    }

    #[test]
    fn frozen_recordings_are_noticed() {
        let secs = Duration::from_secs;
        assert!(!is_stalled(secs(3), None), "startet noch");
        assert!(is_stalled(secs(11), None), "nie etwas geschrieben");
        assert!(!is_stalled(secs(9000), Some(secs(3))));
        assert!(is_stalled(secs(9000), Some(secs(3 * 3600))));
    }

    #[test]
    fn frozen_picture_is_noticed_while_sound_keeps_growing() {
        let dir = std::env::temp_dir().join(format!("fib-selfclip-alt-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let old = SystemTime::now() - Duration::from_secs(3 * 3600);
        for (name, time) in [("seg000.ts", old), ("seg001.ts", old), ("seg002.ts", SystemTime::now())] {
            std::fs::File::create(dir.join(name)).unwrap().set_modified(time).unwrap();
        }
        // Das neueste Stück wächst noch (nur Ton), das Bild steht seit Stunden.
        assert!(is_stalled(Duration::from_secs(9000), last_finished_age(&dir)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn piece_list_is_read_without_half_written_lines() {
        let pieces = parse_pieces("seg000.ts,0.000000,2.023222\r\nseg001.ts,2.023222,4.023222\nseg002.ts,4.02,6.0");
        assert_eq!(pieces.len(), 2);
        assert_eq!(pieces[1], Piece { name: "seg001.ts".into(), start: 2.023222, end: 4.023222 });
        assert!(parse_pieces("").is_empty() && parse_pieces("seg000.ts,0.0").is_empty());
    }

    #[test]
    fn chosen_pieces_cover_the_time_and_skip_overwritten_files() {
        let pieces: Vec<Piece> = (0..10).map(|i| Piece { name: format!("seg{:03}.ts", i % 4), start: i as f64 * 2.0, end: i as f64 * 2.0 + 2.0 }).collect();
        let starts = |from, ring| choose_pieces(&pieces, from, ring).iter().map(|p| p.start).collect::<Vec<_>>();
        assert_eq!(starts(15.0, 20), vec![14.0, 16.0, 18.0]);
        // Ring aus 4 Dateien: Eine wird gerade neu beschrieben, drei sind gültig.
        assert_eq!(starts(-50.0, 4), vec![14.0, 16.0, 18.0]);
        assert!(choose_pieces(&[], 0.0, 4).is_empty());
    }

    #[test]
    fn software_encoding_is_lighter() {
        let config = Config::default();
        assert_eq!(video_settings(&config, true), Video { fps: 60, bitrate_mbps: 15, height: 0 });
        assert_eq!(video_settings(&config, false), Video { fps: 30, bitrate_mbps: 6, height: 720 });
    }

    #[test]
    fn late_first_frame_shifts_the_video_clock() {
        let start = SystemTime::now();
        let after = |seconds: f64| start + Duration::from_secs_f64(seconds);
        // Bild kommt 1,2 s nach dem Ton; Stücke werden unterschiedlich schnell fertig.
        let pieces = [(2.0, after(3.9)), (4.0, after(5.2)), (6.0, after(7.6))];
        let shift = video_epoch(start, pieces.into_iter()).duration_since(start).unwrap().as_secs_f64();
        assert!((shift - 1.2).abs() < 0.001, "{shift}");
        assert_eq!(video_epoch(start, std::iter::empty()), start);
        assert_eq!(video_epoch(start, [(2.0, after(30.0))].into_iter()), after(MAX_VIDEO_DELAY));
        assert_eq!(video_epoch(start, [(2.0, after(1.9))].into_iter()), start);
    }

    #[test]
    fn every_level_means_less_work() {
        for hardware in [true, false] {
            let steps: Vec<Video> = (0..=MAX_LEVEL).map(|level| video_settings(&Config { level, ..Config::default() }, hardware)).collect();
            assert!(steps.windows(2).all(|w| w[1].fps < w[0].fps && w[1].bitrate_mbps < w[0].bitrate_mbps), "{steps:?}");
        }
        // Wer schon wenig eingestellt hat, bekommt nie mehr.
        let low = Config { fps: 30, bitrate_mbps: 5, level: 1, ..Config::default() };
        assert_eq!(video_settings(&low, true), Video { fps: 30, bitrate_mbps: 5, height: 0 });
    }

    #[test]
    fn progress_ignores_the_block_being_written() {
        let text = "frame=100\nfps=30\ndup_frames=4\ndrop_frames=0\nprogress=continue\nframe=160\ndup_frames=9\nprogress=continue\nframe=220\ndup_fra";
        assert_eq!(parse_progress(text), Some(Frames { total: 160, repeated: 9 }));
        assert_eq!(parse_progress("frame=1\n"), None);
    }

    #[test]
    fn only_lasting_overload_lowers_quality() {
        let frames = |i: u64, repeated: u64| Some(Frames { total: i * 120, repeated: i * repeated });
        let mut load = Load::default();
        assert!((0..100).all(|i| !load.update(Some(2.5), frames(i, 3))), "läuft rund");
        // Ladebildschirm: kurz überlastet, danach wieder gut.
        assert!((100..108).all(|_| !load.update(Some(12.0), None)));
        assert!(!load.update(Some(2.0), None));
        assert_eq!(load.checks, 0);
        let mut slow = Load::default();
        assert_eq!((0..50).position(|_| slow.update(Some(15.0), None)), Some(OVERLOAD_CHECKS as usize - 1));
        let mut repeating = Load::default();
        assert_eq!((0..50).position(|i| repeating.update(Some(2.0), frames(i, 60))), Some(OVERLOAD_CHECKS as usize));
    }

    #[test]
    fn knows_the_game_process() {
        assert!(is_game_process("fivem_b3258_gtaprocess.exe") && is_game_process("fivem_gtaprocess.exe"));
        assert!(!is_game_process("fivem_chromebrowser") && !is_game_process("chrome.exe"));
    }

    /// Prozess-Ton lässt sich aktivieren (hier für den eigenen Testprozess) und
    /// FiveM wird gefunden, falls es läuft: `cargo test -- --ignored process_loopback --nocapture`.
    #[test]
    #[ignore]
    fn process_loopback_activates() {
        unsafe {
            let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
            let capture = open_process_loopback(std::process::id()).expect("Prozess-Loopback aktivierbar");
            thread::sleep(Duration::from_millis(300));
            let packet = capture.capture.GetNextPacketSize();
            println!("Prozess-Loopback läuft, Paketgröße: {packet:?}");
            open_device(Origin::Output).expect("Geräte-Loopback aktivierbar");
        }
        println!("FiveM-Prozess: {:?}", find_game_pid());
    }

    /// Nur Lautstärke messen, nichts speichern: `cargo test -- --ignored fivem_audio_level --nocapture`.
    #[test]
    #[ignore]
    fn fivem_audio_level() {
        let Some(pid) = std::env::var("FIB_PID").ok().and_then(|p| p.parse().ok()).or_else(find_game_pid) else {
            println!("FiveM läuft nicht");
            return;
        };
        unsafe {
            let _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_MULTITHREADED);
            let capture = if pid == 0 { open_device(Origin::Output).unwrap() } else { open_process_loopback(pid).unwrap() };
            let (mut frames_total, mut sum_sq, mut peak) = (0usize, 0f64, 0i32);
            let until = Instant::now() + Duration::from_secs(2);
            while Instant::now() < until {
                thread::sleep(Duration::from_millis(10));
                while capture.capture.GetNextPacketSize().unwrap_or(0) > 0 {
                    let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0u32, 0u32);
                    capture.capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None).unwrap();
                    if flags & 2 == 0 && !data.is_null() {
                        let samples = std::slice::from_raw_parts(data as *const i16, frames as usize * 2);
                        for &v in samples {
                            sum_sq += (v as f64) * (v as f64);
                            peak = peak.max((v as i32).abs());
                        }
                    }
                    frames_total += frames as usize;
                    let _ = capture.capture.ReleaseBuffer(frames);
                }
            }
            let rms = (sum_sq / (frames_total.max(1) * 2) as f64).sqrt();
            let db = 20.0 * (rms / 32768.0).max(1e-9).log10();
            println!("FiveM {pid}: {frames_total} Frames, Pegel {db:.1} dBFS, Spitze {peak}");
        }
    }

    /// Echte Aufnahme: ffmpeg aus `FIB_FFMPEG`, 10 s aufnehmen, die letzten 6 s speichern.
    #[test]
    #[ignore]
    fn records_and_saves_the_last_seconds() {
        let ffmpeg = PathBuf::from(std::env::var("FIB_FFMPEG").expect("FIB_FFMPEG setzen"));
        let base = std::env::temp_dir().join("fib-selfclip-test");
        let _ = std::fs::remove_dir_all(&base);
        let recorder = Recorder::default();
        let config = Config { buffer_seconds: 30, ..Config::default() };
        let started = Instant::now();
        recorder.spawn_with(&ffmpeg, &base.join("puffer"), &config).unwrap();
        println!("Encoder: {} (Start {:?})", recorder.encoder.lock().unwrap().unwrap().label, started.elapsed());
        thread::sleep(Duration::from_secs(10));
        assert!(recorder.running.lock().unwrap().as_mut().unwrap().child.try_wait().unwrap().is_none(), "ffmpeg läuft nicht mehr");
        let saved = recorder.save_from(&ffmpeg, &base.join("puffer"), 6, &base.join("out")).unwrap().0;
        recorder.stop();
        let size = std::fs::metadata(&saved).unwrap().len();
        let duration = crate::media::duration_seconds(&saved).unwrap();
        println!("{} · {:.1} s · {:.1} MB", saved.display(), duration, size as f64 / 1048576.0);
        assert!((6.0..=10.5).contains(&duration), "{duration}");
        if let Ok(out) = std::process::Command::new("ffprobe")
            .args(["-v", "error", "-show_entries", "stream=codec_type,codec_name,start_time,duration", "-of", "compact"])
            .arg(&saved)
            .output()
        {
            let info = String::from_utf8_lossy(&out.stdout).to_string();
            println!("{info}");
            assert!(info.contains("codec_type=audio"), "keine Tonspur");
        }
        let _ = std::fs::remove_dir_all(&base);
    }
}

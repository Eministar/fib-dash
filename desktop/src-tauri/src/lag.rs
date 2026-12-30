//! Lag-Finder: schreibt beim Spielen jede Sekunde FPS, Auslastung und Ping mit.
//! Ausgewertet wird im Fenster (`src/lag.ts`).
//!
//! Gelesen wird nur, was Windows ohnehin zählt (wie im Task-Manager): kein Eingriff
//! ins Spiel, keine Administratorrechte.

use std::{
    fs,
    mem::size_of,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicI32, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use windows::{
    Wdk::Graphics::Direct3D::{
        D3DKMTEnumAdapters, D3DKMTQueryStatistics, D3DKMT_ENUMADAPTERS, D3DKMT_QUERYSTATISTICS, D3DKMT_QUERYSTATISTICS_NODE,
        D3DKMT_QUERYSTATISTICS_PROCESS_NODE, D3DKMT_QUERYSTATISTICS_PROCESS_VIDPNSOURCE, D3DKMT_QUERYSTATISTICS_TYPE,
    },
    Win32::{
        Foundation::{CloseHandle, FILETIME, HANDLE, LUID},
        NetworkManagement::IpHelper::{
            GetExtendedTcpTable, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_CONNECTIONS,
        },
        System::{
            SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
            Threading::{GetExitCodeProcess, GetSystemTimes, OpenProcess, PROCESS_QUERY_INFORMATION},
        },
        UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
    },
};

/// Cloudflare: antwortet überall schnell und zeigt, ob die eigene Leitung in Ordnung ist.
const REFERENCE: [u8; 4] = [1, 1, 1, 1];
const PING_TIMEOUT_MS: u32 = 450;
const LOST: i32 = -1;
const UNKNOWN: i32 = -2;
const POLL: Duration = Duration::from_millis(50);
/// Kürzere Sitzungen (z. B. Absturz beim Start) ersetzen die letzte nicht.
const MIN_SAMPLES: usize = 60;
const MAX_SAMPLES: usize = 6 * 3600;

/// Eine Sekunde. Ping: `None` = kein Ziel bekannt, -1 = keine Antwort.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Sample {
    /// Sekunden seit Beginn der Sitzung.
    t: u64,
    /// Das Spiel war im Vordergrund.
    active: bool,
    fps: f64,
    /// Längste Zeit ohne neues Bild in Millisekunden.
    hang: u64,
    gpu: f64,
    cpu: f64,
    ram: u32,
    server: Option<i32>,
    internet: Option<i32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    started_at: i64,
    running: bool,
    samples: Vec<Sample>,
}

static CURRENT: Mutex<Option<Session>> = Mutex::new(None);

fn lock() -> std::sync::MutexGuard<'static, Option<Session>> {
    CURRENT.lock().unwrap_or_else(|e| e.into_inner())
}

/// Laufende Sitzung oder die letzte gespeicherte.
pub fn session(file: &Path) -> Option<Session> {
    let current = lock().clone().filter(|session| session.samples.len() >= MIN_SAMPLES);
    current.or_else(|| serde_json::from_slice(&fs::read(file).ok()?).ok())
}

/// Wartet im Hintergrund auf das Spiel und misst, solange es läuft.
pub fn watch(file: PathBuf) {
    thread::spawn(move || loop {
        let game = crate::resources::processes().into_iter().find(|p| crate::recorder::is_game_process(&p.name.to_ascii_lowercase()));
        if let Some(game) = game {
            record(game.pid, &file, None);
        }
        thread::sleep(Duration::from_secs(5));
    });
}

fn save(file: &Path) {
    let Some(mut session) = lock().clone().filter(|session| session.samples.len() >= MIN_SAMPLES) else { return };
    session.running = false;
    if let (Ok(raw), Some(dir)) = (serde_json::to_vec(&session), file.parent()) {
        let _ = fs::create_dir_all(dir);
        // Erst daneben schreiben: Ein Absturz mittendrin soll die letzte Sitzung nicht zerstören.
        let part = file.with_extension("part");
        if fs::write(&part, raw).is_ok() {
            let _ = fs::rename(&part, file);
        }
    }
}

fn record(pid: u32, file: &Path, limit: Option<usize>) {
    let Ok(process) = (unsafe { OpenProcess(PROCESS_QUERY_INFORMATION, false, pid) }) else { return };
    let mut graphics = Graphics::new(process);
    let mut cpu = CpuLoad::default();
    let started = Instant::now();
    *lock() = Some(Session { started_at: chrono::Utc::now().timestamp_millis(), running: true, samples: Vec::new() });

    let stop = AtomicBool::new(false);
    let (server, internet) = (AtomicI32::new(UNKNOWN), AtomicI32::new(UNKNOWN));
    thread::scope(|scope| {
        scope.spawn(|| ping_loop(pid, &stop, &server, &internet));
        let mut last_frame = Instant::now();
        let mut count = 0;
        while limit.is_none_or(|limit| count < limit) && is_running(process) {
            let second = Instant::now();
            let mut hang = Duration::ZERO;
            while second.elapsed() < Duration::from_secs(1) {
                thread::sleep(POLL);
                if graphics.has_new_frame() {
                    hang = hang.max(last_frame.elapsed());
                    last_frame = Instant::now();
                }
            }
            hang = hang.max(last_frame.elapsed());
            let (fps, gpu) = graphics.finish(second.elapsed().as_secs_f64());
            let ping = |value: &AtomicI32| Some(value.load(Ordering::Relaxed)).filter(|&value| value != UNKNOWN);
            let sample = Sample {
                t: started.elapsed().as_secs(),
                active: foreground_pid() == pid,
                fps: (fps * 10.0).round() / 10.0,
                hang: hang.as_millis() as u64,
                gpu: gpu.round(),
                cpu: cpu.percent().round(),
                ram: memory_load(),
                server: ping(&server),
                internet: ping(&internet),
            };
            if let Some(session) = lock().as_mut() {
                if session.samples.len() >= MAX_SAMPLES {
                    session.samples.remove(0);
                }
                session.samples.push(sample);
            }
            count += 1;
            if count % 60 == 0 {
                save(file);
            }
        }
        stop.store(true, Ordering::Relaxed);
    });
    let _ = unsafe { CloseHandle(process) };
    if let Some(session) = lock().as_mut() {
        session.running = false;
    }
    save(file);
}

fn is_running(process: HANDLE) -> bool {
    const STILL_ACTIVE: u32 = 259;
    let mut code = 0;
    unsafe { GetExitCodeProcess(process, &mut code) }.is_ok() && code == STILL_ACTIVE
}

fn foreground_pid() -> u32 {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid)) };
    pid
}

fn memory_load() -> u32 {
    let mut status = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    let _ = unsafe { GlobalMemoryStatusEx(&mut status) };
    status.dwMemoryLoad
}

/// Auslastung aller Kerne seit dem letzten Aufruf.
#[derive(Default)]
struct CpuLoad {
    last: Option<(u64, u64)>,
}

impl CpuLoad {
    fn percent(&mut self) -> f64 {
        let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
        if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
            return 0.0;
        }
        let ticks = |t: FILETIME| ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64;
        // Die Kernel-Zeit enthält die Leerlaufzeit.
        let now = (ticks(idle), ticks(kernel) + ticks(user));
        let (idle, total) = self.last.replace(now).map_or((0, 0), |last| (now.0.saturating_sub(last.0), now.1.saturating_sub(last.1)));
        if total == 0 { 0.0 } else { 100.0 - idle as f64 / total as f64 * 100.0 }
    }
}

struct Node {
    adapter: LUID,
    index: u32,
    game: i64,
    all: i64,
}

/// Bild- und Grafikzähler des Windows-Grafikkerns für einen Prozess.
struct Graphics {
    process: HANDLE,
    /// Je Bildschirmausgang: Zähler bei der letzten Abfrage und zu Beginn der Sekunde.
    screens: Vec<(LUID, u32, u32, u32)>,
    nodes: Vec<Node>,
}

fn statistics(kind: D3DKMT_QUERYSTATISTICS_TYPE, adapter: LUID, process: HANDLE, index: u32) -> Option<D3DKMT_QUERYSTATISTICS> {
    let mut query = D3DKMT_QUERYSTATISTICS { Type: kind, AdapterLuid: adapter, hProcess: process, ..Default::default() };
    // Knoten- und Bildschirmnummer liegen an derselben Stelle.
    query.Anonymous.QueryNode.NodeId = index;
    // Windows schreibt das Ergebnis in dieselbe Struktur, obwohl der Parameter `const` ist.
    let status = unsafe { D3DKMTQueryStatistics(std::ptr::addr_of_mut!(query)) };
    status.is_ok().then_some(query)
}

impl Graphics {
    fn new(process: HANDLE) -> Self {
        let mut graphics = Self { process, screens: Vec::new(), nodes: Vec::new() };
        let mut list = D3DKMT_ENUMADAPTERS::default();
        if unsafe { D3DKMTEnumAdapters(&mut list) }.is_err() {
            return graphics;
        }
        for adapter in list.Adapters.iter().take(list.NumAdapters as usize) {
            let luid = adapter.AdapterLuid;
            for index in 0..adapter.NumOfSources {
                if let Some(frames) = graphics.frames(luid, index) {
                    graphics.screens.push((luid, index, frames, frames));
                }
            }
            for index in 0..64 {
                let Some((game, all)) = graphics.running_time(luid, index) else { break };
                graphics.nodes.push(Node { adapter: luid, index, game, all });
            }
        }
        graphics
    }

    fn frames(&self, adapter: LUID, index: u32) -> Option<u32> {
        let result = statistics(D3DKMT_QUERYSTATISTICS_PROCESS_VIDPNSOURCE, adapter, self.process, index)?;
        Some(unsafe { result.QueryResult.ProcessVidPnSourceInformation.Frame })
    }

    /// Rechenzeit (100 ns) auf einem Teil der Grafikkarte: (nur das Spiel, alle Programme).
    fn running_time(&self, adapter: LUID, index: u32) -> Option<(i64, i64)> {
        let game = statistics(D3DKMT_QUERYSTATISTICS_PROCESS_NODE, adapter, self.process, index)?;
        let all = statistics(D3DKMT_QUERYSTATISTICS_NODE, adapter, HANDLE::default(), index)?;
        Some(unsafe { (game.QueryResult.ProcessNodeInformation.RunningTime, all.QueryResult.NodeInformation.GlobalInformation.RunningTime) })
    }

    fn has_new_frame(&mut self) -> bool {
        let mut new = false;
        for i in 0..self.screens.len() {
            let (adapter, index, last, _) = self.screens[i];
            if let Some(frames) = self.frames(adapter, index).filter(|&frames| frames != last) {
                self.screens[i].2 = frames;
                new = true;
            }
        }
        new
    }

    /// Schließt die Sekunde ab: (Bilder pro Sekunde, Auslastung der Grafikkarte in Prozent).
    fn finish(&mut self, seconds: f64) -> (f64, f64) {
        // Auf Laptops zählt dasselbe Bild auf zwei Grafikchips, darum das Maximum statt der Summe.
        let frames = self.screens.iter_mut().map(|(.., last, start)| last.wrapping_sub(std::mem::replace(start, *last))).max().unwrap_or(0);
        let mut busiest = (0, 0);
        for i in 0..self.nodes.len() {
            let Some((game, all)) = self.running_time(self.nodes[i].adapter, self.nodes[i].index) else { continue };
            let node = &mut self.nodes[i];
            busiest = busiest.max((game - node.game, all - node.all));
            (node.game, node.all) = (game, all);
        }
        (frames as f64 / seconds, (busiest.1 as f64 / 1e7 / seconds * 100.0).clamp(0.0, 100.0))
    }
}

/// Adresse des Spielservers: die einzige Verbindung des Spiels, die keine Webseite ist
/// (der Sprachchat läuft auf demselben Server).
fn server_address(pid: u32) -> Option<u32> {
    const AF_INET: u32 = 2;
    const ESTABLISHED: u32 = 5;
    let mut size = 0;
    unsafe { GetExtendedTcpTable(None, &mut size, false, AF_INET, TCP_TABLE_OWNER_PID_CONNECTIONS, 0) };
    // Etwas Luft: Zwischen den Aufrufen können Verbindungen dazukommen. u32 sorgt für die Ausrichtung.
    let mut table = vec![0u32; size as usize / 4 + 256];
    size = (table.len() * 4) as u32;
    if unsafe { GetExtendedTcpTable(Some(table.as_mut_ptr().cast()), &mut size, false, AF_INET, TCP_TABLE_OWNER_PID_CONNECTIONS, 0) } != 0 {
        return None;
    }
    let rows = table[1..].chunks_exact(size_of::<MIB_TCPROW_OWNER_PID>() / 4).take(table[0] as usize);
    rows.filter(|row| row[0] == ESTABLISHED && row[5] == pid)
        .find(|row| is_server(row[3].to_ne_bytes(), u16::from_be(row[4] as u16)))
        .map(|row| row[3])
}

fn is_server(address: [u8; 4], port: u16) -> bool {
    !std::net::Ipv4Addr::from(address).is_loopback() && !matches!(port, 80 | 443)
}

/// Antwortzeit in Millisekunden oder `LOST`.
fn ping(icmp: HANDLE, address: u32) -> i32 {
    let data = [0u8; 32];
    // u64 sorgt für die Ausrichtung; Platz für Antwort, Daten und ICMP-Fehler.
    let mut reply = [0u64; (size_of::<ICMP_ECHO_REPLY>() + 32 + 16) / 8 + 1];
    let size = size_of_val(&reply) as u32;
    let answers = unsafe { IcmpSendEcho(icmp, address, data.as_ptr().cast(), data.len() as u16, None, reply.as_mut_ptr().cast(), size, PING_TIMEOUT_MS) };
    let reply = unsafe { &*reply.as_ptr().cast::<ICMP_ECHO_REPLY>() };
    if answers > 0 && reply.Status == 0 { reply.RoundTripTime as i32 } else { LOST }
}

fn ping_loop(pid: u32, stop: &AtomicBool, server: &AtomicI32, internet: &AtomicI32) {
    let Ok(icmp) = (unsafe { IcmpCreateFile() }) else { return };
    let mut address = None;
    for round in 0u64.. {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let started = Instant::now();
        if round % 10 == 0 {
            address = server_address(pid);
        }
        server.store(address.map_or(UNKNOWN, |address| ping(icmp, address)), Ordering::Relaxed);
        internet.store(ping(icmp, u32::from_ne_bytes(REFERENCE)), Ordering::Relaxed);
        thread::sleep(Duration::from_secs(1).saturating_sub(started.elapsed()));
    }
    let _ = unsafe { windows::Win32::NetworkManagement::IpHelper::IcmpCloseHandle(icmp) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_and_local_connections_are_not_the_server() {
        assert!(is_server([203, 0, 113, 5], 64738) && is_server([203, 0, 113, 5], 30120));
        assert!(!is_server([203, 0, 113, 5], 443) && !is_server([127, 0, 0, 1], 30120));
    }

    #[test]
    fn measures_cpu_memory_and_own_process() {
        let mut cpu = CpuLoad::default();
        cpu.percent();
        thread::sleep(Duration::from_millis(200));
        assert!((0.0..=100.0).contains(&cpu.percent()));
        assert!((1..=100).contains(&memory_load()));
        assert!(is_running(unsafe { windows::Win32::System::Threading::GetCurrentProcess() }));
    }

    /// Braucht ein laufendes FiveM.
    #[test]
    #[ignore]
    fn records_the_running_game() {
        let game = crate::resources::processes().into_iter().find(|p| crate::recorder::is_game_process(&p.name.to_ascii_lowercase())).expect("FiveM läuft nicht");
        let file = std::env::temp_dir().join("fib-lag-test.json");
        record(game.pid, &file, Some(12));
        for s in lock().clone().unwrap().samples {
            println!("{}", serde_json::to_string(&s).unwrap());
        }
    }
}

//! Fertige Clips veröffentlichen, auf Wunsch erst nach einer Vorschau: Dann warten sie
//! hier (auch über einen Neustart hinweg), bis sie freigegeben oder verworfen werden.

use std::{
    collections::HashSet,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use super::emit_event;
use crate::{api, convert, media, AppState};

/// Ein geschnittener Clip mit allem, was in der Discord-Nachricht steht.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub path: PathBuf,
    pub started_at: String,
    pub ended_at: String,
    pub kills: usize,
    pub deaths: usize,
    pub victims: Vec<String>,
    pub killers: Vec<String>,
    pub part: usize,
    pub parts: usize,
    pub recording: Value,
}

impl Clip {
    /// „2 Kills, 1 Tod“
    pub fn summary(&self) -> String {
        let count = |n: usize, one: &str, many: &str| (n > 0).then(|| format!("{n} {}", if n == 1 { one } else { many }));
        [count(self.kills, "Kill", "Kills"), count(self.deaths, "Tod", "Tode")].into_iter().flatten().collect::<Vec<_>>().join(", ")
    }
}

/// Lädt `file` hoch und lässt es in Discord posten. `file` weicht von `clip.path` ab,
/// wenn der Clip in der Vorschau gekürzt wurde.
pub async fn publish(app: &AppHandle, clip: &Clip, file: &Path) -> Result<(), String> {
    let client = app.state::<AppState>().client.clone();
    // Wackelige Verbindung: später weiterladen, schon übertragene Teile bleiben erhalten.
    let mut waits = [5, 20, 60].into_iter();
    let upload_id = loop {
        match api::upload_file(&client, file, Arc::default(), |_| {}).await {
            Ok(id) => break id,
            Err(error) => match waits.next().filter(|_| error != api::UNAUTHORIZED) {
                Some(seconds) => tokio::time::sleep(Duration::from_secs(seconds)).await,
                None => return Err(error),
            },
        }
    };
    let body = json!({
        "uploadId": upload_id,
        "startedAt": clip.started_at,
        "endedAt": clip.ended_at,
        "kills": clip.kills,
        "deaths": clip.deaths,
        "victims": clip.victims,
        "killers": clip.killers,
        "part": clip.part,
        "parts": clip.parts,
        "recording": clip.recording,
    });
    let result = api::call(&client, "POST", "/api/desktop/kill-clips", Some(body)).await?;
    let text = |key: &str| result.get(key).and_then(Value::as_str).map(str::to_string);
    let channel = text("channel").unwrap_or_default();
    emit_event(app, "uploaded", format!("Hochgeladen: {channel}"), text("link"), Some(clip.path.display().to_string()));
    Ok(())
}

#[derive(Default)]
pub struct Queue {
    /// Clips, die gerade hochladen: Ein zweiter Klick darf sie nicht doppelt posten.
    busy: Mutex<HashSet<PathBuf>>,
    /// Die Liste liegt nur in der Datei; Änderungen laufen nacheinander.
    file: Mutex<()>,
}

fn list_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|dir| dir.join("kill-clips-vorschau.json")).map_err(|e| e.to_string())
}

fn read(path: &Path) -> Vec<Clip> {
    let clips: Vec<Clip> = std::fs::read_to_string(path).ok().and_then(|raw| serde_json::from_str(&raw).ok()).unwrap_or_default();
    // Von Hand gelöschte Videos stehen nicht mehr zur Auswahl.
    clips.into_iter().filter(|clip| clip.path.exists()).collect()
}

fn write(path: &Path, clips: &[Clip]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, serde_json::to_string_pretty(clips).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

impl Queue {
    pub fn list(&self, app: &AppHandle) -> Vec<Clip> {
        let _guard = self.file.lock().unwrap();
        list_path(app).map(|path| read(&path)).unwrap_or_default()
    }

    fn change(&self, app: &AppHandle, change: impl FnOnce(&mut Vec<Clip>)) -> Result<(), String> {
        {
            let _guard = self.file.lock().unwrap();
            let path = list_path(app)?;
            let mut clips = read(&path);
            change(&mut clips);
            write(&path, &clips)?;
        }
        let _ = app.emit("killclip-review", ());
        Ok(())
    }

    pub fn add(&self, app: &AppHandle, new: Vec<Clip>) -> Result<(), String> {
        self.change(app, |clips| clips.extend(new))
    }

    fn find(&self, app: &AppHandle, path: &Path) -> Result<Clip, String> {
        self.list(app).into_iter().find(|clip| clip.path == path).ok_or_else(|| "Der Clip wartet nicht mehr auf eine Freigabe.".into())
    }

    /// Gibt einen Clip frei, auf Wunsch gekürzt auf `range` (Sekunden).
    pub async fn release(&self, app: &AppHandle, path: &Path, range: Option<(f64, f64)>) -> Result<(), String> {
        let clip = self.find(app, path)?;
        if !self.busy.lock().unwrap().insert(clip.path.clone()) {
            return Err("Der Clip wird schon hochgeladen.".into());
        }
        let result = self.release_clip(app, &clip, range).await;
        self.busy.lock().unwrap().remove(&clip.path);
        result
    }

    async fn release_clip(&self, app: &AppHandle, clip: &Clip, range: Option<(f64, f64)>) -> Result<(), String> {
        let trimmed = match range {
            Some(range) => {
                let (source, out_dir) = (clip.path.clone(), crate::trims_dir(app)?);
                let convert = move || {
                    let duration = media::duration_seconds(&source).ok_or("Länge des Clips nicht lesbar")?;
                    let job = convert::Job { range: Some(range), duration, quality: convert::Quality::Original };
                    convert::convert(&source, &out_dir, job, |_| {})
                };
                Some(tauri::async_runtime::spawn_blocking(convert).await.map_err(|e| e.to_string())??)
            }
            None => None,
        };
        let result = publish(app, clip, trimmed.as_deref().unwrap_or(&clip.path)).await;
        if let Some(trimmed) = trimmed {
            let _ = std::fs::remove_file(trimmed);
        }
        result?;
        self.change(app, |clips| clips.retain(|other| other.path != clip.path))
    }

    /// Verwirft einen Clip samt Datei.
    pub fn discard(&self, app: &AppHandle, path: &Path) -> Result<(), String> {
        let clip = self.find(app, path)?;
        if self.busy.lock().unwrap().contains(&clip.path) {
            return Err("Der Clip wird gerade hochgeladen.".into());
        }
        std::fs::remove_file(&clip.path).map_err(|e| format!("Clip konnte nicht gelöscht werden: {e}"))?;
        self.change(app, |clips| clips.retain(|other| other.path != clip.path))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clip(path: PathBuf, kills: usize, deaths: usize) -> Clip {
        Clip { path, started_at: "a".into(), ended_at: "b".into(), kills, deaths, victims: vec![], killers: vec![], part: 1, parts: 1, recording: json!({ "program": "Medal" }) }
    }

    #[test]
    fn summary_names_kills_and_deaths() {
        assert_eq!(clip(PathBuf::new(), 2, 1).summary(), "2 Kills, 1 Tod");
        assert_eq!(clip(PathBuf::new(), 0, 1).summary(), "1 Tod");
        assert_eq!(clip(PathBuf::new(), 1, 0).summary(), "1 Kill");
    }

    #[test]
    fn list_survives_restart_and_forgets_deleted_videos() {
        let dir = std::env::temp_dir().join(format!("fib-vorschau-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (kept, gone) = (dir.join("a.mp4"), dir.join("b.mp4"));
        std::fs::write(&kept, "x").unwrap();
        let list = dir.join("liste.json");
        write(&list, &[clip(kept.clone(), 1, 0), clip(gone, 1, 0)]).unwrap();
        assert_eq!(read(&list), vec![clip(kept, 1, 0)]);
        assert!(read(&dir.join("fehlt.json")).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }
}

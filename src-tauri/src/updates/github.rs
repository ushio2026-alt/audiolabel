//! Use an existing GitHub CLI login for this private release repository only.
//! No token, arbitrary command, host or path passes through the webview.
use super::{Result, MANIFEST_LIMIT};
use serde_json::Value;
use std::{path::PathBuf, process::Stdio, time::Duration};
use tauri::ipc::Channel;
use tokio::{io::AsyncReadExt, process::Command, time::timeout};

const API: &str = "repos/ushio2026-alt/audiolabel/releases";
pub struct Asset {
    id: u64,
    size: u64,
}

pub fn asset(release: &Value, name: &str) -> Result<Asset> {
    let item = release["assets"]
        .as_array()
        .and_then(|items| items.iter().find(|a| a["name"] == name))
        .ok_or("missing")?;
    Ok(Asset {
        id: item["id"].as_u64().ok_or("invalidRelease")?,
        size: item["size"].as_u64().ok_or("invalidRelease")?,
    })
}

fn cli() -> Result<PathBuf> {
    #[cfg(windows)]
    let candidates = [
        PathBuf::from(std::env::var_os("ProgramFiles").ok_or("private")?).join("GitHub CLI/gh.exe"),
    ];
    #[cfg(not(windows))]
    let candidates = [
        "/opt/homebrew/bin/gh",
        "/usr/local/bin/gh",
        "/usr/bin/gh",
        "/snap/bin/gh",
    ]
    .map(PathBuf::from);
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .ok_or("private")
}

pub async fn latest() -> Result<Value> {
    let bytes = request(None, MANIFEST_LIMIT, None).await?;
    serde_json::from_slice(&bytes).map_err(|_| "invalidRelease")
}

pub async fn request(
    asset: Option<Asset>,
    limit: usize,
    progress: Option<&Channel<u8>>,
) -> Result<Vec<u8>> {
    if asset
        .as_ref()
        .is_some_and(|a| a.size == 0 || a.size > limit as u64)
    {
        return Err("tooLarge");
    }
    let mut command = Command::new(cli()?);
    command.args(["api", "--hostname", "github.com", "--method", "GET"]);
    if let Some(a) = &asset {
        command
            .args(["-H", "Accept: application/octet-stream"])
            .arg(format!("{API}/assets/{}", a.id));
    } else {
        command.arg(format!("{API}/latest"));
    }
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let mut child = command
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_PAGER", "cat")
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| "private")?;
    let mut output = child.stdout.take().ok_or("private")?;
    timeout(
        Duration::from_secs(if progress.is_some() { 300 } else { 20 }),
        async {
            let mut bytes = Vec::with_capacity(asset.as_ref().map_or(0, |a| a.size as usize));
            let mut buffer = vec![0; 65536];
            let mut last = 0;
            loop {
                let n = output.read(&mut buffer).await.map_err(|_| "network")?;
                if n == 0 {
                    break;
                }
                if n > limit - bytes.len() {
                    return Err("tooLarge");
                }
                bytes.extend_from_slice(&buffer[..n]);
                if let (Some(channel), Some(a)) = (progress, &asset) {
                    let percent = (bytes.len() as u64 * 100 / a.size).min(100) as u8;
                    if percent > last {
                        channel.send(percent).map_err(|_| "cancelled")?;
                        last = percent;
                    }
                }
            }
            if !child.wait().await.map_err(|_| "network")?.success() {
                return Err("private");
            }
            if asset.is_some_and(|a| a.size != bytes.len() as u64) {
                return Err("invalidRelease");
            }
            Ok(bytes)
        },
    )
    .await
    .map_err(|_| "network")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn asset_id_must_come_from_the_release() {
        let data = serde_json::json!({"assets":[{"id":123,"size":5,"name":"latest.json"}]});
        assert_eq!(asset(&data, "latest.json").unwrap().id, 123);
        assert!(asset(&data, "app.exe").is_err());
    }
    #[test]
    #[ignore = "Requires read access to the GitHub release repository"]
    fn private_release_and_checksum_are_readable() {
        tauri::async_runtime::block_on(async {
            let release = latest().await.unwrap();
            let checksum = asset(&release, "SHA256SUMS-aarch64-apple-darwin.txt").unwrap();
            let bytes = request(Some(checksum), MANIFEST_LIMIT, None).await.unwrap();
            assert!(String::from_utf8(bytes).unwrap().contains(".dmg"));
        });
    }
}

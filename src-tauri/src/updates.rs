//! The webview can choose a feed, never an installer, signature or public key.
use reqwest::{Client, Url};
use semver::Version;
use serde::Serialize;
use serde_json::Value;
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::ipc::Channel;
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES: &str = "https://github.com/ushio2026-alt/audiolabel/releases/";
const LATEST_API: &str = "https://api.github.com/repos/ushio2026-alt/audiolabel/releases/latest";
const MANIFEST_LIMIT: usize = 512 * 1024;
const PACKAGE_LIMIT: usize = 256 * 1024 * 1024;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    version: String,
    notes: String,
    unavailable: Option<&'static str>,
}

fn https(value: &str) -> Result<Url> {
    let url = Url::parse(value).map_err(|_| "invalidSource")?;
    if !value.starts_with("https://")
        || value.chars().any(char::is_whitespace)
        || url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
        || url.query().is_some()
        || value.len() > 2048
    {
        return Err("invalidSource");
    }
    Ok(url)
}

pub fn valid_preferences(config: &Value) -> bool {
    let prefs = &config["updates"];
    let url = prefs["customUrl"].as_str().unwrap_or_default();
    (prefs["source"] != "custom" && url.is_empty()) || https(url).is_ok()
}

fn client() -> Result<Client> {
    Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(8))
        .user_agent(concat!("AudioLabel/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| "network")
}

async fn fetch(
    client: &Client,
    url: Url,
    limit: usize,
    progress: Option<&Channel<u8>>,
) -> Result<Vec<u8>> {
    let mut response = client
        .get(url)
        .timeout(Duration::from_secs(if progress.is_some() {
            300
        } else {
            15
        }))
        .send()
        .await
        .map_err(|_| "network")?;
    match response.status().as_u16() {
        200 => (),
        404 => return Err("missing"),
        403 | 429 => return Err("rateLimit"),
        _ => return Err("network"),
    }
    let total = response.content_length();
    if total.is_some_and(|size| size > limit as u64) {
        return Err("tooLarge");
    }
    let mut bytes = Vec::with_capacity(total.unwrap_or(0) as usize);
    let mut last = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
        if chunk.len() > limit - bytes.len() {
            return Err("tooLarge");
        }
        bytes.extend_from_slice(&chunk);
        if let (Some(channel), Some(size)) = (progress, total.filter(|n| *n > 0)) {
            let percent = (bytes.len() as u64 * 100 / size).min(100) as u8;
            if percent > last {
                channel.send(percent).map_err(|_| "cancelled")?;
                last = percent;
            }
        }
    }
    if bytes.is_empty() {
        return Err("invalidRelease");
    }
    Ok(bytes)
}

async fn json(client: &Client, url: Url) -> Result<Value> {
    serde_json::from_slice(&fetch(client, url, MANIFEST_LIMIT, None).await?)
        .map_err(|_| "invalidRelease")
}

fn newer(version: &str, current: &Version) -> Result<bool> {
    let candidate = Version::parse(version).map_err(|_| "invalidRelease")?;
    if !candidate.pre.is_empty() || !candidate.build.is_empty() {
        return Err("invalidRelease");
    }
    Ok(candidate > *current)
}

fn install_blocker() -> Option<&'static str> {
    if cfg!(debug_assertions) || tauri::utils::platform::bundle_type().is_none() {
        return Some("development");
    }
    #[cfg(target_os = "macos")]
    if !std::env::current_exe().is_ok_and(|p| p.ends_with("Contents/MacOS/AudioLabel")) {
        return Some("development");
    }
    None
}

// Releases predating updater manifests still have useful release notes.
fn legacy_release(data: &Value, current: &Version) -> Result<Option<Release>> {
    let tag = data["tag_name"]
        .as_str()
        .and_then(|s| s.strip_prefix('v'))
        .ok_or("invalidRelease")?;
    if data["draft"] != false || data["prerelease"] != false {
        return Err("invalidRelease");
    }
    Ok(newer(tag, current)?.then(|| Release {
        version: tag.to_owned(),
        notes: data["body"].as_str().unwrap_or_default().to_owned(),
        unavailable: Some("unsigned"),
    }))
}

async fn resolve(
    app: &tauri::AppHandle,
    client: &Client,
    source: Option<&str>,
) -> Result<Option<(Release, Option<Update>)>> {
    if let Some(source) = source {
        let endpoint = https(source)?;
        let data = json(client, endpoint.clone()).await?;
        return select_package(app, endpoint, data, false);
    }
    let metadata = json(client, https(LATEST_API)?).await?;
    let Some(release) = legacy_release(&metadata, &app.package_info().version)? else {
        return Ok(None);
    };
    let assets = metadata["assets"].as_array().ok_or("invalidRelease")?;
    if !assets.iter().any(|asset| asset["name"] == "latest.json") {
        return Ok(Some((release, None)));
    }
    let endpoint = https(&format!(
        "{RELEASES}download/v{}/latest.json",
        release.version
    ))?;
    let data = json(client, endpoint.clone()).await?;
    if data["version"] != release.version {
        return Err("changed");
    }
    select_package(app, endpoint, data, true)
}

fn select_package<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    endpoint: Url,
    data: Value,
    github_only: bool,
) -> Result<Option<(Release, Option<Update>)>> {
    let current = &app.package_info().version;
    let version = data["version"].as_str().ok_or("invalidRelease")?;
    if !newer(version, current)? {
        return Ok(None);
    }
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint.clone()])
        .map_err(|_| "invalidSource")?
        .build()
        .map_err(|_| "unsupported")?;
    // restore_update selects OS, architecture and installer format, and requires
    // a signed version even if the manifest was supplied by a custom host.
    let update = updater
        .restore_update(data)
        .map_err(|error| match error {
            tauri_plugin_updater::Error::TargetsNotFound(_) => "unsupported",
            _ => "invalidRelease",
        })?
        .ok_or("invalidRelease")?;
    let url = https(update.download_url.as_str())?;
    let official = url
        .as_str()
        .starts_with(&format!("{RELEASES}download/v{}/", update.version));
    if !official && (github_only || url.origin() != endpoint.origin()) {
        return Err("invalidRelease");
    }
    if update.signature.trim().is_empty() {
        return Err("unsigned");
    }
    Ok(Some((
        Release {
            version: update.version.clone(),
            notes: update.body.clone().unwrap_or_default(),
            unavailable: install_blocker(),
        },
        Some(update),
    )))
}

#[tauri::command]
pub async fn check_app_update(
    app: tauri::AppHandle,
    source: Option<String>,
) -> Result<Option<Release>> {
    Ok(resolve(&app, &client()?, source.as_deref())
        .await?
        .map(|(release, _)| release))
}

static INSTALLING: AtomicBool = AtomicBool::new(false);
struct Installation;
impl Installation {
    fn acquire() -> Result<Self> {
        if INSTALLING.swap(true, Ordering::AcqRel) {
            Err("busy")
        } else {
            Ok(Self)
        }
    }
}
impl Drop for Installation {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::Release);
    }
}

#[tauri::command]
pub async fn install_app_update(
    app: tauri::AppHandle,
    source: Option<String>,
    version: String,
    progress: Channel<u8>,
) -> Result<()> {
    let guard = Installation::acquire()?;
    if let Some(reason) = install_blocker() {
        return Err(reason);
    }
    let client = client()?;
    // Resolve again so the package can never silently change to a different version.
    let (release, update) = resolve(&app, &client, source.as_deref())
        .await?
        .ok_or("changed")?;
    if release.version != version {
        return Err("changed");
    }
    let update = update.ok_or("unsigned")?;
    let bytes = fetch(
        &client,
        update.download_url.clone(),
        PACKAGE_LIMIT,
        Some(&progress),
    )
    .await?;
    progress.send(100).map_err(|_| "cancelled")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        // Tauri verifies the package and its signed version before any filesystem changes.
        update.install(bytes).map_err(|e| {
            use tauri_plugin_updater::Error::*;
            match e {
                Minisign(_)
                | Base64(_)
                | SignatureUtf8(_)
                | SignedVersionMismatch { .. }
                | MissingSignedVersion => "signature",
                _ => "install",
            }
        })?;
        // NSIS exits and handles relaunch itself. Other platforms return here.
        app.restart();
    })
    .await
    .map_err(|_| "install")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn signed_version_and_package_must_match_the_selected_release() {
        // Disposable Tauri CLI key, signing only the literal "test-update" at 1.2.3.
        const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEMxMjdDRDJBMURDRDFENkUKUldSdUhjMGRLczBud1pyZTl2dXBpV01lcTdNcWtOeUc3b1RSV2tUcWUzTW53ZFZMS3RHSE05N20K";
        const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSdUhjMGRLczBud1JWbklsRHg3R2lEVE91NzI5bnRRK0dyeWpKQko2eFhFSUtxb2hwRnZlSnJDZklCNG8vNFd3RzA2cmk2aVU0N2pOVVY2eUxST215c1YwUjZTR3lwWlF3PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4MDk3OTE5CWZpbGU6Zml4dHVyZQl2ZXJzaW9uOjEuMi4zCkxqT0h5cFhoaDVPaEpvWS9BWWh5Q0plU1hkMWJUSEppSDY0QUJaSkhqU1FjcXZaeGlOQ0R1MWFNWEVRWkZsdC9RY1RSdTU4OE40WmRiMVlETjV3S0RnPT0K";
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().plugins.0.insert(
            "updater".into(),
            json!({"pubkey":KEY,"requireSignedVersion":true}),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let endpoint = https("https://example.org/latest.json").unwrap();
        let select = |v: &str, url: &str, github_only| {
            let manifest = json!({"version":v, "notes":"notes", "platforms":{
                (tauri_plugin_updater::target().unwrap()): {"signature":SIGNATURE,"url":url}
            }});
            select_package(app.handle(), endpoint.clone(), manifest, github_only)
        };
        let url = "https://example.org/package";
        let official = format!("{RELEASES}download/v1.2.3/package");
        assert!(select("1.2.3", url, true).is_err());
        assert!(select("1.2.4", &official, true).is_err());
        let valid = select("1.2.3", &official, true)
            .unwrap()
            .unwrap()
            .1
            .unwrap();
        valid.verify(b"test-update").unwrap();
        let valid = select("1.2.3", url, false).unwrap().unwrap().1.unwrap();
        valid.verify(b"test-update").unwrap();
        assert!(valid.verify(b"incorrect bytes").is_err());
        let wrong_version = select("1.2.4", url, false).unwrap().unwrap().1.unwrap();
        assert!(wrong_version.verify(b"test-update").is_err());
        assert!(select("1.2.3", "https://different.example/package", false).is_err());
        assert!(select("0.0.1", url, false).unwrap().is_none());
    }
    #[test]
    #[ignore = "Requires network access to public GitHub Releases"]
    fn public_release_and_checksum_are_readable_without_credentials() {
        tauri::async_runtime::block_on(async {
            let client = client().unwrap();
            let data = json(&client, https(LATEST_API).unwrap()).await.unwrap();
            let release = legacy_release(&data, &Version::new(0, 0, 0))
                .unwrap()
                .unwrap();
            let url = https(&format!(
                "{RELEASES}download/v{}/SHA256SUMS-aarch64-apple-darwin.txt",
                release.version
            ))
            .unwrap();
            let bytes = fetch(&client, url, MANIFEST_LIMIT, None).await.unwrap();
            assert!(String::from_utf8(bytes).unwrap().contains(".dmg"));
        });
    }

    #[test]
    fn old_releases_are_read_only_and_compare_numeric_versions() {
        let current = Version::new(0, 0, 9);
        let mut data = json!({"tag_name":"v0.0.10","prerelease":false,"draft":false,"body":"修复"});
        let release = legacy_release(&data, &current).unwrap().unwrap();
        assert_eq!(release.unavailable, Some("unsigned"));
        assert_eq!(release.notes, "修复");
        for tag in ["v0.0.8", "v0.0.9"] {
            data["tag_name"] = json!(tag);
            assert!(legacy_release(&data, &current).unwrap().is_none());
        }
        for tag in ["v0.0.11-beta", "v0.0.11+dev", "v0.01.11", "latest"] {
            data["tag_name"] = json!(tag);
            assert!(legacy_release(&data, &current).is_err());
        }
    }
    #[test]
    fn rejects_unsafe_sources_and_concurrent_installs() {
        assert!(https("https://example.com/latest.json").is_ok());
        for url in [
            "file:///tmp/x",
            "http://host/x",
            "https://a:b@host/x",
            "https://host/?secret",
            "https://host/#fragment",
        ] {
            assert!(https(url).is_err());
        }
        let first = Installation::acquire().unwrap();
        assert!(Installation::acquire().is_err());
        drop(first);
        assert!(Installation::acquire().is_ok());
    }
}

#[cfg(all(test, target_os = "macos"))]
mod macos_test;

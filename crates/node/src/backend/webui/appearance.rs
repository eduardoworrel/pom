//! The Pieces wallpaper, kept on the node so every browser that opens this
//! machine's panel sees the same desktop (Settings > Appearance).
//!
//! It lives under `<project root>/appearance/`: `appearance.json` holds the
//! choice (the POM animation, an Unsplash photo or one of the images added
//! here) and the operator's own Unsplash Access Key, which the browser needs
//! to search Unsplash; `images/` holds the added images, named by their
//! content hash. Only raster images are taken (PNG, JPEG, WebP, GIF, AVIF),
//! recognised by their first bytes, never SVG, and they are served back with
//! `nosniff`. The routes are `LocalOnly`: the machine's operator, any profile.

use super::*;
use std::path::{Path as FsPath, PathBuf};

/// The largest image accepted, in bytes.
pub(crate) const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;
/// How many images a node keeps.
const MAX_IMAGES: usize = 48;
/// An Unsplash photo is drawn from Unsplash's own image host only.
const UNSPLASH_IMAGE_HOST: &str = "https://images.unsplash.com/";

static WRITE: OnceLock<Mutex<()>> = OnceLock::new();

fn write_lock() -> &'static Mutex<()> {
    WRITE.get_or_init(|| Mutex::new(()))
}

fn appearance_dir() -> PathBuf {
    crate::config::project_root().join("appearance")
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub(crate) struct AppearanceState {
    /// The wallpaper choice, as the interface writes it (`kind` is
    /// `default`, `unsplash`, `unsplash_random` or `own`).
    #[serde(default)]
    pub wallpaper: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unsplash_key: Option<String>,
    #[serde(default)]
    pub images: Vec<ImageEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub(crate) struct ImageEntry {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub content_type: String,
    pub added_at: u64,
}

/// The image type its first bytes say, or `None` for anything else.
pub(crate) fn sniff_image(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        Some(("image/png", "png"))
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some(("image/jpeg", "jpg"))
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some(("image/webp", "webp"))
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some(("image/gif", "gif"))
    } else if bytes.len() >= 12
        && &bytes[4..8] == b"ftyp"
        && (&bytes[8..12] == b"avif" || &bytes[8..12] == b"avis")
    {
        Some(("image/avif", "avif"))
    } else {
        None
    }
}

/// Whether a wallpaper choice is one the interface can draw safely.
pub(crate) fn valid_wallpaper(
    choice: &serde_json::Value,
    images: &[ImageEntry],
) -> Result<(), String> {
    match choice.get("kind").and_then(|kind| kind.as_str()) {
        Some("default") => Ok(()),
        Some("unsplash") => {
            let url = choice
                .get("url")
                .and_then(|url| url.as_str())
                .unwrap_or_default();
            if url.starts_with(UNSPLASH_IMAGE_HOST) {
                Ok(())
            } else {
                Err("an Unsplash wallpaper must come from images.unsplash.com".into())
            }
        }
        Some("unsplash_random") => {
            let query = choice
                .get("query")
                .and_then(|q| q.as_str())
                .unwrap_or_default();
            let every = choice.get("every_minutes").and_then(|m| m.as_u64());
            if query.is_empty() || query.len() > 64 {
                return Err("a random Unsplash wallpaper needs a category".into());
            }
            match every {
                Some(minutes) if minutes <= 24 * 60 => Ok(()),
                _ => Err("every_minutes must be between 0 and 1440".into()),
            }
        }
        Some("own") => {
            let id = choice
                .get("id")
                .and_then(|id| id.as_str())
                .unwrap_or_default();
            if images.iter().any(|image| image.id == id) {
                Ok(())
            } else {
                Err(format!("no image {id} on this node"))
            }
        }
        _ => Err("unknown wallpaper kind".into()),
    }
}

/// A name safe to show: the file's name without folders, trimmed, at most 120 characters.
fn clean_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or_default().trim();
    let clean: String = base.chars().filter(|c| !c.is_control()).take(120).collect();
    if clean.is_empty() {
        "image".into()
    } else {
        clean
    }
}

fn valid_id(id: &str) -> bool {
    id.len() == 24 && id.chars().all(|c| c.is_ascii_hexdigit())
}

pub(crate) fn load_state(dir: &FsPath) -> AppearanceState {
    std::fs::read(dir.join("appearance.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn save_state(dir: &FsPath, state: &AppearanceState) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join("appearance.json.tmp");
    std::fs::write(
        &tmp,
        serde_json::to_vec_pretty(state).expect("appearance state serializes"),
    )?;
    std::fs::rename(tmp, dir.join("appearance.json"))
}

fn image_path(dir: &FsPath, entry: &ImageEntry) -> PathBuf {
    let ext = entry
        .content_type
        .rsplit('/')
        .next()
        .unwrap_or("img")
        .replace("jpeg", "jpg");
    dir.join("images").join(format!("{}.{ext}", entry.id))
}

/// Stores one image; the same bytes added twice are one image.
pub(crate) fn add_image(
    dir: &FsPath,
    name: &str,
    bytes: &[u8],
    now: u64,
) -> Result<ImageEntry, (StatusCode, String)> {
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err((
            StatusCode::PAYLOAD_TOO_LARGE,
            format!(
                "an image must be under {} MB",
                MAX_IMAGE_BYTES / 1024 / 1024
            ),
        ));
    }
    let Some((content_type, _)) = sniff_image(bytes) else {
        return Err((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "only PNG, JPEG, WebP, GIF or AVIF images".into(),
        ));
    };
    let mut state = load_state(dir);
    let id = hex::encode(&Sha256::digest(bytes)[..12]);
    if let Some(existing) = state.images.iter().find(|image| image.id == id) {
        return Ok(existing.clone());
    }
    if state.images.len() >= MAX_IMAGES {
        return Err((
            StatusCode::CONFLICT,
            format!("this node keeps at most {MAX_IMAGES} images; remove one first"),
        ));
    }
    let entry = ImageEntry {
        id,
        name: clean_name(name),
        size: bytes.len() as u64,
        content_type: content_type.into(),
        added_at: now,
    };
    let io = |error: std::io::Error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string());
    std::fs::create_dir_all(dir.join("images")).map_err(io)?;
    std::fs::write(image_path(dir, &entry), bytes).map_err(io)?;
    state.images.push(entry.clone());
    save_state(dir, &state).map_err(io)?;
    Ok(entry)
}

/// Removes an image; a wallpaper that was this image goes back to the default.
pub(crate) fn remove_image(dir: &FsPath, id: &str) -> std::io::Result<bool> {
    let mut state = load_state(dir);
    let Some(index) = state.images.iter().position(|image| image.id == id) else {
        return Ok(false);
    };
    let entry = state.images.remove(index);
    let _ = std::fs::remove_file(image_path(dir, &entry));
    let was_wallpaper = state.wallpaper.as_ref().is_some_and(|choice| {
        choice.get("kind").and_then(|k| k.as_str()) == Some("own")
            && choice.get("id").and_then(|i| i.as_str()) == Some(id)
    });
    if was_wallpaper {
        state.wallpaper = Some(json!({ "kind": "default" }));
    }
    save_state(dir, &state)?;
    Ok(true)
}

fn view(state: &AppearanceState) -> serde_json::Value {
    json!({
        "wallpaper": state.wallpaper.clone().unwrap_or_else(|| json!({ "kind": "default" })),
        "unsplash_key": state.unsplash_key,
        "images": state.images,
    })
}

fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Debug, Deserialize)]
pub struct AppearanceUpdate {
    #[serde(default)]
    pub wallpaper: Option<serde_json::Value>,
    /// `Some("")` forgets the key; absent leaves it.
    #[serde(default)]
    pub unsplash_key: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ImageQuery {
    #[serde(default)]
    pub name: Option<String>,
}

pub(super) async fn get_appearance(_auth: ConnectionAuth) -> Response {
    let dir = appearance_dir();
    let state = tokio::task::spawn_blocking(move || load_state(&dir))
        .await
        .unwrap_or_default();
    Json(view(&state)).into_response()
}

pub(super) async fn save_appearance(
    _auth: ConnectionAuth,
    Json(update): Json<AppearanceUpdate>,
) -> Response {
    let _guard = write_lock().lock().await;
    let dir = appearance_dir();
    let result =
        tokio::task::spawn_blocking(move || -> Result<AppearanceState, (StatusCode, String)> {
            let mut state = load_state(&dir);
            if let Some(choice) = update.wallpaper {
                valid_wallpaper(&choice, &state.images)
                    .map_err(|error| (StatusCode::BAD_REQUEST, error))?;
                state.wallpaper = Some(choice);
            }
            if let Some(key) = update.unsplash_key {
                let key = key.trim().to_string();
                state.unsplash_key = (!key.is_empty()).then_some(key);
            }
            save_state(&dir, &state)
                .map_err(|error| (StatusCode::INTERNAL_SERVER_ERROR, error.to_string()))?;
            Ok(state)
        })
        .await;
    match result {
        Ok(Ok(state)) => Json(view(&state)).into_response(),
        Ok(Err((status, error))) => (status, Json(json!({ "error": error }))).into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": error.to_string() })),
        )
            .into_response(),
    }
}

pub(super) async fn upload_image(
    _auth: ConnectionAuth,
    Query(query): Query<ImageQuery>,
    body: bytes::Bytes,
) -> Response {
    let _guard = write_lock().lock().await;
    let dir = appearance_dir();
    let name = query.name.unwrap_or_default();
    match tokio::task::spawn_blocking(move || add_image(&dir, &name, &body, unix_now())).await {
        Ok(Ok(entry)) => Json(entry).into_response(),
        Ok(Err((status, error))) => (status, Json(json!({ "error": error }))).into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": error.to_string() })),
        )
            .into_response(),
    }
}

pub(super) async fn get_image(_auth: ConnectionAuth, Path(id): Path<String>) -> Response {
    if !valid_id(&id) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let dir = appearance_dir();
    let found = tokio::task::spawn_blocking(move || {
        let state = load_state(&dir);
        let entry = state.images.into_iter().find(|image| image.id == id)?;
        std::fs::read(image_path(&dir, &entry))
            .ok()
            .map(|bytes| (entry.content_type, bytes))
    })
    .await
    .ok()
    .flatten();
    match found {
        Some((content_type, bytes)) => (
            [
                (header::CONTENT_TYPE, content_type),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
                // Named by content: the same id is always the same bytes.
                (
                    header::CACHE_CONTROL,
                    "private, max-age=31536000, immutable".to_string(),
                ),
            ],
            bytes,
        )
            .into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

pub(super) async fn delete_image(_auth: ConnectionAuth, Path(id): Path<String>) -> Response {
    if !valid_id(&id) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let _guard = write_lock().lock().await;
    let dir = appearance_dir();
    match tokio::task::spawn_blocking(move || remove_image(&dir, &id)).await {
        Ok(Ok(true)) => StatusCode::NO_CONTENT.into_response(),
        Ok(Ok(false)) => StatusCode::NOT_FOUND.into_response(),
        Ok(Err(error)) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": error.to_string() })),
        )
            .into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": error.to_string() })),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];

    #[test]
    fn takes_raster_images_by_their_bytes_and_refuses_svg() {
        assert_eq!(sniff_image(PNG), Some(("image/png", "png")));
        assert_eq!(
            sniff_image(&[0xff, 0xd8, 0xff, 0xe0]),
            Some(("image/jpeg", "jpg"))
        );
        assert_eq!(
            sniff_image(b"RIFF\0\0\0\0WEBPVP8 "),
            Some(("image/webp", "webp"))
        );
        assert_eq!(
            sniff_image(b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>"),
            None
        );
    }

    #[test]
    fn keeps_images_by_content_and_drops_the_wallpaper_with_its_image() {
        let dir = tempfile::tempdir().unwrap();
        let first = add_image(dir.path(), "../../etc/sky.png", PNG, 1).unwrap();
        assert_eq!(first.name, "sky.png");
        assert!(valid_id(&first.id));
        // The same bytes again are the same image.
        assert_eq!(
            add_image(dir.path(), "copy.png", PNG, 2).unwrap().id,
            first.id
        );
        assert_eq!(load_state(dir.path()).images.len(), 1);

        let mut state = load_state(dir.path());
        let choice = json!({ "kind": "own", "id": first.id });
        assert!(valid_wallpaper(&choice, &state.images).is_ok());
        state.wallpaper = Some(choice);
        save_state(dir.path(), &state).unwrap();
        assert!(remove_image(dir.path(), &first.id).unwrap());
        let after = load_state(dir.path());
        assert!(after.images.is_empty());
        assert_eq!(after.wallpaper, Some(json!({ "kind": "default" })));
    }

    #[test]
    fn refuses_a_wallpaper_from_outside_unsplash_or_an_image_it_does_not_have() {
        assert!(valid_wallpaper(
            &json!({ "kind": "unsplash", "url": "https://images.unsplash.com/photo-1" }),
            &[]
        )
        .is_ok());
        assert!(valid_wallpaper(
            &json!({ "kind": "unsplash", "url": "https://evil.example/x.png" }),
            &[]
        )
        .is_err());
        assert!(valid_wallpaper(&json!({ "kind": "own", "id": "abc" }), &[]).is_err());
        assert!(valid_wallpaper(&json!({ "kind": "script" }), &[]).is_err());
        assert!(valid_wallpaper(
            &json!({ "kind": "unsplash_random", "query": "space", "every_minutes": 15 }),
            &[]
        )
        .is_ok());
        assert!(valid_wallpaper(
            &json!({ "kind": "unsplash_random", "query": "", "every_minutes": 0 }),
            &[]
        )
        .is_err());
        assert!(valid_wallpaper(
            &json!({ "kind": "unsplash_random", "query": "space", "every_minutes": 5000 }),
            &[]
        )
        .is_err());
        assert!(add_image(tempfile::tempdir().unwrap().path(), "x.svg", b"<svg/>", 0).is_err());
    }
}

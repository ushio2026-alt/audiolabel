//! Managed animated icons. Inputs are bounded and addressed by content, never user paths.
use crate::{config::atomic_write, AppError, Result};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    path::{Path, PathBuf},
};
const LIMIT: usize = 15 * 1024 * 1024;
fn invalid(message: &str) -> AppError {
    AppError::new("InvalidStatusIcon", message)
}
fn dimensions(width: u64, height: u64) -> Result<()> {
    if width == 0 || height == 0 || width > 8192 || height > 8192 || width * height > 16_000_000 {
        return Err(invalid("图片尺寸超过限制：最长边 8192px，总像素不超过 1600 万。"));
    }
    Ok(())
}
fn kind(bytes: &[u8]) -> Result<&'static str> {
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        validate_gif(bytes)?;
        Ok("gif")
    } else if bytes.starts_with(&[0x1a, 0x45, 0xdf, 0xa3])
        && bytes.windows(4).take(4096).any(|w| w == b"webm")
    {
        validate_webm(bytes)?;
        Ok("webm")
    } else {
        Err(invalid("请选择有效的 GIF 或 WebM 动态图"))
    }
}
// Scan the container without decoding frames: O(input bytes), constant memory,
// bounded by the 15 MiB import/read limit. The WebView still owns codec decoding.
fn validate_gif(bytes: &[u8]) -> Result<()> {
    fn take<'a>(bytes: &'a [u8], at: &mut usize, length: usize) -> Result<&'a [u8]> {
        let end = at
            .checked_add(length)
            .filter(|end| *end <= bytes.len())
            .ok_or_else(|| invalid("GIF 文件不完整"))?;
        let value = &bytes[*at..end];
        *at = end;
        Ok(value)
    }
    fn byte(bytes: &[u8], at: &mut usize) -> Result<u8> {
        Ok(take(bytes, at, 1)?[0])
    }
    fn sub_blocks(bytes: &[u8], at: &mut usize) -> Result<usize> {
        let mut size = 0;
        loop {
            let length = byte(bytes, at)? as usize;
            if length == 0 {
                return Ok(size);
            }
            take(bytes, at, length)?;
            size += length;
        }
    }
    let word = |b: &[u8]| u16::from_le_bytes([b[0], b[1]]) as usize;
    let mut at = 6;
    let screen = take(bytes, &mut at, 7)?;
    let (width, height) = (word(screen), word(&screen[2..]));
    dimensions(width as u64, height as u64)?;
    let global_palette = screen[4] & 0x80 != 0;
    if global_palette {
        take(bytes, &mut at, 3 * (1 << ((screen[4] & 7) + 1)))?;
    }
    let mut image = false;
    loop {
        match byte(bytes, &mut at)? {
            0x2c => {
                let descriptor = take(bytes, &mut at, 9)?;
                let (left, top) = (word(descriptor), word(&descriptor[2..]));
                let (w, h) = (word(&descriptor[4..]), word(&descriptor[6..]));
                if w == 0 || h == 0 || left + w > width || top + h > height {
                    return Err(invalid("GIF 图像区域超出画布范围"));
                }
                let local_palette = descriptor[8] & 0x80 != 0;
                if local_palette {
                    take(bytes, &mut at, 3 * (1 << ((descriptor[8] & 7) + 1)))?;
                } else if !global_palette {
                    return Err(invalid("GIF 图像缺少调色板"));
                }
                if !(2..=8).contains(&byte(bytes, &mut at)?) || sub_blocks(bytes, &mut at)? == 0 {
                    return Err(invalid("GIF 图像数据无效"));
                }
                image = true;
            }
            0x21 => {
                let extension = byte(bytes, &mut at)?;
                // Known fixed headers must have the format's exact size. Unknown
                // extensions remain forward-compatible through data sub-blocks.
                let header_size = match extension {
                    0xf9 => Some(4),
                    0x01 => Some(12),
                    0xff => Some(11),
                    _ => None,
                };
                if let Some(size) = header_size {
                    if byte(bytes, &mut at)? != size {
                        return Err(invalid("GIF 扩展数据无效"));
                    }
                    take(bytes, &mut at, size as usize)?;
                }
                if extension == 0xf9 {
                    if byte(bytes, &mut at)? != 0 {
                        return Err(invalid("GIF 扩展数据未终止"));
                    }
                } else {
                    sub_blocks(bytes, &mut at)?;
                }
            }
            0x3b if image && at == bytes.len() => return Ok(()),
            _ => return Err(invalid("GIF 图像数据或结束标记无效")),
        }
    }
}
// Read only bounded EBML metadata; audio/video decoding remains in the WebView.
fn validate_webm(bytes: &[u8]) -> Result<()> {
    fn vint(bytes: &[u8], at: &mut usize, id: bool) -> Result<u64> {
        let first = *bytes.get(*at).ok_or_else(|| invalid("WebM 元数据不完整"))?;
        let n = first.leading_zeros() as usize + 1;
        if n > 8 || *at + n > bytes.len() {
            return Err(invalid("WebM 元数据无效"));
        }
        let mut value = if id {
            first as u64
        } else {
            (u16::from(first) & (0xffu16 >> n)) as u64
        };
        for b in &bytes[*at + 1..*at + n] {
            value = (value << 8) | *b as u64;
        }
        *at += n;
        if !id && value == (1u64 << (7 * n)) - 1 {
            return Ok(u64::MAX);
        }
        Ok(value)
    }
    struct Metadata {
        width: u64,
        height: u64,
        duration: f64,
        scale: u64,
        count: usize,
    }
    fn scan(bytes: &[u8], depth: usize, meta: &mut Metadata) -> Result<()> {
        if depth > 6 {
            return Err(invalid("WebM 元数据层级过多"));
        }
        let mut at = 0;
        while at < bytes.len() {
            meta.count += 1;
            if meta.count > 4096 {
                return Err(invalid("WebM 元数据过多"));
            }
            let id = vint(bytes, &mut at, true)?;
            let size = vint(bytes, &mut at, false)?;
            let end = if size == u64::MAX {
                bytes.len()
            } else {
                at.checked_add(usize::try_from(size).map_err(|_| invalid("WebM 元数据无效"))?)
                    .filter(|end| *end <= bytes.len())
                    .ok_or_else(|| invalid("WebM 文件不完整"))?
            };
            let data = &bytes[at..end];
            let number = || {
                data.iter()
                    .try_fold(0u64, |v, b| v.checked_mul(256)?.checked_add(*b as u64))
                    .ok_or_else(|| invalid("WebM 数值无效"))
            };
            match id {
                0x18538067 | 0x1549a966 | 0x1654ae6b | 0xae | 0xe0 => scan(data, depth + 1, meta)?,
                0xb0 => meta.width = meta.width.max(number()?),
                0xba => meta.height = meta.height.max(number()?),
                0x2ad7b1 => meta.scale = number()?,
                0x4489 => {
                    meta.duration = match data.len() {
                        4 => f32::from_be_bytes(data.try_into().unwrap()) as f64,
                        8 => f64::from_be_bytes(data.try_into().unwrap()),
                        _ => return Err(invalid("WebM 时长无效")),
                    }
                }
                _ => {}
            }
            at = end;
        }
        Ok(())
    }
    let mut meta = Metadata {
        width: 0,
        height: 0,
        duration: f64::NAN,
        scale: 1_000_000,
        count: 0,
    };
    scan(bytes, 0, &mut meta)?;
    let seconds = meta.duration * meta.scale as f64 / 1_000_000_000.;
    dimensions(meta.width, meta.height)?;
    if !seconds.is_finite()
        || seconds <= 0.0
        || seconds > 30.0
    {
        return Err(invalid("WebM 时长不能超过 30 秒。"));
    }
    Ok(())
}
fn asset_path(root: &Path, asset: &str) -> Result<PathBuf> {
    let (hash, ext) = asset
        .split_once('.')
        .ok_or_else(|| invalid("图标引用无效"))?;
    if hash.len() != 64
        || !hash
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        || !["gif", "webm"].contains(&ext)
    {
        return Err(invalid("图标引用无效"));
    }
    let directory = root.join("status-icons");
    if std::fs::symlink_metadata(&directory).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return Err(invalid("图标目录不能是符号链接"));
    }
    Ok(directory.join(asset))
}
pub fn import(root: &Path, bytes: &[u8]) -> Result<String> {
    if bytes.is_empty() || bytes.len() > LIMIT {
        return Err(invalid("动态图不能为空且不能超过 15MB"));
    }
    let ext = kind(bytes)?;
    let asset = format!("{:x}.{ext}", Sha256::digest(bytes));
    let path = asset_path(root, &asset)?;
    // Atomic replacement also repairs a damaged copy of the same asset.
    atomic_write(&path, bytes)?;
    Ok(asset)
}
pub fn read(root: &Path, asset: &str) -> Result<Vec<u8>> {
    let path = asset_path(root, asset)?;
    if std::fs::symlink_metadata(&path)?.file_type().is_symlink() {
        return Err(invalid("图标引用不能是符号链接"));
    }
    let mut bytes = Vec::new();
    std::fs::File::open(path)?
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes)?;
    if bytes.len() > LIMIT
        || kind(&bytes)? != asset.rsplit('.').next().unwrap_or("")
        || format!("{:x}", Sha256::digest(&bytes)) != asset[..64]
    {
        return Err(invalid("图标文件损坏，请重新选择"));
    }
    Ok(bytes)
}
#[cfg(test)]
mod tests {
    use super::*;
    const GIF: &[u8] =
        b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";
    #[test]
    fn incomplete_gifs_fail_before_writing_and_when_reading() {
        let root = tempfile::tempdir().unwrap();
        for length in 0..GIF.len() {
            assert!(
                import(root.path(), &GIF[..length]).is_err(),
                "prefix {length}"
            );
        }
        let header_only = b"GIF89a\x01\0\x01\0\0\0\0";
        assert!(import(root.path(), header_only).is_err());
        assert!(!root.path().join("status-icons").exists());

        // Even a matching content hash must not bless a previously stored bad file.
        let asset = format!("{:x}.gif", Sha256::digest(header_only));
        let path = asset_path(root.path(), &asset).unwrap();
        std::fs::create_dir(path.parent().unwrap()).unwrap();
        std::fs::write(path, header_only).unwrap();
        assert!(read(root.path(), &asset).is_err());
    }
    #[test]
    fn rejects_invalid_gif_regions_palettes_and_data_without_replacing_old_icon() {
        let root = tempfile::tempdir().unwrap();
        let old = import(root.path(), GIF).unwrap();
        let mut bad = Vec::new();
        for (offset, value) in [
            (20, 1),
            (22, 1),
            (24, 0),
            (26, 0),
            (24, 2),
            (29, 1),
            (30, 0),
        ] {
            let mut bytes = GIF.to_vec();
            bytes[offset] = value;
            bad.push(bytes);
        }
        let mut no_palette = GIF.to_vec();
        no_palette[10] = 0;
        no_palette.drain(13..19);
        bad.push(no_palette);
        let mut trailing = GIF.to_vec();
        trailing.push(0);
        bad.push(trailing);
        // Valid header and palette followed by a trailer still contains no image.
        bad.push([&GIF[..19], b";"].concat());
        for bytes in bad {
            assert!(import(root.path(), &bytes).is_err());
            assert_eq!(read(root.path(), &old).unwrap(), GIF);
        }
        assert_eq!(
            std::fs::read_dir(root.path().join("status-icons"))
                .unwrap()
                .count(),
            1
        );
    }
    #[test]
    fn accepts_large_animation_canvases_within_the_shared_pixel_budget() {
        let root = tempfile::tempdir().unwrap();
        let mut gif = GIF.to_vec();
        gif[6..8].copy_from_slice(&1920u16.to_le_bytes());
        gif[8..10].copy_from_slice(&1080u16.to_le_bytes());
        let id = import(root.path(), &gif).unwrap();
        assert_eq!(read(root.path(), &id).unwrap(), gif);
        gif[6..8].copy_from_slice(&8192u16.to_le_bytes());
        gif[8..10].copy_from_slice(&8192u16.to_le_bytes());
        assert!(import(root.path(), &gif).is_err());
    }
    #[test]
    fn accepts_local_palettes_and_animation_extensions() {
        let root = tempfile::tempdir().unwrap();
        let mut local = GIF.to_vec();
        local[10] = 0;
        local[28] = 0x80;
        let palette = local.drain(13..19).collect::<Vec<_>>();
        local.splice(23..23, palette);
        let id = import(root.path(), &local).unwrap();
        assert_eq!(read(root.path(), &id).unwrap(), local);

        let extensions = b"!\xff\x0bNETSCAPE2.0\x03\x01\0\0\0!\xfe\x04test\0!\xf9\x04\0\x0a\0\0\0";
        let frame = &GIF[19..GIF.len() - 1];
        let animated = [&GIF[..19], extensions, frame, extensions, frame, b";"].concat();
        let id = import(root.path(), &animated).unwrap();
        assert_eq!(read(root.path(), &id).unwrap(), animated);
        for length in 19..19 + extensions.len() {
            let broken = [&animated[..length], frame, b";"].concat();
            // Some cuts land exactly at a valid extension boundary.
            if ![19, 38, 46].contains(&length) {
                assert!(
                    import(root.path(), &broken).is_err(),
                    "extension prefix {length}"
                );
            }
        }
    }
    #[test]
    fn imports_deduplicates_and_preserves_original_bytes() {
        let root = tempfile::tempdir().unwrap();
        let bytes =
            b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";
        let id = import(root.path(), bytes).unwrap();
        assert_eq!(import(root.path(), bytes).unwrap(), id);
        assert_eq!(read(root.path(), &id).unwrap(), bytes);
        for path in [
            "../settings.json",
            "bad.gif",
            &format!("{}.png", "a".repeat(64)),
        ] {
            assert!(read(root.path(), path).is_err());
        }
        std::fs::write(asset_path(root.path(), &id).unwrap(), b"broken").unwrap();
        assert!(read(root.path(), &id).is_err());
        import(root.path(), bytes).unwrap();
        assert_eq!(read(root.path(), &id).unwrap(), bytes);
    }
    #[test]
    fn refuses_large_or_unrecognized_inputs_without_writing() {
        let root = tempfile::tempdir().unwrap();
        assert!(import(root.path(), &vec![0; LIMIT + 1]).is_err());
        assert!(import(root.path(), b"not an image").is_err());
        assert!(!root.path().join("status-icons").exists());
    }
    #[test]
    fn validates_real_webm_metadata_before_persisting() {
        let root = tempfile::tempdir().unwrap();
        let bytes = include_bytes!("../tests/fixtures/status-icon.webm");
        let asset = import(root.path(), bytes).unwrap();
        assert!(asset.ends_with(".webm"));
        assert_eq!(read(root.path(), &asset).unwrap(), bytes);
        let mut long = bytes.to_vec();
        let duration = long
            .windows(3)
            .position(|b| b == [0x44, 0x89, 0x88])
            .unwrap()
            + 3;
        long[duration..duration + 8].copy_from_slice(&31_000f64.to_be_bytes());
        assert!(import(root.path(), &long).is_err());
        assert!(import(root.path(), &bytes[..bytes.len() - 1]).is_err());
        assert_eq!(read(root.path(), &asset).unwrap(), bytes);
    }
    #[test]
    fn failed_new_asset_write_leaves_previous_asset_readable() {
        let root = tempfile::tempdir().unwrap();
        let original = include_bytes!("../tests/fixtures/status-icon.webm");
        let asset = import(root.path(), original).unwrap();
        let bytes =
            b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";
        let blocked = format!("{:x}.gif", Sha256::digest(bytes));
        std::fs::create_dir(asset_path(root.path(), &blocked).unwrap()).unwrap();
        assert!(import(root.path(), bytes).is_err());
        assert_eq!(read(root.path(), &asset).unwrap(), original);
    }
}

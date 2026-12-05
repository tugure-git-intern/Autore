//! rahasia.rs — menulis berkas rahasia tanpa jendela izin longgar.
//!
//! `fs::write` membuat berkas dengan mode bawaan (0644 dikurangi umask) dan baru
//! sesudahnya di-`chmod`. Selama jendela itu token sudah ada di disk dan bisa
//! dibaca proses lain di mesin yang sama. Di sini berkas sementara dibuat
//! `create_new` + 0600 sejak detik pertama, lalu di-`rename` menimpa tujuan:
//! pembaca tidak pernah melihat berkas rahasia dengan izin longgar, dan tulisan
//! yang gagal tidak meninggalkan berkas separuh.

use std::fs;
use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// Tulis `isi` ke `path` dengan izin 0600 sejak berkas dibuat.
pub fn tulis_rahasia(path: &Path, isi: &str) -> Result<(), String> {
    let induk = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| format!("Jalur tanpa folder induk: {}", path.display()))?;
    fs::create_dir_all(induk)
        .map_err(|e| format!("Gagal membuat folder {}: {e}", induk.display()))?;

    let nama = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "rahasia".to_string());
    // Nama sementara unik: PID + nanodetik, supaya dua proses bersamaan tidak
    // saling menimpa berkas sementara.
    let cap = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let sementara = induk.join(format!(".{nama}.tmp-{}-{cap}", std::process::id()));

    let hasil = (|| -> std::io::Result<()> {
        let mut opsi = fs::OpenOptions::new();
        opsi.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opsi.mode(0o600);
        }
        let mut berkas = opsi.open(&sementara)?;
        berkas.write_all(isi.as_bytes())?;
        berkas.sync_all()?;
        drop(berkas);
        fs::rename(&sementara, path)?;
        Ok(())
    })();

    if hasil.is_err() {
        let _ = fs::remove_file(&sementara);
    }
    hasil.map_err(|e| format!("Gagal menyimpan {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn dir() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    #[test]
    fn menulis_isi_dan_mode_0600() {
        let d = dir();
        let path = d.path().join("token");

        tulis_rahasia(&path, "isi-rahasia\n").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "isi-rahasia\n");
        let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(
            mode, 0o600,
            "mode berkas rahasia harus 0600, bukan {mode:o}"
        );
    }

    #[test]
    fn menimpa_berkas_lama_tanpa_menyisakan_sementara() {
        let d = dir();
        let path = d.path().join("jenkins.conf");
        fs::write(&path, "lama\n").unwrap();

        tulis_rahasia(&path, "baru\n").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), "baru\n");
        let sisa: Vec<_> = fs::read_dir(d.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .filter(|n| n.contains(".tmp-"))
            .collect();
        assert!(sisa.is_empty(), "berkas sementara tertinggal: {sisa:?}");
    }

    #[test]
    fn mode_berkas_lama_ikut_diperketat() {
        let d = dir();
        let path = d.path().join("token-lama");
        fs::write(&path, "lama\n").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();

        tulis_rahasia(&path, "baru\n").unwrap();

        let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }
}

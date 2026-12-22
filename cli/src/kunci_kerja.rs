//! Kunci kerja per aplikasi berbasis berkas.
//!
//! Kunci di memori API (`web/apps/api/src/kunci.ts`) hanya menjaga sesama aksi
//! dashboard. `autore` yang dijalankan dari terminal tidak melihatnya, jadi
//! dashboard dan terminal bisa menyentuh folder aplikasi yang sama pada saat
//! bersamaan: dua `git push`, dua `docker compose up`, dua tulis `registry.tsv`.
//!
//! Berkas kunci di workspace dibaca semua proses (CLI, dashboard lewat API, cron),
//! jadi satu mekanisme berlaku untuk semuanya. Isinya: pid, host, waktu mulai,
//! dan nama aksi — cukup untuk membedakan "masih jalan" dari "sisa proses mati".

use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Kunci lebih tua dari ini dianggap sisa proses yang mati (mis. VPS reboot saat
/// deploy). Dua jam jauh lebih lama daripada aksi terpanjang yang wajar.
const UMUR_MAKS: Duration = Duration::from_secs(2 * 60 * 60);

/// Kunci yang dilepas otomatis saat variabelnya keluar dari scope, termasuk saat
/// aksi gagal di tengah atau proses menerima Ctrl+C.
pub struct KunciKerja {
    path: PathBuf,
    isi: String,
}

impl Drop for KunciKerja {
    fn drop(&mut self) {
        // Hanya hapus kalau isinya masih milik kita. Kunci yang sudah diambil alih
        // proses lain tidak boleh ikut terhapus oleh pemilik lama.
        if fs::read_to_string(&self.path)
            .map(|s| s == self.isi)
            .unwrap_or(false)
        {
            let _ = fs::remove_file(&self.path);
        }
    }
}

/// Ambil kunci untuk `nama` di `workspace`. Gagal kalau ada proses lain yang
/// masih memegangnya; kunci basi (proses mati / terlalu tua) diambil alih.
pub fn ambil(workspace: &Path, nama: &str, aksi: &str) -> Result<KunciKerja, String> {
    let dir = workspace.join(".kunci");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Gagal membuat folder kunci {}: {e}", dir.display()))?;
    let path = dir.join(format!("{}.lock", aman_untuk_nama(nama)));
    let isi = format!(
        "{}\t{}\t{}\t{}\n",
        std::process::id(),
        nama_host(),
        detik_sekarang(),
        aksi
    );

    match tulis_baru(&path, &isi) {
        Ok(()) => Ok(KunciKerja { path, isi }),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => {
            let lama = fs::read_to_string(&path).unwrap_or_default();
            if masih_hidup(&lama) {
                return Err(pesan_bentrok(nama, &lama, &path));
            }
            // Sisa proses yang sudah mati: buang, lalu coba sekali lagi. Kalau
            // proses lain menang balapan, percobaan kedua gagal dengan pesan
            // bentrok yang sama — bukan menimpa diam-diam.
            let _ = fs::remove_file(&path);
            match tulis_baru(&path, &isi) {
                Ok(()) => Ok(KunciKerja { path, isi }),
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {
                    let baru = fs::read_to_string(&path).unwrap_or_default();
                    Err(pesan_bentrok(nama, &baru, &path))
                }
                Err(e) => Err(format!("Gagal menulis kunci {}: {e}", path.display())),
            }
        }
        Err(e) => Err(format!("Gagal menulis kunci {}: {e}", path.display())),
    }
}

fn tulis_baru(path: &Path, isi: &str) -> std::io::Result<()> {
    let mut f = OpenOptions::new().write(true).create_new(true).open(path)?;
    f.write_all(isi.as_bytes())?;
    f.flush()
}

/// Satu baris: `pid<TAB>host<TAB>detik_epoch<TAB>aksi`.
fn pecah(isi: &str) -> Option<(u32, String, u64, String)> {
    let baris = isi.lines().next()?;
    let mut bagian = baris.split('\t');
    let pid = bagian.next()?.trim().parse().ok()?;
    let host = bagian.next()?.trim().to_string();
    let waktu = bagian.next()?.trim().parse().ok()?;
    let aksi = bagian.next().unwrap_or("").trim().to_string();
    Some((pid, host, waktu, aksi))
}

fn masih_hidup(isi: &str) -> bool {
    let Some((pid, host, waktu, _)) = pecah(isi) else {
        // Isi tidak terbaca: jangan anggap hidup selamanya, tapi juga jangan
        // diambil alih tanpa bukti. Umur berkas jadi penentu terakhir.
        return false;
    };
    let umur = detik_sekarang().saturating_sub(waktu);
    if umur > UMUR_MAKS.as_secs() {
        return false;
    }
    // Proses di host lain tidak bisa diperiksa dari sini; percayai catatannya
    // selama belum kedaluwarsa.
    if host != nama_host() {
        return true;
    }
    proses_hidup(pid)
}

#[cfg(target_os = "linux")]
fn proses_hidup(pid: u32) -> bool {
    Path::new(&format!("/proc/{pid}")).exists()
}

/// macOS tidak punya /proc. `ps -p <pid> -o pid=` mencetak PID kalau proses
/// masih ada dan keluar bukan nol kalau sudah mati; baris kosong juga berarti mati.
#[cfg(target_os = "macos")]
fn proses_hidup(pid: u32) -> bool {
    use std::process::Command;
    Command::new("ps")
        .args(["-p", &pid.to_string(), "-o", "pid="])
        .output()
        .map(|out| out.status.success() && !String::from_utf8_lossy(&out.stdout).trim().is_empty())
        .unwrap_or(false)
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn proses_hidup(_pid: u32) -> bool {
    // Windows tidak punya /proc; umur berkas yang menentukan.
    true
}

fn pesan_bentrok(nama: &str, isi: &str, path: &Path) -> String {
    let (pid, host, waktu, aksi) =
        pecah(isi).unwrap_or((0, "?".into(), detik_sekarang(), "?".into()));
    let menit = detik_sekarang().saturating_sub(waktu) / 60;
    format!(
        "Aplikasi \"{nama}\" sedang diproses oleh {aksi} (pid {pid} di {host}, mulai {menit} menit lalu). \
         Tunggu sampai selesai. Kalau prosesnya sudah mati, hapus {} lalu ulangi.",
        path.display()
    )
}

fn detik_sekarang() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn nama_host() -> String {
    std::env::var("HOSTNAME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            fs::read_to_string("/etc/hostname")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| "?".to_string())
}

/// Nama aplikasi hanya berisi huruf/angka/`-`/`_`/`.`, tapi berkas kunci tetap
/// disaring supaya nama aneh tidak bisa keluar dari folder `.kunci`.
fn aman_untuk_nama(nama: &str) -> String {
    nama.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

#[cfg(test)]
mod tes {
    use super::*;

    fn workspace() -> tempfile::TempDir {
        // `TempDir` memberi nama unik (tes jalan paralel dalam proses yang sama,
        // jadi nama berbasis detik bisa bertabrakan) sekaligus menghapus sendiri
        // saat tes selesai, sehingga temp sistem tidak menumpuk folder sisa.
        tempfile::Builder::new()
            .prefix("autore-kunci-")
            .tempdir()
            .expect("workspace tes")
    }

    #[test]
    fn kunci_kedua_ditolak_selama_yang_pertama_masih_hidup() {
        let ws = workspace();
        let pertama = ambil(ws.path(), "cek-cek", "connect").unwrap();
        let kedua = ambil(ws.path(), "cek-cek", "deploy");
        let pesan = kedua.err().unwrap();
        assert!(pesan.contains("sedang diproses oleh connect"), "{pesan}");
        assert!(pesan.contains("cek-cek"), "{pesan}");
        drop(pertama);
        // Setelah dilepas, nama yang sama boleh dipakai lagi.
        assert!(ambil(ws.path(), "cek-cek", "deploy").is_ok());
    }

    #[test]
    fn kunci_dilepas_saat_drop() {
        let ws = workspace();
        {
            let _k = ambil(ws.path(), "app-a", "connect").unwrap();
            assert!(ws.path().join(".kunci").join("app-a.lock").exists());
        }
        assert!(!ws.path().join(".kunci").join("app-a.lock").exists());
    }

    #[test]
    fn kunci_basi_diambil_alih() {
        let ws = workspace();
        let dir = ws.path().join(".kunci");
        fs::create_dir_all(&dir).unwrap();
        // pid yang mustahil hidup + waktu jauh di masa lalu.
        let basi = format!("999999\t{}\t{}\tconnect\n", nama_host(), 1_000_000);
        fs::write(dir.join("app-b.lock"), basi).unwrap();

        let k = ambil(ws.path(), "app-b", "deploy").expect("kunci basi harus bisa diambil alih");
        drop(k);
    }

    #[test]
    fn aplikasi_berbeda_tidak_saling_menahan() {
        let ws = workspace();
        let _a = ambil(ws.path(), "app-a", "connect").unwrap();
        assert!(ambil(ws.path(), "app-b", "connect").is_ok());
    }

    #[test]
    fn nama_aneh_tidak_keluar_dari_folder_kunci() {
        assert_eq!(aman_untuk_nama("../rahasia"), ".._rahasia");
        assert_eq!(aman_untuk_nama("app-a"), "app-a");
    }
}

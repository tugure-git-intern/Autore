//! Manajemen direktori kerja, alokasi port deploy, dan pencatatan registry aplikasi.
//!
//! Seluruh state runtime file-backed disimpan di workspace (`~/autore-workspace`).

use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Direktori kerja utama Autore: hormati `AUTORE_WORKSPACE`, atau jatuh ke `~/autore-workspace`.
/// Pilih direktori home dari variabel lingkungan yang tersedia.
/// Unix memakai `HOME`; Windows sering hanya punya `USERPROFILE`.
fn pilih_home(home: Option<&str>, userprofile: Option<&str>) -> Option<PathBuf> {
    let isi = |v: Option<&str>| {
        v.map(str::trim)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
    };
    isi(home).or_else(|| isi(userprofile))
}

/// Direktori home user lintas OS: `HOME` (Unix), lalu `USERPROFILE` (Windows).
/// Di Windows `HOME` biasanya kosong; tanpa fallback ini state jatuh ke folder kerja.
pub(crate) fn home_dir() -> PathBuf {
    pilih_home(
        std::env::var("HOME").ok().as_deref(),
        std::env::var("USERPROFILE").ok().as_deref(),
    )
    .unwrap_or_else(|| PathBuf::from("."))
}

pub(crate) fn workspace_dir() -> PathBuf {
    if let Ok(p) = std::env::var("AUTORE_WORKSPACE") {
        if !p.trim().is_empty() {
            return PathBuf::from(p);
        }
    }
    home_dir().join("autore-workspace")
}

/// Satu project yang tercatat di `registry.tsv`.
pub(crate) struct Proyek {
    pub(crate) nama: String,
    #[allow(dead_code)]
    pub(crate) deploy_port: u16,
}

/// Baca catatan project di workspace (dibuat saat pertama kali deploy).
/// Baris rusak dilewati, bukan bikin seluruh daftar hilang.
pub(crate) fn baca_registry(workspace: &Path) -> Vec<Proyek> {
    entri_registry(workspace)
        .into_iter()
        .map(|(nama, _app, deploy_port)| Proyek { nama, deploy_port })
        .collect()
}

/// Perintah docker untuk container app. Tes orkestrasi mengganti binary-nya lewat
/// `DOCKER_PALSU`, bukan PATH proses: PATH dipakai bareng semua thread tes, dan
/// menimpa PATH membuat tes lain (git clone, doctor) ikut memakai stub.
fn perintah_docker() -> Command {
    #[cfg(test)]
    if let Some(bin) = docker_palsu() {
        return Command::new(bin);
    }
    Command::new("docker")
}

#[cfg(test)]
static DOCKER_PALSU: std::sync::Mutex<Option<std::path::PathBuf>> = std::sync::Mutex::new(None);

#[cfg(test)]
fn docker_palsu() -> Option<std::path::PathBuf> {
    DOCKER_PALSU
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

#[cfg(all(test, unix))]
pub(crate) fn set_docker_palsu(bin: Option<std::path::PathBuf>) {
    *DOCKER_PALSU.lock().unwrap_or_else(|e| e.into_inner()) = bin;
}

/// Nama container yang sedang jalan. `None` = docker tidak bisa ditanya, supaya
/// pemanggil bisa bilang "tidak diketahui" alih-alih menuduh aplikasi mati.
pub(crate) fn container_jalan() -> Option<Vec<String>> {
    let out = perintah_docker()
        .args(["ps", "--format", "{{.Names}}"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(|b| b.trim().to_string())
            .filter(|b| !b.is_empty())
            .collect(),
    )
}

/// Hapus container app (`docker rm -f`, argumen array — bukan shell). Nama tidak
/// sah ditolak sebelum docker dipanggil. `false` = gagal atau nama tidak sah.
pub(crate) fn hapus_container(nama: &str) -> bool {
    if !crate::connect::nama_sah(nama) {
        return false;
    }
    perintah_docker()
        .args(["rm", "-f", nama])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Apakah container `nama` ada, termasuk yang berhenti? `docker container
/// inspect` (argv, keluaran tertangkap); nama tidak sah ditolak tanpa memanggil
/// docker. `false` juga berarti docker tidak bisa dijalankan — pemanggil
/// membedakannya lewat `container_jalan()` supaya app yatim tidak dianggap gagal.
pub(crate) fn container_ada(nama: &str) -> bool {
    if !crate::connect::nama_sah(nama) {
        return false;
    }
    perintah_docker()
        .args(["container", "inspect", nama])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Rentang port deploy di host: kebiasaan lama kelipatan 10 dari 8003, lalu celah lain.
/// Sekarang hanya dipakai tes alokator lama; alokasi produksi ada di `lingkungan`.
#[cfg(test)]
const PORT_AWAL: u16 = 8003;
#[cfg(test)]
const PORT_TENGAH: u16 = 8200;
#[cfg(test)]
const PORT_AKHIR: u16 = 9000;

/// Port deploy untuk `nama`. Port lama dipakai ulang kalau sudah terdaftar; port
/// pilihan pengguna ditolak kalau sudah dikunci aplikasi lain atau sedang hidup —
/// tidak pernah diganti diam-diam. Tidak menulis registry: pakai `catat_port`
/// setelah aplikasi benar-benar dibuat.
#[cfg(test)]
pub(crate) fn pilih_port(
    workspace: &Path,
    nama: &str,
    pilihan: Option<u16>,
) -> Result<(u16, u16), String> {
    // Port DI DALAM container selalu 8000: tiap container punya jaringan sendiri,
    // jadi tidak pernah bentrok. Yang harus unik adalah port di host (deploy).
    const APP_PORT: u16 = 8000;

    if let Some(p) = pilihan {
        if let Some(pemilik) = pemilik_port(workspace, nama, p) {
            return Err(pesan_port_bentrok(
                workspace,
                nama,
                p,
                &format!("sudah dipakai aplikasi '{pemilik}'"),
            ));
        }
        if !port_bebas(p) {
            return Err(pesan_port_bentrok(
                workspace,
                nama,
                p,
                "sedang dipakai proses lain di server ini",
            ));
        }
        return Ok((APP_PORT, p));
    }

    if let Some(lama) = baca_registry(workspace)
        .iter()
        .find(|proyek| proyek.nama == nama)
        .map(|proyek| proyek.deploy_port)
    {
        return Ok((APP_PORT, lama));
    }

    match saran_port_bebas(workspace, nama) {
        Some(p) => Ok((APP_PORT, p)),
        None => Err(format!(
            "Tidak ada port bebas di rentang {PORT_AWAL}-{PORT_AKHIR}. Bersihkan registry.tsv atau hentikan container lama."
        )),
    }
}

/// Tulis `registry.tsv` secara atomik: berkas sementara unik di folder yang sama,
/// lalu `rename` menggantikan tujuan.
///
/// `catat_port`/`hapus_port` bisa berjalan dari beberapa proses sekaligus (connect,
/// init, hapus) dan hasilnya dibaca sebagai kebenaran saat port berikutnya dialokasikan.
/// Menulis langsung ke berkas tujuan membuat pembaca bisa melihat registry separuh
/// tertulis — atau kosong — kalau proses mati di tengah tulisan.
fn tulis_registry(workspace: &Path, isi: &str) -> std::io::Result<()> {
    let reg = workspace.join("registry.tsv");
    // Nama unik per penulisan: dua proses yang menulis bersamaan tidak boleh saling
    // menghapus berkas sementara sebelum rename (pelajaran yang sama dengan
    // `lingkungan::tulis_env`). Penulis terakhir tetap menang; kunci lintas proses
    // bukan tujuan di sini.
    let unik = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let sementara = workspace.join(format!(".registry.tsv.{}-{unik}.tmp", std::process::id()));
    std::fs::write(&sementara, isi)?;
    std::fs::rename(&sementara, &reg).inspect_err(|_| {
        let _ = std::fs::remove_file(&sementara);
    })
}

/// Kunci port aplikasi di `registry.tsv` (tambah kalau baru, segarkan kalau sudah
/// ada) supaya aplikasi berikutnya tidak diberi port yang sama.
pub(crate) fn catat_port(workspace: &Path, nama: &str, app_port: u16, deploy_port: u16) {
    let mut baris = entri_registry(workspace);
    match baris.iter_mut().find(|(n, _, _)| n == nama) {
        Some(entri) => {
            entri.1 = app_port;
            entri.2 = deploy_port;
        }
        None => baris.push((nama.to_string(), app_port, deploy_port)),
    }
    let isi: String = baris
        .iter()
        .map(|(n, a, d)| format!("{n}\t{a}\t{d}\n"))
        .collect();
    let reg = workspace.join("registry.tsv");
    // Folder workspace bisa belum ada (install baru, atau AUTORE_WORKSPACE menunjuk
    // path baru). Tanpa ini registry hilang diam-diam dan port bentrok.
    if let Err(e) = std::fs::create_dir_all(workspace) {
        eprintln!("WARNING: gagal menyiapkan {}: {e}", workspace.display());
        return;
    }
    if let Err(e) = tulis_registry(workspace, &isi) {
        eprintln!("WARNING: gagal menulis {}: {e}", reg.display());
        return;
    }
    // Aplikasi baru langsung punya pasangan staging + production. Tanpa ini
    // hanya `autore env init --all` manual yang mengisinya, sehingga app hasil
    // connect/init tidak bisa di-promote. Idempoten: entri lama dipertahankan.
    if let Err(e) = crate::lingkungan::init_semua(workspace) {
        eprintln!("WARNING: environments.json belum terisi: {e}");
    }
}

/// Buang baris `nama` dari `registry.tsv`. Baris lain ditulis kembali apa
/// adanya (verbatim, termasuk baris legacy/rusak), jadi format baris yang
/// tersisa tidak berubah. `false` berarti tidak ada baris yang dibuang ATAU
/// gagal tulis (lihat WARNING stderr) — caller wajib verifikasi ulang lewat
/// `entri_registry` sebelum mengklaim sukses. Berkas ditulis ulang hanya
/// kalau ada baris yang dibuang.
pub(crate) fn hapus_port(workspace: &Path, nama: &str) -> bool {
    let reg = workspace.join("registry.tsv");
    let isi = match std::fs::read_to_string(&reg) {
        Ok(s) => s,
        Err(_) => return false,
    };
    // split_inclusive mempertahankan penutup baris sehingga baris tersisa
    // tersalin verbatim; entri_registry sengaja tidak dipakai karena ia
    // membuang baris legacy dua kolom.
    let baris: Vec<&str> = isi.split_inclusive('\n').collect();
    let sisa: Vec<&str> = baris
        .iter()
        .copied()
        .filter(|b| b.split('\t').next() != Some(nama))
        .collect();
    if sisa.len() == baris.len() {
        return false;
    }
    if let Err(e) = tulis_registry(workspace, &sisa.concat()) {
        eprintln!("WARNING: gagal menulis {}: {e}", reg.display());
        return false;
    }
    true
}

/// Tes yang mengubah `AUTORE_WORKSPACE` wajib berurutan: env proses dibagi semua
/// thread tes, dan saling hapus membuat registry tertulis ke folder lain.
#[cfg(test)]
pub(crate) static KUNCI_ENV_WS: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(test)]
fn alokasi_port(workspace: &Path, nama: &str, pilihan: Option<u16>) -> Result<(u16, u16), String> {
    let (app_port, deploy_port) = pilih_port(workspace, nama, pilihan)?;
    catat_port(workspace, nama, app_port, deploy_port);
    Ok((app_port, deploy_port))
}

/// Nama aplikasi lain yang sudah mengunci `port` di registry.
#[cfg(test)]
fn pemilik_port(workspace: &Path, nama: &str, port: u16) -> Option<String> {
    baca_registry(workspace)
        .into_iter()
        .find(|proyek| proyek.deploy_port == port && proyek.nama != nama)
        .map(|proyek| proyek.nama)
}

/// Port yang belum dikunci aplikasi lain **dan** belum di-listen proses mana pun.
#[cfg(test)]
fn saran_port_bebas(workspace: &Path, nama: &str) -> Option<u16> {
    let terkunci: Vec<u16> = baca_registry(workspace)
        .into_iter()
        .filter(|proyek| proyek.nama != nama)
        .map(|proyek| proyek.deploy_port)
        .collect();
    let kelipatan_sepuluh = (PORT_AWAL..PORT_TENGAH).step_by(10);
    #[allow(clippy::manual_is_multiple_of)]
    let celah = (PORT_AWAL..=PORT_AKHIR).filter(|p| (p - PORT_AWAL) % 10 != 0);
    kelipatan_sepuluh
        .chain(celah)
        .find(|p| !terkunci.contains(p) && port_bebas(*p))
}

#[cfg(test)]
fn pesan_port_bentrok(workspace: &Path, nama: &str, port: u16, sebab: &str) -> String {
    let saran = saran_port_bebas(workspace, nama)
        .map(|p| p.to_string())
        .unwrap_or_else(|| "(tidak ada)".to_string());
    format!("Port {port} {sebab}. Saran port bebas: {saran}.")
}

/// Semua baris `registry.tsv` utuh (nama, port app, port deploy) untuk ditulis ulang.
pub(crate) fn entri_registry(workspace: &Path) -> Vec<(String, u16, u16)> {
    const APP_PORT: u16 = 8000;
    let mut out = Vec::new();
    let Ok(isi) = std::fs::read_to_string(workspace.join("registry.tsv")) else {
        return out;
    };
    for baris in isi.lines() {
        let mut it = baris.split('\t');
        let nama = it.next().unwrap_or("").trim();
        if nama.is_empty() {
            continue;
        }
        let app = it
            .next()
            .and_then(|a| a.trim().parse::<u16>().ok())
            .unwrap_or(APP_PORT);
        let Some(deploy) = it.next().and_then(|d| d.trim().parse::<u16>().ok()) else {
            continue;
        };
        out.push((nama.to_string(), app, deploy));
    }
    out
}

pub(crate) fn port_bebas(port: u16) -> bool {
    TcpListener::bind(("127.0.0.1", port)).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    /// Port yang baru saja dibebaskan kernel: dipakai tes port pilihan pengguna
    /// supaya tidak bergantung pada port mana yang kebetulan hidup di server ini.
    fn port_bebas_baru() -> u16 {
        let tahan = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = tahan.local_addr().unwrap().port();
        drop(tahan);
        port
    }

    #[test]
    fn alokasi_port_memakai_ulang_port_project_lama() {
        let tmp = TempDir::new().unwrap();
        let (a1, d1) = alokasi_port(tmp.path(), "proj-a", None).unwrap();
        let (a2, d2) = alokasi_port(tmp.path(), "proj-a", None).unwrap();
        assert_eq!((a1, d1), (a2, d2));
        assert_eq!(a1, 8000, "port dalam container selalu 8000");
        assert!(d1 >= 8003);
        let (a3, d3) = alokasi_port(tmp.path(), "proj-b", None).unwrap();
        assert_eq!(a3, 8000);
        assert_ne!(d1, d3, "port host harus beda tiap project");
    }

    #[test]
    fn alokasi_port_menyimpan_port_pilihan_pengguna() {
        let tmp = TempDir::new().unwrap();
        // Port yang baru dibebaskan bisa direbut proses lain sebelum dipakai lagi
        // (jendela antara drop() dan bind ulang di pilih_port). Coba beberapa
        // kandidat supaya tes tidak gagal acak di mesin yang sibuk.
        let mut hasil = None;
        let mut port = 0;
        for _ in 0..20 {
            let calon = port_bebas_baru();
            if let Ok(pair) = alokasi_port(tmp.path(), "proj-custom", Some(calon)) {
                hasil = Some(pair);
                port = calon;
                break;
            }
        }
        let (a1, d1) = hasil.expect("tidak ada port bebas yang bisa dipakai setelah 20 percobaan");
        assert_eq!(d1, port);
        assert_eq!(a1, 8000);
        let daftar = baca_registry(tmp.path());
        assert_eq!(daftar.len(), 1);
        assert_eq!(daftar[0].nama, "proj-custom");
        assert_eq!(daftar[0].deploy_port, port);
    }

    #[test]
    fn pilih_port_menolak_port_pilihan_yang_sudah_terdaftar() {
        let tmp = TempDir::new().unwrap();
        std::fs::write(tmp.path().join("registry.tsv"), "lain\t8000\t8088\n").unwrap();
        let err = pilih_port(tmp.path(), "baru", Some(8088)).unwrap_err();
        assert!(err.contains("8088"), "pesan harus menyebut portnya: {err}");
        assert!(
            err.contains("Saran port bebas"),
            "pesan harus menawarkan port lain: {err}"
        );
    }

    #[test]
    fn pilih_port_menolak_port_pilihan_yang_sedang_hidup() {
        let tmp = TempDir::new().unwrap();
        let tahan = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = tahan.local_addr().unwrap().port();
        let err = pilih_port(tmp.path(), "baru", Some(port)).unwrap_err();
        assert!(
            err.contains(&port.to_string()),
            "pesan harus menyebut portnya: {err}"
        );
    }

    #[test]
    fn pilih_port_melewati_port_yang_sudah_dikunci_registry() {
        let tmp = TempDir::new().unwrap();
        std::fs::write(tmp.path().join("registry.tsv"), "lain\t8000\t8003\n").unwrap();
        let (app, deploy) = pilih_port(tmp.path(), "baru", None).unwrap();
        assert_eq!(app, 8000);
        assert_ne!(
            deploy, 8003,
            "port yang sudah dikunci aplikasi lain dipakai ulang"
        );
    }

    #[test]
    fn pilih_port_memakai_ulang_port_aplikasi_yang_sama() {
        let tmp = TempDir::new().unwrap();
        catat_port(tmp.path(), "aku", 8000, 8090);
        catat_port(tmp.path(), "lain", 8000, 8003);
        assert_eq!(pilih_port(tmp.path(), "aku", None).unwrap().1, 8090);
    }

    /// Pembaca yang sudah memegang berkas tidak boleh melihat isi berubah di bawah
    /// tangannya: penggantian registry harus utuh (rename), bukan timpa di tempat.
    #[test]
    fn catat_port_mengganti_berkas_utuh_bukan_menimpanya() {
        use std::io::Read as _;

        let tmp = TempDir::new().unwrap();
        catat_port(tmp.path(), "app-a", 8000, 8100);
        let mut pembaca = std::fs::File::open(tmp.path().join("registry.tsv")).unwrap();

        catat_port(tmp.path(), "app-b", 8001, 8101);

        let mut isi_lama = String::new();
        pembaca.read_to_string(&mut isi_lama).unwrap();
        assert_eq!(
            isi_lama, "app-a\t8000\t8100\n",
            "pembaca lama harus tetap melihat isi sebelum penggantian"
        );
        let isi_baru = std::fs::read_to_string(tmp.path().join("registry.tsv")).unwrap();
        assert!(
            isi_baru.contains("app-b"),
            "isi baru kurang app-b: {isi_baru}"
        );
    }

    /// Berkas sementara tidak boleh tertinggal di workspace setelah tulis/hapus.
    #[test]
    fn tulis_registry_tidak_meninggalkan_berkas_sementara() {
        let tmp = TempDir::new().unwrap();
        catat_port(tmp.path(), "app-a", 8000, 8100);
        catat_port(tmp.path(), "app-a", 8000, 8110);
        assert!(hapus_port(tmp.path(), "app-a"));

        let tertinggal: Vec<String> = std::fs::read_dir(tmp.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".tmp"))
            .collect();
        assert!(
            tertinggal.is_empty(),
            "berkas sementara tertinggal: {tertinggal:?}"
        );
    }

    #[test]
    fn catat_port_membuat_folder_workspace_yang_belum_ada() {
        let tmp = tempfile::TempDir::new().unwrap();
        let ws = tmp.path().join("belum-ada");
        catat_port(&ws, "app-baru", 8000, 8083);
        assert!(
            ws.join("registry.tsv").exists(),
            "registry harus tetap tertulis"
        );
        assert_eq!(baca_registry(&ws).len(), 1);
    }

    #[test]
    fn catat_port_menambah_dan_menyegarkan_tanpa_menggusur_lain() {
        let tmp = TempDir::new().unwrap();
        catat_port(tmp.path(), "satu", 8000, 8003);
        catat_port(tmp.path(), "dua", 8000, 8013);
        catat_port(tmp.path(), "satu", 8000, 8023);
        let daftar = baca_registry(tmp.path());
        assert_eq!(
            daftar.len(),
            2,
            "baris nama yang sama disegarkan, bukan digandakan"
        );
        assert_eq!(daftar[0].nama, "satu");
        assert_eq!(daftar[0].deploy_port, 8023);
        assert_eq!(daftar[1].nama, "dua");
    }

    #[test]
    fn catat_port_sekaligus_menyiapkan_staging_dan_production() {
        let tmp = TempDir::new().unwrap();
        catat_port(tmp.path(), "baru", 8000, 8090);
        let isi = std::fs::read_to_string(tmp.path().join("environments.json")).unwrap();
        let doc: serde_json::Value = serde_json::from_str(&isi).unwrap();
        let staging = doc["baru"]["staging"]["deploy_port"].as_u64().unwrap();
        let production = doc["baru"]["production"]["deploy_port"].as_u64().unwrap();
        assert_ne!(staging, production);
        assert_eq!(doc["baru"]["production"]["container_port"], 8000);

        // Entri yang sudah ada tidak boleh digeser saat app lain menyusul.
        catat_port(tmp.path(), "susulan", 3000, 8091);
        let isi2 = std::fs::read_to_string(tmp.path().join("environments.json")).unwrap();
        let doc2: serde_json::Value = serde_json::from_str(&isi2).unwrap();
        assert_eq!(doc2["baru"], doc["baru"]);
        assert!(doc2["susulan"]["staging"]["deploy_port"].is_number());
    }

    #[test]
    fn pilih_port_memberi_port_berbeda_untuk_tiga_nama() {
        let tmp = TempDir::new().unwrap();
        let mut dipakai = Vec::new();
        for nama in ["port-a", "port-b", "port-c"] {
            dipakai.push(alokasi_port(tmp.path(), nama, None).unwrap().1);
        }
        let jumlah_unik = {
            let mut u = dipakai.clone();
            u.sort_unstable();
            u.dedup();
            u.len()
        };
        assert_eq!(
            jumlah_unik, 3,
            "tiap aplikasi baru harus dapat port sendiri: {dipakai:?}"
        );
        assert_eq!(baca_registry(tmp.path()).len(), 3);
    }

    #[test]
    fn pilih_port_melebar_kalau_tangga_sepuluhan_habis() {
        let tmp = TempDir::new().unwrap();
        let isi: String = (1..=20)
            .map(|i| format!("app-{i}\t8000\t{}\n", 8003 + i * 10))
            .collect();
        std::fs::write(tmp.path().join("registry.tsv"), isi).unwrap();
        let (_, deploy) = pilih_port(tmp.path(), "baru", None).unwrap();
        let dipakai: Vec<u16> = baca_registry(tmp.path())
            .iter()
            .map(|p| p.deploy_port)
            .collect();
        assert!(
            !dipakai.contains(&deploy),
            "port {deploy} sudah dipakai aplikasi lain"
        );
        assert!(
            (8000..=9000).contains(&deploy),
            "port di luar rentang wajar: {deploy}"
        );
    }

    #[test]
    fn baca_registry_melewati_baris_rusak() {
        let tmp = TempDir::new().unwrap();
        std::fs::write(
            tmp.path().join("registry.tsv"),
            "web-a\t8000\t8003\n\nrusak-tanpa-port\nweb-b\t8000\t8013\n",
        )
        .unwrap();
        let daftar = baca_registry(tmp.path());
        assert_eq!(daftar.len(), 2, "baris rusak tidak masuk");
        assert_eq!(daftar[0].nama, "web-a");
        assert_eq!(daftar[0].deploy_port, 8003);
        assert_eq!(daftar[1].nama, "web-b");
    }

    #[test]
    fn baca_registry_kosong_kalau_belum_ada_catatan() {
        let tmp = TempDir::new().unwrap();
        assert!(baca_registry(tmp.path()).is_empty());
    }

    #[test]
    fn pilih_home_pakai_userprofile_saat_home_kosong() {
        assert_eq!(
            pilih_home(None, Some("C:\\Users\\Alif")),
            Some(PathBuf::from("C:\\Users\\Alif"))
        );
        assert_eq!(
            pilih_home(Some(""), Some("C:\\Users\\Alif")),
            Some(PathBuf::from("C:\\Users\\Alif"))
        );
        assert_eq!(
            pilih_home(Some("/home/alif"), Some("C:\\Users\\Alif")),
            Some(PathBuf::from("/home/alif"))
        );
        assert_eq!(pilih_home(None, None), None);
    }

    #[test]
    fn workspace_dir_menghasilkan_path() {
        let _kunci = KUNCI_ENV_WS.lock().unwrap_or_else(|e| e.into_inner());
        let w = workspace_dir();
        assert!(!w.as_os_str().is_empty());

        std::env::set_var("AUTORE_WORKSPACE", "/tmp/autore-custom-ws");
        let w2 = workspace_dir();
        assert_eq!(w2, PathBuf::from("/tmp/autore-custom-ws"));
        std::env::remove_var("AUTORE_WORKSPACE");
    }

    #[test]
    fn port_bebas_memeriksa_port() {
        let _ = port_bebas(1024);
    }

    #[test]
    fn hapus_port_membuang_satu_baris_dan_menyisakan_lain() {
        let tmp = tempfile::TempDir::new().unwrap();
        std::fs::write(
            tmp.path().join("registry.tsv"),
            "a\t8000\t8083\nb\t8000\t8093\n",
        )
        .unwrap();
        assert!(hapus_port(tmp.path(), "a"));
        assert_eq!(entri_registry(tmp.path()).len(), 1);
        assert_eq!(entri_registry(tmp.path())[0], ("b".to_string(), 8000, 8093));
    }

    #[test]
    fn hapus_port_mempertahankan_baris_legacy_app_lain_verbatim() {
        let tmp = tempfile::TempDir::new().unwrap();
        let reg = tmp.path().join("registry.tsv");
        std::fs::write(&reg, "a\t8000\t8083\nlegacy\t9000\nb\t8000\t8093\n").unwrap();
        assert!(hapus_port(tmp.path(), "a"));
        assert_eq!(
            std::fs::read_to_string(&reg).unwrap(),
            "legacy\t9000\nb\t8000\t8093\n",
            "baris legacy milik app lain harus utuh apa adanya"
        );
    }

    #[test]
    fn hapus_port_nama_tidak_ada_tidak_menulis_ulang() {
        let tmp = tempfile::TempDir::new().unwrap();
        let reg = tmp.path().join("registry.tsv");
        std::fs::write(&reg, "a\t8000\t8083\n").unwrap();
        let sebelum = std::fs::metadata(&reg).unwrap().modified().unwrap();
        assert!(!hapus_port(tmp.path(), "tidak-ada"));
        assert_eq!(
            std::fs::metadata(&reg).unwrap().modified().unwrap(),
            sebelum
        );
    }

    #[test]
    fn container_ada_menolak_nama_tidak_sah() {
        assert!(!container_ada("../lain"));
        assert!(!container_ada("a b"));
        assert!(!container_ada(""));
        assert!(!container_ada(".."));
    }

    #[test]
    fn hapus_container_menolak_nama_tidak_sah() {
        assert!(!hapus_container("../lain"));
        assert!(!hapus_container("a b"));
        assert!(!hapus_container(""));
        assert!(!hapus_container("."));
        assert!(!hapus_container(".."));
    }
}

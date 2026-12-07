//! `autore rilis` — menerbitkan satu versi Autore CLI, dari pemeriksaan sampai terpasang.
//!
//! Satu perintah, tanpa flag: nomor versi ditentukan di sini, bukan diketik pemakai. Kalau
//! tag `v<versi>` sudah ada (versi itu sudah pernah dirilis), nomor patch dinaikkan sendiri.
//!
//! Urutan langkah dipaku di [`LANGKAH`] supaya pergeseran urutan (misalnya unggah sebelum
//! verifikasi) kelihatan saat membaca kode, bukan setelah rilis rusak.
//!
//! Keadaan sekarang: kerangka + preflight. Langkah yang menulis (build, unggah, pasang)
//! belum ada, jadi perintah berhenti sesudah mencetak rencana. Fase ini tidak menulis
//! berkas apa pun dan tidak mengubah apa pun di GitHub.

use crate::updater::{fetch_latest_tag, DEFAULT_REPO};
use colored::Colorize;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Berkas sumber satu-satunya nomor versi produk.
const CARGO_TOML: &str = "cli/Cargo.toml";

/// Tiga target aset rilis yang wajib ada di `SHA256SUMS` (lihat `publish-release.sh`).
const TARGET_WAJIB: [&str; 2] = ["x86_64-unknown-linux-musl", "x86_64-pc-windows-gnu"];

/// Urutan langkah rilis. Dipakai untuk dicetak dan diuji urutannya.
pub const LANGKAH: &[&str] = &[
    "preflight: repo bersih, tag belum dipakai, kredensial & toolchain siap",
    "tentukan versi rilis (naikkan patch bila tag sudah ada)",
    "tulis versi ke cli/Cargo.toml + Cargo.lock",
    "gerbang tes: cargo test, clippy -D warnings, check-content",
    "commit + push ke main",
    "build musl linux + windows + SHA256SUMS",
    "unggah ke GitHub Releases",
    "verifikasi dari luar: cek-rilis + tag menunjuk commit berversi",
    "catatan rilis dari git log",
    "pasang biner: autore update, hook install, salinan autore-ci",
    "dashboard: hanya bila commit rilis menyentuh web/",
    "ringkasan",
];

pub fn jalankan() -> i32 {
    match siagakan() {
        Ok(()) => 0,
        Err(pesan) => {
            eprintln!("{} {pesan}", "ERROR:".red().bold());
            1
        }
    }
}

/// Keadaan repo + rilis yang dibaca dari sistem, sebelum satu pun pemeriksaan dijalankan.
struct Keadaan {
    akar: PathBuf,
    versi_repo: String,
    versi_rilis: String,
    tag_rilis_terakhir: Option<String>,
}

fn siagakan() -> Result<(), String> {
    let keadaan = baca_keadaan()?;
    cetak_temuan(&keadaan);
    preflight(&keadaan)?;
    cetak_rencana(&keadaan);
    println!("==> Gerbang tes:");
    for argv in gerbang_tes(&Proses, &keadaan.akar)? {
        println!("  ✔ {argv}");
    }
    println!(
        "{} Langkah tulis belum diimplementasikan (fase berikutnya): perintah berhenti di sini.",
        "CATATAN:".yellow().bold()
    );
    Ok(())
}

fn baca_keadaan() -> Result<Keadaan, String> {
    let kini = std::env::current_dir().map_err(|e| format!("Gagal membaca direktori kerja: {e}"))?;
    let akar = cari_akar_repo(&kini)
        .ok_or_else(|| format!("Bukan repo Autore: {} tidak punya {CARGO_TOML}", kini.display()))?;
    let isi = std::fs::read_to_string(akar.join(CARGO_TOML))
        .map_err(|e| format!("Gagal membaca {CARGO_TOML}: {e}"))?;
    let versi_repo = versi_dari_cargo(&isi)
        .ok_or_else(|| format!("Versi tidak ditemukan di {CARGO_TOML}"))?;
    let tag_dipakai = tag_sudah_ada(&akar, &tag_dari_versi(&versi_repo))?;
    let versi_rilis = versi_rilis(&versi_repo, tag_dipakai)?;
    // Nomor hasil kenaikan pun bisa sudah terpakai (mis. rilis dibuat dari mesin lain):
    // kalau begitu, berhenti dan minta nomor dinaikkan, jangan menimpa rilis orang lain.
    let tag_rilis = tag_dari_versi(&versi_rilis);
    periksa_tag(&tag_rilis, tag_sudah_ada(&akar, &tag_rilis)?)?;
    let repo = std::env::var("AUTORE_GITHUB_REPO").unwrap_or_else(|_| DEFAULT_REPO.to_string());
    let api = std::env::var("AUTORE_GITHUB_API")
        .unwrap_or_else(|_| "https://api.github.com".to_string());
    // Gagal membaca rilis terbaru bukan alasan membatalkan: ini hanya pelaporan. Tag yang
    // benar-benar menentukan (versi mana yang akan diterbitkan) diperiksa lewat git.
    let tag_rilis_terakhir = fetch_latest_tag(&repo, &api).ok();
    Ok(Keadaan {
        akar,
        versi_repo,
        versi_rilis,
        tag_rilis_terakhir,
    })
}

fn cetak_temuan(k: &Keadaan) {
    println!("==> Repo Autore: {}", k.akar.display());
    println!("  • Versi di {CARGO_TOML}: v{}", k.versi_repo);
    match &k.tag_rilis_terakhir {
        Some(tag) => println!("  • Rilis terakhir di GitHub: {tag}"),
        None => println!("  • Rilis terakhir di GitHub: tidak terbaca (jaringan/kuota API)"),
    }
    println!("  • Versi yang akan diterbitkan: v{}", k.versi_rilis);
}

fn cetak_rencana(k: &Keadaan) {
    println!("==> Langkah rilis v{}:", k.versi_rilis);
    for (i, langkah) in LANGKAH.iter().enumerate() {
        println!("  {:>2}. {langkah}", i + 1);
    }
}

fn preflight(k: &Keadaan) -> Result<(), String> {
    // Gagal menjalankan git di sini berarti tidak bisa dipastikan apa pun: menutup (fail
    // closed) lebih benar daripada menganggap pohon bersih.
    let status = git(&k.akar, &["status", "--porcelain"])?;
    periksa_pohon_bersih(&status)?;
    let cabang = git(&k.akar, &["branch", "--show-current"])?;
    let main_remote = git(&k.akar, &["rev-parse", "--verify", "origin/main"]).ok();
    let head = git(&k.akar, &["rev-parse", "HEAD"])?;
    periksa_cabang(&cabang, head.trim(), main_remote.as_deref())?;
    let target = rustup_targets().unwrap_or_default();
    periksa_toolchain(&target, docker_ada())?;
    periksa_kredensial(
        env_terisi(&["GITHUB_TOKEN", "GH_TOKEN"]),
        kredensial_git_ada(&k.akar),
    )?;
    println!("✔ Preflight lolos.");
    Ok(())
}

// ------------------------------------------------------------- gerbang tes (disuntik)

/// Cara menjalankan proses luar. Disuntik supaya tes bisa memeriksa urutan langkah dan
/// mensimulasikan kegagalan tanpa menjalankan cargo sungguhan.
pub trait Penjalankan {
    fn jalankan(&self, argv: &[String], dir: &Path) -> Result<(i32, String), String>;
}

pub struct Proses;

impl Penjalankan for Proses {
    fn jalankan(&self, argv: &[String], dir: &Path) -> Result<(i32, String), String> {
        let (program, argumen) = argv.split_first().ok_or("perintah kosong")?;
        let out = Command::new(program)
            .args(argumen)
            .current_dir(dir)
            .env("PATH", path_dengan_cargo())
            .output()
            .map_err(|e| format!("Gagal menjalankan {program}: {e}"))?;
        let mut keluaran = String::from_utf8_lossy(&out.stdout).to_string();
        keluaran.push_str(&String::from_utf8_lossy(&out.stderr));
        Ok((out.status.code().unwrap_or(1), keluaran))
    }
}

/// Perintah gerbang rilis, berurutan. Urutannya berarti: unit tes dulu (paling menentukan),
/// lalu kualitas kode, lalu dokumentasi.
pub fn gerbang_rilis() -> Vec<Vec<String>> {
    vec![
        vec!["cargo", "test", "--manifest-path", "cli/Cargo.toml", "--bin", "autore"],
        vec![
            "cargo",
            "clippy",
            "--manifest-path",
            "cli/Cargo.toml",
            "--locked",
            "--all-targets",
            "--",
            "-D",
            "warnings",
        ],
        vec!["python3", "docs/site/scripts/check-content.py", "docs/site"],
    ]
    .into_iter()
    .map(|argv| argv.into_iter().map(str::to_string).collect())
    .collect()
}

/// Jalankan gerbang sampai satu gagal. Kegagalan dikembalikan sebagai pesan yang memuat
/// perintah lengkapnya — manusianya harus bisa mengulang perintah yang gagal itu persis.
pub fn gerbang_tes(p: &dyn Penjalankan, akar: &Path) -> Result<Vec<String>, String> {
    let mut dilalui = Vec::new();
    for argv in gerbang_rilis() {
        let (kode, keluaran) = p.jalankan(&argv, akar)?;
        if kode != 0 {
            return Err(format!(
                "Gerbang '{}' gagal (exit {kode}). Jalankan ulang dari {}:\n  {}\n{}",
                argv[0],
                akar.display(),
                argv.join(" "),
                ekor(&keluaran, 15)
            ));
        }
        dilalui.push(argv.join(" "));
    }
    Ok(dilalui)
}

/// 15 baris terakhir keluaran: cukup untuk tahu penyebabnya, tidak membanjiri layar.
fn ekor(keluaran: &str, baris: usize) -> String {
    let semua: Vec<&str> = keluaran.lines().filter(|b| !b.trim().is_empty()).collect();
    let mulai = semua.len().saturating_sub(baris);
    semua[mulai..]
        .iter()
        .map(|b| format!("    {b}"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// PATH untuk proses anak: ssh non-interaktif tidak memuat `~/.cargo/bin`, sedangkan
/// gerbang rilis butuh cargo.
fn path_dengan_cargo() -> String {
    let kargo = dirs_home().join(".cargo/bin");
    match std::env::var("PATH") {
        Ok(lama) if lama.contains(kargo.to_string_lossy().as_ref()) => lama,
        Ok(lama) => format!("{}:{lama}", kargo.display()),
        Err(_) => kargo.display().to_string(),
    }
}

// ---------------------------------------------------------------- fungsi murni (diuji)

/// Baris `version = "x.y.z"` pertama di `cli/Cargo.toml`.
pub fn versi_dari_cargo(isi: &str) -> Option<String> {
    isi.lines().find_map(|baris| {
        let bersih = baris.trim();
        let sisa = bersih.strip_prefix("version")?.trim_start();
        let sisa = sisa.strip_prefix('=')?.trim_start();
        let sisa = sisa.strip_prefix('"')?;
        let akhir = sisa.find('"')?;
        Some(sisa[..akhir].to_string())
    })
}

pub fn tag_dari_versi(versi: &str) -> String {
    format!("v{}", versi.trim())
}

/// `0.6.52` → `0.6.53`. Bagian non-numerik ditolak: lebih baik berhenti daripada menulis
/// nomor versi karangan ke berkas rilis.
pub fn naikkan_patch(versi: &str) -> Result<String, String> {
    let mut bagian: Vec<u64> = Vec::new();
    for potong in versi.trim().split('.') {
        let angka = potong
            .parse::<u64>()
            .map_err(|_| format!("Versi '{versi}' tidak berbentuk x.y.z"))?;
        bagian.push(angka);
    }
    if bagian.len() != 3 {
        return Err(format!("Versi '{versi}' tidak berbentuk x.y.z"));
    }
    Ok(format!("{}.{}.{}", bagian[0], bagian[1], bagian[2] + 1))
}

/// Versi yang akan diterbitkan: nomor yang ada di repo, kecuali tag-nya sudah dipakai.
pub fn versi_rilis(versi_repo: &str, tag_sudah_dipakai: bool) -> Result<String, String> {
    if tag_sudah_dipakai {
        naikkan_patch(versi_repo)
    } else {
        Ok(versi_repo.trim().to_string())
    }
}

/// Naik dari direktori mana pun sampai ketemu akar repo Autore.
pub fn cari_akar_repo(mulai: &Path) -> Option<PathBuf> {
    let mut kini = Some(mulai);
    while let Some(dir) = kini {
        if dir.join(CARGO_TOML).is_file() {
            return Some(dir.to_path_buf());
        }
        kini = dir.parent();
    }
    None
}

pub fn periksa_pohon_bersih(status_porcelain: &str) -> Result<(), String> {
    if status_porcelain.trim().is_empty() {
        return Ok(());
    }
    Err(format!(
        "Pohon kerja tidak bersih — tag harus menunjuk commit bersih:\n{}",
        status_porcelain.trim()
    ))
}

/// Commit yang dirilis harus commit di `main`; kalau tidak, aset dibangun dari kode yang
/// tidak ada di jalur rilis.
pub fn periksa_cabang(cabang: &str, head: &str, origin_main: Option<&str>) -> Result<(), String> {
    let di_main = cabang == "main" || origin_main.is_some_and(|m| m.trim() == head.trim());
    if di_main {
        return Ok(());
    }
    Err(format!(
        "Bukan commit di main (cabang '{cabang}'). Rilis hanya boleh dari main."
    ))
}

pub fn periksa_tag(tag: &str, sudah_ada: bool) -> Result<(), String> {
    if sudah_ada {
        return Err(format!(
            "Tag {tag} sudah ada — versi itu sudah dirilis. Naikkan nomor versi."
        ));
    }
    Ok(())
}

/// Build dua platform butuh target rustup-nya; Docker hanya jalur alternatif (image builder).
pub fn periksa_toolchain(daftar_target: &str, docker_ada: bool) -> Result<(), String> {
    let kurang: Vec<&str> = TARGET_WAJIB
        .iter()
        .copied()
        .filter(|t| !daftar_target.lines().any(|b| b.trim() == *t))
        .collect();
    if kurang.is_empty() || docker_ada {
        return Ok(());
    }
    Err(format!(
        "Target rustup belum terpasang: {} — jalankan `rustup target add {}` atau hidupkan Docker \
         untuk image builder musl.",
        kurang.join(", "),
        kurang.join(" ")
    ))
}

/// Unggah aset butuh token tulis; tanpa ini `publish-release.sh` gagal di tengah jalan.
pub fn periksa_kredensial(env_token: bool, kredensial_git: bool) -> Result<(), String> {
    if env_token || kredensial_git {
        return Ok(());
    }
    Err("Token GitHub tidak ditemukan: set GITHUB_TOKEN atau isi ~/.git-credentials".to_string())
}

// ------------------------------------------------------- pembaca sistem (tipis, tanpa tes)

fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .args(args)
        .current_dir(dir)
        .output()
        .map_err(|e| format!("Gagal menjalankan git {}: {e}", args.join(" ")))?;
    if !out.status.success() {
        return Err(format!(
            "git {} gagal: {}",
            args.join(" "),
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Tag dipakai bila ada di lokal **atau** di remote. Tag rilis dibuat GitHub (bukan oleh
/// `git tag` lokal), jadi pemeriksaan remote yang menentukan.
fn tag_sudah_ada(akar: &Path, tag: &str) -> Result<bool, String> {
    if !git(akar, &["tag", "--list", tag])?.is_empty() {
        return Ok(true);
    }
    let remote = git(akar, &["ls-remote", "--tags", "origin", &format!("refs/tags/{tag}")])?;
    Ok(!remote.is_empty())
}

fn rustup_targets() -> Option<String> {
    let out = Command::new("rustup").args(["target", "list", "--installed"]).output().ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).to_string())
}

fn docker_ada() -> bool {
    Command::new("docker")
        .arg("info")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn env_terisi(nama: &[&str]) -> bool {
    nama.iter().any(|n| std::env::var(n).map(|v| !v.trim().is_empty()).unwrap_or(false))
}

fn kredensial_git_ada(akar: &Path) -> bool {
    let jalur = git(akar, &["config", "--get", "credential.helper"])
        .map(|h| h.contains("store"))
        .unwrap_or(false);
    jalur
        && std::fs::metadata(dirs_home().join(".git-credentials"))
            .map(|m| m.is_file())
            .unwrap_or(false)
}

fn dirs_home() -> PathBuf {
    std::env::var("HOME").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versi_dibaca_dari_cargo_toml() {
        let isi = "[package]\nname = \"autore\"\nversion = \"0.6.52\"\nedition = \"2021\"\n";
        assert_eq!(versi_dari_cargo(isi).as_deref(), Some("0.6.52"));
    }

    #[test]
    fn cargo_toml_tanpa_versi_ditolak() {
        assert_eq!(versi_dari_cargo("[package]\nname = \"autore\"\n"), None);
    }

    #[test]
    fn tag_memakai_prefiks_v() {
        assert_eq!(tag_dari_versi("0.6.52"), "v0.6.52");
        assert_eq!(tag_dari_versi(" 0.6.52 "), "v0.6.52");
    }

    #[test]
    fn patch_naik_satu() {
        assert_eq!(naikkan_patch("0.6.52").unwrap(), "0.6.53");
        assert_eq!(naikkan_patch("1.9.9").unwrap(), "1.9.10");
    }

    #[test]
    fn versi_ngawur_ditolak() {
        assert!(naikkan_patch("0.6").is_err());
        assert!(naikkan_patch("0.6.x").is_err());
        assert!(naikkan_patch("").is_err());
    }

    #[test]
    fn versi_rilis_naik_hanya_kalau_tag_sudah_dipakai() {
        assert_eq!(versi_rilis("0.6.52", false).unwrap(), "0.6.52");
        assert_eq!(versi_rilis("0.6.52", true).unwrap(), "0.6.53");
    }

    /// Penjalankan palsu: mencatat urutan dan bisa dibuat gagal di langkah tertentu.
    struct Palsu {
        catatan: std::cell::RefCell<Vec<String>>,
        gagal_di: usize,
    }

    impl Palsu {
        fn baru(gagal_di: usize) -> Self {
            Self { catatan: std::cell::RefCell::new(Vec::new()), gagal_di }
        }
    }

    impl Penjalankan for Palsu {
        fn jalankan(&self, argv: &[String], _dir: &Path) -> Result<(i32, String), String> {
            let mut catatan = self.catatan.borrow_mut();
            catatan.push(argv.join(" "));
            let urutan = catatan.len() - 1;
            if urutan == self.gagal_di {
                return Ok((1, "kesalahan buatan\n".to_string()));
            }
            Ok((0, String::new()))
        }
    }

    #[test]
    fn gerbang_lengkap_urutan_tes_lalu_clippy_lalu_dokumentasi() {
        let p = Palsu::baru(usize::MAX);
        let akar = Path::new("/tmp");
        let dilalui = gerbang_tes(&p, akar).unwrap();
        assert_eq!(dilalui.len(), 3);
        assert!(dilalui[0].contains("test"), "unit tes harus lebih dulu: {dilalui:?}");
        assert!(dilalui[1].contains("clippy"), "clippy kedua: {dilalui:?}");
        assert!(dilalui[2].contains("check-content"), "dokumentasi terakhir: {dilalui:?}");
        assert_eq!(p.catatan.borrow().len(), 3, "tidak boleh ada perintah tambahan");
    }

    /// Kegagalan gerbang harus menghentikan perintah: menjalankan clippy sesudah unit tes
    /// gagal hanya menghabiskan waktu sebelum rilis dibatalkan.
    #[test]
    fn gerbang_berhenti_di_kegagalan_pertama() {
        let p = Palsu::baru(0);
        let galat = gerbang_tes(&p, Path::new("/tmp")).unwrap_err();
        assert!(galat.contains("cargo test"), "pesan harus memuat perintah gagal: {galat}");
        assert!(galat.contains("Jalankan ulang"), "pesan harus bisa diulang manusia: {galat}");
        assert_eq!(p.catatan.borrow().len(), 1, "langkah sesudahnya tidak dijalankan");
    }

    #[test]
    fn gerbang_gagal_di_clippy_tidak_menyentuh_dokumentasi() {
        let p = Palsu::baru(1);
        assert!(gerbang_tes(&p, Path::new("/tmp")).is_err());
        let catatan = p.catatan.borrow();
        assert_eq!(catatan.len(), 2);
        assert!(catatan[1].contains("clippy"));
    }

    #[test]
    fn akar_repo_dicari_ke_atas() {
        let tmp = tempfile::TempDir::new().unwrap();
        let dalam = tmp.path().join("cli");
        std::fs::create_dir_all(&dalam).unwrap();
        std::fs::write(dalam.join("Cargo.toml"), "[package]\nversion = \"0.6.52\"\n").unwrap();
        assert_eq!(cari_akar_repo(&dalam).as_deref(), Some(tmp.path()));
    }

    #[test]
    fn akar_repo_tidak_ada_di_pohon_lain() {
        let tmp = tempfile::TempDir::new().unwrap();
        assert_eq!(cari_akar_repo(tmp.path()), None);
    }

    #[test]
    fn pohon_kotor_ditolak_dengan_isi_status() {
        let galat = periksa_pohon_bersih("?? cli/src/sampah.rs\n").unwrap_err();
        assert!(galat.contains("sampah.rs"), "pesan harus menyebut berkasnya: {galat}");
        assert!(periksa_pohon_bersih("").is_ok());
    }

    #[test]
    fn rilis_hanya_dari_main() {
        assert!(periksa_cabang("main", "abc", Some("abc")).is_ok());
        assert!(periksa_cabang("", "abc", Some("abc")).is_ok(), "detached HEAD di main boleh");
        let galat = periksa_cabang("fitur-x", "abc", Some("def")).unwrap_err();
        assert!(galat.contains("fitur-x"), "pesan harus menyebut cabangnya: {galat}");
    }

    #[test]
    fn tag_yang_sudah_dipakai_ditolak() {
        let galat = periksa_tag("v0.6.52", true).unwrap_err();
        assert!(galat.contains("v0.6.52"));
        assert!(periksa_tag("v0.6.53", false).is_ok());
    }

    #[test]
    fn toolchain_kurang_ditolak_kecuali_ada_docker() {
        let lengkap = "x86_64-unknown-linux-gnu\nx86_64-unknown-linux-musl\nx86_64-pc-windows-gnu\n";
        assert!(periksa_toolchain(lengkap, false).is_ok());
        let kurang = "x86_64-unknown-linux-gnu\n";
        assert!(periksa_toolchain(kurang, false).is_err());
        assert!(periksa_toolchain(kurang, true).is_ok(), "Docker menggantikan target rustup");
    }

    #[test]
    fn kredensial_wajib_ada() {
        assert!(periksa_kredensial(true, false).is_ok());
        assert!(periksa_kredensial(false, true).is_ok());
        assert!(periksa_kredensial(false, false).is_err());
    }

    /// Urutan langkah yang salah (mis. pasang biner sebelum verifikasi) menerbitkan rilis
    /// yang tidak pernah diperiksa. Dikunci lewat tes, bukan lewat ingatan.
    #[test]
    fn urutan_langkah_tidak_diubah() {
        let pos = |nama: &str| {
            LANGKAH
                .iter()
                .position(|l| l.contains(nama))
                .unwrap_or_else(|| panic!("langkah '{nama}' hilang"))
        };
        assert!(pos("gerbang tes") < pos("commit"));
        assert!(pos("commit") < pos("build"));
        assert!(pos("build") < pos("unggah"));
        assert!(pos("unggah") < pos("verifikasi"));
        assert!(pos("verifikasi") < pos("pasang biner"));
        assert_eq!(LANGKAH.last().copied(), Some("ringkasan"));
    }
}

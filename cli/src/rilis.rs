//! `autore rilis` — menerbitkan satu versi Autore CLI, dari pemeriksaan sampai terpasang.
//!
//! Satu perintah, tanpa flag: nomor versi ditentukan di sini, bukan diketik pemakai. Kalau
//! tag `v<versi>` sudah ada (versi itu sudah pernah dirilis), nomor patch dinaikkan sendiri.
//!
//! Urutan langkah dipaku di [`LANGKAH`] dan dijaga tes, supaya pergeseran urutan (misalnya
//! pasang biner sebelum verifikasi) kelihatan saat membaca kode, bukan setelah rilis rusak.
//!
//! Yang tidak dilakukan perintah ini: bukan pengganti `cargo`/skrip rilis (tiga skrip lama
//! dipakai apa adanya), tidak menyentuh ledger, tidak mempromosikan ke staging/production.

use crate::updater::{fetch_latest_tag, DEFAULT_REPO};
use colored::Colorize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Berkas sumber satu-satunya nomor versi produk.
const CARGO_TOML: &str = "cli/Cargo.toml";
const CARGO_LOCK: &str = "cli/Cargo.lock";
/// Biner admin-installed yang dipakai jalur CI (lihat `scripts/cek-rilis.sh`).
const AUTORE_CI: &str = "/usr/local/lib/autore-ci/autore";
const AUTORE_PRODUKSI: &str = "/usr/local/bin/autore";

/// Target rustup yang dibutuhkan untuk build Linux musl + Windows (lihat build-musl-release.sh).
/// Aset macOS dibangun terpisah di Mac; tetap wajib ada di `SHA256SUMS` saat rilis.
const TARGET_WAJIB: [&str; 2] = ["x86_64-unknown-linux-musl", "x86_64-pc-windows-gnu"];

/// Urutan langkah rilis. Dipakai untuk dicetak dan diuji urutannya.
pub const LANGKAH: &[&str] = &[
    "preflight: repo bersih, tag belum dipakai, kredensial & toolchain siap",
    "tentukan versi rilis (naikkan patch bila tag sudah ada)",
    "tulis versi ke cli/Cargo.toml + Cargo.lock",
    "gerbang tes: cargo test, clippy -D warnings, check-content",
    "commit + push ke main",
    "build musl linux + windows + macos + SHA256SUMS",
    "unggah ke GitHub Releases",
    "verifikasi dari luar: cek-rilis + tag menunjuk commit berversi",
    "catatan rilis dari git log",
    "pasang biner: autore update, hook install, salinan autore-ci",
    "dashboard: hanya bila commit rilis menyentuh web/",
    "ringkasan",
];

pub fn jalankan() -> i32 {
    match terbitkan() {
        Ok(()) => 0,
        Err(pesan) => {
            eprintln!("{} {pesan}", "ERROR:".red().bold());
            1
        }
    }
}

/// Keadaan repo + rilis yang dibaca dari sistem sebelum satu pun langkah berjalan.
struct Keadaan {
    akar: PathBuf,
    head_awal: String,
    versi_repo: String,
    versi_rilis: String,
    tag_rilis_terakhir: Option<String>,
    /// Commit versi untuk `versi_repo` sudah ada (tag-nya terpakai).
    tag_ada: bool,
    /// Rilis `versi_repo` sudah lengkap di GitHub — semua asetnya ada.
    rilis_utuh: bool,
    /// Versi yang dilaporkan biner terpasang di mesin ini.
    biner_terpasang: Option<String>,
    /// Pohon masih di commit yang di-tag untuk `versi_repo`.
    head_pada_tag: bool,
}

fn terbitkan() -> Result<(), String> {
    let p = Proses;
    let k = baca_keadaan()?;
    cetak_temuan(&k);
    preflight(&k)?;
    cetak_rencana(&k);

    // Langkah yang sudah tuntas dilewati, bukan diulang: perintah ini harus boleh dijalankan
    // ulang sesudah gagal di tengah (mis. unggah beres, pemasangan belum) tanpa menerbitkan
    // nomor versi baru.
    if k.tag_ada {
        println!(
            "==> Versi v{} sudah di-commit; langkah versi dilewati.",
            k.versi_repo
        );
    } else {
        println!("==> Gerbang tes:");
        for argv in gerbang_tes(&p, &k.akar)? {
            println!("  ✔ {argv}");
        }
        tulis_versi(&p, &k.akar, &k.versi_rilis)?;
        commit_dan_push(&p, &k.akar, &k.versi_rilis)?;
    }

    let dist = if k.rilis_utuh {
        println!(
            "==> Rilis v{} sudah lengkap di GitHub; langkah build & unggah dilewati.",
            k.versi_repo
        );
        None
    } else {
        let dist = build(&p, &k.akar, &k.versi_rilis)?;
        unggah(&p, &k.akar, &dist)?;
        Some(dist)
    };

    verifikasi(&p, &k.akar, &k.versi_rilis)?;
    catatan_rilis(&p, &k.akar, &k.versi_rilis)?;
    pasang(&p, &k.akar, &k.versi_rilis)?;
    dashboard(&p, &k.akar, &k.head_awal, &k.versi_rilis)?;
    ringkasan(&k, dist.as_deref());
    Ok(())
}

fn baca_keadaan() -> Result<Keadaan, String> {
    let p = Proses;
    let kini =
        std::env::current_dir().map_err(|e| format!("Gagal membaca direktori kerja: {e}"))?;
    let akar = cari_akar_repo(&kini).ok_or_else(|| {
        format!(
            "Bukan repo Autore: {} tidak punya {CARGO_TOML}",
            kini.display()
        )
    })?;
    let isi = fs::read_to_string(akar.join(CARGO_TOML))
        .map_err(|e| format!("Gagal membaca {CARGO_TOML}: {e}"))?;
    let versi_repo =
        versi_dari_cargo(&isi).ok_or_else(|| format!("Versi tidak ditemukan di {CARGO_TOML}"))?;

    let tag_repo = tag_dari_versi(&versi_repo);
    let terpakai = tag_terpakai(&akar)?;
    let tag_repo_ada = terpakai.contains(&tag_repo);
    let rilis_repo_utuh = tag_repo_ada && rilis_lengkap(&p, &akar, &tag_repo);
    let biner_terpasang = versi_terpasang(&p, &akar);
    let head_awal = git(&akar, &["rev-parse", "HEAD"])?;
    let head_pada_tag_repo =
        commit_dari_tag(&akar, &tag_repo).is_some_and(|c| c == head_awal.trim());
    let versi_rilis = versi_untuk(
        &versi_repo,
        tag_repo_ada,
        rilis_repo_utuh,
        head_pada_tag_repo,
        biner_terpasang.as_deref(),
        &terpakai,
    )?;

    // Yang menentukan langkah mana yang jalan adalah keadaan versi yang DITERBITKAN, bukan
    // versi di repo: sesudah nomor naik, langkah versi harus jalan dari awal.
    let tag_rilis = tag_dari_versi(&versi_rilis);
    let tag_ada = terpakai.contains(&tag_rilis);
    let rilis_utuh = if versi_rilis == versi_repo {
        rilis_repo_utuh
    } else {
        false
    };
    let head_pada_tag = if versi_rilis == versi_repo {
        head_pada_tag_repo
    } else {
        false
    };
    if !tag_ada {
        periksa_tag(&tag_rilis, false)?;
    }

    let repo = std::env::var("AUTORE_GITHUB_REPO").unwrap_or_else(|_| DEFAULT_REPO.to_string());
    let api =
        std::env::var("AUTORE_GITHUB_API").unwrap_or_else(|_| "https://api.github.com".to_string());
    // Gagal membaca rilis terbaru bukan alasan membatalkan: itu hanya pelaporan. Yang
    // menentukan (nomor mana yang diterbitkan) diperiksa lewat git.
    let tag_rilis_terakhir = fetch_latest_tag(&repo, &api).ok();
    Ok(Keadaan {
        akar,
        head_awal,
        versi_repo,
        versi_rilis,
        tag_rilis_terakhir,
        tag_ada,
        rilis_utuh,
        biner_terpasang,
        head_pada_tag,
    })
}

fn cetak_temuan(k: &Keadaan) {
    println!("==> Repo Autore: {}", k.akar.display());
    println!("  • Versi di {CARGO_TOML}: v{}", k.versi_repo);
    match &k.tag_rilis_terakhir {
        Some(tag) => println!("  • Rilis terakhir di GitHub: {tag}"),
        None => println!("  • Rilis terakhir di GitHub: tidak terbaca (jaringan/kuota API)"),
    }
    println!(
        "  • Biner terpasang: {}",
        k.biner_terpasang.as_deref().unwrap_or("tidak terbaca")
    );
    if k.tag_ada {
        println!(
            "  • Pohon di commit tag v{}: {}",
            k.versi_rilis,
            if k.head_pada_tag {
                "ya"
            } else {
                "tidak (sudah maju)"
            }
        );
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
    periksa_cabang(&cabang, k.head_awal.trim(), main_remote.as_deref())?;
    periksa_toolchain(&rustup_targets().unwrap_or_default(), docker_ada())?;
    periksa_kredensial(
        env_terisi(&["GITHUB_TOKEN", "GH_TOKEN"]),
        kredensial_git_ada(&k.akar),
    )?;
    if !k.rilis_utuh {
        let mac = dirs_home()
            .join("autore-aset")
            .join(format!("v{}", k.versi_rilis))
            .join("autore-macos-aarch64");
        if !mac.is_file() {
            return Err(format!(
                "Aset macOS belum ada: {}. Bangun di Mac dengan scripts/build-macos-release.sh, \
                 salin hasilnya ke folder itu, lalu jalankan `autore rilis` lagi.",
                mac.display()
            ));
        }
    }
    println!("✔ Preflight lolos.");
    Ok(())
}

// --------------------------------------------------------------- langkah yang menulis

/// Tulis nomor versi ke `cli/Cargo.toml`, segarkan `cli/Cargo.lock`, lalu commit dan push.
fn tulis_versi(p: &dyn Penjalankan, akar: &Path, versi: &str) -> Result<(), String> {
    println!("==> Menulis versi v{versi} ke {CARGO_TOML} + {CARGO_LOCK}...");
    let jalur = akar.join(CARGO_TOML);
    let isi = fs::read_to_string(&jalur).map_err(|e| format!("Gagal membaca {CARGO_TOML}: {e}"))?;
    let baru = ganti_versi_cargo(&isi, versi)?;
    fs::write(&jalur, baru).map_err(|e| format!("Gagal menulis {CARGO_TOML}: {e}"))?;
    jalankan_atau_gagal(
        p,
        akar,
        &[
            "cargo",
            "update",
            "--manifest-path",
            CARGO_TOML,
            "-p",
            "autore",
            "--offline",
        ],
        &[],
        "menyegarkan Cargo.lock",
    )?;
    let lock = fs::read_to_string(akar.join(CARGO_LOCK))
        .map_err(|e| format!("Gagal membaca {CARGO_LOCK}: {e}"))?;
    if !lock_memuat_versi(&lock, versi) {
        return Err(format!(
            "{CARGO_LOCK} belum menyebut autore v{versi} — hentikan: jangan commit lock yang \
             tidak cocok dengan {CARGO_TOML}"
        ));
    }
    Ok(())
}

fn commit_dan_push(p: &dyn Penjalankan, akar: &Path, versi: &str) -> Result<(), String> {
    println!("==> Commit + push versi v{versi}...");
    jalankan_atau_gagal(
        p,
        akar,
        &["git", "add", CARGO_TOML, CARGO_LOCK],
        &[],
        "git add",
    )?;
    let pesan = format!("chore(rilis) v{versi}");
    jalankan_atau_gagal(
        p,
        akar,
        &["git", "commit", "-m", &pesan],
        &[],
        "git commit versi rilis",
    )?;
    if let Err(galat) = jalankan_atau_gagal(
        p,
        akar,
        &["git", "push", "origin", "main"],
        &[],
        "git push main",
    ) {
        return Err(format!(
            "{galat}\nCommit versi v{versi} sudah dibuat lokal. Jalankan `git push origin main` \
             lalu `autore rilis` lagi untuk melanjutkan."
        ));
    }
    Ok(())
}

/// Build linux + windows lewat skrip lama; binary macOS wajib sudah disiapkan di
/// `~/autore-aset/v<versi>/autore-macos-aarch64` (dibangun di Mac lewat
/// `scripts/build-macos-release.sh`) supaya SHA256SUMS memuat ketiga platform.
///
/// Sengaja di luar pohon repo: satpam pre-commit memindai seluruh pohon kerja, dan biner
/// hasil build memicu temuannya (dangerous-code) sehingga commit berikutnya diblokir —
/// kejadian saat mencoba rilis v0.6.53.
fn build(p: &dyn Penjalankan, akar: &Path, versi: &str) -> Result<PathBuf, String> {
    let dist = dirs_home().join("autore-aset").join(format!("v{versi}"));
    println!(
        "==> Build linux-musl + windows-gnu (macOS sudah disiapkan) → {}...",
        dist.display()
    );
    jalankan_atau_gagal(
        p,
        akar,
        &["bash", "scripts/build-musl-release.sh"],
        &[
            ("DIST_DIR", dist.to_string_lossy().as_ref()),
            ("WAJIB_ASSET_MACOS", "1"),
        ],
        "build rilis linux + windows + macOS",
    )?;
    // macOS wajib: dibangun manual di Mac lewat build-macos-release.sh. Tanpa
    // aset ini, updater Mac akan gagal; jangan terbitkan rilis yang setengah.
    let kurang: Vec<&str> = [
        "autore-linux-x86_64-musl",
        "autore-windows-x86_64.exe",
        "autore-macos-aarch64",
        "SHA256SUMS",
    ]
    .into_iter()
    .filter(|nama| !dist.join(nama).is_file())
    .collect();
    if !kurang.is_empty() {
        return Err(format!(
            "Build selesai tapi aset belum lengkap di {}: {}",
            dist.display(),
            kurang.join(", ")
        ));
    }
    Ok(dist)
}

fn unggah(p: &dyn Penjalankan, akar: &Path, dist: &Path) -> Result<(), String> {
    println!("==> Unggah aset ke GitHub Releases...");
    jalankan_atau_gagal(
        p,
        akar,
        &[
            "bash",
            "scripts/publish-release.sh",
            dist.to_string_lossy().as_ref(),
        ],
        &[],
        "unggah aset rilis",
    )?;
    Ok(())
}

/// Verifikasi dari luar: rilis benar-benar lengkap di GitHub, dan tag-nya menunjuk commit
/// yang isinya memuat versi itu. Ini yang menutup celah "repo bilang 0.6.53 tapi aset 0.6.52".
fn verifikasi(p: &dyn Penjalankan, akar: &Path, versi: &str) -> Result<(), String> {
    let tag = tag_dari_versi(versi);
    println!("==> Verifikasi rilis {tag} dari luar...");
    // AUTORE_CEK_WAJIB=1 penting: tanpa itu cek-rilis menganggap rilis yang belum terbit
    // sebagai "bukan kegagalan" (untuk dipakai di commit versi sebelum publish).
    jalankan_atau_gagal(
        p,
        akar,
        &["bash", "scripts/cek-rilis.sh", &tag],
        &[("AUTORE_CEK_WAJIB", "1")],
        "memeriksa aset rilis",
    )?;
    git(akar, &["fetch", "--tags", "origin"])?;
    let tag_commit = git(akar, &["rev-parse", &format!("{tag}^{{commit}}")])
        .map_err(|e| format!("Tag {tag} tidak ditemukan sesudah unggah: {e}"))?;
    let head = git(akar, &["rev-parse", "HEAD"])?;
    if tag_commit.trim() != head.trim() {
        return Err(format!(
            "Tag {tag} menunjuk commit {} sedangkan HEAD {} — aset dibangun dari kode lain",
            &tag_commit[..12.min(tag_commit.len())],
            &head[..12.min(head.len())]
        ));
    }
    let isi = git(akar, &["show", &format!("{tag}:{CARGO_TOML}")])?;
    match versi_dari_cargo(&isi) {
        Some(v) if v == versi => {}
        lain => {
            return Err(format!(
                "{CARGO_TOML} di tag {tag} berisi versi {:?}, bukan {versi}",
                lain.unwrap_or_else(|| "(tidak ada)".to_string())
            ))
        }
    }
    println!("✔ Rilis {tag} lengkap dan menunjuk commit {}.", &head[..12]);
    Ok(())
}

/// Rentang commit untuk catatan rilis: sejak tag rilis sebelumnya, bukan 20 commit
/// terakhir. Tanpa ini catatan tiap versi menumpuk commit versi lama.
fn rentang_catatan(akar: &Path, tag: &str) -> String {
    let sebelum = format!("{tag}^");
    match git(
        akar,
        &[
            "describe",
            "--tags",
            "--match",
            "v*",
            "--abbrev=0",
            &sebelum,
        ],
    ) {
        Ok(t) if !t.trim().is_empty() => format!("{}..{tag}", t.trim()),
        _ => tag.to_string(),
    }
}

fn catatan_rilis(p: &dyn Penjalankan, akar: &Path, versi: &str) -> Result<(), String> {
    println!("==> Menulis catatan rilis v{versi} dari git log...");
    let tag = tag_dari_versi(versi);
    let rentang = rentang_catatan(akar, &tag);
    let log = git(akar, &["log", "--oneline", "--no-merges", &rentang])?;
    let catatan = ringkas_catatan(&log);
    let token = token_github(
        env_terisi(&["GITHUB_TOKEN", "GH_TOKEN"]).then(|| {
            std::env::var("GITHUB_TOKEN")
                .or_else(|_| std::env::var("GH_TOKEN"))
                .unwrap_or_default()
        }),
        fs::read_to_string(dirs_home().join(".git-credentials"))
            .ok()
            .as_deref(),
    )
    .ok_or("Token GitHub tidak ditemukan untuk menulis catatan rilis")?;
    let repo = std::env::var("AUTORE_GITHUB_REPO").unwrap_or_else(|_| DEFAULT_REPO.to_string());
    let api =
        std::env::var("AUTORE_GITHUB_API").unwrap_or_else(|_| "https://api.github.com".to_string());
    let badan = format!(
        "Rilis stabil v{versi} Autore CLI (Linux x86_64 static musl, Windows x86_64 & macOS arm64 + SHA256SUMS).\n\n### Perubahan\n{catatan}\n"
    );
    jalankan_atau_gagal(
        p,
        akar,
        &["python3", "-c", SKRIP_CATATAN],
        &[
            ("GITHUB_TOKEN", token.as_str()),
            ("AUTORE_TAG", &tag_dari_versi(versi)),
            ("AUTORE_REPO", repo.as_str()),
            ("AUTORE_GITHUB_API", api.as_str()),
            ("AUTORE_BODY", badan.as_str()),
        ],
        "memperbarui catatan rilis",
    )?;
    Ok(())
}

/// Pasang biner baru di mesin ini: `autore update` (jalur resmi), salinan untuk jalur CI,
/// dan segarkan pre-commit hook repo.
fn pasang(p: &dyn Penjalankan, akar: &Path, versi: &str) -> Result<(), String> {
    println!("==> Memasang biner v{versi}...");
    // GitHub Releases bisa butuh beberapa detik sebelum `releases/latest` menyegarkan;
    // memperbarui sekali lalu menyerah membuat rilis yang sehat terlihat gagal.
    let mut terpasang = None;
    for percobaan in 1..=3 {
        jalankan_atau_gagal(
            p,
            akar,
            &["sudo", "-n", AUTORE_PRODUKSI, "update"],
            &[],
            "autore update",
        )?;
        let keluaran = jalankan_atau_gagal(
            p,
            akar,
            &[AUTORE_PRODUKSI, "--version"],
            &[],
            "memeriksa versi terpasang",
        )?;
        if keluaran.contains(versi) {
            terpasang = Some(keluaran.trim().to_string());
            break;
        }
        if percobaan < 3 {
            println!(
                "  • {AUTORE_PRODUKSI} masih {:?}; tunggu 10 detik lalu coba lagi...",
                keluaran.trim()
            );
            std::thread::sleep(std::time::Duration::from_secs(10));
        }
    }
    let Some(keluaran) = terpasang else {
        return Err(format!(
            "{AUTORE_PRODUKSI} belum melaporkan {versi} sesudah 3 percobaan. Jalankan manual: \
             sudo -n {AUTORE_PRODUKSI} update"
        ));
    };
    println!("✔ Terpasang: {keluaran}");
    if Path::new(AUTORE_CI).is_file() {
        let cadangan = format!("{AUTORE_CI}.bak-{}", stempel_waktu());
        jalankan_atau_gagal(
            p,
            akar,
            &["sudo", "-n", "cp", "-a", AUTORE_CI, &cadangan],
            &[],
            "mencadangkan biner jalur CI",
        )?;
    }
    jalankan_atau_gagal(
        p,
        akar,
        &[
            "sudo",
            "-n",
            "install",
            "-m",
            "0755",
            AUTORE_PRODUKSI,
            AUTORE_CI,
        ],
        &[],
        "menyalin biner ke jalur CI",
    )?;
    jalankan_atau_gagal(
        p,
        akar,
        &[AUTORE_PRODUKSI, "hook", "install"],
        &[],
        "memasang pre-commit hook",
    )?;
    Ok(())
}

/// Dashboard membaca versi dari `/api/version` (biner terpasang), jadi nomor versinya ikut
/// sendiri. Build ulang hanya perlu bila kode web ikut berubah di rilis ini.
fn dashboard(p: &dyn Penjalankan, akar: &Path, head_awal: &str, versi: &str) -> Result<(), String> {
    let berubah = git(akar, &["diff", "--name-only", head_awal, "HEAD"]).unwrap_or_default();
    if !menyentuh_web(&berubah) {
        println!("==> Dashboard: tidak ada perubahan web/ di rilis ini — versi ikut /api/version.");
        return Ok(());
    }
    println!("==> Dashboard: web/ berubah — build ulang...");
    jalankan_atau_gagal(
        p,
        akar,
        &["bash", "scripts/deploy-web.sh"],
        &[],
        "build ulang dashboard",
    )?;
    println!("✔ Dashboard dibangun ulang (v{versi}).");
    Ok(())
}

fn ringkasan(k: &Keadaan, dist: Option<&Path>) {
    println!(
        "==> Selesai: rilis v{} terbit dan terpasang.",
        k.versi_rilis
    );
    if let Some(dist) = dist {
        for nama in [
            "autore-linux-x86_64-musl",
            "autore-windows-x86_64.exe",
            "SHA256SUMS",
        ] {
            let ukuran = fs::metadata(dist.join(nama)).map(|m| m.len()).unwrap_or(0);
            println!("  • {nama} ({ukuran} B)");
        }
        println!("  • Aset lokal: {}", dist.display());
    }
    println!("  • Tag: {}", tag_dari_versi(&k.versi_rilis));
    println!("  • Jalankan `autore update` di mesin lain untuk ikut versi ini.");
}

// ------------------------------------------------------------- gerbang tes (disuntik)

/// Cara menjalankan proses luar. Disuntik supaya tes bisa memeriksa urutan langkah dan
/// mensimulasikan kegagalan tanpa menjalankan cargo sungguhan.
pub trait Penjalankan {
    fn jalankan(
        &self,
        argv: &[String],
        dir: &Path,
        env: &[(&str, &str)],
    ) -> Result<(i32, String), String>;
}

pub struct Proses;

impl Penjalankan for Proses {
    fn jalankan(
        &self,
        argv: &[String],
        dir: &Path,
        env: &[(&str, &str)],
    ) -> Result<(i32, String), String> {
        let (program, argumen) = argv.split_first().ok_or("perintah kosong")?;
        let out = Command::new(program)
            .args(argumen)
            .current_dir(dir)
            .env("PATH", path_dengan_cargo())
            .envs(env.iter().copied())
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
    let daftar = vec![
        vec![
            "cargo",
            "test",
            "--manifest-path",
            CARGO_TOML,
            "--bin",
            "autore",
        ],
        vec![
            "cargo",
            "clippy",
            "--manifest-path",
            CARGO_TOML,
            "--locked",
            "--all-targets",
            "--",
            "-D",
            "warnings",
        ],
        vec!["python3", "docs/site/scripts/check-content.py", "docs/site"],
    ];
    daftar
        .into_iter()
        .map(|argv| argv.into_iter().map(str::to_string).collect())
        .collect()
}

/// Jalankan gerbang sampai satu gagal. Kegagalan dikembalikan sebagai pesan yang memuat
/// perintah lengkapnya — manusianya harus bisa mengulang perintah gagal itu persis.
pub fn gerbang_tes(p: &dyn Penjalankan, akar: &Path) -> Result<Vec<String>, String> {
    let mut dilalui = Vec::new();
    for argv in gerbang_rilis() {
        let (kode, keluaran) = p.jalankan(&argv, akar, &[])?;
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
/// langkah rilis butuh cargo.
fn path_dengan_cargo() -> String {
    let kargo = dirs_home().join(".cargo/bin");
    match std::env::var("PATH") {
        Ok(lama) if lama.contains(kargo.to_string_lossy().as_ref()) => lama,
        Ok(lama) => format!("{}:{lama}", kargo.display()),
        Err(_) => kargo.display().to_string(),
    }
}

fn jalankan_atau_gagal(
    p: &dyn Penjalankan,
    akar: &Path,
    argv: &[&str],
    env: &[(&str, &str)],
    konteks: &str,
) -> Result<String, String> {
    let argv: Vec<String> = argv.iter().map(|a| a.to_string()).collect();
    let (kode, keluaran) = p.jalankan(&argv, akar, env)?;
    if kode != 0 {
        return Err(format!(
            "Gagal {konteks} (exit {kode}):\n  {}\n{}",
            argv.join(" "),
            ekor(&keluaran, 15)
        ));
    }
    Ok(keluaran)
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

/// Ganti **hanya** versi paket (baris pertama), bukan versi dependensi di berkas yang sama.
pub fn ganti_versi_cargo(isi: &str, versi_baru: &str) -> Result<String, String> {
    let mut keluaran = String::with_capacity(isi.len());
    let mut diganti = false;
    for baris in isi.split_inclusive('\n') {
        let tanpa_akhir = baris.strip_suffix('\n').unwrap_or(baris);
        let bersih = tanpa_akhir.trim_start();
        if !diganti && bersih.starts_with("version") {
            let sisa = bersih["version".len()..].trim_start();
            if let Some(sisa) = sisa.strip_prefix('=') {
                let sisa = sisa.trim_start();
                if sisa.starts_with('"') && sisa[1..].contains('"') {
                    let indent = &tanpa_akhir[..tanpa_akhir.len() - bersih.len()];
                    keluaran.push_str(&format!("{indent}version = \"{versi_baru}\"\n"));
                    diganti = true;
                    continue;
                }
            }
        }
        if baris.ends_with('\n') {
            keluaran.push_str(baris);
        } else {
            // Baris terakhir tanpa newline: jangan tambahkan yang tidak ada.
            keluaran.push_str(tanpa_akhir);
        }
    }
    if !diganti {
        return Err(format!("Baris versi tidak ditemukan di {CARGO_TOML}"));
    }
    Ok(keluaran)
}

/// `cli/Cargo.lock` harus menyebut paket `autore` dengan versi yang baru.
pub fn lock_memuat_versi(isi: &str, versi: &str) -> bool {
    let mut dalam_paket = false;
    let mut nama_autore = false;
    for baris in isi.lines() {
        let bersih = baris.trim();
        if bersih == "[[package]]" {
            dalam_paket = true;
            nama_autore = false;
            continue;
        }
        if !dalam_paket {
            continue;
        }
        if let Some(sisa) = bersih.strip_prefix("name") {
            if sisa.trim_start().starts_with('=') {
                nama_autore = sisa.contains("\"autore\"");
                continue;
            }
        }
        if nama_autore && bersih.starts_with("version") {
            return bersih.replace(' ', "").contains(&format!("\"{versi}\""));
        }
    }
    false
}

/// Nomor berikutnya yang belum dipakai. Repo bisa tertinggal beberapa rilis dari GitHub;
/// satu kali naik bisa mendarat di tag yang sudah ada, jadi naik sampai bebas.
pub fn versi_berikut(versi_repo: &str, tag_terpakai: &[String]) -> Result<String, String> {
    let mut calon = versi_repo.trim().to_string();
    for _ in 0..100 {
        if !tag_terpakai.contains(&tag_dari_versi(&calon)) {
            return Ok(calon);
        }
        calon = naikkan_patch(&calon)?;
    }
    Err(format!(
        "Tidak menemukan nomor versi bebas sesudah 100 kenaikan dari {versi_repo}"
    ))
}

/// Versi dari keluaran `autore --version` ("autore 0.6.53").
pub fn versi_dari_keluaran(keluaran: &str) -> Option<String> {
    let versi = keluaran.split_whitespace().last()?.trim_start_matches('v');
    versi.chars().next().filter(|c| c.is_ascii_digit())?;
    Some(versi.to_string())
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

/// Nomor yang akan diterbitkan.
///
/// Lanjutkan nomor yang sama hanya kalau pekerjaan yang tersisa memang tinggal menyelesaikan
/// rilis **itu**: pohon masih di commit yang di-tag, dan entah asetnya belum lengkap atau
/// binernya belum terpasang. Begitu ada commit baru sesudah tag, aset lama sudah tidak
/// mewakili pohon — terbitkan nomor berikutnya.
pub fn versi_untuk(
    versi_repo: &str,
    tag_ada: bool,
    rilis_utuh: bool,
    head_pada_tag: bool,
    biner_terpasang: Option<&str>,
    tag_terpakai: &[String],
) -> Result<String, String> {
    if !tag_ada {
        return Ok(versi_repo.trim().to_string());
    }
    let masih_bisa_dilanjutkan =
        head_pada_tag && (!rilis_utuh || biner_terpasang != Some(versi_repo.trim()));
    if masih_bisa_dilanjutkan {
        return Ok(versi_repo.trim().to_string());
    }
    versi_berikut(versi_repo, tag_terpakai)
}

/// Ringkasan `git log --oneline` untuk badan rilis. Dibatasi 20 baris supaya catatan tetap
/// terbaca di halaman rilis.
pub fn ringkas_catatan(log: &str) -> String {
    const JUDUL: [&str; 5] = ["Fitur", "Perbaikan", "Performa", "Dokumentasi", "Lainnya"];
    let mut kelompok: [Vec<String>; 5] = Default::default();
    let mut sisa = 20;
    for baris in log.lines().map(str::trim).filter(|b| !b.is_empty()) {
        let pesan = baris
            .split_once(' ')
            .map(|(_, s)| s.trim())
            .unwrap_or(baris);
        if pesan.is_empty()
            || pesan.starts_with("chore(rilis)")
            || pesan.starts_with("chore(release)")
        {
            continue;
        }
        if sisa == 0 {
            break;
        }
        sisa -= 1;
        let jenis = pesan.split([':', '(']).next().unwrap_or("");
        let idx = match jenis {
            "feat" => 0,
            "fix" => 1,
            "perf" => 2,
            "docs" => 3,
            _ => 4,
        };
        kelompok[idx].push(format!("- {pesan}"));
    }
    JUDUL
        .iter()
        .zip(kelompok.iter())
        .filter(|(_, isi)| !isi.is_empty())
        .map(|(judul, isi)| format!("#### {judul}\n{}", isi.join("\n")))
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// Perubahan di dalam rilis ini menyentuh `web/`? Hanya itu yang memaksa build ulang
/// dashboard.
pub fn menyentuh_web(daftar_berkas: &str) -> bool {
    daftar_berkas
        .lines()
        .any(|b| b.trim_start().starts_with("web/"))
}

/// Token GitHub: dari env dulu, lalu `~/.git-credentials` (`https://user:token@host`).
pub fn token_github(env_token: Option<String>, isi_credentials: Option<&str>) -> Option<String> {
    if let Some(t) = env_token {
        if !t.trim().is_empty() {
            return Some(t.trim().to_string());
        }
    }
    for baris in isi_credentials?.lines() {
        let kolom: Vec<&str> = baris.trim().split(':').collect();
        if kolom.len() >= 3 {
            let token = kolom[2].split('@').next().unwrap_or("").trim();
            if !token.is_empty() {
                return Some(token.to_string());
            }
        }
    }
    None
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

/// Build linux/windows butuh target rustup-nya; Docker hanya jalur alternatif (image builder).
/// macOS dibangun terpisah di mesin Mac lewat `scripts/build-macos-release.sh`.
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

fn commit_dari_tag(akar: &Path, tag: &str) -> Option<String> {
    git(akar, &["rev-parse", &format!("{tag}^{{commit}}")]).ok()
}

/// Semua tag `vX.Y.Z` yang sudah dipakai, di lokal maupun di remote.
fn tag_terpakai(akar: &Path) -> Result<Vec<String>, String> {
    let mut daftar: Vec<String> = Vec::new();
    for keluaran in [
        git(akar, &["tag", "--list", "v*"])?,
        git(akar, &["ls-remote", "--tags", "origin"])?,
    ] {
        for baris in keluaran.lines() {
            let tag = baris.rsplit("refs/tags/").next().unwrap_or("").trim();
            if !tag.is_empty() && naikkan_patch(tag.trim_start_matches('v')).is_ok() {
                daftar.push(tag.to_string());
            }
        }
    }
    daftar.sort();
    daftar.dedup();
    Ok(daftar)
}

/// Rilis lengkap = cek-rilis lolos dengan `AUTORE_CEK_WAJIB=1` (tanpa itu rilis yang belum
/// terbit dianggap "dilewati" dan lolos diam-diam).
fn rilis_lengkap(p: &dyn Penjalankan, akar: &Path, tag: &str) -> bool {
    let argv = ["bash", "scripts/cek-rilis.sh", tag]
        .map(str::to_string)
        .to_vec();
    matches!(
        p.jalankan(&argv, akar, &[("AUTORE_CEK_WAJIB", "1")]),
        Ok((0, _))
    )
}

fn versi_terpasang(p: &dyn Penjalankan, akar: &Path) -> Option<String> {
    let argv = [AUTORE_PRODUKSI, "--version"].map(str::to_string).to_vec();
    let (kode, keluaran) = p.jalankan(&argv, akar, &[]).ok()?;
    if kode != 0 {
        return None;
    }
    versi_dari_keluaran(&keluaran)
}

fn rustup_targets() -> Option<String> {
    let out = Command::new("rustup")
        .args(["target", "list", "--installed"])
        .output()
        .ok()?;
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
    nama.iter().any(|n| {
        std::env::var(n)
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false)
    })
}

fn kredensial_git_ada(akar: &Path) -> bool {
    git(akar, &["config", "--get", "credential.helper"])
        .map(|h| h.contains("store"))
        .unwrap_or(false)
        && fs::metadata(dirs_home().join(".git-credentials"))
            .map(|m| m.is_file())
            .unwrap_or(false)
}

fn dirs_home() -> PathBuf {
    std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn stempel_waktu() -> String {
    Command::new("date")
        .arg("-u")
        .arg("+%Y%m%dT%H%M%SZ")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|| "cadangan".to_string())
}

/// Skrip catatan rilis dijalankan lewat `python3 -c` (argv, bukan shell) supaya tidak ada
/// placeholder yang perlu disubstitusi shell.
const SKRIP_CATATAN: &str = r#"
import json, os, urllib.request
api = os.environ["AUTORE_GITHUB_API"].rstrip("/")
repo = os.environ["AUTORE_REPO"]
tag = os.environ["AUTORE_TAG"]
token = os.environ["GITHUB_TOKEN"].strip()
if not token:
    raise SystemExit("ERROR: GITHUB_TOKEN kosong")
headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}


def call(url, method="GET", data=None):
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"{}")


# Update rilis hanya menerima id numerik: PATCH /releases/tags/<tag> menjawab 404
# (kejadian rilis v0.6.53), jadi id-nya diambil dulu.
rel = call(f"{api}/repos/{repo}/releases/tags/{tag}")
call(
    f"{api}/repos/{repo}/releases/{rel['id']}",
    "PATCH",
    json.dumps({"body": os.environ["AUTORE_BODY"]}).encode(),
)
print(f"catatan rilis {tag} diperbarui")
"#;

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// Penjalankan palsu: mencatat urutan dan bisa dibuat gagal di langkah tertentu.
    struct Palsu {
        catatan: RefCell<Vec<String>>,
        envs: RefCell<Vec<Vec<(String, String)>>>,
        gagal_di: usize,
    }

    impl Palsu {
        fn baru(gagal_di: usize) -> Self {
            Self {
                catatan: RefCell::new(Vec::new()),
                envs: RefCell::new(Vec::new()),
                gagal_di,
            }
        }

        fn perintah(&self) -> Vec<String> {
            self.catatan.borrow().clone()
        }

        fn env_perintah(&self, urutan: usize) -> Vec<(String, String)> {
            self.envs.borrow()[urutan].clone()
        }
    }

    impl Penjalankan for Palsu {
        fn jalankan(
            &self,
            argv: &[String],
            _dir: &Path,
            _env: &[(&str, &str)],
        ) -> Result<(i32, String), String> {
            self.envs.borrow_mut().push(
                _env.iter()
                    .map(|(k, v)| (k.to_string(), v.to_string()))
                    .collect(),
            );
            let mut catatan = self.catatan.borrow_mut();
            catatan.push(argv.join(" "));
            let urutan = catatan.len() - 1;
            if urutan == self.gagal_di {
                return Ok((1, "kesalahan buatan".to_string()));
            }
            Ok((0, String::new()))
        }
    }

    const CARGO: &str = "[package]\nname = \"autore\"\nversion = \"0.6.52\"\nedition = \"2021\"\n\n[dependencies]\nclap = { version = \"4.5\", features = [\"derive\"] }\n";

    #[test]
    fn versi_dibaca_dari_cargo_toml() {
        assert_eq!(versi_dari_cargo(CARGO).as_deref(), Some("0.6.52"));
    }

    #[test]
    fn cargo_toml_tanpa_versi_ditolak() {
        assert_eq!(versi_dari_cargo("[package]\nname = \"autore\"\n"), None);
    }

    /// Menimpa versi dependensi akan merusak build: hanya versi paket yang boleh berubah.
    #[test]
    fn ganti_versi_tidak_menyentuh_dependensi() {
        let baru = ganti_versi_cargo(CARGO, "0.6.53").unwrap();
        assert!(baru.contains("version = \"0.6.53\""), "{baru}");
        assert!(
            baru.contains("clap = { version = \"4.5\""),
            "versi dependensi berubah: {baru}"
        );
        assert_eq!(
            baru.matches("0.6.53").count(),
            1,
            "hanya satu baris berubah: {baru}"
        );
        assert!(baru.ends_with('\n'), "newline akhir dipertahankan");
    }

    /// Rilis resmi wajib menyertakan aset macOS, sedangkan pipeline CI repo biasa tidak.
    #[test]
    fn build_rilis_mewajibkan_aset_macos() {
        let p = Palsu::baru(usize::MAX);
        let err = build(&p, Path::new("/tmp"), "99.99.99").unwrap_err();
        assert!(err.contains("autore-macos-aarch64"), "{err}");
        let env = p.env_perintah(0);
        assert!(
            env.contains(&("WAJIB_ASSET_MACOS".to_string(), "1".to_string())),
            "{env:?}"
        );
    }

    #[test]
    fn ganti_versi_tanpa_calon_gagal() {
        assert!(ganti_versi_cargo("[package]\nname = \"autore\"\n", "0.6.53").is_err());
    }

    #[test]
    fn lock_dibaca_per_paket() {
        let lock = "version = 4\n\n[[package]]\nname = \"ahash\"\nversion = \"0.8.11\"\n\n[[package]]\nname = \"autore\"\nversion = \"0.6.52\"\n";
        assert!(lock_memuat_versi(lock, "0.6.52"));
        assert!(!lock_memuat_versi(lock, "0.6.53"));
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

    /// Langkah yang sudah tuntas dilewati, langkah yang belum diselesaikan dilanjutkan —
    /// tapi hanya selama pohon masih di commit yang di-tag.
    #[test]
    fn versi_untuk_memilih_lanjut_atau_naik() {
        let terpakai = ["v0.6.53".to_string()];
        let pilih = |tag_ada: bool, utuh: bool, head_pada_tag: bool, biner: Option<&str>| {
            versi_untuk("0.6.53", tag_ada, utuh, head_pada_tag, biner, &terpakai).unwrap()
        };
        assert_eq!(pilih(false, false, false, None), "0.6.53", "rilis baru");
        assert_eq!(
            pilih(true, true, true, Some("0.6.53")),
            "0.6.54",
            "terbit dan terpasang -> nomor berikutnya"
        );
        assert_eq!(
            pilih(true, true, true, Some("0.6.52")),
            "0.6.53",
            "belum terpasang -> lanjutkan pasang"
        );
        assert_eq!(
            pilih(true, false, true, None),
            "0.6.53",
            "unggah belum beres -> lanjutkan"
        );
        assert_eq!(
            pilih(true, true, false, Some("0.6.52")),
            "0.6.54",
            "pohon sudah maju sesudah tag -> aset lama tidak mewakili pohon, terbitkan baru"
        );
    }

    #[test]
    fn versi_berikut_melewati_tag_yang_sudah_ada() {
        let terpakai = ["v0.6.52".to_string(), "v0.6.53".to_string()];
        assert_eq!(versi_berikut("0.6.52", &terpakai).unwrap(), "0.6.54");
        assert_eq!(versi_berikut("0.6.52", &[]).unwrap(), "0.6.52");
        assert_eq!(
            versi_berikut("0.6.52", &["v0.7.0".to_string()]).unwrap(),
            "0.6.52",
            "tag lain tidak menghalangi"
        );
    }

    #[test]
    fn versi_dibaca_dari_keluaran_version() {
        assert_eq!(
            versi_dari_keluaran("autore 0.6.53\n").as_deref(),
            Some("0.6.53")
        );
        assert_eq!(
            versi_dari_keluaran("autore v1.2.3").as_deref(),
            Some("1.2.3")
        );
        assert_eq!(versi_dari_keluaran(""), None);
        assert_eq!(versi_dari_keluaran("kesalahan"), None);
    }

    #[test]
    fn catatan_rilis_dibatasi_dua_puluh_baris() {
        let log: String = (1..=30)
            .map(|i| format!("abc{i} feat: fitur {i}\n"))
            .collect();
        let catatan = ringkas_catatan(&log);
        assert_eq!(catatan.matches("- ").count(), 20);
        assert!(catatan.contains("- feat: fitur 1"));
        assert!(!catatan.contains("fitur 21"));
    }

    #[test]
    fn catatan_rilis_melewati_baris_kosong() {
        assert_eq!(ringkas_catatan("a\n\n  \nb\n"), "#### Lainnya\n- a\n- b");
    }

    #[test]
    fn catatan_rilis_membuang_commit_rilis_dan_berkelompok() {
        let log =
            "aaa feat(init): tambah deteksi\nbbb chore(rilis) v0.6.72\nccc fix: perbaiki port\n";
        assert_eq!(
            ringkas_catatan(log),
            "#### Fitur\n- feat(init): tambah deteksi\n\n#### Perbaikan\n- fix: perbaiki port"
        );
    }

    #[test]
    fn perubahan_web_yang_memaksa_build_dashboard() {
        assert!(menyentuh_web(
            "cli/Cargo.toml\nweb/apps/dashboard/app/page.tsx\n"
        ));
        assert!(!menyentuh_web("cli/Cargo.toml\nscripts/deploy-web.sh\n"));
        assert!(!menyentuh_web(""));
    }

    #[test]
    fn token_diambil_dari_env_lalu_credentials() {
        let kred = "https://tugure-git-intern:ghp_rahasia@github.com\n";
        assert_eq!(
            token_github(Some("ghp_env".into()), Some(kred)).as_deref(),
            Some("ghp_env")
        );
        assert_eq!(
            token_github(None, Some(kred)).as_deref(),
            Some("ghp_rahasia")
        );
        assert_eq!(
            token_github(Some("  ".into()), Some(kred)).as_deref(),
            Some("ghp_rahasia")
        );
        assert_eq!(token_github(None, Some("baris ngawur\n")), None);
        assert_eq!(token_github(None, None), None);
    }

    #[test]
    fn akar_repo_dicari_ke_atas() {
        let tmp = tempfile::TempDir::new().unwrap();
        let dalam = tmp.path().join("cli");
        fs::create_dir_all(&dalam).unwrap();
        fs::write(dalam.join("Cargo.toml"), CARGO).unwrap();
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
        assert!(
            galat.contains("sampah.rs"),
            "pesan harus menyebut berkasnya: {galat}"
        );
        assert!(periksa_pohon_bersih("").is_ok());
    }

    #[test]
    fn rilis_hanya_dari_main() {
        assert!(periksa_cabang("main", "abc", Some("abc")).is_ok());
        assert!(
            periksa_cabang("", "abc", Some("abc")).is_ok(),
            "detached HEAD di main boleh"
        );
        let galat = periksa_cabang("fitur-x", "abc", Some("def")).unwrap_err();
        assert!(
            galat.contains("fitur-x"),
            "pesan harus menyebut cabangnya: {galat}"
        );
    }

    #[test]
    fn tag_yang_sudah_dipakai_ditolak() {
        let galat = periksa_tag("v0.6.52", true).unwrap_err();
        assert!(galat.contains("v0.6.52"));
        assert!(periksa_tag("v0.6.53", false).is_ok());
    }

    #[test]
    fn toolchain_kurang_ditolak_kecuali_ada_docker() {
        let lengkap =
            "x86_64-unknown-linux-gnu\nx86_64-unknown-linux-musl\nx86_64-pc-windows-gnu\n";
        assert!(periksa_toolchain(lengkap, false).is_ok());
        let kurang = "x86_64-unknown-linux-gnu\n";
        assert!(periksa_toolchain(kurang, false).is_err());
        assert!(
            periksa_toolchain(kurang, true).is_ok(),
            "Docker menggantikan target rustup"
        );
    }

    #[test]
    fn kredensial_wajib_ada() {
        assert!(periksa_kredensial(true, false).is_ok());
        assert!(periksa_kredensial(false, true).is_ok());
        assert!(periksa_kredensial(false, false).is_err());
    }

    #[test]
    fn gerbang_lengkap_urutan_tes_lalu_clippy_lalu_dokumentasi() {
        let p = Palsu::baru(usize::MAX);
        let dilalui = gerbang_tes(&p, Path::new("/tmp")).unwrap();
        assert_eq!(dilalui.len(), 3);
        assert!(
            dilalui[0].contains("test"),
            "unit tes harus lebih dulu: {dilalui:?}"
        );
        assert!(dilalui[1].contains("clippy"), "clippy kedua: {dilalui:?}");
        assert!(
            dilalui[2].contains("check-content"),
            "dokumentasi terakhir: {dilalui:?}"
        );
        assert_eq!(p.perintah().len(), 3, "tidak boleh ada perintah tambahan");
    }

    /// Kegagalan gerbang harus menghentikan perintah: menjalankan clippy sesudah unit tes
    /// gagal hanya menghabiskan waktu sebelum rilis dibatalkan.
    #[test]
    fn gerbang_berhenti_di_kegagalan_pertama() {
        let p = Palsu::baru(0);
        let galat = gerbang_tes(&p, Path::new("/tmp")).unwrap_err();
        assert!(
            galat.contains("cargo test"),
            "pesan harus memuat perintah gagal: {galat}"
        );
        assert!(
            galat.contains("Jalankan ulang"),
            "pesan harus bisa diulang manusia: {galat}"
        );
        assert_eq!(p.perintah().len(), 1, "langkah sesudahnya tidak dijalankan");
    }

    #[test]
    fn gerbang_gagal_di_clippy_tidak_menyentuh_dokumentasi() {
        let p = Palsu::baru(1);
        assert!(gerbang_tes(&p, Path::new("/tmp")).is_err());
        let catatan = p.perintah();
        assert_eq!(catatan.len(), 2);
        assert!(catatan[1].contains("clippy"));
    }

    /// Versi harus tertulis di kedua berkas sebelum commit: kalau tidak, commit versi
    /// menunjuk Cargo.toml baru dengan lock lama.
    #[test]
    fn tulis_versi_menyegarkan_cargo_toml_dan_lock() {
        let tmp = tempfile::TempDir::new().unwrap();
        fs::create_dir_all(tmp.path().join("cli")).unwrap();
        fs::write(tmp.path().join(CARGO_TOML), CARGO).unwrap();
        let lock = "[[package]]\nname = \"autore\"\nversion = \"0.6.52\"\n";
        fs::write(tmp.path().join(CARGO_LOCK), lock).unwrap();

        // Tanpa cargo sungguhan: tiru efek `cargo update` menulis lock baru.
        struct SegarkanLock;
        impl Penjalankan for SegarkanLock {
            fn jalankan(
                &self,
                argv: &[String],
                dir: &Path,
                _env: &[(&str, &str)],
            ) -> Result<(i32, String), String> {
                let baris = argv.join(" ");
                assert!(baris.contains("cargo update"), "{baris}");
                assert!(baris.contains("--manifest-path cli/Cargo.toml"), "{baris}");
                assert!(baris.contains("-p autore --offline"), "{baris}");
                fs::write(
                    dir.join(CARGO_LOCK),
                    "[[package]]\nname = \"autore\"\nversion = \"0.6.53\"\n",
                )
                .unwrap();
                Ok((0, String::new()))
            }
        }

        tulis_versi(&SegarkanLock, tmp.path(), "0.6.53").unwrap();
        let toml = fs::read_to_string(tmp.path().join(CARGO_TOML)).unwrap();
        assert_eq!(versi_dari_cargo(&toml).as_deref(), Some("0.6.53"));
        assert!(
            toml.contains("version = \"4.5\""),
            "dependensi tidak tersentuh: {toml}"
        );
        let lock = fs::read_to_string(tmp.path().join(CARGO_LOCK)).unwrap();
        assert!(lock_memuat_versi(&lock, "0.6.53"));
    }

    /// Lock yang tidak cocok = commit versi yang tidak bisa dibangun ulang. Harus berhenti.
    #[test]
    fn tulis_versi_berhenti_kalau_lock_tidak_cocok() {
        let tmp = tempfile::TempDir::new().unwrap();
        fs::create_dir_all(tmp.path().join("cli")).unwrap();
        fs::write(tmp.path().join(CARGO_TOML), CARGO).unwrap();
        fs::write(
            tmp.path().join(CARGO_LOCK),
            "[[package]]\nname = \"autore\"\nversion = \"0.6.52\"\n",
        )
        .unwrap();
        let p = Palsu::baru(usize::MAX); // `cargo update` tidak mengubah apa pun
        let galat = tulis_versi(&p, tmp.path(), "0.6.53").unwrap_err();
        assert!(galat.contains("Cargo.lock"), "{galat}");
    }

    #[test]
    fn commit_lalu_push_urutan_benar() {
        let tmp = tempfile::TempDir::new().unwrap();
        let p = Palsu::baru(usize::MAX);
        commit_dan_push(&p, tmp.path(), "0.6.53").unwrap();
        let perintah = p.perintah();
        assert_eq!(perintah[0], "git add cli/Cargo.toml cli/Cargo.lock");
        assert!(
            perintah[1].contains("git commit -m chore(rilis) v0.6.53"),
            "{perintah:?}"
        );
        assert_eq!(perintah[2], "git push origin main");
        assert_eq!(perintah.len(), 3);
    }

    /// Gagal push harus menyebut sisa langkah: rilis yang setengah jalan lebih berbahaya
    /// daripada rilis yang batal.
    #[test]
    fn gagal_push_memberi_langkah_lanjutan() {
        let tmp = tempfile::TempDir::new().unwrap();
        let galat = commit_dan_push(&Palsu::baru(2), tmp.path(), "0.6.53").unwrap_err();
        assert!(galat.contains("git push origin main"), "{galat}");
        assert!(
            galat.contains("autore rilis"),
            "pesan harus menyebut cara melanjutkan: {galat}"
        );
    }

    /// Verifikasi wajib memaksa cek-rilis: tanpa AUTORE_CEK_WAJIB=1, rilis yang belum
    /// terbit dianggap "dilewati" dan langkah ini lolos tanpa memeriksa apa pun.
    #[test]
    fn verifikasi_memaksa_cek_rilis_wajib() {
        struct Rekam;
        impl Penjalankan for Rekam {
            fn jalankan(
                &self,
                argv: &[String],
                _dir: &Path,
                env: &[(&str, &str)],
            ) -> Result<(i32, String), String> {
                assert!(argv.join(" ").contains("cek-rilis.sh v0.6.53"), "{argv:?}");
                assert!(
                    env.iter()
                        .any(|(k, v)| *k == "AUTORE_CEK_WAJIB" && *v == "1"),
                    "cek-rilis harus dipaksa wajib: {env:?}"
                );
                Ok((1, "berhenti di cek-rilis".to_string()))
            }
        }
        let tmp = tempfile::TempDir::new().unwrap();
        let galat = verifikasi(&Rekam, tmp.path(), "0.6.53").unwrap_err();
        assert!(galat.contains("memeriksa aset rilis"), "{galat}");
    }

    /// Aset harus lengkap sebelum diunggah — mengunggah setengah aset membuat `autore
    /// update` di semua mesin gagal.
    #[test]
    fn build_berhenti_kalau_aset_tidak_lengkap() {
        // Versi yang tidak mungkin ada: tes ini tidak boleh bergantung isi ~/autore-aset.
        let galat = build(&Palsu::baru(usize::MAX), Path::new("/tmp"), "99.99.99").unwrap_err();
        assert!(galat.contains("aset belum lengkap"), "{galat}");
        assert!(
            galat.contains("SHA256SUMS"),
            "pesan harus menyebut aset yang kurang: {galat}"
        );
        assert!(
            galat.contains("autore-aset"),
            "aset harus di luar pohon repo supaya satpam pre-commit tidak memindai biner: {galat}"
        );
    }

    #[test]
    fn dashboard_hanya_dibangun_ulang_kalau_web_berubah() {
        let tmp = tempfile::TempDir::new().unwrap();
        fs::create_dir_all(tmp.path().join(".git")).unwrap();
        fs::write(tmp.path().join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        // `git diff` pada direktori non-repo gagal → dianggap tidak menyentuh web/.
        let p = Palsu::baru(usize::MAX);
        dashboard(&p, tmp.path(), "HEAD~1", "0.6.53").unwrap();
        assert!(
            p.perintah().is_empty(),
            "tidak boleh build dashboard: {:?}",
            p.perintah()
        );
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
        assert!(pos("tulis versi") < pos("gerbang tes"));
        assert!(pos("gerbang tes") < pos("commit"));
        assert!(pos("commit") < pos("build"));
        assert!(pos("build") < pos("unggah"));
        assert!(pos("unggah") < pos("verifikasi"));
        assert!(pos("verifikasi") < pos("catatan"));
        assert!(pos("verifikasi") < pos("pasang biner"));
        assert!(pos("pasang biner") < pos("dashboard"));
        assert_eq!(LANGKAH.last().copied(), Some("ringkasan"));
    }
}

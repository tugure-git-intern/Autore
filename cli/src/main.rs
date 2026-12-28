mod active;
mod admin;
mod cabang;
mod connect;
mod console;
mod dev;
mod doctor;
mod external;
mod github;
mod hapus;
mod hooks;
mod jenkins;
mod kebijakan;
mod kunci_kerja;
mod launcher;
mod ledger;
mod lingkungan;
mod pindai;
mod pipeline_identity;
mod pipeline_record;
mod port;
mod progress;
mod rahasia;
mod release;
mod rilis;
mod runs;
mod sbom;
mod scanner;
mod status;
mod tandatangan;
mod templates;
mod tui;
mod updater;
mod workspace;

use clap::{FromArgMatches, Parser, Subcommand};
use colored::Colorize;
use inquire::ui::{Color, RenderConfig, StyleSheet, Styled};
use inquire::{Confirm, CustomType, Password, PasswordDisplayMode, Select, Text};
use std::io::IsTerminal;
use std::path::PathBuf;
use std::process;
use templates::{
    generate_project_files_dengan_health, validate_app_name, validate_org_name, InitConfig,
    TechStack, PATH_HEALTH_BAWAAN,
};

#[derive(Parser)]
#[command(
    name = "autore",
    version = env!("AUTORE_VERSION"),
    about = "Autore — alat DevSecOps & CI/CD untuk tim",
    // clap menulis teks bawaan ini dalam bahasa Inggris; seluruh bantuan lain
    // berbahasa Indonesia, jadi tiga baris ini ikut diterjemahkan.
    help_template = "{about-with-newline}\nPemakaian: {usage}\n\n{subcommands}\nOpsi:\n{options}{after-help}",
    after_help = "Alias: in=init, doc=doctor, dep=deploy, qs=quick-start, st=status.\nContoh: autore doctor --bersihkan"
)]
struct Cli {
    #[command(subcommand)]
    command: Option<Commands>,
}

fn claude_render_config() -> RenderConfig<'static> {
    let orange = Color::Rgb {
        r: 217,
        g: 119,
        b: 87,
    };
    RenderConfig::default_colored()
        .with_prompt_prefix(Styled::new("●").with_fg(orange))
        .with_highlighted_option_prefix(Styled::new("◉").with_fg(orange))
        .with_unhighlighted_option_prefix(Styled::new("○").with_fg(Color::DarkGrey))
        .with_selected_option(Some(StyleSheet::new().with_fg(orange)))
        .with_answer(StyleSheet::new().with_fg(orange))
        .with_help_message(StyleSheet::new().with_fg(Color::DarkGrey))
}

// Palet oranye terakota khas Claude CLI (#D97757 / RGB 217, 119, 87).
// Menggunakan raw ANSI 24-bit (\x1b[38;2;R;G;Bm) agar tetap tampil oranye Claude
// saat dijalankan lewat SSH (tanpa downgrade ke 16-color kuning oleh crate colored).
// Barisnya dipakai bersama TUI (banner tengah atas) — satu sumber kebenaran.
fn print_ascii_banner() {
    println!();
    for (line, (r, g, b)) in tui::BANNER {
        println!("\x1b[38;2;{r};{g};{b}m{line}\x1b[0m");
    }
    println!(
        " \x1b[38;2;217;119;87m●\x1b[0m \x1b[38;2;217;119;87mDevSecOps & CI/CD Platform Tooling — v{}\x1b[0m",
        env!("AUTORE_VERSION")
    );
    println!();
}

pub fn is_autore_project_dir(dir: &std::path::Path) -> bool {
    dir.join(".git").exists() || dir.join("Dockerfile").exists() || dir.join("Jenkinsfile").exists()
}

pub fn has_existing_pipeline_files(dir: &std::path::Path) -> bool {
    dir.join("Dockerfile").exists()
        || dir.join("Jenkinsfile").exists()
        || dir.join(".dockerignore").exists()
}

/// Laporan pindai proyek sebelum Autore menulis apa pun (permintaan notulen 10
/// Des: "saat autore init, tambahkan scanning project"). Dipakai jalur
/// interaktif dan non-interaktif supaya keluarannya sama: berkas pipeline yang
/// sudah ada dipakai apa adanya, stack apa yang terdeteksi, dan — kalau
/// Jenkinsfile lama memakai port lain — angkanya disebut supaya pemilik
/// aplikasi lama tahu sebelum menjalankan deploy.
fn cetak_pengingat_versi() {
    if let Some(pesan) = updater::cek_versi_baru() {
        println!("\n  {pesan}");
    }
}

fn cetak_pindai(dir: &std::path::Path, deploy_port: u16) {
    let hasil = pindai::pindai(dir);
    println!("\n{} Pindai {}", "·".cyan().bold(), dir.display());
    for baris in hasil.laporan() {
        println!("  • {baris}");
    }
    if let Some(port) = hasil.port_jenkinsfile {
        if port == deploy_port {
            println!("  • Port deploy Jenkinsfile {port} sama dengan pesanan server.");
        } else {
            println!(
                "  • Port deploy Jenkinsfile {port} bukan pesanan server {deploy_port}: berkas lama \
                 tidak diubah, jadi samakan angkanya dulu (atau timpa dengan --force)."
            );
        }
    }
}

/// Berkas penanda proyek: isinya bisa nol kode (mis. `package.json` saja), tapi
/// keberadaannya berarti folder ini memang proyek, bukan folder kosong.
const BERKAS_PENANDA: [&str; 6] = [
    "package.json",
    "pom.xml",
    "build.gradle",
    "go.mod",
    "requirements.txt",
    "pyproject.toml",
];

/// Folder belum punya kode aplikasi sama sekali.
///
/// Yang dihitung "kode" hanya berkas berekstensi kode (lihat `EKSTENSI_KODE`) atau
/// berkas penanda proyek. Direktori kosong, `README`, `.gitignore`, dan folder lain
/// (mis. `autore-workspace`) **bukan** kode: dulu satu direktori kosong saja sudah
/// membuat Autore mengira repo ini berisi aplikasi, sehingga tawaran kode contoh
/// tidak muncul dan yang tampil justru `PERINGATAN_HEALTH`.
pub fn tanpa_kode_aplikasi(dir: &std::path::Path) -> bool {
    !punya_kode_aplikasi(dir)
}

/// Kebalikan dari `tanpa_kode_aplikasi`: ada minimal satu berkas kode/penanda proyek.
/// Repo besar (lebih dari 2.000 entri) dianggap sudah punya kode: lebih baik tidak
/// menawarkan contoh daripada menulis berkas contoh ke repo orang.
fn punya_kode_aplikasi(dir: &std::path::Path) -> bool {
    let mut tumpukan = vec![dir.to_path_buf()];
    let mut diperiksa = 0usize;
    while let Some(kini) = tumpukan.pop() {
        let Ok(entries) = std::fs::read_dir(&kini) else {
            continue;
        };
        for entri in entries.filter_map(Result::ok) {
            diperiksa += 1;
            if diperiksa > 2_000 {
                return true;
            }
            let nama = entri.file_name().to_string_lossy().to_lowercase();
            let path = entri.path();
            let Ok(meta) = std::fs::metadata(&path) else {
                continue;
            };
            if meta.is_dir() {
                if !FOLDER_DILEWATI.contains(&nama.as_str()) {
                    tumpukan.push(path);
                }
                continue;
            }
            if BERKAS_PENANDA.contains(&nama.as_str()) {
                return true;
            }
            let ekstensi = path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if EKSTENSI_KODE.contains(&ekstensi.as_str()) && !nama_file_test(&nama) {
                return true;
            }
        }
    }
    false
}

/// Cetak peringatan kalau folder tujuan belum berisi kode aplikasi.
pub fn peringatkan_folder_kosong(dir: &std::path::Path) {
    if tanpa_kode_aplikasi(dir) {
        println!(
            "  {} Folder ini belum berisi kode aplikasi. Pipeline tetap jalan sampai image dibuat, tapi tahap deploy akan ditolak sampai ada aplikasi yang bisa dijalankan.",
            "i".yellow().bold()
        );
    } else if let Some(path) = path_health(dir) {
        if path != PATH_HEALTH_BAWAAN {
            println!(
                "  {} Endpoint health terdeteksi: {path} (dipakai pipeline untuk gate deploy)",
                "i".yellow().bold()
            );
        }
    } else {
        println!("PERINGATAN_HEALTH: {PERINGATAN_HEALTH}");
    }
}

/// Keputusan soal kode contoh: dari flag, atau perlu ditanya karena folder kosong.
#[derive(Debug, PartialEq, Eq)]
enum KeputusanKode {
    Tulis,
    Lewati,
    Tanya,
}

/// Aturan tanpa interaksi: flag menang; tanpa flag hanya bertanya kalau folder memang
/// belum berisi kode aplikasi dan sesi ini boleh bertanya (TTY). Sesi non-interaktif
/// (skrip/CI) tidak boleh menggantung menunggu jawaban yang tak akan datang.
fn putuskan_kode_contoh(
    pilihan: Option<&str>,
    boleh_tanya: bool,
    folder_kosong: bool,
) -> Result<KeputusanKode, String> {
    if let Some(p) = pilihan {
        return match p.trim().to_lowercase().as_str() {
            "contoh" => Ok(KeputusanKode::Tulis),
            "kosong" => Ok(KeputusanKode::Lewati),
            lain => Err(format!(
                "Pilihan kode '{lain}' tidak dikenal. Pakai: contoh atau kosong"
            )),
        };
    }
    if boleh_tanya && folder_kosong {
        Ok(KeputusanKode::Tanya)
    } else {
        Ok(KeputusanKode::Lewati)
    }
}

/// Tulis kode contoh kalau dipilih atau dijawab ya. `tulis_kode_contoh` tidak pernah
/// menimpa berkas yang sudah ada, jadi folder berisi aplikasi sendiri tetap aman.
fn tawarkan_kode_contoh(
    dir: &std::path::Path,
    stack: TechStack,
    pilihan: Option<&str>,
    boleh_tanya: bool,
) -> Result<Vec<&'static str>, String> {
    let keputusan = putuskan_kode_contoh(pilihan, boleh_tanya, tanpa_kode_aplikasi(dir))?;
    let tulis = match keputusan {
        KeputusanKode::Tulis => true,
        KeputusanKode::Lewati => false,
        KeputusanKode::Tanya => ui_ask_confirm(
            "Folder ini belum berisi kode aplikasi. Buatkan sekalian kode contoh yang sudah punya pintu health?",
            true,
        ) == Some(true),
    };
    if !tulis {
        return Ok(Vec::new());
    }
    templates::tulis_kode_contoh(dir, stack).map_err(|e| format!("Gagal menulis kode contoh: {e}"))
}

pub const PERINGATAN_HEALTH: &str = "Repo ini belum punya endpoint health yang dikenal Autore (/actuator/health, /healthz, /health, /ping). Deploy akan gagal di tahap 10 sampai aplikasi menjawab path health dengan JSON status \"ok\" (Spring Actuator: \"UP\") di port bawaan stack. Tambahkan route health di aplikasi, atau jalankan init dengan --health-path <path> kalau path-mu lain. Uji manual: curl -i http://127.0.0.1:<port>/health.";

const EKSTENSI_KODE: [&str; 9] = ["py", "js", "jsx", "ts", "tsx", "mjs", "cjs", "java", "go"];
const FOLDER_DILEWATI: [&str; 9] = [
    ".git",
    "node_modules",
    "target",
    "vendor",
    "dist",
    "build",
    "tests",
    "test",
    "__tests__",
];

/// Nama file test: menembak `/health` bukan bukti aplikasinya menyediakan endpoint itu.
fn nama_file_test(nama: &str) -> bool {
    nama.starts_with("test_")
        || nama.contains("_test.")
        || nama.contains(".test.")
        || nama.contains(".spec.")
}

/// Path health yang dikenal Autore, urut prioritas. Framework besar sudah punya
/// endpoint sendiri (Spring Actuator `/actuator/health`, Kubernetes `/healthz`),
/// jadi pipeline harus memakai path yang benar-benar ada di kode.
pub const PATH_HEALTH_DIKENAL: [&str; 4] = ["/actuator/health", "/healthz", "/health", "/ping"];

/// Cari path health yang benar-benar dipakai kode repo. Statis: tidak menjalankan
/// kode, tidak jaringan. Prioritas mengikuti `PATH_HEALTH_DIKENAL`.
/// Dokumentasi, file test, folder dependensi, dan berkas > 512 KiB tidak dihitung;
/// berhenti setelah 2.000 berkas dibaca supaya repo besar tidak menahan connect.
pub fn path_health(dir: &std::path::Path) -> Option<&'static str> {
    let mut tumpukan = vec![dir.to_path_buf()];
    let mut dibaca = 0usize;
    let mut ketemu = [false; PATH_HEALTH_DIKENAL.len()];
    while let Some(kini) = tumpukan.pop() {
        let Ok(entries) = std::fs::read_dir(&kini) else {
            continue;
        };
        for entri in entries.filter_map(Result::ok) {
            let path = entri.path();
            let nama = entri.file_name().to_string_lossy().to_lowercase();
            let Ok(meta) = std::fs::metadata(&path) else {
                continue;
            };
            if meta.is_dir() {
                if !FOLDER_DILEWATI.contains(&nama.as_str()) {
                    tumpukan.push(path);
                }
                continue;
            }
            let ekstensi = path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if !EKSTENSI_KODE.contains(&ekstensi.as_str())
                || nama_file_test(&nama)
                || meta.len() > 512 * 1024
            {
                continue;
            }
            if dibaca >= 2_000 {
                break;
            }
            let Ok(isi) = std::fs::read_to_string(&path) else {
                continue;
            };
            dibaca += 1;
            for (i, kandidat) in PATH_HEALTH_DIKENAL.iter().enumerate() {
                if isi.contains(kandidat) {
                    ketemu[i] = true;
                }
            }
            if ketemu.iter().all(|k| *k) {
                break;
            }
        }
        if ketemu.iter().all(|k| *k) {
            break;
        }
    }
    PATH_HEALTH_DIKENAL
        .iter()
        .zip(ketemu)
        .find(|(_, k)| *k)
        .map(|(p, _)| *p)
}

/// Apakah repo punya endpoint health yang dikenal (dipakai peringatan dini).
pub fn punya_endpoint_health(dir: &std::path::Path) -> bool {
    path_health(dir).is_some()
}

/// Validasi path health dari `--health-path`. Harus path absolut sederhana supaya
/// tidak bisa menyusupkan spasi/quote ke Jenkinsfile.
pub fn validasi_path_health(path: &str) -> Result<String, String> {
    let p = path.trim();
    if p.is_empty() {
        return Err("Path health tidak boleh kosong".to_string());
    }
    if !p.starts_with('/') {
        return Err(format!(
            "Path health '{p}' harus diawali '/' (contoh: /health)"
        ));
    }
    if p.len() > 64 {
        return Err("Path health maksimal 64 karakter".to_string());
    }
    if !p
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'))
    {
        return Err(format!(
            "Path health '{p}' hanya boleh berisi huruf, angka, '/', '-', '_', '.'"
        ));
    }
    Ok(p.to_string())
}

/// Path health final: pakai `--health-path` kalau diisi, kalau tidak deteksi dari
/// kode, kalau tidak ada juga pakai `/health`.
pub fn tentukan_path_health(
    pilihan: Option<&str>,
    dir: &std::path::Path,
) -> Result<String, String> {
    match pilihan {
        Some(p) => validasi_path_health(p),
        None => Ok(path_health(dir).unwrap_or(PATH_HEALTH_BAWAAN).to_string()),
    }
}

/// Tentukan folder target untuk `Buat Project Baru` dari menu interaktif:
/// 1) Jika folder saat ini bernama sama dengan `app_name`, pakai langsung (`cwd`).
/// 2) Jika sedang berada di dalam project lain (ada `.git`/`Dockerfile`/`Jenkinsfile`),
///    taruh sejajar di sebelah project itu (`parent.join(app_name)`), bukan di dalam perutnya.
/// 3) Selain itu, buat subfolder `./<app_name>`.
pub fn resolve_interactive_project_dir(cwd: &std::path::Path, app_name: &str) -> PathBuf {
    if cwd.file_name().and_then(|n| n.to_str()) == Some(app_name) {
        return cwd.to_path_buf();
    }
    if is_autore_project_dir(cwd) {
        if let Some(parent) = cwd.parent() {
            if !parent.as_os_str().is_empty() {
                return parent.join(app_name);
            }
        }
    }
    cwd.join(app_name)
}

/// Bootstrap project lengkap dari menu interaktif:
/// buat folder `./<app_name>` -> `git init -b main` -> generate 3 file -> pasang pre-commit hook.
pub fn bootstrap_interactive_project(
    base_dir: &std::path::Path,
    workspace: &std::path::Path,
    cfg: &InitConfig,
    force: bool,
    health_path: Option<&str>,
) -> Result<(PathBuf, Vec<PathBuf>, PathBuf, bool), String> {
    let project_dir = resolve_interactive_project_dir(base_dir, &cfg.app_name);
    // Port staging/production dikunci di ledger sebelum Jenkinsfile dirender, supaya
    // deployPort di repo = port staging yang benar dan promotion punya container_port.
    let (staging_port, _, _) = lingkungan::pastikan_entri_pilihan(
        workspace,
        &cfg.app_name,
        cfg.app_port,
        Some(cfg.deploy_port),
    )?;
    let path_health = tentukan_path_health(health_path, &project_dir)?;
    let files =
        generate_project_files_dengan_health(cfg, &project_dir, force, staging_port, &path_health)?;
    let git_created = hooks::ensure_git_repo_main(&project_dir)?;
    let hook_path = hooks::install_pre_commit_hook(&project_dir)?;
    Ok((project_dir, files, hook_path, git_created))
}

/// Apakah `dir` adalah repositori Autore CLI itu sendiri (tidak boleh dihapus lewat menu Hapus Project)?
pub fn is_autore_source_repo(dir: &std::path::Path) -> bool {
    dir.join("cli/Cargo.toml").exists() && dir.join("vars/autorePipeline.groovy").exists()
}

/// Apakah `dir` adalah project user yang boleh dihapus?
/// Wajib memiliki `Dockerfile` atau `Jenkinsfile`, bukan root/home, dan bukan repo sumber Autore.
pub fn is_deletable_user_project(dir: &std::path::Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    if !(dir.join("Dockerfile").exists() || dir.join("Jenkinsfile").exists()) {
        return false;
    }
    if is_autore_source_repo(dir) {
        return false;
    }
    if dir.parent().is_none() {
        return false;
    }
    if let Ok(home) = std::env::var("HOME") {
        if dir == std::path::Path::new(&home) {
            return false;
        }
    }
    if let Ok(up) = std::env::var("USERPROFILE") {
        if dir == std::path::Path::new(&up) {
            return false;
        }
    }
    true
}

/// Cari semua folder project user yang bisa dihapus di sekitar `cwd`.
pub fn discover_deletable_projects(cwd: &std::path::Path) -> Vec<PathBuf> {
    let base = if is_autore_project_dir(cwd) {
        cwd.parent().unwrap_or(cwd)
    } else {
        cwd
    };
    let mut found = Vec::new();
    if is_deletable_user_project(cwd) {
        found.push(cwd.to_path_buf());
    }
    if let Ok(entries) = std::fs::read_dir(base) {
        let mut siblings: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|s| !s.starts_with('.'))
                    .unwrap_or(false)
                    && is_deletable_user_project(p)
            })
            .collect();
        siblings.sort();
        for p in siblings {
            if !found.contains(&p) {
                found.push(p);
            }
        }
    }
    found
}

/// Hapus folder project user dengan aman; jika `cwd` berada di dalam `target`, pindah ke parent dulu.
pub fn delete_project_safely(
    target: &std::path::Path,
    active_project: &mut Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    if !is_deletable_user_project(target) {
        return Err(format!(
            "Direktori '{}' bukan project Autore yang valid untuk dihapus.",
            target.display()
        ));
    }
    let mut moved_to = None;
    if let Ok(cwd) = std::env::current_dir() {
        let canon_cwd = cwd.canonicalize().unwrap_or(cwd);
        let canon_target = target
            .canonicalize()
            .unwrap_or_else(|_| target.to_path_buf());
        if canon_cwd.starts_with(&canon_target) {
            if let Some(parent) = canon_target.parent() {
                let _ = std::env::set_current_dir(parent);
                moved_to = Some(parent.to_path_buf());
            }
        }
    }
    if let Some(act) = active_project {
        let canon_act = act.canonicalize().unwrap_or_else(|_| act.clone());
        let canon_target = target
            .canonicalize()
            .unwrap_or_else(|_| target.to_path_buf());
        if canon_act == canon_target {
            *active_project = None;
        }
    }
    std::fs::remove_dir_all(target)
        .map_err(|e| format!("Gagal menghapus '{}': {e}", target.display()))?;
    Ok(moved_to)
}

/// Saat menu Scan atau Hook dipilih dari luar folder project, tampilkan daftar project yang tersedia
/// agar user bisa memilih project mana yang ingin di-scan / dipasang Satpam Git.
fn pick_interactive_target_project(
    default_path: PathBuf,
    prompt_title: &str,
    active_project: &mut Option<PathBuf>,
) -> Option<PathBuf> {
    let cwd = std::env::current_dir().unwrap_or_else(|_| default_path.clone());
    if active_project.is_some() || is_autore_project_dir(&cwd) {
        return Some(cwd);
    }
    let candidates = discover_deletable_projects(&cwd);
    if candidates.is_empty() {
        return Some(cwd);
    }
    let mut labels: Vec<String> = candidates
        .iter()
        .map(|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("project");
            format!("{name}  ({})", p.display())
        })
        .collect();
    labels.push(format!("Folder saat ini  ({})", cwd.display()));

    let idx = ui_ask_choose(prompt_title, &labels)?;
    if idx < candidates.len() {
        let target = candidates[idx].clone();
        let _ = std::env::set_current_dir(&target);
        *active_project = Some(target.clone());
        Some(target)
    } else {
        Some(cwd)
    }
}

/// Enter ditekan (bukan tombol lain)? Dipisah supaya bisa diuji tanpa terminal.
fn enter_pressed(event: std::io::Result<crossterm::event::Event>) -> bool {
    matches!(
        event,
        Ok(crossterm::event::Event::Key(crossterm::event::KeyEvent {
            code: crossterm::event::KeyCode::Enter,
            ..
        }))
    )
}

/// Tahan layar setelah aksi selesai: satu tombol, tidak perlu pilih menu lagi.
/// ponytail: sengaja tetap di layar normal — kotak TUI (alternate screen) akan menutupi
/// hasil perintah sebelum sempat dibaca. Pindah ke TUI setelah output tampil di panel log.
fn prompt_after_action() -> bool {
    println!(
        "\n{} Enter kembali ke menu  •  {} keluar",
        "●".cyan().bold(),
        "q".cyan().bold()
    );
    let _ = std::io::Write::flush(&mut std::io::stdout());
    if !std::io::stdout().is_terminal() {
        return false;
    }
    enter_pressed(crossterm::event::read())
}

// ── Jalur prompt interaktif ──────────────────────────────────────────────────
// Sesi TUI hidup -> pertanyaan muncul di baris input bawah, user tidak keluar layar.
// Tanpa sesi (output dipipe, perintah `autore <cmd>` satu kali) -> `inquire` seperti semula.
// ponytail: satu tempat; begitu semua prompt pindah TUI, hapus cabang `inquire`-nya.

/// Ada sesi TUI yang bisa menjawab pertanyaan? (kalau tidak: `inquire` biasa)
fn tui_hidup() -> bool {
    tui::hub_active()
}

/// Prompt hanya kalau ada yang bisa menjawab: sesi TUI, atau terminal asli.
/// `interactive` menandai sesi menu, bukan ada-tidaknya TTY: subcommand selalu
/// `interactive=false` walau di terminal.
fn bisa_tanya() -> bool {
    tui_hidup()
        || terminal_bisa_tanya(
            std::io::stdin().is_terminal(),
            std::io::stdout().is_terminal(),
        )
}

/// Di Windows proses non-interaktif (layanan, CI, RunCommand) tetap punya handle
/// console sehingga `stdin().is_terminal()` benar walau tak ada yang menjawab,
/// lalu prompt menggantung. Prompt baru aman kalau stdin DAN stdout terminal.
/// Unix mempertahankan perilaku lama: cukup stdin.
fn terminal_bisa_tanya(stdin_tty: bool, stdout_tty: bool) -> bool {
    if cfg!(windows) {
        stdin_tty && stdout_tty
    } else {
        stdin_tty
    }
}

/// Nama app bawaan dari folder, disamakan dengan `quickstart`.
fn nama_app_bawaan(cwd: &std::path::Path) -> String {
    cwd.file_name()
        .and_then(|n| n.to_str())
        .map(|n| n.to_ascii_lowercase().replace(' ', "-"))
        .filter(|n| validate_app_name(n).is_ok())
        .unwrap_or_else(|| "project-baru".to_string())
}

fn ui_ask_text(label: &str, default: &str) -> Option<String> {
    if tui_hidup() {
        tui::ask_text(label, default)
    } else if bisa_tanya() {
        Text::new(label).with_default(default).prompt().ok()
    } else {
        None
    }
}

fn ui_ask_secret(label: &str) -> Option<String> {
    if tui_hidup() {
        tui::ask_secret(label)
    } else if bisa_tanya() {
        Password::new(label)
            .without_confirmation()
            .with_display_mode(PasswordDisplayMode::Masked)
            .prompt()
            .ok()
    } else {
        None
    }
}

/// Pilih satu dari `options`; hasil = index. `None` = batal.
pub(crate) fn ui_ask_choose(label: &str, options: &[String]) -> Option<usize> {
    if tui_hidup() {
        tui::ask_choice(label, options)
    } else if !bisa_tanya() {
        None
    } else {
        let picked = Select::new(label, options.to_vec()).prompt().ok()?;
        options.iter().position(|o| *o == picked)
    }
}

fn ui_ask_confirm(label: &str, default_ya: bool) -> Option<bool> {
    if tui_hidup() {
        tui::ask_yes_no(label, default_ya)
    } else if bisa_tanya() {
        Confirm::new(label).with_default(default_ya).prompt().ok()
    } else {
        None
    }
}

/// Angka (port) lewat kotak teks TUI; salah ketik -> tanya ulang.
fn ui_ask_u16(label: &str, default: u16) -> Option<u16> {
    if !tui_hidup() {
        if !bisa_tanya() {
            return None;
        }
        return CustomType::<u16>::new(label)
            .with_default(default)
            .prompt()
            .ok();
    }
    loop {
        let isi = tui::ask_text(label, &default.to_string())?;
        if let Ok(v) = isi.trim().parse::<u16>() {
            return Some(v);
        }
    }
}

/// Label tech stack untuk kotak pilih.
fn stack_labels() -> Vec<String> {
    TechStack::all().iter().map(|s| s.to_string()).collect()
}

/// Tech stack dari index kotak pilih.
fn stack_at(index: usize) -> Option<TechStack> {
    TechStack::all().get(index).copied()
}

/// Seluruh item menu — satu sumber kebenaran untuk TUI dan mode teks.
const MENU: &[tui::Item] = &[
    tui::Item {
        label: "Mulai Project Baru (1-Klik)",
        desc: "Alur otomatis paling gampang: tulis Dockerfile & Jenkinsfile, buat repo GitHub, push, daftar ke Jenkins, lalu trigger build pertama.",
        hints: "Butuh: token GitHub + akses Jenkins (ditanya sekali, lalu disimpan).",
    },
    tui::Item {
        label: "Buat Project Baru (Otomatis)",
        desc: "Menulis Dockerfile, Jenkinsfile, dan .dockerignore; nama, stack, dan port dideteksi sendiri. Tidak menyentuh GitHub maupun Jenkins.",
        hints: "Cocok kalau mau atur repo & Jenkins sendiri.",
    },
    tui::Item {
        label: "Buat Project Baru (Atur Sendiri)",
        desc: "Sama seperti otomatis, tapi tanya nama, stack, dan port dulu.",
        hints: "Pilih ini kalau mau mengatur sendiri nilainya.",
    },
    tui::Item {
        label: "Hapus Project",
        desc: "Menghapus folder project Autore dari disk (dipilih lewat daftar).",
        hints: "Permanen, tidak bisa dibatalkan.",
    },
    tui::Item {
        label: "Scan Keamanan Kode (Static + Gitleaks + Trivy)",
        desc: "Menjalankan Static Byte Guard native, Gitleaks (rahasia), dan Trivy (CVE + misconfig) pada file project.",
        hints: "Mode penuh butuh Docker; tanpa Docker pakai --no-docker.",
    },
    tui::Item {
        label: "Deploy / Sambungkan Project ke Jenkins",
        desc: "Simpan akses Jenkins sekali, siapkan commit & remote Git, buat/perbarui job pipeline, lalu Build Now.",
        hints: "Dipakai kalau project-nya sudah ada dan cuma mau disambungkan.",
    },
    tui::Item {
        label: "Pasang Satpam Git (Pre-Commit Hook)",
        desc: "Memasang hook pre-commit: static guard + Gitleaks native pada file yang di-stage (tanpa Docker).",
        hints: "Darurat saja: AUTORE_HOOK_SKIP=1 git commit. Trivy CVE tetap di Jenkins.",
    },
    tui::Item {
        label: "Copot Satpam Git (Uninstall Hook)",
        desc: "Melepas hook pre-commit dan memulihkan backup .pre-commit.bak kalau ada.",
        hints: "Aman, hanya menyentuh .git/hooks.",
    },
    tui::Item {
        label: "Cek Kesehatan Sistem (Doctor)",
        desc: "Memeriksa Git, Java 21, Docker, Docker Compose, service runner, lokasi binary, dan ruang disk.",
        hints: "Jalankan ini kalau ada langkah yang gagal.",
    },
    tui::Item {
        label: "Update Autore",
        desc: "Mengunduh rilis stabil terbaru dari GitHub Releases, memverifikasi SHA-256, lalu mengganti binary ini.",
        hints: "Kalau binary di folder sistem: jalankan sekali dengan sudo.",
    },
];

/// Pemetaan index menu -> perintah CLI. Satu tempat, dipakai TUI & mode teks.
fn commands_for(index: usize) -> Commands {
    match index {
        0 => Commands::QuickStart {
            path: PathBuf::from("."),
            app_name: None,
            stack: None,
            app_port: None,
            deploy_port: None,
            kode: "kosong".to_string(),
            org: None,
            kunci: None,
            wajib_review: None,
            author_name: None,
            author_email: None,
            health_path: None,
        },
        1 => Commands::Init {
            app_name: None,
            stack: None,
            app_port: None,
            deploy_port: None,
            output_dir: PathBuf::from("."),
            force: false,
            health_path: None,
            kode: None,
            manual: false,
        },
        2 => Commands::Init {
            app_name: None,
            stack: None,
            app_port: None,
            deploy_port: None,
            output_dir: PathBuf::from("."),
            force: false,
            health_path: None,
            kode: None,
            manual: true,
        },
        3 => Commands::DeleteProject,
        4 => Commands::Scan {
            path: PathBuf::from("."),
            severity: "HIGH,CRITICAL".to_string(),
            no_docker: false,
            include_build_dirs: false,
            docker: false,
        },
        5 => Commands::Deploy {
            path: PathBuf::from("."),
            git_url: None,
            reconfigure: false,
            author_name: None,
            author_email: None,
        },
        6 => Commands::Hook {
            action: HookAction::Install {
                repo: PathBuf::from("."),
            },
        },
        7 => Commands::Hook {
            action: HookAction::Uninstall {
                repo: PathBuf::from("."),
            },
        },
        8 => Commands::Doctor { bersihkan: false },
        9 => Commands::Update,
        _ => Commands::Doctor { bersihkan: false },
    }
}

/// Pasang kunci branch + secret scanning setelah push sukses. Gagal mengunci
/// hanya dilaporkan, tidak menggagalkan alur: kode sudah terkirim ke GitHub dan
/// kunci bisa diulang kapan saja dengan `autore kunci-repo`.
pub(crate) fn kunci_setelah_push(
    token: &str,
    full_name: &str,
    branch: &str,
    kunci: Option<kebijakan::Mode>,
    wajib_review: Option<u8>,
) -> bool {
    let k = kebijakan::muat();
    let pemilik = full_name
        .split_once('/')
        .map(|(p, _)| p)
        .unwrap_or(full_name);
    let tipe = github::tipe_pemilik(token, pemilik).unwrap_or_else(|_| "User".to_string());
    let kolaborator = github::jumlah_kolaborator(token, full_name).ok().flatten();
    let mode = kebijakan::putuskan(&k, pemilik, &tipe, kolaborator, kunci);
    let review = wajib_review.unwrap_or(k.review_wajib);
    let terkunci = match github::protect_branch(token, full_name, branch, mode.ringan(), review) {
        Ok(status) => {
            let ket = match status {
                github::StatusKunci::BaruDikunci => "baru dipasang",
                github::StatusKunci::SudahTerkunci => "sudah terkunci",
                github::StatusKunci::Diperketat => "dinaikkan ke mode penuh",
            };
            let aturan = if mode.ringan() {
                "force-push & hapus branch dimatikan".to_string()
            } else {
                format!("PR wajib, {review} review, force-push dimatikan, admin ikut aturan")
            };
            println!(
                "  {} Branch {} terkunci ({}): {}",
                "✔".green().bold(),
                branch,
                ket,
                aturan
            );
            true
        }
        Err(e) => {
            eprintln!("  {} Kunci branch gagal: {e}", "i".yellow().bold());
            eprintln!("     Ulangi dengan: autore kunci-repo --repo {full_name} --branch {branch}");
            false
        }
    };
    if !terkunci {
        return false;
    }
    match github::aktifkan_secret_scanning(token, full_name) {
        Ok(p) => println!("  • {p}"),
        Err(e) => eprintln!("  • Secret scanning: {e}"),
    }
    true
}

/// `kunci-repo`: memasang kunci pada repo yang sudah ada, tanpa clone dan tanpa
/// menyentuh Jenkins. Bentuk `--repo` menerima URL penuh maupun `<owner>/<repo>`.
fn jalankan_kunci_repo(
    repo: &str,
    branch: Option<&str>,
    kunci: Option<kebijakan::Mode>,
    wajib_review: Option<u8>,
) -> i32 {
    let rr = match parse_repo_arg(repo) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("{} {e}", "ERROR:".red().bold());
            return 1;
        }
    };
    let token = match github::resolve_token() {
        Some(t) => t,
        None => {
            eprintln!(
                "{} Token GitHub tidak ditemukan. Set AUTORE_GITHUB_TOKEN atau jalankan `autore quick-start` sekali untuk menyimpannya.",
                "ERROR:".red().bold()
            );
            return 1;
        }
    };
    let full = format!("{}/{}", rr.owner, rr.name);
    let branch = match branch {
        Some(b) => b.to_string(),
        None => match github::default_branch(&token, &full) {
            Ok(b) => b,
            Err(e) => {
                eprintln!("{} {e}", "ERROR:".red().bold());
                return 1;
            }
        },
    };
    println!("\n{} Kunci branch {full}@{branch}", "●".cyan().bold());
    if kunci_setelah_push(&token, &full, &branch, kunci, wajib_review) {
        0
    } else {
        1
    }
}

fn parse_repo_arg(input: &str) -> Result<connect::RepoRef, String> {
    let s = input.trim();
    if s.starts_with("https://") || s.starts_with("http://") {
        return connect::parse_repo_url(s);
    }
    let s = s.strip_prefix("github.com/").unwrap_or(s);
    connect::parse_repo_url(&format!("https://github.com/{}", s.trim_start_matches('/')))
}

/// Label menu -> index-nya. Dipakai mode teks (bukan TUI) supaya pencocokan label
/// tidak tersebar di beberapa tempat.
fn label_index(label: &str) -> Option<usize> {
    MENU.iter().position(|i| i.label == label)
}

/// Catatan status baris terakhir (dipakai TUI): sukses atau gagal + kode keluar.
fn note_for(index: usize, code: i32) -> String {
    if code == 0 {
        format!("✔ terakhir: {}", MENU[index].label)
    } else {
        format!(
            "✘ terakhir: {} (keluar dengan kode {code})",
            MENU[index].label
        )
    }
}

/// Label folder project aktif untuk segmen kiri baris status.
/// Project aktif saat program dibuka: folder saat ini kalau memang folder project.
fn project_aktif_awal(cwd: &std::path::Path) -> Option<PathBuf> {
    is_autore_project_dir(cwd).then(|| cwd.to_path_buf())
}

fn project_label(active: Option<&std::path::Path>) -> Option<String> {
    active.map(|p| p.display().to_string())
}

/// Menu utama mode teks — dipakai kalau output dipipe atau TUI tak tersedia.
fn prompt_main_menu(
    active_project: Option<&std::path::Path>,
    last_note: Option<&str>,
) -> Option<(usize, Commands)> {
    print_ascii_banner();
    if let Some(dir) = active_project {
        println!(
            " {} Folder project aktif: {}\n",
            "●".cyan().bold(),
            dir.display().to_string().bold()
        );
    }
    if let Some(note) = last_note {
        println!("  {note}\n");
    }
    let labels: Vec<&str> = MENU.iter().map(|i| i.label).collect();
    let picked = Select::new("Pilih:", labels)
        .with_help_message("↑/↓ geser • Enter pilih • Esc selesai")
        .prompt()
        .ok()?;
    Some((label_index(picked)?, commands_for(label_index(picked)?)))
}

fn clear_gate_reason() {
    let _ = std::fs::remove_file(std::path::Path::new(".security-gate-reason"));
}

/// Tulis alasan blokir ke file yang dibaca notifier pipeline.
/// ponytail: hapus dulu — `fs::write` menembus symlink, dan repo bisa meng-commit
/// `.security-gate-reason` -> file lain yang writable oleh user runner.
fn write_gate_reason(contents: &str) {
    clear_gate_reason(); // hapus link-nya sendiri, bukan target
    let _ = std::fs::write(".security-gate-reason", contents);
}

/// Saran perintah saat binary Autore tidak bisa ditimpa (mis. terpasang di /usr/local/bin).
pub(crate) fn elevation_hint(target_exe: &std::path::Path) -> String {
    let shown = target_exe.display();
    if shown.to_string().starts_with("/usr") || shown.to_string().starts_with("/opt") {
        format!(
            "\n  i Binary terpasang di folder sistem ({shown}). Jalankan sekali: sudo autore update\n  i Atau pasang versi user: install -m 0755 <autore-baru> ~/.local/bin/autore"
        )
    } else {
        "\n  i Periksa izin tulis folder tersebut, lalu ulangi `autore update`.".to_string()
    }
}

/// Push branch `main` ke `origin`. `false` = gagal (pemanggil yang memutuskan).
///
/// Tidak ada fallback `--force`: push yang ditolak berarti remote sudah bergerak
/// (mis. ada commit orang lain). Menimpanya dengan force akan menghapus kerja
/// mereka tanpa jejak, jadi kegagalan dilaporkan apa adanya.
fn git_push_main(dir: &std::path::Path) -> bool {
    std::process::Command::new("git")
        .args(["push", "-q", "-u", "origin", "main"])
        .current_dir(dir)
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// Konfigurasi Jenkins: pakai yang tersimpan, atau tanya sekali di sesi interaktif.
pub(crate) fn ensure_jenkins_config(
    conf_path: &std::path::Path,
    interactive: bool,
    reconfigure: bool,
) -> Option<jenkins::JenkinsConfig> {
    if !reconfigure {
        if let Some(cfg) = jenkins::load_config_from(conf_path) {
            return Some(cfg);
        }
    }
    if !interactive {
        eprintln!(
            "{} Konfigurasi Jenkins belum ada di {}. Jalankan `autore` lewat menu untuk mengisi sekali.",
            "ERROR:".red().bold(),
            conf_path.display()
        );
        return None;
    }
    println!(
        "  {} Setup akses Jenkins pertama kali (akan disimpan aman di {}):",
        "i".cyan().bold(),
        conf_path.display()
    );
    let url = ui_ask_text("URL Jenkins", "http://127.0.0.1:8080")?;
    let user = ui_ask_text("Username Jenkins", "admin")?;
    let token = ui_ask_secret("Password / API Token Jenkins")?;
    let new_cfg = jenkins::JenkinsConfig { url, user, token };
    if let Err(e) = jenkins::save_config_to(conf_path, &new_cfg) {
        eprintln!("{} {e}", "ERROR:".red().bold());
        return None;
    }
    println!(
        "  {} Akses Jenkins tersimpan di {} (klik berikutnya langsung jalan otomatis).",
        "✔".green().bold(),
        conf_path.display()
    );
    jenkins::load_config_from(conf_path)
}

#[derive(Subcommand)]
enum Commands {
    /// Generate Dockerfile & Jenkinsfile standar kantor untuk aplikasi baru
    #[command(visible_alias = "in")]
    Init {
        /// Nama aplikasi (jika dikosongkan, akan muncul prompt interaktif)
        #[arg(long)]
        app_name: Option<String>,

        /// Tech stack: python, nodejs, java, go, dotnet, php
        #[arg(long)]
        stack: Option<String>,

        /// Port internal aplikasi di dalam container
        #[arg(long)]
        app_port: Option<u16>,

        /// Port host untuk deployment container (default: port staging bebas 8300-8399)
        #[arg(long)]
        deploy_port: Option<u16>,

        /// Direktori tujuan pembuatan file
        #[arg(long, default_value = ".")]
        output_dir: PathBuf,

        /// Timpa file Dockerfile / Jenkinsfile / .dockerignore jika sudah ada
        #[arg(long)]
        force: bool,

        /// Path endpoint health aplikasi (default: dideteksi dari kode, fallback /health)
        #[arg(long)]
        health_path: Option<String>,

        /// Tulis kode contoh (`contoh`) atau biarkan folder apa adanya (`kosong`).
        /// Tanpa flag ini, ditanya sekali kalau folder belum berisi kode aplikasi
        #[arg(long)]
        kode: Option<String>,

        /// Mode atur sendiri: tanya nama, stack, dan port dulu. Tanpa flag ini
        /// `init` memakai hasil deteksi otomatis dan tidak bertanya apa pun.
        #[arg(long)]
        manual: bool,
    },

    /// Jalankan project ini di laptop: buat Dockerfile kalau belum ada, build, lalu
    /// jalankan container.
    Dev {
        /// Nama aplikasi (default: nama folder)
        #[arg(long)]
        app_name: Option<String>,

        /// Tech stack (default: deteksi dari isi folder): python, nodejs, java, go, dotnet, php
        #[arg(long)]
        stack: Option<String>,

        /// Port internal aplikasi di dalam container (default: port standar stack)
        #[arg(long)]
        app_port: Option<u16>,

        /// Port host yang dipakai di browser (default: port bebas 8300-8400)
        #[arg(long)]
        port: Option<u16>,

        /// Nama project Docker Compose (default: autore-dev-<app>-<pid>)
        #[arg(long)]
        project_name: Option<String>,

        /// Jalankan tanpa Compose Watch (build + up biasa); berguna di Compose < 2.23.0
        #[arg(long)]
        no_watch: bool,

        /// Path endpoint health yang diperiksa setelah container naik
        /// (default: `healthPath` di Jenkinsfile, lalu deteksi dari kode, lalu /health)
        #[arg(long)]
        health_path: Option<String>,
    },

    /// Jalankan Security Gate: Static Guard + Gitleaks + Trivy (via Docker).
    /// Gagal (exit 1) jika salah satu scanner tidak benar-benar berjalan.
    Scan {
        /// Direktori proyek yang akan dipindai
        #[arg(long, short, default_value = ".")]
        path: PathBuf,

        /// Tingkat severity Trivy yang diblokir (default: HIGH,CRITICAL)
        #[arg(long, default_value = "HIGH,CRITICAL")]
        severity: String,

        /// Hanya static guard (untuk pre-commit lokal). NON-AUTHORITATIVE: jangan dipakai di CI.
        #[arg(long)]
        no_docker: bool,

        /// Pindai juga direktori build/dependensi (target, node_modules, dist)
        #[arg(long)]
        include_build_dirs: bool,

        /// [Deprecated] Gitleaks & Trivy sekarang selalu dijalankan; flag ini diabaikan.
        #[arg(long, hide = true)]
        docker: bool,
    },

    /// Jalankan Security Gate Post-Build pada Docker Image: periksa UID non-root + Trivy Image Scan + SBOM CycloneDX.
    ScanImage {
        /// Referensi image Docker lokal (contoh: 127.0.0.1:5000/app:build-1-commit-sha)
        #[arg(long)]
        image: String,

        /// Tingkat severity Trivy yang diblokir (default: HIGH,CRITICAL)
        #[arg(long, default_value = "HIGH,CRITICAL")]
        severity: String,

        /// Path output untuk file SBOM CycloneDX (contoh: dist/sbom.cdx.json)
        #[arg(long)]
        sbom_output: Option<PathBuf>,

        /// Mode non-authoritative untuk testing tanpa Docker daemon
        #[arg(long)]
        no_docker: bool,
    },

    /// Kelola Git Pre-Commit Hook (Satpam Pintu 1 sebelum git commit)
    Hook {
        #[command(subcommand)]
        action: HookAction,
    },

    /// Periksa kesehatan sistem Runner, Docker, Java, dan Jenkins
    #[command(visible_alias = "doc")]
    Doctor {
        /// Bersihkan sampah aman saja: cadangan biner lama, aset rilis versi lain,
        /// cache web lama, folder sisa tes di /tmp, image Docker dangling
        #[arg(long)]
        bersihkan: bool,
    },

    /// Terbitkan rilis Autore: versi, tes, build, unggah, verifikasi, pasang
    Rilis,

    /// Update Autore ke versi rilis stabil terbaru di GitHub Releases
    Update,

    /// Nyalakan layanan dashboard (autore-web-api + autore-web-dashboard)
    Start,

    /// Hentikan layanan dashboard
    Stop,

    /// Nyalakan ulang layanan dashboard
    Restart,

    /// Ikuti log layanan dashboard secara real-time (journalctl -f)
    Logs {
        /// Cetak log terakhir saja, tanpa mengikuti (untuk skrip/tes)
        #[arg(long)]
        no_follow: bool,

        /// Jumlah baris terakhir yang ditampilkan sebelum mengikuti
        #[arg(long, default_value_t = 50)]
        lines: usize,
    },

    /// Konsol baca-saja: log build Jenkins, container aplikasi, layanan, sistem
    Console {
        /// Sumber: build:<app> | app:<app> | layanan:<unit> | sistem
        sumber: String,

        /// Nomor build Jenkins (bawaan: build terakhir)
        #[arg(long)]
        build: Option<u64>,

        /// Mulai dari offset log build (bawaan: 0 = dari awal)
        #[arg(long)]
        mulai: Option<u64>,

        /// Ikuti tambahan log sampai dihentikan (Ctrl+C)
        #[arg(long)]
        follow: bool,

        /// Jumlah baris terakhir yang ditampilkan
        #[arg(long, default_value_t = 200)]
        lines: usize,

        /// Keluarkan satu potongan JSON
        #[arg(long)]
        json: bool,
    },

    /// Kelola event release staging (fakta mentah, bukan status turunan)
    Release {
        #[command(subcommand)]
        action: release::ReleaseAction,
    },

    /// Daftarkan project ke Jenkins CI/CD & langsung jalankan build otomatis
    #[command(visible_alias = "dep")]
    Deploy {
        /// Direktori project yang akan dihubungkan ke Jenkins
        #[arg(long, default_value = ".")]
        path: PathBuf,

        /// URL repositori Git (opsional; otomatis dibaca dari `git remote get-url origin`)
        #[arg(long)]
        git_url: Option<String>,

        /// Ubah kredensial Jenkins yang tersimpan di ~/.config/autore/jenkins.conf
        #[arg(long)]
        reconfigure: bool,

        /// Identitas commit dari sesi dashboard: nama GitHub yang menekan tombol
        /// (audit trail). Tanpa ini dipakai identitas bot `Autore CLI`.
        #[arg(long)]
        author_name: Option<String>,

        /// Email identitas commit dari sesi dashboard (pasangan `--author-name`)
        #[arg(long)]
        author_email: Option<String>,
    },

    /// Alur 1-klik: buat file pipeline, buat repo GitHub, push, daftar ke Jenkins, trigger build
    #[command(visible_alias = "qs")]
    QuickStart {
        /// Direktori induk tempat project baru dibuat
        #[arg(long, default_value = ".")]
        path: PathBuf,

        /// Nama project (default: nama folder saat ini)
        #[arg(long)]
        app_name: Option<String>,

        /// Isi kode contoh kalau folder masih kosong (`contoh`) atau biarkan apa adanya (`kosong`)
        #[arg(long, default_value = "kosong")]
        kode: String,

        /// Path endpoint health aplikasi (default: dideteksi dari kode, fallback /health)
        #[arg(long)]
        health_path: Option<String>,

        /// Tech stack: python, nodejs, java, go, dotnet, php
        #[arg(long)]
        stack: Option<String>,

        /// Port internal aplikasi di dalam container
        #[arg(long)]
        app_port: Option<u16>,

        /// Port host untuk deployment (default: port staging bebas pertama 8300-8399)
        #[arg(long)]
        deploy_port: Option<u16>,

        /// Organisasi GitHub tempat repo dibuat (default: akun pemilik token)
        #[arg(long)]
        org: Option<String>,

        /// Tingkat kunci branch: `ringan` (anti force-push) atau `penuh` (PR
        /// wajib). Tanpa flag ini, `~/.config/autore/kebijakan.conf` yang
        /// memutuskan: repo kantor penuh, repo pribadi ringan.
        #[arg(long, value_enum)]
        kunci: Option<kebijakan::Mode>,

        /// Jumlah review wajib di mode penuh (0-6; default dari kebijakan, 1)
        #[arg(long, value_parser = clap::value_parser!(u8).range(0..=6))]
        wajib_review: Option<u8>,

        /// Identitas commit dari sesi dashboard: nama GitHub yang menekan tombol
        /// (audit trail). Tanpa ini dipakai identitas bot `Autore CLI`.
        #[arg(long)]
        author_name: Option<String>,

        /// Email identitas commit dari sesi dashboard (pasangan `--author-name`)
        #[arg(long)]
        author_email: Option<String>,
    },

    /// Sambungkan repo GitHub yang sudah ada: clone, tambah pipeline bila belum ada, push, daftar Jenkins
    #[command(visible_alias = "sambung")]
    Connect {
        /// Repo GitHub: <owner>/<repo>, github.com/<owner>/<repo>, atau URL penuh
        /// (mis. --repo tugure-reasuransi/autore-demo)
        #[arg(long)]
        repo: String,

        /// Direktori induk tempat repo di-clone
        #[arg(long, default_value = ".")]
        path: PathBuf,

        /// Nama aplikasi (default: nama repo)
        #[arg(long)]
        app_name: Option<String>,

        /// Tech stack: python, nodejs, java, go, dotnet, php (default: ditebak dari isi repo)
        #[arg(long)]
        stack: Option<String>,

        /// Port internal aplikasi di dalam container
        #[arg(long)]
        app_port: Option<u16>,

        /// Port host untuk deployment (default: port staging bebas pertama 8300-8399)
        #[arg(long)]
        deploy_port: Option<u16>,

        /// Branch yang dipakai pipeline
        #[arg(long, default_value = "main")]
        branch: String,

        /// Tingkat kunci branch: `ringan` atau `penuh` (default: dari kebijakan)
        #[arg(long, value_enum)]
        kunci: Option<kebijakan::Mode>,

        /// Jumlah review wajib di mode penuh (0-6; default dari kebijakan, 1)
        #[arg(long, value_parser = clap::value_parser!(u8).range(0..=6))]
        wajib_review: Option<u8>,

        /// Identitas commit dari sesi dashboard (audit trail)
        #[arg(long)]
        author_name: Option<String>,

        /// Email identitas commit dari sesi dashboard
        #[arg(long)]
        author_email: Option<String>,

        /// Lanjutkan checkout connect yang sudah dipush dan cocok dengan repo/branch.
        #[arg(long, requires = "repo")]
        resume: bool,
    },

    /// Hapus app di server: container, job Jenkins, registry, environments, folder
    HapusApp {
        /// Nama app yang terdaftar di registry.tsv
        nama: String,

        /// Wajib sama persis dengan nama app (konfirmasi ketik-nama)
        #[arg(long)]
        konfirmasi: String,
    },

    /// Kunci branch repo yang sudah ada (tanpa clone, tanpa Jenkins)
    #[command(visible_alias = "kunci")]
    KunciRepo {
        /// Repo: https://github.com/<owner>/<repo> atau <owner>/<repo>
        #[arg(long)]
        repo: String,

        /// Branch yang dikunci (default: branch default repo di GitHub)
        #[arg(long)]
        branch: Option<String>,

        /// Tingkat kunci: `ringan` atau `penuh` (default: dari kebijakan)
        #[arg(long, value_enum)]
        kunci: Option<kebijakan::Mode>,

        /// Jumlah review wajib di mode penuh (0-6; default dari kebijakan, 1)
        #[arg(long, value_parser = clap::value_parser!(u8).range(0..=6))]
        wajib_review: Option<u8>,
    },

    /// Hapus folder project Autore secara interaktif
    #[command(hide = true)]
    DeleteProject,

    /// Tampilkan kemampuan mesin ini sebagai data
    Kemampuan,

    /// Histori build dari Jenkins (7 hari terakhir) untuk grafik dashboard
    Runs {
        /// Cetak satu objek JSON sesuai kontrak `/api/runs`
        #[arg(long)]
        json: bool,

        /// Jendela hari ke belakang
        #[arg(long, default_value_t = 7)]
        days: u32,

        /// Jumlah run terbaru yang dikirim
        #[arg(long, default_value_t = 5)]
        limit: usize,
    },

    /// Status sistem & pipeline terakhir
    #[command(visible_alias = "st")]
    Status {
        /// Cetak satu objek JSON kanonik sesuai kontrak dashboard
        #[arg(long)]
        json: bool,
    },

    /// Pipeline yang sedang berjalan atau menunggu di Jenkins
    Active {
        /// Cetak satu objek JSON sesuai kontrak `/api/active`
        #[arg(long)]
        json: bool,
    },

    /// Daftar dependensi dari SBOM CycloneDX hasil build
    Sbom {
        /// Id aplikasi di registry Autore (contoh: tes-web)
        #[arg(long)]
        app: String,

        /// Cetak satu objek JSON sesuai kontrak `/api/sbom/:app`
        #[arg(long)]
        json: bool,
    },

    /// Kelola ledger rilis: periksa, riwayat, cari, ekspor, migrasi, bersihkan
    Ledger {
        #[command(subcommand)]
        aksi: ledger::Aksi,
    },

    /// Siapkan environments.json (staging + production) untuk semua app di registry.tsv
    Env {
        #[command(subcommand)]
        action: lingkungan::EnvAction,
    },

    /// Catat kemajuan pipeline ke simpanan status
    Pipeline {
        #[command(subcommand)]
        aksi: PipelineAksi,
    },

    /// Penjaga port: pastikan port deploy memang milik app ini
    Port {
        #[command(subcommand)]
        aksi: port::Aksi,
    },

    /// Jenkins: job build cabang (multibranch) untuk cabang yang punya PR
    Jenkins {
        #[command(subcommand)]
        aksi: jenkins::Aksi,
    },

    /// Build cabang (PR): daftar cabang yang dibangun, terpisah dari jalur rilis
    Cabang {
        #[command(subcommand)]
        aksi: cabang::Aksi,
    },
}

#[derive(Subcommand)]
enum PipelineAksi {
    /// Rekam satu peristiwa (tahap/status/log) ke dashboard-status.json
    Record(pipeline_record::Rekaman),

    /// Identitas aplikasi dari nama job Jenkins + ledger
    Identity(pipeline_identity::Tanya),
}

/// Kemampuan mesin ini sebagai data. Dashboard web menyusun pertanyaannya dari
/// sini, jadi wajah web tidak perlu ditebak-tebak.
///
/// ATURAN: tambah pertanyaan HANYA kalau flag pasangannya (`flag`) benar-benar ada
/// di subcommand dan dihormati. Pertanyaan yang belum bisa dilaksanakan jangan
/// ditampilkan. Workspace (`workspace.rs`) memetakan `id` -> `flag`; ubah keduanya bersama.
pub(crate) fn kemampuan_json() -> String {
    let pertanyaan = [
        r#"{"id":"nama","flag":"--app-name","jenis":"teks","label":"Nama aplikasi","wajib":true,"pola":"^[a-z0-9][a-z0-9_-]{0,62}$","contoh":"aplikasi-absensi","bantuan":"Huruf kecil, angka, tanda minus. Dipakai untuk nama repo dan nama aplikasi di server."}"#,
        r#"{"id":"kode","flag":"--kode","jenis":"pilihan","label":"Isi kode contoh?","bawaan":"contoh","bantuan":"Kalau folder belum ada kodenya, pipeline tetap jalan tapi tahap pemasangan akan ditolak. Contoh kecil dari Autore langsung bisa dibuka.","pilihan":[{"nilai":"contoh","label":"Ya, taruh contoh kecil (langsung bisa dibuka)"},{"nilai":"kosong","label":"Tidak, saya sudah punya kode sendiri"}]}"#,
        r#"{"id":"alamat","flag":"--deploy-port","jenis":"pilihan","label":"Alamat di server","bawaan":"otomatis","bantuan":"Port di server untuk membuka aplikasinya. Pilih otomatis supaya tidak bentrok dengan aplikasi lain.","pilihan":[{"nilai":"otomatis","label":"Pilih otomatis (paling aman)"},{"nilai":"sendiri","label":"Saya tentukan nomor portnya"}]}"#,
    ];
    format!(
        r#"{{"versi":"{}","perintah":[{{"id":"buat-baru","judul":"Buat aplikasi baru","ringkas":"Autore menyiapkan berkas pipeline, membuat repo GitHub, mendaftarkannya ke Jenkins, lalu memasang aplikasinya di server.","pertanyaan":[{}]}}]}}"#,
        env!("CARGO_PKG_VERSION"),
        pertanyaan.join(",")
    )
}

#[derive(Subcommand)]
enum HookAction {
    /// Pasang pre-commit hook (static guard + Gitleaks native pada file staged)
    Install {
        #[arg(long, default_value = ".")]
        repo: PathBuf,
    },
    /// Copot pre-commit hook dari repositori Git
    Uninstall {
        #[arg(long, default_value = ".")]
        repo: PathBuf,
    },
    /// Cek status apakah pre-commit hook sudah terpasang
    Status {
        #[arg(long, default_value = ".")]
        repo: PathBuf,
    },
}

/// Judul baku tiap bantuan. clap menulis "Usage"/"Options" dalam bahasa
/// Inggris, dan `help_template` berlaku per Command, bukan diwarisi anak.
const TEMPLATE_BANTUAN: &str =
    "{about-with-newline}\nPemakaian: {usage}\n\n{subcommands}\nOpsi:\n{options}{after-help}";

/// Command daun tidak punya daftar subcommand; memakai template di atas
/// menyisakan satu baris kosong dobel sebelum "Opsi:".
const TEMPLATE_DAUN: &str =
    "{about-with-newline}\nPemakaian: {usage}\n\nOpsi:\n{options}{after-help}";

/// Terjemahkan teks bawaan clap pada satu command dan seluruh anak-cucunya.
fn indonesiakan(mut cmd: clap::Command) -> clap::Command {
    // `help` dan `version` baru dibuat clap saat command di-build, jadi
    // argumennya cuma bisa ditimpa sesudah build().
    cmd.build();
    let nama: Vec<String> = cmd
        .get_subcommands()
        .map(|c| c.get_name().to_string())
        .collect();
    let bercabang = nama.iter().any(|n| n != "help");
    for n in nama {
        cmd = cmd.mut_subcommand(&n, indonesiakan);
    }
    let punya = |id: &str| cmd.get_arguments().any(|a| a.get_id() == id);
    let (help, versi) = (punya("help"), punya("version"));
    cmd = cmd.help_template(if bercabang {
        TEMPLATE_BANTUAN
    } else {
        TEMPLATE_DAUN
    });
    // Command tanpa anak tidak punya subcommand `help`; memanggil
    // mut_subcommand untuknya panic.
    if cmd.get_subcommands().any(|c| c.get_name() == "help") {
        cmd = cmd.mut_subcommand("help", |c| {
            c.about("Tampilkan bantuan untuk perintah tertentu")
        });
    }
    if help {
        cmd = cmd.mut_arg("help", |a| a.help("Tampilkan bantuan"));
    }
    if versi {
        cmd = cmd.mut_arg("version", |a| a.help("Tampilkan versi"));
    }
    cmd
}

/// Command clap dengan teks bawaan berbahasa Indonesia.
fn bantuan_indonesia() -> clap::Command {
    use clap::CommandFactory;
    indonesiakan(Cli::command())
}

fn main() {
    if let Ok(exe) = std::env::current_exe() {
        updater::cleanup_stale_old_binary(&exe);
    }
    inquire::set_global_render_config(claude_render_config());
    // Tiga teks bantuan terakhir ("Print help" dan sejenisnya) datang dari clap
    // sendiri, bukan dari atribut kita, jadi hanya bisa ditimpa lewat builder.
    let cli = match bantuan_indonesia().try_get_matches() {
        Ok(m) => Cli::from_arg_matches(&m).unwrap_or_else(|e| e.exit()),
        Err(e) => e.exit(),
    };
    if let Some(command) = cli.command {
        let code = execute_command(command, false, &mut None);
        if code != 0 {
            process::exit(code);
        }
        return;
    }

    // Tanpa subcommand: menu ramah (cli/src/launcher.rs). Menu hanya ditampilkan di terminal;
    // stdout dipipe menghasilkan panduan singkat. `AUTORE_MENU_PILIHAN` melewati prompt (khusus tes).
    match launcher::menu_awal() {
        1 => process::exit(launcher::jalankan_web(
            &launcher::SistemNyata,
            &mut std::io::stdout(),
        )),
        2 => {}
        4 => process::exit(admin::menu(&launcher::SistemNyata, &mut std::io::stdout())),
        _ => return,
    }

    // Sudah berdiri di dalam folder project (.git/Dockerfile/Jenkinsfile)? Pakai sebagai project aktif,
    // jadi status bar tidak lagi bilang "(belum ada project)".
    let mut active_project: Option<PathBuf> = std::env::current_dir()
        .ok()
        .and_then(|cwd| project_aktif_awal(&cwd));
    let mut last_note: Option<String> = None;

    // Terminal interaktif -> satu sesi TUI untuk seluruh alur: menu, log proses, dan
    // pertanyaan semua di layar yang sama. Output dipipe -> daftar teks seperti semula.
    // Pemeriksaan ini harus jalan SEBELUM ada yang menulis ke stdout di Windows: handle
    // stdout Rust di-cache, dan `Tangkap` baru bisa menggantinya selama belum dipakai.
    if !tui::stdout_terminal() {
        text_menu_loop(&mut active_project, &mut last_note);
        return;
    }
    {
        let Some(mut sesi) = tui::Session::start(MENU, project_label(active_project.as_deref()))
        else {
            text_menu_loop(&mut active_project, &mut last_note);
            return;
        };

        // Folder project aktif dipakai bareng thread pekerja, jadi dibagi lewat Arc<Mutex>.
        let proyek = std::sync::Arc::new(std::sync::Mutex::new(active_project.clone()));
        while let Some(index) = sesi.pick() {
            if let Some(note) = last_note.take() {
                sesi.set_status(note);
            }
            let command = commands_for(index);
            let label = MENU[index].label;
            let proyek_thread = std::sync::Arc::clone(&proyek);
            let code = sesi.run(label, move || {
                let mut aktif = proyek_thread.lock().unwrap_or_else(|e| e.into_inner());
                execute_command(command, true, &mut aktif)
            });
            last_note = Some(note_for(index, code));
            sesi.set_status(note_for(index, code));
            let kini = proyek.lock().unwrap_or_else(|e| e.into_inner()).clone();
            sesi.set_project(project_label(kini.as_deref()));
        }
        sesi.close();
    }
}

/// Menu utama mode teks sampai user keluar (dipakai kalau TUI tidak bisa dipakai).
fn text_menu_loop(active_project: &mut Option<PathBuf>, last_note: &mut Option<String>) {
    while let Some((index, command)) =
        prompt_main_menu(active_project.as_deref(), last_note.as_deref())
    {
        let code = execute_command(command, true, active_project);
        *last_note = Some(note_for(index, code));
        if !prompt_after_action() {
            break;
        }
    }
}

/// Handler subcommand admin: satu tempat supaya keempat cabang tidak menduplikasi argv.
fn perintah_admin(aksi: admin::Aksi) -> i32 {
    admin::jalankan(&launcher::SistemNyata, aksi, &mut std::io::stdout())
}

fn execute_command(
    command: Commands,
    interactive: bool,
    active_project: &mut Option<PathBuf>,
) -> i32 {
    match command {
        Commands::Start => perintah_admin(admin::Aksi::Start),
        Commands::Stop => perintah_admin(admin::Aksi::Stop),
        Commands::Restart => perintah_admin(admin::Aksi::Restart),
        Commands::Logs { no_follow, lines } => perintah_admin(admin::Aksi::Logs {
            follow: !no_follow,
            lines,
        }),
        Commands::Console {
            sumber,
            build,
            mulai,
            follow,
            lines,
            json,
        } => console::jalankan(&sumber, build, mulai, follow, lines, json),
        Commands::Init {
            app_name,
            stack,
            app_port,
            deploy_port,
            output_dir,
            force,
            health_path,
            kode,
            manual,
        } => {
            let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
            let tanya = manual && bisa_tanya();
            let resolved_name = match app_name {
                Some(n) => n,
                None if tanya => match ui_ask_text("Nama aplikasi", &nama_app_bawaan(&cwd)) {
                    Some(n) => n.trim().to_string(),
                    None => return 1,
                },
                None => nama_app_bawaan(&cwd),
            };
            if let Err(e) = validate_app_name(&resolved_name) {
                eprintln!("{} {}", "ERROR:".red().bold(), e);
                return 1;
            }

            let resolved_stack = match stack {
                Some(s) => match TechStack::from_str_loose(&s) {
                    Some(st) => st,
                    None => {
                        eprintln!(
                            "{} Stack '{}' tidak dikenali. Pilih: python, nodejs, java, go, dotnet, php",
                            "ERROR:".red().bold(),
                            s
                        );
                        return 1;
                    }
                },
                None if tanya => match connect::deteksi_stack(&cwd) {
                    Some(st) => {
                        println!("  Stack terdeteksi: {st}");
                        st
                    }
                    None => match ui_ask_choose("Pilih bahasa / Tech Stack", &stack_labels())
                        .and_then(stack_at)
                    {
                        Some(st) => st,
                        None => return 1,
                    },
                },
                None => match connect::deteksi_stack(&cwd) {
                    Some(st) => st,
                    None => {
                        eprintln!(
                            "{} Stack tidak bisa dideteksi dari isi folder; sebut --stack python|nodejs|java|go|dotnet|php",
                            "ERROR:".red().bold()
                        );
                        return 1;
                    }
                },
            };

            let port_terdeteksi = connect::deteksi_port_aplikasi(&cwd);
            let resolved_port = match app_port {
                Some(p) => p,
                None if tanya => match ui_ask_u16(
                    "Port aplikasi di dalam container",
                    port_terdeteksi.unwrap_or_else(|| resolved_stack.default_port()),
                ) {
                    Some(p) => p,
                    None => return 1,
                },
                None => port_terdeteksi.unwrap_or_else(|| resolved_stack.default_port()),
            };

            // Port deploy memakai ledger lingkungan (staging + production);
            // registry.tsv hanya cermin port staging. Saran dan pilihan pengguna
            // harus lewat alokator yang sama supaya angka yang dijanjikan benar-benar
            // dipakai Jenkinsfile dan container.
            let workspace = workspace::workspace_dir();
            let saran_port = lingkungan::saran_port(&workspace, &resolved_name).unwrap_or(8300);
            let resolved_deploy_port = match deploy_port {
                Some(p) => {
                    if let Err(e) = lingkungan::validasi_port_pilihan(&workspace, &resolved_name, p)
                    {
                        eprintln!("{} {}", "ERROR:".red().bold(), e);
                        return 1;
                    }
                    p
                }
                None if tanya => loop {
                    match ui_ask_u16("Port deploy di server (host)", saran_port) {
                        Some(p) => {
                            match lingkungan::validasi_port_pilihan(&workspace, &resolved_name, p) {
                                Ok(()) => break p,
                                Err(e) => eprintln!("{} {e}", "ERROR:".red().bold()),
                            }
                        }
                        None => return 1,
                    }
                },
                None => saran_port,
            };

            let cfg = InitConfig {
                app_name: resolved_name,
                stack: resolved_stack,
                app_port: resolved_port,
                deploy_port: resolved_deploy_port,
            };

            if interactive {
                let target_dir = resolve_interactive_project_dir(&cwd, &cfg.app_name);
                cetak_pindai(&target_dir, cfg.deploy_port);
                let mut effective_force = force;
                if manual && !effective_force && has_existing_pipeline_files(&target_dir) {
                    let prompt_msg = format!(
                        "Project '{}' ({}) sudah punya Dockerfile/Jenkinsfile. Timpa dengan yang baru?",
                        cfg.app_name,
                        target_dir.display()
                    );
                    if ui_ask_confirm(&prompt_msg, false) == Some(true) {
                        effective_force = true;
                    } else {
                        println!(
                            "{}",
                            "  i Dibatalkan — file project lama tidak diubah.".yellow()
                        );
                        return 0;
                    }
                }
                match bootstrap_interactive_project(
                    &cwd,
                    &workspace::workspace_dir(),
                    &cfg,
                    effective_force,
                    health_path.as_deref(),
                ) {
                    Ok((project_dir, files, hook_path, git_created)) => {
                        let _ = std::env::set_current_dir(&project_dir);
                        *active_project = Some(project_dir.clone());
                        println!(
                            "\n{}",
                            "✔ Project baru berhasil disiapkan otomatis:".green().bold()
                        );
                        println!("  • Folder project : {}", project_dir.display());
                        println!(
                            "  • Stack & port   : {} (app port {})",
                            cfg.stack, cfg.app_port
                        );
                        if git_created {
                            println!("  • Git repository : aktif (branch 'main')");
                        } else {
                            println!("  • Git repository : sudah ada");
                        }
                        for f in files {
                            println!("  • File pipeline  : {}", f.display());
                        }
                        match tawarkan_kode_contoh(&project_dir, cfg.stack, None, tanya) {
                            Ok(dibuat) if !dibuat.is_empty() => println!(
                                "  • Kode contoh    : {} ditulis — ganti dengan kodemu",
                                dibuat.join(", ")
                            ),
                            Ok(_) => {}
                            Err(e) => eprintln!("{} {}", "ERROR:".red().bold(), e),
                        }
                        println!("  • Satpam Git     : aktif ({})", hook_path.display());
                        let (staging_port, production_port) =
                            lingkungan::port_tercatat(&workspace, &cfg.app_name)
                                .unwrap_or((cfg.deploy_port, cfg.deploy_port));
                        workspace::catat_port(
                            &workspace,
                            &cfg.app_name,
                            cfg.app_port,
                            staging_port,
                        );
                        {
                            println!(
                                "  • Staging      : http://localhost:{staging_port} (otomatis dari push)"
                            );
                            println!(
                                "  • Production   : http://localhost:{production_port} (setelah promotion disetujui)"
                            );
                        }
                        cetak_pengingat_versi();
                        0
                    }
                    Err(e) => {
                        eprintln!("{} {}", "ERROR:".red().bold(), e);
                        1
                    }
                }
            } else {
                cetak_pindai(&output_dir, cfg.deploy_port);
                let (staging_port, production_port, _) = match lingkungan::pastikan_entri_pilihan(
                    &workspace,
                    &cfg.app_name,
                    cfg.app_port,
                    deploy_port,
                ) {
                    Ok(pasangan) => pasangan,
                    Err(e) => {
                        eprintln!("{} {}", "ERROR:".red().bold(), e);
                        return 1;
                    }
                };
                let path_health = match tentukan_path_health(health_path.as_deref(), &output_dir) {
                    Ok(p) => p,
                    Err(e) => {
                        eprintln!("{} {}", "ERROR:".red().bold(), e);
                        return 1;
                    }
                };
                match generate_project_files_dengan_health(
                    &cfg,
                    &output_dir,
                    force,
                    staging_port,
                    &path_health,
                ) {
                    Ok(files) => {
                        println!(
                            "\n{}",
                            "✔ Berhasil men-generate file pipeline standar kantor:"
                                .green()
                                .bold()
                        );
                        for f in files {
                            println!("  • {}", f.display());
                        }
                        workspace::catat_port(
                            &workspace,
                            &cfg.app_name,
                            cfg.app_port,
                            staging_port,
                        );
                        println!(
                            "  • Staging     : http://localhost:{staging_port} (otomatis dari push)"
                        );
                        println!(
                            "  • Production  : http://localhost:{production_port} (setelah promotion disetujui)"
                        );
                        match tawarkan_kode_contoh(&output_dir, cfg.stack, kode.as_deref(), tanya) {
                            Ok(dibuat) if !dibuat.is_empty() => {
                                println!(
                                    "  • Kode contoh : {} ditulis — ganti dengan kodemu",
                                    dibuat.join(", ")
                                );
                                println!(
                                    "  • Pintu health: {} → {{\"status\":\"ok\"}}",
                                    path_health
                                );
                            }
                            Ok(_) => {}
                            Err(e) => {
                                eprintln!("{} {}", "ERROR:".red().bold(), e);
                                return 1;
                            }
                        }
                        peringatkan_folder_kosong(&output_dir);
                        cetak_pengingat_versi();
                        0
                    }
                    Err(e) => {
                        eprintln!("{} {}", "ERROR:".red().bold(), e);
                        1
                    }
                }
            }
        }

        Commands::Dev {
            app_name,
            stack,
            app_port,
            port,
            project_name,
            no_watch,
            health_path,
        } => dev::jalankan(dev::DevArgs {
            app_name,
            stack,
            app_port,
            port,
            project_name,
            no_watch,
            health_path,
        }),

        Commands::Scan {
            path,
            severity,
            no_docker,
            include_build_dirs,
            docker: _,
        } => {
            let target_path = if interactive {
                match pick_interactive_target_project(
                    path,
                    "Pilih project yang ingin di-scan:",
                    active_project,
                ) {
                    Some(p) => p,
                    None => return 0,
                }
            } else {
                path
            };
            clear_gate_reason();
            println!(
                "{} Memindai keamanan kode di '{}'...",
                "==>".cyan().bold(),
                target_path.display()
            );

            let scan_res = scanner::scan_directory_with(
                &target_path,
                &scanner::ScanOptions {
                    skip_build_dirs: !include_build_dirs,
                },
            );
            match scan_res {
                Ok(report) => {
                    if !report.is_clean() {
                        eprintln!("\n{}", "🚫 [AUTORE SECURITY GATE — DIBLOKIR]".red().bold());
                        let mut reasons = Vec::new();
                        for v in &report.violations {
                            eprintln!(
                                "  {} {}:{} [{}] — {}",
                                "✘".red().bold(),
                                v.file.display(),
                                v.line,
                                v.rule.yellow(),
                                v.message
                            );
                            reasons.push(format!(
                                "{}:{} [{}] — {}",
                                v.file.display(),
                                v.line,
                                v.rule,
                                v.message
                            ));
                        }
                        write_gate_reason(&reasons.join("; "));
                        return 1;
                    }
                    println!(
                        "  {} [1/3] Static Guard LULUS ({} file diperiksa).",
                        "✔".green().bold(),
                        report.scanned_files
                    );
                }
                Err(e) => {
                    eprintln!("{} {}", "ERROR:".red().bold(), e);
                    return 1;
                }
            }

            if no_docker {
                println!(
                    "{}",
                    "⚠ Mode --no-docker: hanya static guard (NON-AUTHORITATIVE, Gitleaks & Trivy TIDAK dijalankan)."
                        .yellow()
                        .bold()
                );
            } else if let Err(e) = external::run_authoritative_scan(&target_path, &severity) {
                let (head, body) = e.split_once('\n').unwrap_or((&e, ""));
                eprintln!("  {} {}", "✘".red().bold(), head);
                if !body.trim().is_empty() {
                    eprintln!("{body}");
                }
                eprintln!(
                    "\n{} Perbaiki temuan di atas, lalu jalankan ulang: autore scan",
                    "🚫 [AUTORE SECURITY GATE — DIBLOKIR]".red().bold()
                );
                write_gate_reason(head);
                return 1;
            }

            println!("{}", "✔ SEMUA PEMERIKSAAN KEAMANAN LULUS!".green().bold());
            0
        }

        Commands::ScanImage {
            image,
            severity,
            sbom_output,
            no_docker,
        } => {
            clear_gate_reason();
            println!(
                "{} Memeriksa keamanan Docker image '{}' (severity: {})...",
                "==>".cyan().bold(),
                image,
                severity
            );
            if image == "latest" || image.ends_with(":latest") {
                eprintln!(
                    "\n{} Tag :latest dilarang. Gunakan immutable commit tag.",
                    "🚫 [AUTORE SECURITY GATE — DIBLOKIR]".red().bold()
                );
                write_gate_reason("Tag :latest dilarang. Gunakan immutable commit tag.");
                return 1;
            }
            if no_docker {
                println!(
                    "{}",
                    "⚠ Mode --no-docker: pemeriksaan image dilewati (NON-AUTHORITATIVE)."
                        .yellow()
                        .bold()
                );
            } else {
                let opts = external::ImageScanOptions {
                    image: &image,
                    severity: &severity,
                    sbom_output: sbom_output.as_deref(),
                };
                if let Err(e) = external::run_authoritative_image_scan(&opts) {
                    eprintln!(
                        "\n{} {}",
                        "🚫 [AUTORE SECURITY GATE — DIBLOKIR]".red().bold(),
                        e
                    );
                    write_gate_reason(e.lines().next().unwrap_or(&e));
                    return 1;
                }
            }
            println!("{}", "✔ PEMERIKSAAN DOCKER IMAGE LULUS!".green().bold());
            0
        }

        Commands::Hook { action } => match action {
            HookAction::Install { repo } => {
                let target_repo = if interactive {
                    match pick_interactive_target_project(
                        repo,
                        "Pilih project yang ingin dipasang Satpam Git:",
                        active_project,
                    ) {
                        Some(p) => p,
                        None => return 0,
                    }
                } else {
                    repo
                };
                match hooks::install_pre_commit_hook(&target_repo) {
                    Ok(hook_path) => {
                        println!(
                            "{} Satpam Pintu 1 (pre-commit hook) aktif di: {}",
                            "✔".green().bold(),
                            hook_path.display()
                        );
                        println!(
                            "  Setiap `git commit` kini otomatis diperiksa oleh `autore scan`!"
                        );
                        0
                    }
                    Err(e) => {
                        eprintln!("{} {}", "ERROR:".red().bold(), e);
                        1
                    }
                }
            }
            HookAction::Uninstall { repo } => {
                let target_repo = if interactive {
                    match pick_interactive_target_project(
                        repo,
                        "Pilih project yang ingin dicopot Satpam Git-nya:",
                        active_project,
                    ) {
                        Some(p) => p,
                        None => return 0,
                    }
                } else {
                    repo
                };
                match hooks::uninstall_pre_commit_hook(&target_repo) {
                    Ok(true) => {
                        println!("{} Pre-commit hook berhasil dicopot.", "✔".green().bold());
                        0
                    }
                    Ok(false) => {
                        println!("Info: Pre-commit hook belum terpasang.");
                        0
                    }
                    Err(e) => {
                        eprintln!("{} {}", "ERROR:".red().bold(), e);
                        1
                    }
                }
            }
            HookAction::Status { repo } => {
                if hooks::is_hook_installed(&repo) {
                    println!(
                        "{} Pre-commit hook Autore: {}",
                        "✔".green().bold(),
                        "AKTIF".green().bold()
                    );
                } else {
                    println!(
                        "{} Pre-commit hook Autore: {}",
                        "•".yellow().bold(),
                        "BELUM TERPASANG (jalankan `autore hook install`)".yellow()
                    );
                }
                0
            }
        },

        Commands::Doctor { bersihkan } => {
            if bersihkan {
                doctor::bersihkan_kebersihan();
            }
            if doctor::print_doctor_report() {
                0
            } else {
                1
            }
        }

        Commands::Update => match updater::run_self_update() {
            Ok(Some(exe_path)) => {
                // Di sesi TUI jangan exit dari thread pekerja: terminal belum dipulihkan.
                // ponytail: belum restart otomatis; tambah kalau sesi bisa di-close dari sini.
                if tui_hidup() {
                    println!(
                        "  {} Update terpasang. Tekan q lalu jalankan `autore` lagi.",
                        "↻".cyan().bold()
                    );
                    return 0;
                }
                if interactive {
                    println!(
                        "  {} Memuat ulang Autore ke versi terbaru...",
                        "↻".cyan().bold()
                    );
                    if prompt_after_action() {
                        updater::restart_into(&exe_path);
                    }
                    process::exit(0);
                }
                0
            }
            Ok(None) => 0,
            Err(e) => {
                eprintln!("{} {e}", "ERROR:".red().bold());
                1
            }
        },

        Commands::Release { action } => release::run(action),

        Commands::Rilis => rilis::jalankan(),

        Commands::Deploy {
            path,
            git_url,
            reconfigure,
            author_name,
            author_email,
        } => {
            let target_dir = if interactive {
                match pick_interactive_target_project(
                    path,
                    "Pilih project yang ingin disambungkan ke Jenkins:",
                    active_project,
                ) {
                    Some(p) => p,
                    None => return 0,
                }
            } else {
                path
            };

            let conf_path = jenkins::default_config_path();
            let jk_cfg = match ensure_jenkins_config(&conf_path, interactive, reconfigure) {
                Some(c) => c,
                // Menu interaktif: batal memilih = keluar tenang. Jalur satu-perintah
                // (dipakai dashboard lewat API) tidak boleh mengaku sukses saat tidak ada
                // yang dikerjakan — pemanggil butuh membedakan gagal dan berhasil.
                None => return if interactive { 0 } else { 1 },
            };

            let job_name = jenkins::infer_project_job_name(&target_dir);
            // Satu proses per aplikasi: kunci yang sama dipakai connect, deploy,
            // dan dashboard (lewat API), jadi tidak ada dua push/serah-terima yang
            // berjalan bersamaan untuk folder yang sama.
            let _kunci = match kunci_kerja::ambil(
                target_dir.parent().unwrap_or(&target_dir),
                &job_name,
                "deploy",
            ) {
                Ok(k) => k,
                Err(e) => {
                    eprintln!("{e}");
                    return 1;
                }
            };
            let existing_remote = jenkins::read_git_remote_origin(&target_dir);
            let resolved_git_url = match (git_url, existing_remote) {
                (Some(u), _) => u,
                (None, Some(u)) => u,
                (None, None) if interactive => {
                    let default_repo =
                        format!("https://github.com/tugure-git-intern/{job_name}.git");
                    match ui_ask_text("URL repositori GitHub", &default_repo) {
                        Some(u) => u.trim().to_string(),
                        None => return 0,
                    }
                }
                (None, None) => {
                    eprintln!(
                        "{} Remote git `origin` belum diatur. Gunakan `--git-url <URL>`.",
                        "ERROR:".red().bold()
                    );
                    return 1;
                }
            };

            println!(
                "{} Menyiapkan Git & mendaftarkan project '{}' ke Jenkins ({})...",
                "==>".cyan().bold(),
                job_name,
                jk_cfg.url
            );
            // Identitas author hanya ada kalau dipanggil dari dashboard (flag dari sesi);
            // dipanggil langsung dari terminal = identitas bot seperti dulu.
            let author = jenkins::validasi_author(author_name.as_deref(), author_email.as_deref());
            if let Err(e) = jenkins::ensure_git_committed_and_remote(
                &target_dir,
                &resolved_git_url,
                author.as_ref(),
            ) {
                eprintln!("{} {e}", "ERROR:".red().bold());
                return 1;
            }
            // Push gagal = deploy gagal. Jalur satu-perintah inilah yang dipakai dashboard,
            // jadi klaim sukses di sini berarti "Deploy terkirim" untuk kode yang tidak
            // pernah sampai ke remote.
            if !git_push_main(&target_dir) {
                eprintln!(
                    "{} Gagal push ke {}. Pastikan remote bisa ditulis (misalnya token GitHub punya izin tulis ke repo itu).",
                    "ERROR:".red().bold(),
                    github::tanpa_kredensial(&resolved_git_url)
                );
                return 1;
            }

            match jenkins::register_jenkins(&jk_cfg, &job_name, &resolved_git_url, "main", true) {
                Ok(job_url) => {
                    println!(
                        "\n{} Project '{}' berhasil disambungkan & di-build di Jenkins!",
                        "✔".green().bold(),
                        job_name
                    );
                    println!("  • Folder project : {}", target_dir.display());
                    println!(
                        "  • Repo Git       : {}",
                        github::tanpa_kredensial(&resolved_git_url)
                    );
                    println!("  • Job Jenkins    : {job_url}");
                    println!("  • Status Build   : Sedang berjalan (notifikasi hasil akan dikirim ke Telegram)");
                    0
                }
                Err(e) => {
                    eprintln!("{} {e}", "ERROR:".red().bold());
                    if e.contains("401/403") {
                        let _ = std::fs::remove_file(&conf_path);
                        eprintln!(
                            "  {} Kredensial lama dihapus. Pilih menu ini lagi untuk memasukkan password baru.",
                            "ℹ".yellow()
                        );
                    }
                    1
                }
            }
        }

        Commands::Kemampuan => {
            println!("{}", kemampuan_json());
            0
        }

        Commands::Runs { json, days, limit } => runs::jalankan(days, limit, json),

        Commands::Active { json } => active::jalankan(json),
        Commands::Sbom { app, json } => sbom::jalankan(&app, json),
        Commands::Env { action } => lingkungan::jalankan(action),

        Commands::Ledger { aksi } => ledger::jalankan(aksi),

        Commands::Port { aksi } => port::jalankan(aksi),

        Commands::Jenkins { aksi } => jenkins::jalankan(aksi),

        Commands::Cabang { aksi } => cabang::jalankan(aksi),

        Commands::Status { json } => {
            // Satu sumber: apa yang ditulis pipeline (serve) + registry + docker.
            // Peringatan harus ke stderr supaya stdout `--json` tetap satu JSON.
            let snap = status::build(&workspace::workspace_dir());
            if let Some(pesan) = status::peringatan_versi_dashboard(
                &status::dir_dashboard(),
                env!("CARGO_PKG_VERSION"),
            ) {
                eprintln!("PERINGATAN: {pesan}");
            }
            if json {
                println!("{}", status::canonical(&snap));
                return 0;
            }
            println!(
                "\n{} Status Sistem: {}\n",
                "==>".cyan().bold(),
                snap.system_status
            );
            println!(
                "  • Infrastruktur : jenkins={} nexus={} sonarqube={} agent={}",
                snap.infra.jenkins, snap.infra.nexus, snap.infra.sonarqube, snap.infra.agent
            );
            println!(
                "  • Aplikasi      : {} terdaftar, {} container jalan",
                snap.stats.total_apps, snap.stats.running_containers
            );
            if snap.applications.is_empty() {
                println!("  • (belum ada aplikasi yang didaftarkan)");
            }
            for a in &snap.applications {
                println!("    - {:<28} {}", a.name, a.status);
            }
            println!(
                "  • Pipeline      : {} ({} tahap)",
                snap.latest_pipeline.status,
                snap.latest_pipeline.stages.len()
            );
            if !snap.latest_pipeline.failure_reason.is_empty() {
                println!(
                    "    {} {}",
                    "SEBAB:".red().bold(),
                    snap.latest_pipeline.failure_reason
                );
            }
            0
        }

        Commands::Pipeline {
            aksi: PipelineAksi::Record(rekaman),
        } => pipeline_record::jalankan(&rekaman),

        Commands::Pipeline {
            aksi: PipelineAksi::Identity(tanya),
        } => tanya.jalankan(),

        Commands::QuickStart {
            path,
            app_name,
            stack,
            app_port,
            deploy_port,
            kode,
            org,
            kunci,
            wajib_review,
            author_name,
            author_email,
            health_path,
        } => {
            let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
            let base_dir = if path == std::path::Path::new(".") {
                cwd.clone()
            } else {
                path
            };

            let default_name = cwd
                .file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.to_ascii_lowercase().replace(' ', "-"))
                .filter(|n| validate_app_name(n).is_ok())
                .unwrap_or_else(|| "project-baru".to_string());

            let resolved_name = match app_name {
                Some(n) => n.trim().to_string(),
                None if interactive => match ui_ask_text("Nama project", &default_name) {
                    Some(n) => n.trim().to_string(),
                    None => return 0,
                },
                None => default_name,
            };
            if let Err(e) = validate_app_name(&resolved_name) {
                eprintln!("{} {}", "ERROR:".red().bold(), e);
                return 1;
            }
            if let Some(ref o) = org {
                if let Err(e) = validate_org_name(o.trim()) {
                    eprintln!("{} {}", "ERROR:".red().bold(), e);
                    return 1;
                }
            }

            let resolved_stack = match stack {
                Some(s) => match TechStack::from_str_loose(&s) {
                    Some(st) => st,
                    None => {
                        eprintln!(
                            "{} Stack '{}' tidak dikenali. Pilih: python, nodejs, java, go, dotnet, php",
                            "ERROR:".red().bold(),
                            s
                        );
                        return 1;
                    }
                },
                None if interactive => {
                    match ui_ask_choose("Teknologi project", &stack_labels()).and_then(stack_at) {
                        Some(st) => st,
                        None => return 0,
                    }
                }
                None => TechStack::Python,
            };

            let resolved_app_port = app_port.unwrap_or_else(|| resolved_stack.default_port());
            // Alokator yang sama dengan init/dashboard: ledger lingkungan
            // (staging + production) yang dicerminkan ke registry.
            let workspace = workspace::workspace_dir();
            let resolved_deploy_port = match deploy_port {
                Some(p) => {
                    if let Err(e) = lingkungan::validasi_port_pilihan(&workspace, &resolved_name, p)
                    {
                        eprintln!("{} {}", "ERROR:".red().bold(), e);
                        return 1;
                    }
                    p
                }
                None => match lingkungan::saran_port(&workspace, &resolved_name) {
                    Ok(p) => p,
                    Err(e) => {
                        eprintln!("{} {}", "ERROR:".red().bold(), e);
                        return 1;
                    }
                },
            };

            let cfg = InitConfig {
                app_name: resolved_name,
                stack: resolved_stack,
                app_port: resolved_app_port,
                deploy_port: resolved_deploy_port,
            };
            let target_dir = resolve_interactive_project_dir(&base_dir, &cfg.app_name);

            println!(
                "\n{} Alur 1-klik — project '{}'",
                "●".cyan().bold(),
                cfg.app_name.bold()
            );
            println!("  • Folder      : {}", target_dir.display());
            println!("  • Teknologi   : {}", cfg.stack);
            println!("  • Port app    : {}", cfg.app_port);
            println!("  • Port registry : {}\n", cfg.deploy_port);

            let pilihan_kode = kode.trim().to_lowercase();
            if pilihan_kode != "contoh" && pilihan_kode != "kosong" {
                eprintln!(
                    "{} Pilihan kode '{}' tidak dikenal. Pakai: contoh atau kosong",
                    "ERROR:".red().bold(),
                    kode
                );
                return 1;
            }
            // Ditulis lebih dulu supaya tahap pemasangan tidak ditolak karena folder
            // kosong. `tulis_kode_contoh` tidak pernah menimpa berkas yang sudah ada,
            // jadi aman dipanggil walau folder sudah berisi aplikasi sendiri.
            if pilihan_kode == "contoh" {
                match templates::tulis_kode_contoh(&target_dir, cfg.stack) {
                    Ok(dibuat) if !dibuat.is_empty() => {
                        println!("  • Kode contoh : {} ditulis", dibuat.join(", "))
                    }
                    Ok(_) => println!(
                        "  • Kode contoh : sudah ada, tidak ditimpa ({})",
                        target_dir.display()
                    ),
                    Err(e) => {
                        eprintln!("{} Gagal menulis kode contoh: {e}", "ERROR:".red().bold());
                        return 1;
                    }
                }
            }

            let mut effective_force = false;
            if has_existing_pipeline_files(&target_dir) {
                if !interactive {
                    eprintln!(
                        "{} Folder {} sudah punya Dockerfile/Jenkinsfile. Pilih folder lain.",
                        "ERROR:".red().bold(),
                        target_dir.display()
                    );
                    return 1;
                }
                let msg = format!(
                    "Folder {} sudah punya Dockerfile/Jenkinsfile. Timpa dengan yang baru?",
                    target_dir.display()
                );
                if ui_ask_confirm(&msg, false) == Some(true) {
                    effective_force = true;
                } else {
                    println!("{}", "  i Dibatalkan — file lama tidak diubah.".yellow());
                    return 0;
                }
            }
            let (staging_port, production_port, _) = match lingkungan::pastikan_entri_pilihan(
                &workspace,
                &cfg.app_name,
                cfg.app_port,
                deploy_port,
            ) {
                Ok(pasangan) => pasangan,
                Err(e) => {
                    eprintln!("{} {e}", "ERROR:".red().bold());
                    return 1;
                }
            };
            let path_health = match tentukan_path_health(health_path.as_deref(), &target_dir) {
                Ok(p) => p,
                Err(e) => {
                    eprintln!("{} {}", "ERROR:".red().bold(), e);
                    return 1;
                }
            };
            match generate_project_files_dengan_health(
                &cfg,
                &target_dir,
                effective_force,
                staging_port,
                &path_health,
            ) {
                Ok(files) => {
                    println!("  {} File pipeline dibuat:", "1/4".green().bold());
                    for f in files {
                        println!("      • {}", f.display());
                    }
                    peringatkan_folder_kosong(&target_dir);
                    progress::tahap("kerangka", "selesai", "Kerangka aplikasi & pipeline siap.");
                }
                Err(e) => {
                    eprintln!("{} {e}", "ERROR:".red().bold());
                    return 1;
                }
            }
            let _ = std::env::set_current_dir(&target_dir);
            *active_project = Some(target_dir.clone());
            // Port dikunci sebelum deploy jalan: aplikasi berikutnya tidak boleh
            // diberi port ini walau container-nya belum naik.
            workspace::catat_port(&workspace, &cfg.app_name, cfg.app_port, staging_port);
            println!("  • Staging     : http://localhost:{staging_port} (otomatis dari push)");
            println!(
                "  • Production  : http://localhost:{production_port} (setelah promotion disetujui)"
            );

            let token = match github::resolve_token() {
                Some(t) => t,
                None if interactive => {
                    println!(
                        "  {} Belum ada token GitHub. Buat sekali di https://github.com/settings/tokens (centang scope 'repo').",
                        "i".cyan().bold()
                    );
                    match ui_ask_secret("Token GitHub") {
                        Some(t) => match github::save_token(&t) {
                            Ok(p) => {
                                println!(
                                    "  {} Token GitHub tersimpan di {}",
                                    "✔".green().bold(),
                                    p.display()
                                );
                                t
                            }
                            Err(e) => {
                                eprintln!("{} {e}", "ERROR:".red().bold());
                                return 1;
                            }
                        },
                        None => return 0,
                    }
                }
                None => {
                    eprintln!(
                        "{} Token GitHub tidak ditemukan. Set AUTORE_GITHUB_TOKEN atau jalankan lewat menu.",
                        "ERROR:".red().bold()
                    );
                    return 1;
                }
            };

            let owner = match github::whoami(&token) {
                Ok(o) => o,
                Err(e) => {
                    eprintln!("{} {e}", "ERROR:".red().bold());
                    return 1;
                }
            };
            let kebijakan = kebijakan::muat();
            if let Some(o) = kebijakan::org_tujuan(&kebijakan, org.as_deref(), &owner) {
                if let Err(e) = validate_org_name(&o) {
                    eprintln!(
                        "{} {e} (dari --org atau org_default di kebijakan.conf)",
                        "ERROR:".red().bold()
                    );
                    return 1;
                }
            }
            let (full_name, created) = match github::ensure_repo(
                &token,
                &owner,
                &cfg.app_name,
                kebijakan::org_tujuan(&kebijakan, org.as_deref(), &owner).as_deref(),
            ) {
                Ok(v) => v,
                Err(e) => {
                    eprintln!("{} {e}", "ERROR:".red().bold());
                    return 1;
                }
            };
            println!(
                "  {} Repo GitHub {} {}",
                "2/4".green().bold(),
                full_name,
                if created {
                    "(baru dibuat)"
                } else {
                    "(sudah ada)"
                }
            );
            progress::tahap("repo", "selesai", &format!("Repo GitHub {full_name} siap."));

            let git_url = format!("https://github.com/{full_name}.git");
            // Identitas author hanya ada kalau dipanggil dari dashboard (flag dari
            // sesi); dipanggil langsung dari terminal = identitas bot seperti dulu.
            let author = jenkins::validasi_author(author_name.as_deref(), author_email.as_deref());
            if let Err(e) =
                jenkins::ensure_git_committed_and_remote(&target_dir, &git_url, author.as_ref())
            {
                eprintln!("{} {e}", "ERROR:".red().bold());
                return 1;
            }
            println!("  {} Push ke Git...", "3/4".green().bold());
            if !git_push_main(&target_dir) {
                eprintln!(
                    "{} Gagal push ke {}. Pastikan token GitHub punya izin tulis ke repo itu.",
                    "ERROR:".red().bold(),
                    github::tanpa_kredensial(&git_url)
                );
                return 1;
            }
            println!("      • {} terkirim", github::tanpa_kredensial(&git_url));
            progress::tahap("kirim", "selesai", "Kode terkirim ke GitHub.");
            kunci_setelah_push(&token, &full_name, "main", kunci, wajib_review);

            let conf_path = jenkins::default_config_path();
            let jk_cfg = match ensure_jenkins_config(&conf_path, interactive, false) {
                Some(c) => c,
                None => return 1,
            };

            match jenkins::register_jenkins(&jk_cfg, &cfg.app_name, &git_url, "main", false) {
                Ok(job_url) => {
                    println!(
                        "\n{} Project '{}' siap dipakai!",
                        "✔".green().bold(),
                        cfg.app_name
                    );
                    println!("  • Folder project : {}", target_dir.display());
                    println!("  • Repo GitHub    : {full_name}");
                    println!("  • Job Jenkins    : {job_url}");
                    println!(
                        "  • Status         : menunggu kode pertama — build jalan otomatis setelah kamu push"
                    );
                    progress::tahap(
                        "jenkins",
                        "selesai",
                        "Terdaftar di Jenkins. Build pertama jalan setelah kode di-push.",
                    );
                    0
                }
                Err(e) => {
                    eprintln!("{} {e}", "ERROR:".red().bold());
                    if e.contains("401/403") {
                        let _ = std::fs::remove_file(&conf_path);
                        eprintln!(
                            "  {} Kredensial Jenkins lama dihapus. Ulangi menu ini untuk memasukkan password baru.",
                            "i".yellow()
                        );
                    }
                    1
                }
            }
        }

        Commands::Connect {
            repo,
            path,
            app_name,
            stack,
            app_port,
            deploy_port,
            branch,
            kunci,
            wajib_review,
            author_name,
            author_email,
            resume,
        } => {
            let base_dir = if path == std::path::Path::new(".") {
                std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
            } else {
                path
            };
            connect::jalankan(
                &connect::ConnectOpts {
                    repo,
                    path: base_dir,
                    app_name,
                    stack,
                    app_port,
                    deploy_port,
                    branch,
                    kunci,
                    wajib_review,
                    author_name,
                    author_email,
                    resume,
                },
                interactive,
            )
        }

        Commands::HapusApp { nama, konfirmasi } => hapus::jalankan(&nama, &konfirmasi),

        Commands::KunciRepo {
            repo,
            branch,
            kunci,
            wajib_review,
        } => jalankan_kunci_repo(&repo, branch.as_deref(), kunci, wajib_review),

        Commands::DeleteProject => {
            let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
            let candidates = discover_deletable_projects(&cwd);
            if candidates.is_empty() {
                println!(
                    "{}",
                    "  ℹ Tidak ada folder project Autore yang ditemukan di sekitar sini.".yellow()
                );
                return 0;
            }
            let labels: Vec<String> = candidates
                .iter()
                .map(|p| {
                    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("project");
                    if active_project.as_deref() == Some(p.as_path()) || p == &cwd {
                        format!("{name}  ({}, aktif)", p.display())
                    } else {
                        format!("{name}  ({})", p.display())
                    }
                })
                .collect();

            let idx = match ui_ask_choose("Pilih project yang ingin dihapus", &labels) {
                Some(i) => i,
                None => return 0,
            };
            let target = &candidates[idx];
            let name = target
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("project");

            let confirm_msg = format!(
                "Yakin hapus permanen project '{}' ({})?",
                name,
                target.display()
            );
            if ui_ask_confirm(&confirm_msg, false) == Some(true) {
                match delete_project_safely(target, active_project) {
                    Ok(moved) => {
                        println!(
                            "\n{} Project '{}' berhasil dihapus ({})",
                            "✔".green().bold(),
                            name,
                            target.display()
                        );
                        if let Some(parent) = moved {
                            println!("  • Fokus direktori kembali ke: {}", parent.display());
                        }
                        0
                    }
                    Err(e) => {
                        eprintln!("{} {e}", "ERROR:".red().bold());
                        1
                    }
                }
            } else {
                println!("  {}", "i Penghapusan dibatalkan.".yellow());
                0
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::terminal_bisa_tanya;

    #[test]
    fn terminal_bisa_tanya_aturan_tty() {
        assert!(terminal_bisa_tanya(true, true));
        assert!(!terminal_bisa_tanya(false, false));
        if cfg!(windows) {
            assert!(
                !terminal_bisa_tanya(true, false),
                "di Windows stdout dipipe berarti non-interaktif"
            );
        } else {
            assert!(terminal_bisa_tanya(true, false));
        }
    }

    use super::*;
    use tempfile::TempDir;

    /// RED: identitas sesi dashboard harus bisa masuk lewat flag `deploy`, sama
    /// seperti `quick-start`. Tanpa flag ini commit deploy selalu jatuh ke bot.
    #[test]
    fn deploy_menerima_identitas_author_dari_sesi_dashboard() {
        use clap::Parser;
        let cli = Cli::try_parse_from([
            "autore",
            "deploy",
            "--path",
            "/tmp/app",
            "--author-name",
            "Alif Fadlan",
            "--author-email",
            "alif@example.com",
        ])
        .unwrap();
        match cli.command {
            Some(Commands::Deploy {
                author_name,
                author_email,
                ..
            }) => {
                assert_eq!(author_name.as_deref(), Some("Alif Fadlan"));
                assert_eq!(author_email.as_deref(), Some("alif@example.com"));
            }
            _ => panic!("perintah yang diparse bukan Deploy"),
        }
    }

    /// Dipanggil langsung dari terminal: tanpa flag, identitas bot tetap dipakai.
    #[test]
    fn deploy_tanpa_flag_tetap_tanpa_identitas_author() {
        use clap::Parser;
        let cli = Cli::try_parse_from(["autore", "deploy", "--path", "/tmp/app"]).unwrap();
        match cli.command {
            Some(Commands::Deploy {
                author_name,
                author_email,
                ..
            }) => {
                assert!(author_name.is_none());
                assert!(author_email.is_none());
            }
            _ => panic!("perintah yang diparse bukan Deploy"),
        }
    }

    /// RED: dashboard memanggil `autore hapus-app <nama> --konfirmasi <nama>`;
    /// clap menurunkan nama perintah dari varian, tanpa alias tambahan.
    #[test]
    fn hapus_app_diparse_dari_argv() {
        use clap::Parser;
        let cli =
            Cli::try_parse_from(["autore", "hapus-app", "app-a", "--konfirmasi", "app-a"]).unwrap();
        match cli.command {
            Some(Commands::HapusApp { nama, konfirmasi }) => {
                assert_eq!(nama, "app-a");
                assert_eq!(konfirmasi, "app-a");
            }
            _ => panic!("perintah yang diparse bukan HapusApp"),
        }
        assert!(Cli::try_parse_from(["autore", "hapus-app", "app-a"]).is_err());
    }

    #[test]
    fn project_aktif_awal_mengikuti_folder_saat_ini() {
        let tmp = TempDir::new().unwrap();
        assert_eq!(
            project_aktif_awal(tmp.path()),
            None,
            "folder kosong bukan project"
        );
        std::fs::create_dir(tmp.path().join(".git")).unwrap();
        assert_eq!(
            project_aktif_awal(tmp.path()),
            Some(tmp.path().to_path_buf())
        );
        let lain = TempDir::new().unwrap();
        std::fs::write(lain.path().join("Jenkinsfile"), "pipeline {}").unwrap();
        assert_eq!(
            project_aktif_awal(lain.path()),
            Some(lain.path().to_path_buf())
        );
    }

    #[test]
    fn stack_kotak_pilih_cocok_dengan_techstack() {
        let labels = stack_labels();
        assert_eq!(labels.len(), TechStack::all().len());
        assert_eq!(stack_at(0), Some(TechStack::Python));
        assert_eq!(labels[0], TechStack::Python.to_string());
        assert_eq!(
            stack_at(99),
            None,
            "index di luar daftar = batal, bukan panic"
        );
    }

    #[test]
    fn prompt_interaktif_menyerah_rapi_tanpa_terminal() {
        // `cargo test` tanpa TTY: jalur prompt harus balik None, bukan panic/menggantung.
        assert_eq!(ui_ask_text("Nama", "x"), None);
        assert_eq!(ui_ask_secret("Token"), None);
        assert_eq!(ui_ask_choose("Pilih", &["a".to_string()]), None);
        assert_eq!(ui_ask_confirm("Yakin?", false), None);
        assert_eq!(ui_ask_u16("Port", 8081), None);
    }

    /// Workspace sementara untuk tes init: registry kosong/terisi + AUTORE_WORKSPACE.
    fn ws_sementara(isi_registry: &str) -> (TempDir, std::sync::MutexGuard<'static, ()>) {
        let kunci = workspace::KUNCI_ENV_WS
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let tmp = TempDir::new().unwrap();
        std::fs::write(tmp.path().join("registry.tsv"), isi_registry).unwrap();
        std::env::set_var("AUTORE_WORKSPACE", tmp.path());
        (tmp, kunci)
    }

    fn init_ke(dir: &std::path::Path, nama: &str, deploy: Option<u16>) -> Commands {
        Commands::Init {
            app_name: Some(nama.to_string()),
            stack: Some("python".to_string()),
            app_port: Some(8000),
            deploy_port: deploy,
            output_dir: dir.to_path_buf(),
            force: true,
            health_path: None,
            kode: None,
            manual: false,
        }
    }

    #[test]
    fn init_menulis_port_terpilih_ke_registry() {
        let (tmp, _kunci) = ws_sementara("");
        let mut act = None;
        let dir = tmp.path().join("app-satu");
        assert_eq!(
            execute_command(init_ke(&dir, "port-satu", None), false, &mut act),
            0
        );
        let daftar = workspace::baca_registry(tmp.path());
        assert_eq!(daftar.len(), 1, "port harus langsung dikunci di registry");
        assert_eq!(daftar[0].nama, "port-satu");

        // Jenkinsfile menunjuk port staging dari ledger, bukan port registry:
        // itulah target container staging yang naik di build pertama.
        let (staging, production) = crate::lingkungan::port_tercatat(tmp.path(), "port-satu")
            .expect("init harus mengisi entri staging + production");
        assert_ne!(staging, production);
        let jenkins = std::fs::read_to_string(dir.join("Jenkinsfile")).unwrap();
        assert!(
            jenkins.contains(&format!("deployPort: {staging}")),
            "Jenkinsfile harus mendarat di port staging:\n{jenkins}"
        );
        assert!(jenkins.contains("releaseEnvironment: 'staging'"));
        std::env::remove_var("AUTORE_WORKSPACE");
    }

    #[test]
    fn init_tiga_kali_dapat_tiga_port_berbeda() {
        let (tmp, _kunci) = ws_sementara("");
        let mut act = None;
        for nama in ["port-test-1", "port-test-2", "port-test-3"] {
            let dir = tmp.path().join(nama);
            assert_eq!(
                execute_command(init_ke(&dir, nama, None), false, &mut act),
                0,
                "{nama} gagal di-init"
            );
        }
        let port: Vec<u16> = workspace::baca_registry(tmp.path())
            .iter()
            .map(|p| p.deploy_port)
            .collect();
        assert_eq!(port.len(), 3);
        let mut unik = port.clone();
        unik.sort_unstable();
        unik.dedup();
        assert_eq!(
            unik.len(),
            3,
            "tiga aplikasi baru harus dapat tiga port berbeda: {port:?}"
        );
        std::env::remove_var("AUTORE_WORKSPACE");
    }

    #[test]
    fn init_menolak_port_eksplisit_yang_sudah_dipakai() {
        let (tmp, _kunci) = ws_sementara("lain\t8000\t8088\n");
        let mut act = None;
        let dir = tmp.path().join("app-baru");
        assert_eq!(
            execute_command(init_ke(&dir, "app-baru", Some(8088)), false, &mut act),
            1,
            "port yang sudah dipakai aplikasi lain harus ditolak"
        );
        assert!(
            !dir.join("Jenkinsfile").exists(),
            "init ditolak tidak boleh menulis Jenkinsfile"
        );
        assert_eq!(
            workspace::baca_registry(tmp.path()).len(),
            1,
            "registry tidak boleh ditambah saat ditolak"
        );
        std::env::remove_var("AUTORE_WORKSPACE");
    }

    #[test]
    fn kemampuan_cuma_menjanjikan_flag_yang_benar_benar_ada() {
        use clap::CommandFactory;
        let json = kemampuan_json();
        let mut quick = Cli::command()
            .get_subcommands()
            .find(|c| c.get_name() == "quick-start")
            .expect("subcommand quick-start ada")
            .clone();
        let bantuan = quick.render_long_help().to_string();
        for flag in ["--app-name", "--kode", "--deploy-port"] {
            assert!(json.contains(flag), "{flag} hilang dari kemampuan");
            assert!(
                bantuan.contains(flag),
                "{flag} dijanjikan ke web tapi tidak ada di CLI"
            );
        }
        assert!(json.contains("buat-baru"));
        assert_eq!(
            json.matches("\"id\":\"").count(),
            4,
            "3 pertanyaan + 1 perintah"
        );
    }

    #[test]
    fn kemampuan_json_utuh() {
        let json = kemampuan_json();
        assert!(json.starts_with('{') && json.ends_with('}'));
        assert_eq!(
            json.matches('{').count(),
            json.matches('}').count(),
            "kurung kurawal tidak seimbang"
        );
        assert_eq!(json.matches('[').count(), json.matches(']').count());
    }

    #[test]
    fn quickstart_interaktif_batal_tidak_menimpa_file_lama() {
        let tmp = TempDir::new().unwrap();
        let qs = |name: Option<&str>, stack: Option<&str>| Commands::QuickStart {
            path: tmp.path().to_path_buf(),
            app_name: name.map(str::to_string),
            stack: stack.map(str::to_string),
            app_port: None,
            deploy_port: None,
            kode: "kosong".to_string(),
            org: None,
            kunci: None,
            wajib_review: None,
            author_name: None,
            author_email: None,
            health_path: None,
        };
        let mut act = None;
        assert_eq!(execute_command(qs(None, None), true, &mut act), 0);
        assert_eq!(
            execute_command(qs(Some("demo-app"), None), true, &mut act),
            0
        );

        let dir = tmp.path().join("demo-app");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Dockerfile"), "FROM lama").unwrap();
        assert_eq!(
            execute_command(qs(Some("demo-app"), Some("python")), true, &mut act),
            0
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("Dockerfile")).unwrap(),
            "FROM lama",
            "konfirmasi batal = file lama utuh"
        );
        assert!(act.is_none());
    }

    #[test]
    fn setup_jenkins_interaktif_batal_tidak_menyimpan() {
        let tmp = TempDir::new().unwrap();
        let conf = tmp.path().join("jenkins.toml");
        assert!(ensure_jenkins_config(&conf, true, false).is_none());
        assert!(!conf.exists());
    }

    #[test]
    fn banner_fits_standard_80_col_terminal() {
        assert_eq!(tui::BANNER.len(), 6);
        for (row, _) in tui::BANNER {
            assert!(row.chars().count() <= 80);
        }
    }

    #[test]
    fn interactive_project_dir_creates_subfolder_unless_already_in_matching_dir() {
        let tmp = TempDir::new().unwrap();
        let base = tmp.path().join("workspace");
        std::fs::create_dir_all(&base).unwrap();
        assert_eq!(
            resolve_interactive_project_dir(&base, "klaim-api"),
            base.join("klaim-api")
        );

        let same = base.join("klaim-api");
        std::fs::create_dir_all(&same).unwrap();
        assert_eq!(resolve_interactive_project_dir(&same, "klaim-api"), same);
    }

    #[test]
    fn interactive_project_dir_places_second_project_as_sibling_not_nested() {
        let tmp = TempDir::new().unwrap();
        let cfg_a = InitConfig {
            app_name: "project-a".to_string(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: port_bebas_uji(),
        };
        let workspace = tmp.path().join("workspace");
        std::fs::create_dir_all(&workspace).unwrap();
        let (dir_a, _, _, _) =
            bootstrap_interactive_project(tmp.path(), &workspace, &cfg_a, false, None).unwrap();
        assert_eq!(dir_a, tmp.path().join("project-a"));

        // Saat sudah berada di dalam project-a lalu buat project-b, harus sejajar di samping project-a
        let dir_b = resolve_interactive_project_dir(&dir_a, "project-b");
        assert_eq!(dir_b, tmp.path().join("project-b"));

        // Kalau ketik project-a lagi dari dalam project-a, tetap menunjuk ke project-a
        let dir_a_again = resolve_interactive_project_dir(&dir_a, "project-a");
        assert_eq!(dir_a_again, tmp.path().join("project-a"));
        assert!(has_existing_pipeline_files(&dir_a_again));
    }

    #[test]
    fn deteksi_folder_tanpa_kode_aplikasi() {
        let tmp = TempDir::new().unwrap();
        // Folder baru: belum ada kode sama sekali.
        assert!(tanpa_kode_aplikasi(tmp.path()));

        // Cuma file pipeline yang kita generate -> masih dianggap kosong.
        std::fs::write(tmp.path().join("Dockerfile"), "FROM python:3.12-slim\n").unwrap();
        std::fs::write(tmp.path().join("Jenkinsfile"), "// pipeline\n").unwrap();
        std::fs::create_dir(tmp.path().join(".git")).unwrap();
        assert!(tanpa_kode_aplikasi(tmp.path()));

        // Begitu ada kode aplikasi -> tidak kosong lagi.
        std::fs::write(tmp.path().join("app.py"), "print('halo')\n").unwrap();
        assert!(!tanpa_kode_aplikasi(tmp.path()));
    }

    #[test]
    fn direktori_kosong_dan_readme_bukan_kode_aplikasi() {
        let tmp = TempDir::new().unwrap();
        std::fs::write(tmp.path().join("Dockerfile"), "FROM python:3.12-slim\n").unwrap();
        std::fs::write(tmp.path().join("README.md"), "# catatan\n").unwrap();
        std::fs::write(tmp.path().join(".gitignore"), "*.log\n").unwrap();
        std::fs::create_dir(tmp.path().join("autore-workspace")).unwrap();

        // Kasus nyata: folder hanya berisi direktori kosong -> dulu dianggap punya
        // kode, jadi tawaran kode contoh hilang dan muncul PERINGATAN_HEALTH.
        assert!(tanpa_kode_aplikasi(tmp.path()));
    }

    #[test]
    fn kode_di_subfolder_dihitung_tapi_dependensi_tidak() {
        let tmp = TempDir::new().unwrap();
        tulis(tmp.path(), "src/app.ts", "console.log(1)\n");
        assert!(!tanpa_kode_aplikasi(tmp.path()));

        let lain = TempDir::new().unwrap();
        tulis(lain.path(), "node_modules/lib/x.js", "console.log(1)\n");
        assert!(tanpa_kode_aplikasi(lain.path()));
    }

    #[test]
    fn berkas_penanda_proyek_dihitung_sebagai_kode() {
        let tmp = TempDir::new().unwrap();
        std::fs::write(tmp.path().join("package.json"), "{}\n").unwrap();
        assert!(!tanpa_kode_aplikasi(tmp.path()));
    }

    #[test]
    fn bootstrap_interactive_project_creates_dir_git_main_files_and_hook() {
        let tmp = TempDir::new().unwrap();
        let cfg = InitConfig {
            app_name: "klaim-api".to_string(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: port_bebas_uji(),
        };
        let workspace = tmp.path().join("workspace");
        std::fs::create_dir_all(&workspace).unwrap();
        let (project_dir, files, hook_path, git_created) =
            bootstrap_interactive_project(tmp.path(), &workspace, &cfg, false, None).unwrap();

        assert_eq!(project_dir, tmp.path().join("klaim-api"));
        assert!(git_created);
        assert_eq!(
            files.len(),
            4,
            "Dockerfile, Jenkinsfile, .dockerignore, VERSION"
        );
        assert!(project_dir.join("Dockerfile").exists());
        assert!(project_dir.join("Jenkinsfile").exists());
        assert!(project_dir.join(".dockerignore").exists());
        assert!(
            project_dir.join("VERSION").exists(),
            "scaffold harus menulis VERSION"
        );
        assert!(hook_path.exists());
        assert!(hooks::is_hook_installed(&project_dir));

        let head = std::fs::read_to_string(project_dir.join(".git/HEAD")).unwrap();
        assert!(
            head.contains("refs/heads/main"),
            "expected branch main, got {head}"
        );
    }

    #[test]
    fn discover_and_delete_project_safely_only_touches_valid_projects() {
        let tmp = TempDir::new().unwrap();
        let port_a = port_bebas_uji();
        let mut port_b = port_bebas_uji();
        while port_b == port_a {
            port_b = port_bebas_uji();
        }
        let cfg_a = InitConfig {
            app_name: "project-a".to_string(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: port_a,
        };
        let cfg_b = InitConfig {
            app_name: "project-b".to_string(),
            stack: TechStack::NodeJs,
            app_port: 3000,
            deploy_port: port_b,
        };
        let workspace = tmp.path().join("workspace");
        std::fs::create_dir_all(&workspace).unwrap();
        let (dir_a, _, _, _) =
            bootstrap_interactive_project(tmp.path(), &workspace, &cfg_a, false, None).unwrap();
        let (dir_b, _, _, _) =
            bootstrap_interactive_project(tmp.path(), &workspace, &cfg_b, false, None).unwrap();
        // Folder biasa tanpa Dockerfile/Jenkinsfile tidak boleh ikut muncul
        let plain = tmp.path().join("dokumen-biasa");
        std::fs::create_dir_all(&plain).unwrap();

        let found_from_root = discover_deletable_projects(tmp.path());
        assert_eq!(found_from_root, vec![dir_a.clone(), dir_b.clone()]);

        // Dari dalam project-a tetap bisa melihat project-a dan project-b
        let found_from_a = discover_deletable_projects(&dir_a);
        assert_eq!(found_from_a, vec![dir_a.clone(), dir_b.clone()]);

        let mut active = Some(dir_a.clone());
        delete_project_safely(&dir_a, &mut active).unwrap();
        assert!(!dir_a.exists());
        assert!(active.is_none());
        assert!(dir_b.exists());
        assert!(plain.exists());

        // Menolak menghapus folder yang bukan project Autore
        assert!(delete_project_safely(&plain, &mut active).is_err());
    }

    #[test]
    fn setiap_index_menu_dipetakan_ke_perintah_yang_benar() {
        assert!(matches!(commands_for(0), Commands::QuickStart { .. }));
        assert!(matches!(
            commands_for(1),
            Commands::Init { manual: false, .. }
        ));
        assert!(matches!(
            commands_for(2),
            Commands::Init { manual: true, .. }
        ));
        assert!(matches!(commands_for(3), Commands::DeleteProject));
        assert!(matches!(commands_for(4), Commands::Scan { .. }));
        assert!(matches!(commands_for(5), Commands::Deploy { .. }));
        assert!(matches!(
            commands_for(6),
            Commands::Hook {
                action: HookAction::Install { .. }
            }
        ));
        assert!(matches!(
            commands_for(7),
            Commands::Hook {
                action: HookAction::Uninstall { .. }
            }
        ));
        assert!(matches!(
            commands_for(8),
            Commands::Doctor { bersihkan: false }
        ));
        assert!(matches!(commands_for(9), Commands::Update));
        assert!(matches!(
            commands_for(99),
            Commands::Doctor { bersihkan: false }
        ));
    }

    #[test]
    fn label_menu_selalu_bisa_dikembalikan_ke_index() {
        for (i, item) in MENU.iter().enumerate() {
            assert_eq!(label_index(item.label), Some(i), "label: {}", item.label);
        }
        assert_eq!(label_index("menu yang tidak ada"), None);
    }

    #[test]
    fn catatan_status_membedakan_sukses_dan_gagal() {
        assert_eq!(note_for(0, 0), format!("✔ terakhir: {}", MENU[0].label));

        let gagal = note_for(7, 1);
        assert!(gagal.starts_with("✘ terakhir: "), "{gagal}");
        assert!(gagal.contains(MENU[7].label), "{gagal}");
        assert!(gagal.ends_with("(keluar dengan kode 1)"), "{gagal}");
    }

    #[test]
    fn hanya_tombol_enter_yang_dianggap_lanjut() {
        use crossterm::event::{Event, KeyCode, KeyEvent, KeyModifiers};
        let key = |code: KeyCode| Event::Key(KeyEvent::new(code, KeyModifiers::empty()));

        assert!(enter_pressed(Ok(key(KeyCode::Enter))));
        assert!(!enter_pressed(Ok(key(KeyCode::Char('q')))));
        assert!(!enter_pressed(Ok(key(KeyCode::Esc))));
        assert!(!enter_pressed(Ok(Event::Resize(80, 24))));
        assert!(!enter_pressed(Err(std::io::Error::other("stdin habis"))));
    }

    #[test]
    fn jeda_setelah_aksi_tidak_menggantung_kalau_bukan_terminal() {
        // Di dalam cargo test stdout bukan TTY: harus langsung false tanpa menunggu tombol.
        assert!(!prompt_after_action());
    }

    #[test]
    fn status_mendukung_flag_json_lewat_cli() {
        use clap::CommandFactory;
        let mut status = Cli::command()
            .get_subcommands()
            .find(|c| c.get_name() == "status")
            .expect("subcommand status ada")
            .clone();
        let bantuan = status.render_long_help().to_string();
        assert!(bantuan.contains("--json"), "{bantuan}");
    }

    #[test]
    fn bantuan_tidak_menyisakan_teks_inggris_bawaan_clap() {
        // clap menulis "Usage:", "Options:", "Print help" dalam bahasa Inggris
        // dan tidak bisa diterjemahkan lewat atribut; bantuan kita berbahasa
        // Indonesia, jadi sisa kata itu berarti terjemahannya bocor.
        fn periksa(cmd: &clap::Command, jalur: &str, temuan: &mut Vec<String>) {
            let teks = cmd.clone().render_help().to_string();
            for inggris in ["Usage:", "Options:", "Print help", "Print version"] {
                if teks.contains(inggris) {
                    temuan.push(format!("{jalur}: {inggris}"));
                }
            }
            for anak in cmd.get_subcommands() {
                periksa(anak, &format!("{jalur} {}", anak.get_name()), temuan);
            }
        }
        let mut temuan = Vec::new();
        periksa(&super::bantuan_indonesia(), "autore", &mut temuan);
        assert!(temuan.is_empty(), "teks Inggris tersisa: {temuan:#?}");
    }

    #[test]
    fn alias_singkat_terdaftar() {
        use clap::CommandFactory;
        let perintah = Cli::command();
        for (nama, alias) in [
            ("status", "st"),
            ("deploy", "dep"),
            ("quick-start", "qs"),
            ("doctor", "doc"),
            ("init", "in"),
        ] {
            let sub = perintah
                .get_subcommands()
                .find(|c| c.get_name() == nama)
                .unwrap_or_else(|| panic!("subcommand {nama} ada"));
            assert!(
                sub.get_all_aliases().any(|a| a == alias),
                "{nama} harus punya alias {alias}"
            );
        }
    }

    #[test]
    fn subcommand_admin_terdaftar() {
        use clap::CommandFactory;
        let perintah = Cli::command();
        for nama in ["start", "stop", "restart", "logs"] {
            assert!(
                perintah.get_subcommands().any(|c| c.get_name() == nama),
                "subcommand {nama} belum ada"
            );
        }
        let mut logs = perintah
            .get_subcommands()
            .find(|c| c.get_name() == "logs")
            .expect("logs ada")
            .clone();
        let bantuan = logs.render_long_help().to_string();
        assert!(bantuan.contains("--no-follow"), "{bantuan}");
        assert!(bantuan.contains("--lines"), "{bantuan}");
    }

    fn tulis(dir: &std::path::Path, nama: &str, isi: &str) {
        let p = dir.join(nama);
        if let Some(induk) = p.parent() {
            std::fs::create_dir_all(induk).unwrap();
        }
        std::fs::write(p, isi).unwrap();
    }

    fn port_bebas_uji() -> u16 {
        let probe = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);
        port
    }

    #[test]
    fn repo_tanpa_health_terdeteksi() {
        let tmp = TempDir::new().unwrap();
        tulis(tmp.path(), "app.py", "print(\"halo\")\n");
        assert!(!punya_endpoint_health(tmp.path()));
    }

    #[test]
    fn spring_actuator_terpilih_untuk_gate_dan_health_custom_divalidasi() {
        let tmp = TempDir::new().unwrap();
        tulis(
            tmp.path(),
            "src/Main.java",
            "@GetMapping(\"/actuator/health\")\n",
        );
        assert_eq!(path_health(tmp.path()), Some("/actuator/health"));
        assert_eq!(
            tentukan_path_health(None, tmp.path()).unwrap(),
            "/actuator/health"
        );
        assert_eq!(
            validasi_path_health("/status/live").unwrap(),
            "/status/live"
        );
        for tidak_sah in [
            "health".to_string(),
            "/health?x=1".to_string(),
            "/health'bad".to_string(),
            format!("/{}", "a".repeat(65)),
        ] {
            assert!(validasi_path_health(&tidak_sah).is_err(), "{tidak_sah}");
        }
    }

    #[test]
    fn repo_dengan_health_terdeteksi() {
        let tmp = TempDir::new().unwrap();
        tulis(
            tmp.path(),
            "app.py",
            "if self.path == \"/health\":\n    pass\n",
        );
        assert!(punya_endpoint_health(tmp.path()));
    }

    #[test]
    fn health_milik_framework_tetap_terdeteksi() {
        let tmp = TempDir::new().unwrap();
        tulis(
            tmp.path(),
            "Main.java",
            "@GetMapping(\"/actuator/health\")\n",
        );
        assert!(punya_endpoint_health(tmp.path()));
    }

    #[test]
    fn health_di_folder_abaikan_tidak_dihitung() {
        let tmp = TempDir::new().unwrap();
        tulis(tmp.path(), "node_modules/lib/x.js", "\"/health\"\n");
        tulis(tmp.path(), "app.py", "print(1)\n");
        assert!(!punya_endpoint_health(tmp.path()));
    }

    #[test]
    fn folder_kosong_tidak_memicu_pesan_health() {
        let tmp = TempDir::new().unwrap();
        assert!(tanpa_kode_aplikasi(tmp.path()));
        assert!(!punya_endpoint_health(tmp.path()));
    }

    #[test]
    fn readme_yang_menyebut_health_tidak_dihitung() {
        let tmp = TempDir::new().unwrap();
        tulis(tmp.path(), "README.md", "GET /health\n");
        tulis(tmp.path(), "app.py", "print(1)\n");
        assert!(!punya_endpoint_health(tmp.path()));
    }

    #[test]
    fn file_test_yang_menembak_health_tidak_dihitung() {
        for nama in ["test_app.py", "app.test.js", "tests/api.py"] {
            let tmp = TempDir::new().unwrap();
            tulis(tmp.path(), nama, "client.get(\"/health\")\n");
            tulis(tmp.path(), "app.py", "print(1)\n");
            assert!(!punya_endpoint_health(tmp.path()), "{nama} ikut dihitung");
        }
    }

    #[test]
    fn ekstensi_di_luar_daftar_tidak_dihitung() {
        let tmp = TempDir::new().unwrap();
        tulis(tmp.path(), "catatan.txt", "/health\n");
        tulis(tmp.path(), "openapi.yaml", "/health:\n");
        tulis(tmp.path(), "app.py", "print(1)\n");
        assert!(!punya_endpoint_health(tmp.path()));
    }

    #[test]
    fn berkas_besar_dilewati() {
        let tmp = TempDir::new().unwrap();
        let isi = format!("# {}\n\"/health\"\n", "x".repeat(600 * 1024));
        tulis(tmp.path(), "besar.py", &isi);
        assert!(!punya_endpoint_health(tmp.path()));
    }

    /// RED: mode kunci harus bisa dipaksa dari CLI tanpa menyunting berkas
    /// kebijakan, dan nilai yang tidak dikenal ditolak clap.
    #[test]
    fn quick_start_menerima_flag_kunci_dan_wajib_review() {
        use clap::Parser;
        let cli = Cli::try_parse_from([
            "autore",
            "quick-start",
            "--kunci",
            "ringan",
            "--wajib-review",
            "2",
        ])
        .unwrap();
        match cli.command {
            Some(Commands::QuickStart {
                kunci,
                wajib_review,
                ..
            }) => {
                assert_eq!(kunci, Some(kebijakan::Mode::Ringan));
                assert_eq!(wajib_review, Some(2));
            }
            _ => panic!("perintah yang diparse bukan QuickStart"),
        }
        assert!(Cli::try_parse_from(["autore", "quick-start", "--kunci", "longgar"]).is_err());
        assert!(Cli::try_parse_from(["autore", "quick-start", "--wajib-review", "9"]).is_err());
    }

    #[test]
    fn kunci_repo_diparse_dari_argv() {
        use clap::Parser;
        let cli = Cli::try_parse_from([
            "autore",
            "kunci-repo",
            "--repo",
            "tugure-reasuransi/autore-demo",
        ])
        .unwrap();
        match cli.command {
            Some(Commands::KunciRepo { repo, branch, .. }) => {
                assert_eq!(repo, "tugure-reasuransi/autore-demo");
                assert!(
                    branch.is_none(),
                    "tanpa --branch, branch dibaca dari GitHub"
                );
            }
            _ => panic!("perintah yang diparse bukan KunciRepo"),
        }
    }

    #[test]
    fn parse_repo_arg_menerima_url_penuh_dan_bentuk_pendek() {
        let a = parse_repo_arg("https://github.com/tugure-reasuransi/autore-demo.git").unwrap();
        let b = parse_repo_arg("tugure-reasuransi/autore-demo").unwrap();
        let c = parse_repo_arg("github.com/tugure-reasuransi/autore-demo").unwrap();
        assert_eq!(a.url, "https://github.com/tugure-reasuransi/autore-demo");
        assert_eq!(b.url, a.url);
        assert_eq!(c.url, a.url);
        assert!(parse_repo_arg("file:///etc/passwd").is_err());
    }
}

#[cfg(test)]
mod tes_kode_contoh_init {
    use super::*;
    use std::fs;

    #[test]
    fn flag_menentukan_tanpa_tanya() {
        assert_eq!(
            putuskan_kode_contoh(Some("contoh"), true, true).unwrap(),
            KeputusanKode::Tulis
        );
        assert_eq!(
            putuskan_kode_contoh(Some("KOSONG"), true, true).unwrap(),
            KeputusanKode::Lewati
        );
        assert!(putuskan_kode_contoh(Some("ngawur"), false, false).is_err());
    }

    #[test]
    fn tanpa_flag_hanya_tanya_kalau_folder_kosong_dan_bisa_tanya() {
        assert_eq!(
            putuskan_kode_contoh(None, true, true).unwrap(),
            KeputusanKode::Tanya
        );
        // Folder sudah berisi kode aplikasi: jangan ganggu dengan pertanyaan.
        assert_eq!(
            putuskan_kode_contoh(None, true, false).unwrap(),
            KeputusanKode::Lewati
        );
        // Sesi non-interaktif tidak boleh menggantung menunggu jawaban.
        assert_eq!(
            putuskan_kode_contoh(None, false, true).unwrap(),
            KeputusanKode::Lewati
        );
    }

    #[test]
    fn kode_contoh_membuat_folder_tidak_lagi_kosong() {
        let tmp = tempfile::TempDir::new().unwrap();
        fs::write(tmp.path().join("Dockerfile"), "x\n").unwrap();
        assert!(tanpa_kode_aplikasi(tmp.path()));

        let dibuat =
            tawarkan_kode_contoh(tmp.path(), TechStack::Python, Some("contoh"), false).unwrap();

        assert!(dibuat.contains(&"app.py"), "dibuat: {dibuat:?}");
        assert!(!tanpa_kode_aplikasi(tmp.path()));
    }

    #[test]
    fn kode_contoh_tidak_menimpa_berkas_yang_sudah_ada() {
        let tmp = tempfile::TempDir::new().unwrap();
        fs::write(tmp.path().join("app.py"), "kode saya\n").unwrap();

        let dibuat =
            tawarkan_kode_contoh(tmp.path(), TechStack::Python, Some("contoh"), false).unwrap();

        assert!(
            !dibuat.contains(&"app.py"),
            "app.py tidak boleh ditulis ulang"
        );
        assert_eq!(
            fs::read_to_string(tmp.path().join("app.py")).unwrap(),
            "kode saya\n"
        );
    }

    #[test]
    fn kode_kosong_tidak_menulis_apa_pun() {
        let tmp = tempfile::TempDir::new().unwrap();
        fs::write(tmp.path().join("Dockerfile"), "x\n").unwrap();

        let dibuat =
            tawarkan_kode_contoh(tmp.path(), TechStack::Python, Some("kosong"), true).unwrap();

        assert!(dibuat.is_empty());
        assert!(tanpa_kode_aplikasi(tmp.path()));
    }
}

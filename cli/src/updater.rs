use colored::Colorize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub(crate) const DEFAULT_REPO: &str = "tugure-git-intern/Autore";
const CURRENT_VERSION: &str = env!("AUTORE_VERSION");

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PlatformTarget {
    pub os: &'static str,
    pub arch: &'static str,
    pub asset_name: &'static str,
}

/// Pemetaan OS + arsitektur ke nama aset di GitHub Releases.
pub fn resolve_platform_for(os: &str, arch: &str) -> Result<PlatformTarget, String> {
    match (os, arch) {
        ("linux", "x86_64") => Ok(PlatformTarget {
            os: "linux",
            arch: "x86_64",
            asset_name: "autore-linux-x86_64-musl",
        }),
        ("windows", "x86_64") => Ok(PlatformTarget {
            os: "windows",
            arch: "x86_64",
            asset_name: "autore-windows-x86_64.exe",
        }),
        ("macos", "aarch64") => Ok(PlatformTarget {
            os: "macos",
            arch: "aarch64",
            asset_name: "autore-macos-aarch64",
        }),
        _ => Err(format!(
            "OS/arsitektur '{os}/{arch}' belum didukung oleh Update Autore (hanya linux/x86_64, windows/x86_64 & macOS/aarch64)."
        )),
    }
}

pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let s = raw.trim().trim_start_matches('v');
    let mut parts = s.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch_str = parts.next()?.split(['-', '+']).next()?;
    let patch = patch_str.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, remote: &str) -> Result<bool, String> {
    let cur =
        parse_semver(current).ok_or_else(|| format!("Versi lokal tidak valid: '{current}'"))?;
    let rem = parse_semver(remote)
        .ok_or_else(|| format!("Versi rilis GitHub tidak valid: '{remote}'"))?;
    Ok(rem > cur)
}

/// Ambil hash yang diharapkan untuk `asset_name` dari isi file `SHA256SUMS`.
pub fn parse_expected_sha256(sums_text: &str, asset_name: &str) -> Result<String, String> {
    for line in sums_text.lines() {
        let mut cols = line.split_whitespace();
        let Some(hash) = cols.next() else { continue };
        let Some(name_raw) = cols.next() else {
            continue;
        };
        let name = name_raw.trim_start_matches('*');
        if name == asset_name && hash.len() == 64 && hash.chars().all(|c| c.is_ascii_hexdigit()) {
            return Ok(hash.to_ascii_lowercase());
        }
    }
    Err(format!(
        "Checksum untuk '{asset_name}' tidak ditemukan atau tidak valid di SHA256SUMS"
    ))
}

/// Ekstrak `tag_name` dari JSON GitHub `/releases/latest`.
pub fn extract_tag_from_release_json(json: &str) -> Option<String> {
    let key = "\"tag_name\"";
    let idx = json.find(key)?;
    let rest = &json[idx + key.len()..];
    let colon = rest.find(':')?;
    let after = rest[colon + 1..].trim_start();
    let stripped = after.strip_prefix('"')?;
    let end = stripped.find('"')?;
    let tag = stripped[..end].trim();
    if tag.is_empty() {
        None
    } else {
        Some(tag.to_string())
    }
}

/// Bersihkan sisa `.old` dari update sebelumnya (Windows tidak mengizinkan hapus saat proses hidup).
pub fn cleanup_stale_old_binary(exe_path: &Path) {
    let old_path = old_backup_path(exe_path);
    if old_path.exists() {
        let _ = fs::remove_file(old_path);
    }
}

fn old_backup_path(exe_path: &Path) -> PathBuf {
    let mut p = exe_path.as_os_str().to_os_string();
    p.push(".old");
    PathBuf::from(p)
}

fn staged_new_path(exe_path: &Path) -> PathBuf {
    let mut p = exe_path.as_os_str().to_os_string();
    p.push(".new");
    PathBuf::from(p)
}

/// Ganti binary target secara atomik tanpa bentrok dengan proses yang sedang berjalan.
/// - Linux/Unix: tulis ke `<exe>.new`, set mode 0755, lalu `rename` ke `<exe>`.
/// - Windows: `rename` `<exe>` yang sedang jalan ke `<exe>.old`, lalu `rename` `<exe>.new` ke `<exe>`.
pub fn replace_binary_safely_for_os(
    downloaded_file: &Path,
    target_exe: &Path,
    os: &str,
) -> Result<(), String> {
    let staged = staged_new_path(target_exe);
    fs::copy(downloaded_file, &staged).map_err(|e| {
        let hint = if e.kind() == std::io::ErrorKind::PermissionDenied {
            crate::elevation_hint(target_exe)
        } else {
            String::new()
        };
        format!(
            "Gagal menulis file baru '{}' (cek izin tulis folder): {e}{hint}",
            staged.display()
        )
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&staged, fs::Permissions::from_mode(0o755));
    }

    if os == "windows" {
        let backup = old_backup_path(target_exe);
        let _ = fs::remove_file(&backup);
        if target_exe.exists() {
            fs::rename(target_exe, &backup).map_err(|e| {
                let _ = fs::remove_file(&staged);
                format!(
                    "Gagal memindahkan binary lama '{}' ke '{}': {e}",
                    target_exe.display(),
                    backup.display()
                )
            })?;
        }
        if let Err(e) = fs::rename(&staged, target_exe) {
            let _ = fs::rename(&backup, target_exe);
            let _ = fs::remove_file(&staged);
            return Err(format!(
                "Gagal mengaktifkan binary baru '{}': {e}",
                target_exe.display()
            ));
        }
        Ok(())
    } else {
        fs::rename(&staged, target_exe).map_err(|e| {
            let _ = fs::remove_file(&staged);
            format!(
                "Gagal mengganti '{}' secara atomik: {e}",
                target_exe.display()
            )
        })
    }
}

/// Token GitHub opsional dari lingkungan.
///
/// Tanpa token, kuota API hanya 60 permintaan per jam **per alamat IP**. Di
/// kantor semua orang keluar lewat satu IP, jadi beberapa kali `autore update`
/// sudah cukup menghabiskan kuota dan semua orang menerima 403. Dengan token,
/// kuotanya 5.000 per jam.
fn token_github() -> Option<String> {
    ["GITHUB_TOKEN", "GH_TOKEN"]
        .iter()
        .filter_map(|kunci| std::env::var(kunci).ok())
        .map(|nilai| nilai.trim().to_string())
        .find(|nilai| !nilai.is_empty())
}

/// Tag rilis terbaru dari pengalihan halaman rilis, tanpa API.
///
/// `github.com/<repo>/releases/latest` menjawab 302 ke `/releases/tag/<tag>`.
/// Jalur ini tidak memakai kuota API, jadi tetap bekerja saat kuota habis atau
/// saat api.github.com diblokir jaringan kantor.
fn fetch_latest_tag_tanpa_api(repo: &str) -> Result<String, String> {
    let url = format!("https://github.com/{repo}/releases/latest");
    let out = Command::new("curl")
        .args(["-sSIL", "-o", "/dev/null", "-w", "%{url_effective}", &url])
        .output()
        .map_err(|e| format!("Gagal menjalankan curl untuk cek rilis terbaru: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "Gagal menghubungi {url}: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let akhir = String::from_utf8_lossy(&out.stdout);
    tag_dari_url_rilis(&akhir)
}

/// Ambil `<tag>` dari `https://github.com/<repo>/releases/tag/<tag>`.
fn tag_dari_url_rilis(url: &str) -> Result<String, String> {
    let tag = url
        .split("/tag/")
        .nth(1)
        .map(|sisa| sisa.split(['?', '#']).next().unwrap_or(sisa).trim())
        .filter(|tag| !tag.is_empty());
    match tag {
        Some(tag) => Ok(tag.to_string()),
        None => Err(format!(
            "URL rilis tidak memuat tag (mungkin repo atau rilis belum ada): {url}"
        )),
    }
}

/// Tag rilis terbaru tanpa API, dibatasi cepat untuk pengingat `autore init`.
/// Best-effort: gagal jaringan/timeout dikembalikan sebagai Err dan pemanggil diam.
fn fetch_latest_tag_tanpa_api_cepat(repo: &str) -> Result<String, String> {
    let url = format!("https://github.com/{repo}/releases/latest");
    let out = Command::new("curl")
        .args([
            "-sSIL",
            "--connect-timeout",
            "2",
            "--max-time",
            "3",
            "-o",
            "/dev/null",
            "-w",
            "%{url_effective}",
            &url,
        ])
        .output()
        .map_err(|e| format!("Gagal menjalankan curl: {e}"))?;
    if !out.status.success() {
        return Err("cek rilis terbaru gagal".to_string());
    }
    let akhir = String::from_utf8_lossy(&out.stdout);
    tag_dari_url_rilis(&akhir)
}

/// Pesan pengingat bila tag rilis lebih baru dari versi terpasang.
pub fn pengingat_versi_baru(current: &str, latest_tag: &str) -> Option<String> {
    is_newer_version(current, latest_tag)
        .ok()?
        .then(|| format!("Versi baru {latest_tag} tersedia. Jalankan: autore update"))
}

/// Cek versi terbaru untuk `autore init`. Senyap saat offline/gagal.
pub fn cek_versi_baru() -> Option<String> {
    if std::env::var_os("AUTORE_TANPA_CEK_VERSI").is_some() {
        return None;
    }
    let repo = std::env::var("AUTORE_GITHUB_REPO").unwrap_or_else(|_| DEFAULT_REPO.to_string());
    let tag = fetch_latest_tag_tanpa_api_cepat(&repo).ok()?;
    pengingat_versi_baru(CURRENT_VERSION, &tag)
}

/// Petunjuk saat pengecekan rilis gagal karena kuota.
fn petunjuk_cek_rilis_gagal(pesan_curl: &str) -> &'static str {
    let kena_kuota = pesan_curl.contains("403")
        || pesan_curl.contains("429")
        || pesan_curl.contains("rate limit");
    if kena_kuota {
        "\n    Kuota GitHub API habis: tanpa token batasnya 60 permintaan/jam per IP, dan\n    satu kantor biasanya berbagi satu IP. Setel GITHUB_TOKEN (atau GH_TOKEN) supaya\n    kuotanya 5.000/jam — token bisa diambil dari `gh auth token` — lalu jalankan lagi."
    } else {
        ""
    }
}

pub(crate) fn fetch_latest_tag(repo: &str, api_base: &str) -> Result<String, String> {
    let url = format!("{api_base}/repos/{repo}/releases/latest");
    let mut args = vec![
        "-fsSL".to_string(),
        "-H".to_string(),
        "Accept: application/vnd.github+json".to_string(),
    ];
    // Token lewat `--config -` (stdin), bukan argv: argv terlihat pengguna lain
    // di mesin yang sama lewat `ps`.
    let mut rahasia = None;
    if let Some(token) = token_github() {
        args.push("--config".to_string());
        args.push("-".to_string());
        rahasia = Some(format!("header = \"Authorization: Bearer {token}\"\n"));
    }
    args.push(url.clone());

    let mut perintah = Command::new("curl");
    perintah
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if rahasia.is_some() {
        perintah.stdin(Stdio::piped());
    }
    let mut anak = perintah
        .spawn()
        .map_err(|e| format!("Gagal menjalankan curl untuk cek rilis terbaru: {e}"))?;
    if let Some(isi) = rahasia {
        if let Some(mut pipa) = anak.stdin.take() {
            use std::io::Write;
            let _ = pipa.write_all(isi.as_bytes());
        }
    }
    let out = anak
        .wait_with_output()
        .map_err(|e| format!("Gagal menjalankan curl untuk cek rilis terbaru: {e}"))?;

    if !out.status.success() {
        let pesan = String::from_utf8_lossy(&out.stderr).trim().to_string();
        // API bisa menolak karena kuota habis atau diblokir jaringan. Tag terbaru
        // masih bisa dibaca dari pengalihan halaman rilis, yang tanpa kuota.
        if let Ok(tag) = fetch_latest_tag_tanpa_api(repo) {
            eprintln!(
                "PERINGATAN: GitHub API menolak ({pesan}); tag terbaru dibaca dari halaman rilis."
            );
            return Ok(tag);
        }
        return Err(format!(
            "Gagal menghubungi GitHub Releases ({url}): {pesan}{}",
            petunjuk_cek_rilis_gagal(&pesan)
        ));
    }
    let body = String::from_utf8_lossy(&out.stdout);
    extract_tag_from_release_json(&body)
        .ok_or_else(|| "Respons GitHub Releases tidak memuat tag_name".to_string())
}

/// Petunjuk tambahan saat unduhan gagal. Rilis yang asetnya hilang menjawab 404,
/// dan pesan curl mentah ("curl: (22) ... 404") tidak memberi tahu apa yang harus
/// dilakukan — pernah terjadi pada v0.6.32 sehingga `autore update` buntu.
fn petunjuk_unduh_gagal(pesan_curl: &str) -> &'static str {
    if pesan_curl.contains("404") {
        "\n    Aset ini tidak ada di rilis tersebut: rilisnya tidak lengkap. Minta admin \
         menerbitkan ulang asetnya (scripts/publish-release.sh) lalu jalankan update lagi."
    } else {
        ""
    }
}

fn download_to(url: &str, dest: &Path) -> Result<(), String> {
    let dest_str = dest
        .to_str()
        .ok_or("Path tujuan unduhan bukan UTF-8 valid")?;
    let out = Command::new("curl")
        .args(["-fsSL", url, "-o", dest_str])
        .output()
        .map_err(|e| format!("Gagal menjalankan curl: {e}"))?;
    if !out.status.success() {
        let pesan = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!(
            "Gagal mengunduh {url}: {pesan}{}",
            petunjuk_unduh_gagal(&pesan)
        ));
    }
    Ok(())
}

fn compute_file_sha256(path: &Path) -> Result<String, String> {
    let path_str = path.to_str().ok_or("Path file bukan UTF-8 valid")?;
    // Linux: sha256sum; macOS: shasum -a 256; Windows: certutil -hashfile <file> SHA256
    if let Ok(out) = Command::new("sha256sum").arg(path_str).output() {
        if out.status.success() {
            if let Some(h) = String::from_utf8_lossy(&out.stdout)
                .split_whitespace()
                .next()
            {
                if h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Ok(h.to_ascii_lowercase());
                }
            }
        }
    }
    if let Ok(out) = Command::new("shasum")
        .args(["-a", "256", path_str])
        .output()
    {
        if out.status.success() {
            if let Some(h) = String::from_utf8_lossy(&out.stdout)
                .split_whitespace()
                .next()
            {
                if h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Ok(h.to_ascii_lowercase());
                }
            }
        }
    }
    if let Ok(out) = Command::new("certutil")
        .args(["-hashfile", path_str, "SHA256"])
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let compact: String = line.chars().filter(|c| !c.is_whitespace()).collect();
                if compact.len() == 64 && compact.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Ok(compact.to_ascii_lowercase());
                }
            }
        }
    }
    Err("Tidak dapat menghitung SHA-256 (sha256sum / shasum / certutil tidak tersedia)".to_string())
}

pub fn clean_exe_path(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(stripped) = s.strip_suffix(" (deleted)") {
        PathBuf::from(stripped)
    } else {
        path
    }
}

pub fn restart_into(exe_path: &Path) {
    if let Ok(status) = Command::new(exe_path).status() {
        std::process::exit(status.code().unwrap_or(0));
    }
}

pub fn run_self_update() -> Result<Option<PathBuf>, String> {
    let raw_exe = std::env::current_exe()
        .and_then(|p| p.canonicalize().or(Ok(p)))
        .map_err(|e| format!("Gagal mendeteksi lokasi binary autore: {e}"))?;
    let was_deleted_in_ram = raw_exe.to_string_lossy().ends_with(" (deleted)");
    let exe_path = clean_exe_path(raw_exe);
    let repo = std::env::var("AUTORE_GITHUB_REPO").unwrap_or_else(|_| DEFAULT_REPO.to_string());
    let api_base =
        std::env::var("AUTORE_GITHUB_API").unwrap_or_else(|_| "https://api.github.com".to_string());
    let dl_base = std::env::var("AUTORE_RELEASE_BASE")
        .unwrap_or_else(|_| format!("https://github.com/{repo}/releases/download"));
    let rapikan_repo =
        crate::launcher::cari_web_dir().and_then(|web| web.parent().map(Path::to_path_buf));
    let updated = run_self_update_with(
        std::env::consts::OS,
        std::env::consts::ARCH,
        CURRENT_VERSION,
        &exe_path,
        &repo,
        &api_base,
        &dl_base,
        rapikan_repo.as_deref(),
    )?;
    if updated || was_deleted_in_ram {
        Ok(Some(exe_path))
    } else {
        Ok(None)
    }
}

/// Hook ditulis oleh proses yang sedang berjalan — dan proses itu masih versi lama,
/// jadi templatnya pun templat lama. Setelah biner berganti, biner baru diminta
/// menulis ulang hook-nya supaya isinya ikut versi yang baru dipasang.
/// Best-effort: kegagalan hanya jadi peringatan.
fn segarkan_hook_dengan_biner_baru(exe: &Path, repo: Option<&Path>) {
    let Some(repo) = repo else { return };
    if std::env::var("AUTORE_UPDATE_TANPA_RAPIK").is_ok_and(|v| v == "1")
        || !crate::hooks::is_hook_installed(repo)
    {
        return;
    }
    match Command::new(exe)
        .args(["hook", "install", "--repo"])
        .arg(repo)
        .output()
    {
        Ok(out) if out.status.success() => {}
        Ok(out) => eprintln!(
            "PERINGATAN: biner baru gagal memasang ulang hook: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ),
        Err(err) => {
            eprintln!("PERINGATAN: biner baru tidak bisa dijalankan untuk memasang hook: {err}")
        }
    }
}

/// Perapian sesudah update berhasil; `AUTORE_UPDATE_TANPA_RAPIK=1` melewatinya.
fn rapikan_sesudah_update(repo: Option<&Path>, versi: &str) {
    if std::env::var("AUTORE_UPDATE_TANPA_RAPIK").is_ok_and(|v| v == "1") {
        return;
    }
    for pesan in rapikan_turunan(repo, versi) {
        eprintln!("PERINGATAN: {pesan}");
    }
}

// 8 argumen: os/arch/versi/exe/repo/api/dl/repo-perapian — memecahnya jadi
// struct hanya memindahkan kerumitan ke pemanggil.
#[allow(clippy::too_many_arguments)]
pub fn run_self_update_with(
    os: &str,
    arch: &str,
    current_version: &str,
    exe_path: &Path,
    repo: &str,
    api_base: &str,
    dl_base: &str,
    rapikan_repo: Option<&Path>,
) -> Result<bool, String> {
    let platform = resolve_platform_for(os, arch)?;
    cleanup_stale_old_binary(exe_path);

    println!(
        "{} Sistem terdeteksi: {}/{} (aset: {})",
        "==>".cyan().bold(),
        platform.os,
        platform.arch,
        platform.asset_name
    );
    println!("  • Lokasi binary : {}", exe_path.display());
    println!("  • Versi terpasang: v{current_version}");

    println!(
        "{} Mengecek rilis stabil terbaru di GitHub ({repo})...",
        "==>".cyan().bold()
    );
    let latest_tag = fetch_latest_tag(repo, api_base)?;
    let latest_clean = latest_tag.trim_start_matches('v');
    let current_clean = current_version.trim_start_matches('v');
    let version_is_newer = is_newer_version(current_clean, latest_clean)?;

    if !version_is_newer && current_clean != latest_clean {
        println!(
            "{} Sudah versi stabil terbaru (v{current_clean}). Tidak ada yang perlu di-update.",
            "✔".green().bold()
        );
        return Ok(false);
    }

    // PID saja tidak cukup: beberapa update dalam satu proses (tes paralel) saling
    // menghapus folder sementara. Tambahkan penghitung yang naik per panggilan.
    static URUT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let urut = URUT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp_dir = std::env::temp_dir().join(format!("autore-update-{}-{urut}", std::process::id()));
    fs::create_dir_all(&tmp_dir).map_err(|e| format!("Gagal membuat folder sementara: {e}"))?;

    let result = (|| -> Result<bool, String> {
        let bin_url = format!("{dl_base}/{latest_tag}/{}", platform.asset_name);
        let sums_url = format!("{dl_base}/{latest_tag}/SHA256SUMS");
        let tmp_bin = tmp_dir.join(platform.asset_name);
        let tmp_sums = tmp_dir.join("SHA256SUMS");

        download_to(&sums_url, &tmp_sums)?;
        let sums_text =
            fs::read_to_string(&tmp_sums).map_err(|e| format!("Gagal membaca SHA256SUMS: {e}"))?;
        let expected = parse_expected_sha256(&sums_text, platform.asset_name)?;

        if !version_is_newer {
            let local_sha = compute_file_sha256(exe_path).unwrap_or_default();
            if local_sha == expected {
                println!(
                    "{} Sudah versi & build terbaru (v{current_clean}, sha256: {}...). Tidak ada yang perlu di-update.",
                    "✔".green().bold(),
                    &expected[..12]
                );
                return Ok(false);
            }
            println!(
                "{} Build baru terdeteksi di rilis v{latest_clean} (sha256: {}...). Mengunduh & memverifikasi...",
                "==>".cyan().bold(),
                &expected[..12]
            );
        } else {
            println!(
                "{} Versi baru tersedia: v{current_clean} -> v{latest_clean}. Mengunduh & memverifikasi...",
                "==>".cyan().bold()
            );
        }

        download_to(&bin_url, &tmp_bin)?;
        let actual = compute_file_sha256(&tmp_bin)?;
        if expected != actual {
            return Err(format!(
                "Verifikasi SHA-256 GAGAL! Diharapkan {expected}, didapat {actual}. Update dibatalkan."
            ));
        }
        println!(
            "  {} Integritas SHA-256 cocok ({}...).",
            "✔".green().bold(),
            &actual[..12]
        );

        replace_binary_safely_for_os(&tmp_bin, exe_path, platform.os)?;
        Ok(true)
    })();

    let _ = fs::remove_dir_all(&tmp_dir);
    let did_update = result?;
    if !did_update {
        return Ok(false);
    }
    rapikan_sesudah_update(rapikan_repo, latest_clean);
    segarkan_hook_dengan_biner_baru(exe_path, rapikan_repo);

    println!(
        "\n{} Autore berhasil di-update ke v{latest_clean} di {}",
        "✔".green().bold(),
        exe_path.display()
    );
    Ok(true)
}

/// Pasang ulang hook Autore yang sudah terpasang dan segarkan unit systemd dari repo.
/// Best-effort: tiap kegagalan dikembalikan sebagai pesan, langkah lain tetap jalan.
pub fn rapikan_turunan(repo: Option<&Path>, versi: &str) -> Vec<String> {
    let mut gagal = Vec::new();
    match repo {
        Some(akar) => {
            if crate::hooks::is_hook_installed(akar) {
                if let Err(e) = crate::hooks::install_pre_commit_hook_versi(akar, versi) {
                    gagal.push(format!("hook git tidak dipasang ulang: {e}"));
                }
            }
            if let Some(home) = home_dir() {
                gagal.extend(rapikan_unit(&home, akar, versi));
            }
        }
        None => gagal.push(
            "repo Autore tidak ditemukan; hook & unit tidak dirapikan (jalankan `autore hook install` manual)"
                .to_string(),
        ),
    }
    gagal
}

fn home_dir() -> Option<PathBuf> {
    if let Some((_, home, _)) = sudo_caller() {
        return Some(home);
    }
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// Pemanggil asli saat dijalankan lewat `sudo`: (nama, home, uid).
/// `sudo` mengganti HOME jadi /root, jadi data asli dibaca dari SUDO_USER.
#[cfg(unix)]
fn sudo_caller() -> Option<(String, PathBuf, u32)> {
    let user = std::env::var("SUDO_USER").ok()?;
    let user = user.trim();
    let passwd = fs::read_to_string("/etc/passwd").ok()?;
    let (home, uid) = passwd_entry(&passwd, user)?;
    home.is_dir().then(|| (user.to_string(), home, uid))
}

#[cfg(not(unix))]
fn sudo_caller() -> Option<(String, PathBuf, u32)> {
    None
}

/// Baris `user` di `/etc/passwd` → (home, uid). `root` ditolak: kalau SUDO_USER
/// berisi root, tidak ada pemanggil non-root yang perlu dilayani.
#[cfg(unix)]
fn passwd_entry(isi: &str, user: &str) -> Option<(PathBuf, u32)> {
    if user.is_empty() || user == "root" {
        return None;
    }
    isi.lines().find_map(|baris| {
        let mut kolom = baris.split(':');
        if kolom.next()? != user {
            return None;
        }
        let _sandi = kolom.next()?;
        let uid: u32 = kolom.next()?.parse().ok()?;
        let _gid = kolom.next()?;
        let _gecos = kolom.next()?;
        let home = kolom.next()?;
        (!home.is_empty()).then(|| (PathBuf::from(home), uid))
    })
}

/// Berapa salinan `.bak-<versi>` per unit yang disimpan. Dulu semua versi
/// disimpan selamanya: 209 berkas menumpuk di folder unit.
const SIMPAN_CADANGAN_UNIT: usize = 3;

/// Buang cadangan unit systemd lama untuk satu berkas, sisakan yang terbaru.
fn pangkas_cadangan_unit(tujuan: &Path, nama: &str) {
    let awalan = format!("{nama}.bak-");
    let mut cadangan: Vec<(std::time::SystemTime, PathBuf)> = match fs::read_dir(tujuan) {
        Ok(isi) => isi
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(&awalan))
            .filter_map(|e| {
                let waktu = e.metadata().and_then(|m| m.modified()).ok()?;
                Some((waktu, e.path()))
            })
            .collect(),
        Err(_) => return,
    };
    cadangan.sort_by_key(|(waktu, _)| *waktu);
    for (_, path) in cadangan.into_iter().rev().skip(SIMPAN_CADANGAN_UNIT) {
        let _ = fs::remove_file(path);
    }
}

/// Salin unit dari `deploy/` ke `~/.config/systemd/user/`, cadangkan yang lama dulu.
/// Unit yang tidak ada di repo tidak dihapus.
fn rapikan_unit(home: &Path, repo: &Path, versi: &str) -> Vec<String> {
    let tujuan = home.join(".config/systemd/user");
    let mut gagal = Vec::new();
    if let Err(e) = fs::create_dir_all(&tujuan) {
        return vec![format!("folder unit systemd tidak bisa dibuat: {e}")];
    }
    for sumber in unit_sumber(repo) {
        let Some(nama) = sumber.file_name() else {
            continue;
        };
        let pasang = tujuan.join(nama);
        if pasang.exists() {
            let cadangan = tujuan.join(format!("{}.bak-{versi}", nama.to_string_lossy()));
            if let Err(e) = fs::copy(&pasang, &cadangan) {
                gagal.push(format!(
                    "{} tidak bisa dicadangkan: {e}",
                    nama.to_string_lossy()
                ));
                continue;
            }
            pangkas_cadangan_unit(&tujuan, &nama.to_string_lossy());
        }
        if let Err(e) = fs::copy(&sumber, &pasang) {
            gagal.push(format!(
                "{} tidak bisa dipasang: {e}",
                nama.to_string_lossy()
            ));
        }
    }
    if !gagal.is_empty() {
        return gagal;
    }
    // systemctl hanya ada di Linux; di Windows tak ada yang perlu di-reload.
    #[cfg(target_os = "linux")]
    {
        let mut perintah = perintah_reload();
        let program = perintah.remove(0);
        let hasil = Command::new(&program).args(&perintah).status();
        if let Some(pesan) = klasifikasi_reload(&program, hasil) {
            gagal.push(pesan);
        }
    }
    gagal
}

/// Terjemahkan hasil `systemctl --user daemon-reload` menjadi pesan gagal.
///
/// `systemctl` yang **tidak ada** bukan kegagalan: container musl, image CI, dan
/// mesin tanpa systemd memang tidak punya unit user untuk di-reload. Kalau itu
/// dilaporkan sebagai gagal, `autore update` mengaku rusak padahal berkas unit
/// sudah tersalin — dan tesnya gagal di CI yang tidak punya systemd.
#[cfg(target_os = "linux")]
fn klasifikasi_reload(
    program: &str,
    hasil: std::io::Result<std::process::ExitStatus>,
) -> Option<String> {
    match hasil {
        Ok(status) if status.success() => None,
        Ok(status) => Some(format!("{program} daemon-reload gagal: {status}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => Some(format!("{program} tidak bisa dijalankan: {e}")),
    }
}

/// Di bawah sudo tidak ada bus systemd milik root, jadi reload dijalankan
/// sebagai pemanggil asli: `runuser -u NAMA -- env XDG_RUNTIME_DIR=... systemctl`.
#[cfg(target_os = "linux")]
fn perintah_reload() -> Vec<String> {
    match sudo_caller() {
        Some((nama, _, uid)) => vec![
            "runuser".to_string(),
            "-u".to_string(),
            nama,
            "--".to_string(),
            "env".to_string(),
            format!("XDG_RUNTIME_DIR=/run/user/{uid}"),
            "systemctl".to_string(),
            "--user".to_string(),
            "daemon-reload".to_string(),
        ],
        None => vec![
            "systemctl".to_string(),
            "--user".to_string(),
            "daemon-reload".to_string(),
        ],
    }
}

/// Berkas unit yang disediakan repo: `deploy/*.service` dan `deploy/systemd/*`.
fn unit_sumber(repo: &Path) -> Vec<PathBuf> {
    let mut hasil = Vec::new();
    for folder in [repo.join("deploy"), repo.join("deploy/systemd")] {
        let Ok(isi) = fs::read_dir(&folder) else {
            continue;
        };
        for entri in isi.flatten() {
            let jalur = entri.path();
            let layak = jalur.is_file()
                && jalur
                    .file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.ends_with(".service") || n.ends_with(".timer"));
            if layak {
                hasil.push(jalur);
            }
        }
    }
    hasil
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn resolves_linux_windows_macos_and_rejects_others() {
        let lin = resolve_platform_for("linux", "x86_64").unwrap();
        assert_eq!(lin.asset_name, "autore-linux-x86_64-musl");

        let win = resolve_platform_for("windows", "x86_64").unwrap();
        assert_eq!(win.asset_name, "autore-windows-x86_64.exe");

        let mac = resolve_platform_for("macos", "aarch64").unwrap();
        assert_eq!(mac.asset_name, "autore-macos-aarch64");

        assert_eq!(
            clean_exe_path(PathBuf::from("/home/tugure/.local/bin/autore (deleted)")),
            PathBuf::from("/home/tugure/.local/bin/autore")
        );
        assert!(resolve_platform_for("macos", "x86_64").is_err());
        assert!(resolve_platform_for("linux", "aarch64").is_err());
    }

    /// Tes yang mengubah env proses (HOME / AUTORE_UPDATE_TANPA_RAPIK) harus berurutan.
    #[cfg(unix)]
    #[test]
    fn passwd_memberi_home_dan_uid_pemanggil() {
        let passwd = "root:x:0:0:root:/root:/bin/bash\n\
                      tugure:x:1000:1000::/home/tugure:/bin/bash\n";
        assert_eq!(
            passwd_entry(passwd, "tugure"),
            Some((PathBuf::from("/home/tugure"), 1000))
        );
        assert_eq!(passwd_entry(passwd, "root"), None);
        assert_eq!(passwd_entry(passwd, "tidakada"), None);
        assert_eq!(passwd_entry(passwd, ""), None);
    }

    #[cfg(unix)]
    static KUNCI_ENV: std::sync::Mutex<()> = std::sync::Mutex::new(());

    /// Server "GitHub" palsu di direktori temp: `latest` + biner + SHA256SUMS.
    #[cfg(unix)]
    fn server_palsu(tmp: &Path, tag: &str) -> (String, String) {
        let api_dir = tmp.join("repos/tugure-git-intern/Autore/releases");
        let dl_dir = tmp.join(format!("dl/v{tag}"));
        fs::create_dir_all(&api_dir).unwrap();
        fs::create_dir_all(&dl_dir).unwrap();
        let bin = dl_dir.join("autore-linux-x86_64-musl");
        fs::write(&bin, format!("binary-v{tag}")).unwrap();
        let sha = compute_file_sha256(&bin).unwrap();
        fs::write(
            dl_dir.join("SHA256SUMS"),
            format!("{sha}  autore-linux-x86_64-musl\n"),
        )
        .unwrap();
        fs::write(
            api_dir.join("latest"),
            format!(r#"{{"tag_name":"v{tag}"}}"#),
        )
        .unwrap();
        (
            format!("file://{}", tmp.display()),
            format!("file://{}/dl", tmp.display()),
        )
    }

    /// Sama seperti `server_palsu`, tapi "biner" yang disajikan adalah skrip shell
    /// yang mencatat argumennya ke `argv.log` di folder yang sama.
    #[cfg(unix)]
    fn server_palsu_skrip(tmp: &Path, tag: &str) -> (String, String) {
        let api_dir = tmp.join("repos/tugure-git-intern/Autore/releases");
        let dl_dir = tmp.join(format!("dl/v{tag}"));
        fs::create_dir_all(&api_dir).unwrap();
        fs::create_dir_all(&dl_dir).unwrap();
        let bin = dl_dir.join("autore-linux-x86_64-musl");
        fs::write(
            &bin,
            "#!/bin/sh\nprintf '%s' \"$*\" > \"$(dirname \"$0\")/argv.log\"\n",
        )
        .unwrap();
        let sha = compute_file_sha256(&bin).unwrap();
        fs::write(
            dl_dir.join("SHA256SUMS"),
            format!("{sha}  autore-linux-x86_64-musl\n"),
        )
        .unwrap();
        fs::write(
            api_dir.join("latest"),
            format!(r#"{{"tag_name":"v{tag}"}}"#),
        )
        .unwrap();
        (
            format!("file://{}", tmp.display()),
            format!("file://{}/dl", tmp.display()),
        )
    }

    #[cfg(unix)]
    fn exe_lama(tmp: &Path) -> std::path::PathBuf {
        let exe = tmp.join("installed-autore");
        fs::write(&exe, b"old").unwrap();
        exe
    }

    #[test]
    fn tag_diambil_dari_url_pengalihan_rilis() {
        assert_eq!(
            tag_dari_url_rilis("https://github.com/a/b/releases/tag/v0.6.39"),
            Ok("v0.6.39".to_string())
        );
        // Parameter kueri/hash tidak boleh ikut jadi bagian tag.
        assert_eq!(
            tag_dari_url_rilis("https://github.com/a/b/releases/tag/v1.2.3?foo=1#x"),
            Ok("v1.2.3".to_string())
        );
    }

    #[test]
    fn url_tanpa_tag_ditolak_dengan_pesan_jelas() {
        let galat = tag_dari_url_rilis("https://github.com/a/b/releases").unwrap_err();
        assert!(galat.contains("tidak memuat tag"), "dapat: {galat}");
    }

    #[test]
    fn pesan_kuota_menyebut_token_dan_batas_per_jam() {
        let p = petunjuk_cek_rilis_gagal("curl: (22) The requested URL returned error: 403");
        assert!(p.contains("GITHUB_TOKEN"), "dapat: {p}");
        assert!(p.contains("5.000"), "dapat: {p}");
        // Kegagalan lain (mis. DNS) tidak boleh disalahkan ke kuota.
        assert_eq!(
            petunjuk_cek_rilis_gagal("curl: (6) Could not resolve host"),
            ""
        );
    }

    #[test]
    fn token_dibaca_dari_lingkungan_dan_spasi_dibuang() {
        let _kunci = KUNCI_ENV.lock().unwrap_or_else(|e| e.into_inner());
        std::env::set_var("GITHUB_TOKEN", "  abc123  ");
        assert_eq!(token_github().as_deref(), Some("abc123"));
        std::env::set_var("GITHUB_TOKEN", "   ");
        std::env::remove_var("GH_TOKEN");
        assert_eq!(token_github(), None);
        std::env::remove_var("GITHUB_TOKEN");
    }

    #[test]
    fn pesan_404_menyebut_rilis_tidak_lengkap() {
        let p = petunjuk_unduh_gagal("curl: (22) The requested URL returned error: 404");
        assert!(p.contains("tidak lengkap"), "{p}");
        assert!(p.contains("publish-release.sh"), "{p}");
        assert_eq!(petunjuk_unduh_gagal("curl: (6) Could not resolve host"), "");
    }

    #[cfg(unix)]
    #[test]
    fn update_gagal_tidak_merapikan() {
        let tmp = TempDir::new().unwrap();
        let repo = tmp.path().join("repo");
        let hook = hook_dengan_versi(&repo, "0.0.1");

        // alamat mati: unduhan pasti gagal
        let hasil = run_self_update_with(
            "linux",
            "x86_64",
            "0.0.1",
            &exe_lama(tmp.path()),
            "tugure-git-intern/Autore",
            "file:///tidak/ada",
            "file:///tidak/ada",
            Some(&repo),
        );

        assert!(hasil.is_err(), "{hasil:?}");
        let isi = fs::read_to_string(&hook).unwrap();
        assert!(
            isi.contains("VERSI_PIN=\"0.0.1\""),
            "hook tidak boleh berubah"
        );
    }

    #[cfg(unix)]
    #[test]
    fn update_sukses_memasang_ulang_hook() {
        let _kunci = KUNCI_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let tmp = TempDir::new().unwrap();
        let repo = tmp.path().join("repo");
        let hook = hook_dengan_versi(&repo, "0.0.1");
        let (api_url, dl_url) = server_palsu(tmp.path(), "99.0.0");
        std::env::set_var("HOME", tmp.path());

        let hasil = run_self_update_with(
            "linux",
            "x86_64",
            "0.0.1",
            &exe_lama(tmp.path()),
            "tugure-git-intern/Autore",
            &api_url,
            &dl_url,
            Some(&repo),
        );

        assert!(hasil.unwrap(), "update harus berhasil");
        let isi = fs::read_to_string(&hook).unwrap();
        assert!(
            isi.contains("VERSI_PIN=\"99.0.0\""),
            "hook harus memakai versi tujuan update, bukan versi proses lama:\n{isi}"
        );
    }

    /// Proses yang sedang jalan masih memegang templat hook versi lama, jadi biner
    /// baru harus diminta menulis ulang. Di sini biner baru dipalsukan sebagai skrip
    /// yang mencatat argumennya.
    #[cfg(unix)]
    #[test]
    fn update_meminta_biner_baru_menulis_ulang_hook() {
        let _kunci = KUNCI_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let tmp = TempDir::new().unwrap();
        let repo = tmp.path().join("repo");
        hook_dengan_versi(&repo, "0.0.1");
        let (api_url, dl_url) = server_palsu_skrip(tmp.path(), "99.0.0");
        std::env::set_var("HOME", tmp.path());

        let hasil = run_self_update_with(
            "linux",
            "x86_64",
            "0.0.1",
            &exe_lama(tmp.path()),
            "tugure-git-intern/Autore",
            &api_url,
            &dl_url,
            Some(&repo),
        );

        assert!(hasil.unwrap(), "update harus berhasil");
        let catatan = tmp.path().join("argv.log");
        let isi = fs::read_to_string(&catatan).unwrap_or_default();
        assert!(
            isi.contains("hook install") && isi.contains("repo"),
            "biner baru harus dipanggil untuk memasang ulang hook, dapat: {isi:?}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn update_sukses_tanpa_rapik_saat_env_dipasang() {
        let _kunci = KUNCI_ENV.lock().unwrap_or_else(|e| e.into_inner());
        let tmp = TempDir::new().unwrap();
        let repo = tmp.path().join("repo");
        let hook = hook_dengan_versi(&repo, "0.0.1");
        let (api_url, dl_url) = server_palsu(tmp.path(), "99.0.0");
        std::env::set_var("HOME", tmp.path());
        std::env::set_var("AUTORE_UPDATE_TANPA_RAPIK", "1");

        let hasil = run_self_update_with(
            "linux",
            "x86_64",
            "0.0.1",
            &exe_lama(tmp.path()),
            "tugure-git-intern/Autore",
            &api_url,
            &dl_url,
            Some(&repo),
        );
        std::env::remove_var("AUTORE_UPDATE_TANPA_RAPIK");

        assert!(hasil.unwrap(), "biner tetap harus ter-update");
        let isi = fs::read_to_string(&hook).unwrap();
        assert!(
            isi.contains("VERSI_PIN=\"0.0.1\""),
            "hook harus tetap lama:\n{isi}"
        );
    }

    #[cfg(unix)]
    fn hook_dengan_versi(repo: &Path, versi: &str) -> std::path::PathBuf {
        fs::create_dir_all(repo.join(".git")).unwrap();
        let hook = crate::hooks::install_pre_commit_hook(repo).unwrap();
        let isi = fs::read_to_string(&hook)
            .unwrap()
            .replace(env!("CARGO_PKG_VERSION"), versi);
        fs::write(&hook, isi).unwrap();
        hook
    }

    #[cfg(unix)]
    #[test]
    fn rapikan_memasang_ulang_hook_terpasang() {
        let tmp = TempDir::new().unwrap();
        let repo = tmp.path().join("repo");
        let hook = hook_dengan_versi(&repo, "0.0.1");

        let gagal = rapikan_turunan(Some(&repo), env!("CARGO_PKG_VERSION"));
        // Yang diuji: hook ditulis ulang. Kegagalan reload systemd bukan urusan
        // tes ini (dan tidak ada di mesin tanpa systemd) — lihat klasifikasi_reload.
        let selain_reload: Vec<&String> = gagal
            .iter()
            .filter(|g| !g.contains("systemctl") && !g.contains("daemon-reload"))
            .collect();
        assert!(selain_reload.is_empty(), "{gagal:?}");

        let isi = fs::read_to_string(&hook).unwrap();
        assert!(
            isi.contains(&format!("VERSI_PIN=\"{}\"", env!("CARGO_PKG_VERSION"))),
            "hook harus memuat versi baru:\n{isi}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn rapikan_melewati_repo_tanpa_hook() {
        let tmp = TempDir::new().unwrap();
        let repo = tmp.path().join("repo");
        fs::create_dir_all(repo.join(".git")).unwrap();

        rapikan_turunan(Some(&repo), "9.9.9");
        assert!(!repo.join(".git/hooks/pre-commit").exists());
    }

    #[test]
    fn rapikan_mencadangkan_unit_lama() {
        let tmp = TempDir::new().unwrap();
        let home = tmp.path().join("home");
        let repo = tmp.path().join("repo");
        let unit_dir = home.join(".config/systemd/user");
        fs::create_dir_all(&unit_dir).unwrap();
        fs::create_dir_all(repo.join("deploy")).unwrap();
        fs::write(unit_dir.join("a.service"), "lama").unwrap();
        fs::write(repo.join("deploy/a.service"), "baru").unwrap();

        let gagal = rapikan_unit(&home, &repo, "9.9.9");

        let selain_reload: Vec<&String> = gagal
            .iter()
            .filter(|g| !g.contains("systemctl") && !g.contains("daemon-reload"))
            .collect();
        assert!(selain_reload.is_empty(), "{gagal:?}");
        assert_eq!(
            fs::read_to_string(unit_dir.join("a.service")).unwrap(),
            "baru"
        );
        assert_eq!(
            fs::read_to_string(unit_dir.join("a.service.bak-9.9.9")).unwrap(),
            "lama"
        );
    }

    /// Cadangan unit menumpuk tiap rilis (satu `.bak-<versi>` per unit); yang lama
    /// harus dibuang supaya folder unit tidak berisi ratusan berkas mati.
    #[test]
    fn rapikan_menyisakan_tiga_cadangan_unit() {
        let tmp = TempDir::new().unwrap();
        let home = tmp.path().join("home");
        let repo = tmp.path().join("repo");
        let unit_dir = home.join(".config/systemd/user");
        fs::create_dir_all(&unit_dir).unwrap();
        fs::create_dir_all(repo.join("deploy")).unwrap();
        fs::write(unit_dir.join("a.service"), "lama").unwrap();
        fs::write(repo.join("deploy/a.service"), "baru").unwrap();
        for i in 1..=5u64 {
            let p = unit_dir.join(format!("a.service.bak-0.0.{i}"));
            fs::write(&p, "isi").unwrap();
            let f = fs::OpenOptions::new().write(true).open(&p).unwrap();
            let waktu =
                std::time::SystemTime::now() - std::time::Duration::from_secs(3600 * (6 - i));
            f.set_modified(waktu).unwrap();
        }

        let _ = rapikan_unit(&home, &repo, "9.9.9");

        let sisa: Vec<String> = fs::read_dir(&unit_dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n.starts_with("a.service.bak-"))
            .collect();
        assert_eq!(sisa.len(), 3, "{sisa:?}");
        assert!(unit_dir.join("a.service.bak-9.9.9").exists(), "{sisa:?}");
        assert!(unit_dir.join("a.service.bak-0.0.5").exists(), "{sisa:?}");
        assert!(unit_dir.join("a.service.bak-0.0.4").exists(), "{sisa:?}");
        assert!(!unit_dir.join("a.service.bak-0.0.3").exists(), "{sisa:?}");
    }

    /// Kegagalan salin harus dilaporkan tanpa menghentikan unit lain.
    ///
    /// Dulu tes ini memakai `chmod 0555` pada folder unit, sehingga hasilnya
    /// bergantung pada siapa yang menjalankan: root (CI, container) menembus izin
    /// itu dan tesnya gagal karena alasan yang salah. Sekarang rintangannya
    /// struktural — tujuan cadangan dibuat sebagai folder — jadi hasilnya sama di
    /// mesin mana pun.
    #[test]
    fn rapikan_melaporkan_unit_yang_gagal_disalin() {
        let tmp = TempDir::new().unwrap();
        let home = tmp.path().join("home");
        let repo = tmp.path().join("repo");
        let unit_dir = home.join(".config/systemd/user");
        fs::create_dir_all(&unit_dir).unwrap();
        fs::create_dir_all(repo.join("deploy")).unwrap();
        fs::write(repo.join("deploy/a.service"), "baru").unwrap();
        fs::write(repo.join("deploy/b.service"), "baru").unwrap();
        // `a.service` di tujuan sudah ada sebagai FOLDER: pencadangan pasti gagal
        // (tidak bisa menyalin folder jadi berkas), apa pun hak akses pemanggilnya.
        fs::create_dir_all(unit_dir.join("a.service")).unwrap();

        let gagal = rapikan_unit(&home, &repo, "9.9.9");

        assert_eq!(gagal.len(), 1, "{gagal:?}");
        assert!(gagal[0].contains("a.service"), "{gagal:?}");
        assert!(
            gagal[0].contains("tidak bisa dicadangkan"),
            "pesannya harus jelas: {gagal:?}"
        );
        // Unit lain tetap dipasang: satu kegagalan tidak menghentikan sisanya.
        assert_eq!(
            fs::read_to_string(unit_dir.join("b.service")).unwrap(),
            "baru"
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn klasifikasi_reload_membedakan_absen_dari_rusak() {
        use std::os::unix::process::ExitStatusExt;
        // systemctl tidak ada (container, mesin tanpa systemd) -> bukan gagal.
        let tidak_ada = Err(std::io::Error::from(std::io::ErrorKind::NotFound));
        assert_eq!(klasifikasi_reload("systemctl", tidak_ada), None);

        // perintah ada dan sukses -> bukan gagal.
        let sukses = Ok(std::process::ExitStatus::from_raw(0));
        assert_eq!(klasifikasi_reload("systemctl", sukses), None);

        // perintah ada tapi berhenti dengan kode bukan nol -> gagal, disebut.
        let kode_satu = Ok(std::process::ExitStatus::from_raw(1 << 8));
        let pesan = klasifikasi_reload("systemctl", kode_satu).expect("harus gagal");
        assert!(pesan.contains("daemon-reload"), "{pesan}");

        // gagal dijalankan karena sebab lain (mis. izin) -> gagal, disebut.
        let ditolak = Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied));
        let pesan = klasifikasi_reload("systemctl", ditolak).expect("harus gagal");
        assert!(pesan.contains("tidak bisa dijalankan"), "{pesan}");
    }

    #[test]
    fn compares_semver_strictly_without_sha() {
        assert!(is_newer_version("0.1.0", "0.2.0").unwrap());
        assert!(is_newer_version("v0.1.0", "v0.1.1").unwrap());
        assert!(!is_newer_version("0.2.0", "0.2.0").unwrap());
        assert!(!is_newer_version("0.2.0", "0.1.9").unwrap());
        assert!(is_newer_version("invalid", "0.2.0").is_err());
    }

    #[test]
    fn extracts_tag_and_sha256_entry() {
        let json = r#"{"url":"x","tag_name": "v0.2.0","name":"Autore v0.2.0"}"#;
        assert_eq!(
            extract_tag_from_release_json(json).as_deref(),
            Some("v0.2.0")
        );

        let sums = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  autore-linux-x86_64-musl\n\
                    bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb *autore-windows-x86_64.exe\n";
        assert_eq!(
            parse_expected_sha256(sums, "autore-linux-x86_64-musl").unwrap(),
            "a".repeat(64)
        );
        assert_eq!(
            parse_expected_sha256(sums, "autore-windows-x86_64.exe").unwrap(),
            "b".repeat(64)
        );
        assert!(parse_expected_sha256(sums, "tidak-ada").is_err());
    }

    #[test]
    fn replaces_binary_safely_on_both_unix_and_windows_modes() {
        let tmp = TempDir::new().unwrap();
        let target = tmp.path().join("autore");
        let downloaded = tmp.path().join("downloaded");
        fs::write(&target, b"old-binary").unwrap();
        fs::write(&downloaded, b"new-binary-v0.2.0").unwrap();

        replace_binary_safely_for_os(&downloaded, &target, "linux").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new-binary-v0.2.0");

        // Simulasi mode Windows: file lama dipindah ke .old, lalu dibersihkan saat startup
        fs::write(&downloaded, b"new-binary-v0.3.0").unwrap();
        replace_binary_safely_for_os(&downloaded, &target, "windows").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new-binary-v0.3.0");
        assert!(old_backup_path(&target).exists());
        cleanup_stale_old_binary(&target);
        assert!(!old_backup_path(&target).exists());
    }

    #[test]
    fn pengingat_versi_baru_hanya_saat_lebih_baru() {
        assert_eq!(
            pengingat_versi_baru("0.6.70", "v0.6.71").as_deref(),
            Some("Versi baru v0.6.71 tersedia. Jalankan: autore update")
        );
        assert_eq!(pengingat_versi_baru("0.6.70", "v0.6.70"), None);
        assert_eq!(pengingat_versi_baru("0.6.70", "ngawur"), None);
    }

    #[test]
    fn updates_end_to_end_when_newer_and_skips_when_same() {
        let tmp = TempDir::new().unwrap();
        let api_dir = tmp.path().join("repos/tugure-git-intern/Autore/releases");
        let dl_dir = tmp.path().join("dl/v99.0.0");
        fs::create_dir_all(&api_dir).unwrap();
        fs::create_dir_all(&dl_dir).unwrap();

        let new_bin = dl_dir.join("autore-linux-x86_64-musl");
        fs::write(&new_bin, b"binary-v99").unwrap();
        let sha = compute_file_sha256(&new_bin).unwrap();
        fs::write(
            dl_dir.join("SHA256SUMS"),
            format!("{sha}  autore-linux-x86_64-musl\n"),
        )
        .unwrap();

        // Versi sama & hash sama -> tidak download ulang
        let cur_dl_dir = tmp.path().join(format!("dl/v{CURRENT_VERSION}"));
        fs::create_dir_all(&cur_dl_dir).unwrap();
        let target_exe = tmp.path().join("installed-autore");
        fs::write(&target_exe, b"old").unwrap();
        let old_sha = compute_file_sha256(&target_exe).unwrap();
        fs::write(
            cur_dl_dir.join("SHA256SUMS"),
            format!("{old_sha}  autore-linux-x86_64-musl\n"),
        )
        .unwrap();
        fs::write(
            api_dir.join("latest"),
            format!(r#"{{"tag_name":"v{CURRENT_VERSION}"}}"#),
        )
        .unwrap();
        let api_url = format!("file://{}", tmp.path().display());
        let dl_url = format!("file://{}/dl", tmp.path().display());
        assert!(!run_self_update_with(
            "linux",
            "x86_64",
            CURRENT_VERSION,
            &target_exe,
            "tugure-git-intern/Autore",
            &api_url,
            &dl_url,
            None,
        )
        .unwrap());
        assert_eq!(fs::read(&target_exe).unwrap(), b"old");

        // Versi sama (mis. tetap v0.3.0) TAPI hash di GitHub berubah -> tetap update!
        let hotfix_bin = cur_dl_dir.join("autore-linux-x86_64-musl");
        fs::write(&hotfix_bin, b"same-version-new-build").unwrap();
        let hotfix_sha = compute_file_sha256(&hotfix_bin).unwrap();
        fs::write(
            cur_dl_dir.join("SHA256SUMS"),
            format!("{hotfix_sha}  autore-linux-x86_64-musl\n"),
        )
        .unwrap();
        assert!(run_self_update_with(
            "linux",
            "x86_64",
            CURRENT_VERSION,
            &target_exe,
            "tugure-git-intern/Autore",
            &api_url,
            &dl_url,
            None,
        )
        .unwrap());
        assert_eq!(fs::read(&target_exe).unwrap(), b"same-version-new-build");

        // Versi lebih baru -> download + verifikasi SHA-256 + replace atomik
        fs::write(api_dir.join("latest"), r#"{"tag_name":"v99.0.0"}"#).unwrap();
        run_self_update_with(
            "linux",
            "x86_64",
            CURRENT_VERSION,
            &target_exe,
            "tugure-git-intern/Autore",
            &api_url,
            &dl_url,
            None,
        )
        .unwrap();
        assert_eq!(fs::read(&target_exe).unwrap(), b"binary-v99");

        // Checksum rusak -> gagal & binary lama tetap utuh
        fs::write(&new_bin, b"tampered-binary").unwrap();
        fs::write(&target_exe, b"untouched").unwrap();
        assert!(run_self_update_with(
            "linux",
            "x86_64",
            CURRENT_VERSION,
            &target_exe,
            "tugure-git-intern/Autore",
            &api_url,
            &dl_url,
            None,
        )
        .is_err());
        assert_eq!(fs::read(&target_exe).unwrap(), b"untouched");
    }
}

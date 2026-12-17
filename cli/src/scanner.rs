use regex::bytes::Regex;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Violation {
    pub file: PathBuf,
    pub line: usize,
    pub rule: String,
    pub message: String,
}

#[derive(Debug, Default)]
pub struct ScanReport {
    pub scanned_files: usize,
    pub violations: Vec<Violation>,
}

impl ScanReport {
    pub fn is_clean(&self) -> bool {
        self.violations.is_empty()
    }
}

#[derive(Debug, Clone, Default)]
pub struct ScanOptions {
    pub skip_build_dirs: bool,
}

#[allow(dead_code)]
pub fn scan_directory(root: &Path) -> Result<ScanReport, String> {
    scan_directory_with(root, &ScanOptions::default())
}

/// Pola rahasia yang dipakai gate repo. Daftar nama kunci dan awalan token
/// berasal dari `rahasia` supaya gate ini dan penyamaran log konsol tidak pernah
/// berbeda cakupan.
struct AturanRahasia {
    /// `nama_kunci = "nilai"` — berlaku untuk semua berkas.
    nama_berkutip: Regex,
    /// `nama_kunci = nilai` tanpa kutip — hanya untuk berkas konfigurasi
    /// (`.env`, `*.ini`, `*.conf`, `docker-compose*.yml`). Di source code bentuk
    /// ini muncul sebagai identifier/tipe (`PasswordDisplayMode::Hidden`) atau
    /// fixture tes, jadi repo-wide terlalu berisik.
    nama_polos: Regex,
    /// Token berbentuk khas: `sk-…`, `ghp_…`, JWT (`eyJ…`), header kunci privat.
    awalan: Regex,
    /// DSN dengan kredensial di dalam URI: `postgres://user:sandi@host`.
    dsn: Regex,
}

impl AturanRahasia {
    fn baru() -> Result<Self, String> {
        let daftar_nama = crate::rahasia::NAMA_RAHASIA.join("|");
        let nama_berkutip = Regex::new(&format!(
            r#"(?i)(?:^|[^a-z0-9_])(?:[a-z0-9]+[_-])*(?:{daftar_nama})\s*[:=]\s*(?:"([^"\n]{{6,}})"|'([^'\n]{{6,}})')"#
        ))
        .map_err(|e| format!("Gagal menyusun pola nama rahasia: {e}"))?;

        let nama_polos = Regex::new(&format!(
            r#"(?i)(?:^|[^a-z0-9_])(?:[a-z0-9]+[_-])*(?:{daftar_nama})\s*=\s*([^\s"'\\#]{{8,}})"#
        ))
        .map_err(|e| format!("Gagal menyusun pola rahasia polos: {e}"))?;

        let daftar_awalan = crate::rahasia::AWALAN_RAHASIA
            .iter()
            .map(|a| regex::escape(a))
            .collect::<Vec<_>>()
            .join("|");
        let awalan = Regex::new(&format!(
            r"(?i)(?:(?:{daftar_awalan})[A-Za-z0-9_\-+/=]{{8,}}|bearer\s+[A-Za-z0-9._\-]{{16,}})"
        ))
        .map_err(|e| format!("Gagal menyusun pola awalan rahasia: {e}"))?;

        let daftar_skema = crate::rahasia::SKEMA_DSN
            .iter()
            .map(|s| regex::escape(s))
            .collect::<Vec<_>>()
            .join("|");
        let dsn = Regex::new(&format!(r"(?i)(?:{daftar_skema})://[^\s:/@]+:([^@\s/]+)@"))
            .map_err(|e| format!("Gagal menyusun pola DSN: {e}"))?;

        Ok(Self {
            nama_berkutip,
            nama_polos,
            awalan,
            dsn,
        })
    }

    /// Satu baris dianggap bocor bila ada awalan token khas, atau `nama = nilai`
    /// yang nilainya bukan contoh/rujukan variabel. `polos` menyalakan bentuk
    /// tanpa kutip (hanya untuk berkas konfigurasi).
    fn cocok(&self, baris: &[u8], polos: bool) -> bool {
        for ketemu in self.awalan.find_iter(baris) {
            let potongan = String::from_utf8_lossy(ketemu.as_bytes());
            // Elipsis = contoh dokumentasi (`ghp_AB...MNOP`), bukan kunci asli.
            if potongan.contains("...") || potongan.contains('…') {
                continue;
            }
            return true;
        }
        if rahasia_bernilai(self.nama_berkutip.captures_iter(baris)) {
            return true;
        }
        for ketemu in self.dsn.captures_iter(baris) {
            if let Some(sandi) = ketemu.get(1) {
                let sandi = String::from_utf8_lossy(sandi.as_bytes());
                if !crate::rahasia::nilai_bukan_rahasia(&sandi) {
                    return true;
                }
            }
        }
        polos && rahasia_bernilai(self.nama_polos.captures_iter(baris))
    }
}

/// True bila ada tangkapan yang nilainya bukan contoh/rujukan variabel.
fn rahasia_bernilai<'a>(tangkapan: impl Iterator<Item = regex::bytes::Captures<'a>>) -> bool {
    for c in tangkapan {
        let nilai = (1..c.len())
            .filter_map(|i| c.get(i))
            .map(|m| String::from_utf8_lossy(m.as_bytes()).to_string())
            .next()
            .unwrap_or_default();
        if !crate::rahasia::nilai_bukan_rahasia(&nilai) {
            return true;
        }
    }
    false
}

/// Berkas yang bentuk isinya memang `NAMA=nilai` untuk konfigurasi.
fn berkas_config(path: &Path) -> bool {
    let nama = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
    if nama == ".env" || nama.starts_with(".env.") || nama.ends_with(".env") {
        return true;
    }
    if nama.starts_with("docker-compose") && (nama.ends_with(".yml") || nama.ends_with(".yaml")) {
        return true;
    }
    matches!(
        path.extension().and_then(|e| e.to_str()),
        Some("ini" | "properties" | "conf" | "cfg")
    )
}

/// Berkas yang diabaikan git (`.env` lokal, artefak e2e, `.next-e2e`, …). Yang
/// tidak akan pernah di-commit tidak boleh memblokir commit orang lain.
fn diabaikan_git(root: &Path) -> std::collections::HashSet<PathBuf> {
    let mut set = std::collections::HashSet::new();
    let toplevel = std::process::Command::new("git")
        .arg("-C")
        .arg(root)
        .args(["rev-parse", "--show-toplevel"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| PathBuf::from(String::from_utf8_lossy(&o.stdout).trim().to_string()));
    let (Some(toplevel), Ok(akar)) = (toplevel, root.canonicalize()) else {
        return set;
    };
    if toplevel.canonicalize().map(|p| p != akar).unwrap_or(true) {
        return set;
    }
    let Ok(out) = std::process::Command::new("git")
        .arg("-C")
        .arg(root)
        .args([
            "ls-files",
            "-z",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
        ])
        .output()
    else {
        return set;
    };
    if !out.status.success() {
        return set;
    }
    for bagian in out.stdout.split(|&b| b == 0) {
        if bagian.is_empty() {
            continue;
        }
        let rel = String::from_utf8_lossy(bagian)
            .trim_end_matches('/')
            .to_string();
        set.insert(root.join(rel));
    }
    set
}

pub fn scan_directory_with(root: &Path, opts: &ScanOptions) -> Result<ScanReport, String> {
    if !root.exists() {
        return Err(format!("Direktori '{}' tidak ditemukan", root.display()));
    }
    let canonical_root = root
        .canonicalize()
        .map_err(|e| format!("Gagal meresolusi path '{}': {}", root.display(), e))?;

    let dangerous_rules: Vec<(&str, Regex)> = vec![
        (
            concat!("os.sys", "tem()"),
            Regex::new(concat!(r"os\.sys", r"tem\s*\(")).unwrap(),
        ),
        (
            concat!("ev", "al()"),
            Regex::new(concat!(r"\bev", r"al\s*\(")).unwrap(),
        ),
        (
            concat!("ex", "ec()"),
            Regex::new(concat!(r"\bex", r"ec\s*\(")).unwrap(),
        ),
        (
            concat!("subprocess shell=", "True"),
            Regex::new(concat!(r"shell\s*=\s*", r"True")).unwrap(),
        ),
        (
            concat!("child_process.ex", "ec()"),
            Regex::new(concat!(r"child_process\.ex", r"ec\s*\(")).unwrap(),
        ),
        (
            concat!("Command::new(sh/", "bash)"),
            Regex::new(concat!(r#"Command::new\s*\(\s*""#, r#"(ba|z|da|k)?sh""#)).unwrap(),
        ),
    ];

    // Daftar nama kunci dan awalan token ada di `rahasia` (dipakai juga oleh
    // penyamaran log konsol) — satu sumber, dua pemakai.
    let rahasia = AturanRahasia::baru()?;
    let diabaikan = diabaikan_git(root);

    let mut report = ScanReport::default();
    visit_dir(
        root,
        &canonical_root,
        opts,
        &dangerous_rules,
        &rahasia,
        &diabaikan,
        &mut report,
    )?;
    Ok(report)
}

fn should_skip_dir(name: &str, opts: &ScanOptions) -> bool {
    // `.git` dan `vendor` (kode pihak ketiga hasil vendoring) tidak pernah jadi
    // tanggung jawab gate ini.
    if matches!(name, ".git" | "vendor") {
        return true;
    }
    if opts.skip_build_dirs {
        return matches!(
            name,
            "target"
                | "node_modules"
                | "__pycache__"
                | ".superpowers"
                | ".venv"
                | "venv"
                | "dist"
                | ".cargo-cache"
                | ".scannerwork"
                // Build output and local scratch checkouts: bundles inside these
                // contain `exec(` strings that are artifacts, not source.
                | ".next"
                | ".next-e2e"
                // Artefak build statis/npm: bundelnya berisi string `exec(` hasil
                // generate, bukan sumber. `.next-lama`/`.next-baru` = folder tukar
                // saat build dashboard, tetap artefak.
                | "build"
                | ".next-lama"
                | ".next-baru"
                | ".worktrees"
                | "playwright-report"
        );
    }
    false
}

fn is_prose_doc(path: &Path) -> bool {
    let file_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    if file_name.starts_with("LICENSE") {
        return true;
    }
    matches!(
        path.extension().and_then(|e| e.to_str()),
        Some("md" | "txt" | "rst")
    )
}

fn visit_dir(
    dir: &Path,
    canonical_root: &Path,
    opts: &ScanOptions,
    dangerous_rules: &[(&str, Regex)],
    rahasia: &AturanRahasia,
    diabaikan: &std::collections::HashSet<PathBuf>,
    report: &mut ScanReport,
) -> Result<(), String> {
    let entries = match fs::read_dir(dir) {
        Ok(it) => it,
        Err(e) => {
            report.violations.push(Violation {
                file: dir.to_path_buf(),
                line: 1,
                rule: "unreadable-file".to_string(),
                message: format!("Direktori tidak dapat dibaca (fail-closed): {}", e),
            });
            return Ok(());
        }
    };

    for entry in entries {
        let entry = match entry {
            Ok(e) => e,
            Err(e) => {
                report.violations.push(Violation {
                    file: dir.to_path_buf(),
                    line: 1,
                    rule: "unreadable-file".to_string(),
                    message: format!("Entri direktori tidak dapat dibaca: {}", e),
                });
                continue;
            }
        };
        let path = entry.path();
        let file_name = entry.file_name();
        let name_str = file_name.to_string_lossy();

        let lmeta = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(e) => {
                report.violations.push(Violation {
                    file: path.clone(),
                    line: 1,
                    rule: "unreadable-file".to_string(),
                    message: format!("Metadata file tidak dapat dibaca: {}", e),
                });
                continue;
            }
        };

        if lmeta.file_type().is_symlink() {
            // Do not follow symlinks during traversal (prevents cycles & double-counting).
            // If a symlink resolves outside canonical_root (or is broken/looping), flag it.
            match path.canonicalize() {
                Ok(resolved) if resolved.starts_with(canonical_root) => {}
                Ok(resolved) => {
                    report.violations.push(Violation {
                        file: path.clone(),
                        line: 1,
                        rule: "symlink-escape".to_string(),
                        message: format!(
                            "Symlink menunjuk keluar dari direktori scan ({})",
                            resolved.display()
                        ),
                    });
                }
                Err(e) => {
                    report.violations.push(Violation {
                        file: path.clone(),
                        line: 1,
                        rule: "symlink-escape".to_string(),
                        message: format!("Symlink rusak atau siklik tidak diizinkan: {}", e),
                    });
                }
            }
            continue;
        }

        if diabaikan.contains(&path) {
            continue;
        }

        if lmeta.is_dir() {
            if !should_skip_dir(&name_str, opts) {
                visit_dir(
                    &path,
                    canonical_root,
                    opts,
                    dangerous_rules,
                    rahasia,
                    diabaikan,
                    report,
                )?;
            }
            continue;
        }

        if !lmeta.is_file() {
            continue;
        }

        // The gate's own failure note quotes the offending match (e.g. `exec(`),
        // so re-scanning it would fail every commit after the first failure.
        if name_str == ".security-gate-reason" {
            continue;
        }

        if name_str == "Dockerfile" || name_str.starts_with("Dockerfile.") {
            report.scanned_files += 1;
            check_dockerfile(&path, report)?;
            check_file_bytes(&path, &[], rahasia, berkas_config(&path), report);
            continue;
        }

        report.scanned_files += 1;
        let active_rules: &[(&str, Regex)] = if is_prose_doc(&path) {
            &[]
        } else {
            dangerous_rules
        };
        check_file_bytes(&path, active_rules, rahasia, berkas_config(&path), report);
    }
    Ok(())
}

fn is_comment_line(trimmed: &[u8]) -> bool {
    trimmed.starts_with(b"#")
        || trimmed.starts_with(b"//")
        // Berkas contoh (.env.example, config.sample.json) memang berisi nama kunci kosong;
        // bukan kredensial nyata, jadi tidak ikut dipindai.
        || matches!(trim_ascii_name(trimmed), Some(nama) if EXAMPLE_NAMA.contains(&nama))
}

const EXAMPLE_NAMA: &[&str] = &[
    ".env.example",
    ".env.sample",
    ".env.template",
    ".env.dist",
    "config.sample.json",
    "config.example.json",
];

/// Nama berkas dari potongan baris yang kebetulan dibaca; hanya untuk pengecualian
/// berkas contoh, jadi kegagalan mencocokkan berarti tetap dipindai (fail-closed).
fn trim_ascii_name(trimmed: &[u8]) -> Option<&str> {
    let text = std::str::from_utf8(trimmed).ok()?;
    let nama = text
        .split(['/', '\\'])
        .next_back()?
        .trim_start_matches('#')
        .trim();
    EXAMPLE_NAMA.contains(&nama).then_some(nama)
}

fn trim_ascii(mut s: &[u8]) -> &[u8] {
    while let Some((&b, rest)) = s.split_first() {
        if b.is_ascii_whitespace() {
            s = rest;
        } else {
            break;
        }
    }
    while let Some((&b, rest)) = s.split_last() {
        if b.is_ascii_whitespace() {
            s = rest;
        } else {
            break;
        }
    }
    s
}

fn check_file_bytes(
    path: &Path,
    dangerous_rules: &[(&str, Regex)],
    rahasia: &AturanRahasia,
    polos: bool,
    report: &mut ScanReport,
) {
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) => {
            report.violations.push(Violation {
                file: path.to_path_buf(),
                line: 1,
                rule: "unreadable-file".to_string(),
                message: format!("File tidak dapat dibaca (fail-closed): {}", e),
            });
            return;
        }
    };

    for (idx, line) in bytes.split(|&b| b == b'\n').enumerate() {
        let line_no = idx + 1;
        let trimmed = trim_ascii(line);
        if is_comment_line(trimmed) {
            continue;
        }

        for (label, regex) in dangerous_rules {
            if regex.is_match(line) {
                report.violations.push(Violation {
                    file: path.to_path_buf(),
                    line: line_no,
                    rule: format!("dangerous-code ({})", label),
                    message: format!(
                        "Terdeteksi fungsi berbahaya {} pada baris {}",
                        label, line_no
                    ),
                });
            }
        }

        if rahasia.cocok(line, polos) {
            report.violations.push(Violation {
                file: path.to_path_buf(),
                line: line_no,
                rule: "hardcoded-secret".to_string(),
                message: format!(
                    "Terdeteksi kredensial/secret tertulis langsung (hardcoded) pada baris {}",
                    line_no
                ),
            });
        }
    }
}

/// Satu-satunya definisi 'user non-root yang sah' (dipakai scanner & scan-image).
pub(crate) fn is_valid_non_root_user(raw: &str) -> bool {
    if raw.is_empty() || raw.contains('$') {
        return false;
    }
    let user_part = raw.split(':').next().unwrap_or_default().trim();
    if user_part.is_empty() || user_part.eq_ignore_ascii_case("root") {
        return false;
    }
    let digits = user_part.trim_start_matches(['+', '-']);
    if !digits.is_empty() && digits.chars().all(|c| c == '0') {
        return false;
    }
    if matches!(user_part.parse::<i64>(), Ok(n) if n <= 0) {
        return false;
    }
    user_part
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

fn check_dockerfile(path: &Path, report: &mut ScanReport) -> Result<(), String> {
    let content = match fs::read_to_string(path) {
        Ok(c) => c,
        Err(e) => {
            report.violations.push(Violation {
                file: path.to_path_buf(),
                line: 1,
                rule: "unreadable-file".to_string(),
                message: format!("Gagal membaca Dockerfile (fail-closed): {}", e),
            });
            return Ok(());
        }
    };

    let mut last_from_line = 0usize;
    let mut last_user: Option<(usize, String)> = None;

    for (idx, raw_line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim();
        if line.starts_with('#') || line.is_empty() {
            continue;
        }
        let upper = line.to_uppercase();
        if upper.starts_with("FROM ") || upper.starts_with("FROM\t") {
            last_from_line = line_no;
            last_user = None;
        } else if upper.starts_with("USER ") || upper.starts_with("USER\t") {
            let user_val = line
                .split_whitespace()
                .nth(1)
                .unwrap_or_default()
                .to_string();
            last_user = Some((line_no, user_val));
        }
    }

    if last_from_line > 0 {
        match last_user {
            Some((_, ref u)) if is_valid_non_root_user(u) => {}
            _ => {
                report.violations.push(Violation {
                    file: path.to_path_buf(),
                    line: last_from_line,
                    rule: "dockerfile-non-root-user".to_string(),
                    message: "Dockerfile wajib menggunakan non-root USER pada stage akhir"
                        .to_string(),
                });
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn clean_directory_passes() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join("app.py"),
            "def hello():\n    return 'safe'\n",
        )
        .unwrap();
        fs::write(
            tmp.path().join("Dockerfile"),
            "FROM python:3.12-slim\nUSER appuser\nCMD [\"python\", \"app.py\"]\n",
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            report.is_clean(),
            "Expected clean report, got {:?}",
            report.violations
        );
        assert_eq!(report.scanned_files, 2);
    }

    #[test]
    fn dangerous_os_system_is_caught() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("bad.py"), OS_SYSTEM).unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(!report.is_clean());
        assert_eq!(report.violations.len(), 1);
        assert!(report.violations[0]
            .rule
            .contains(concat!("os.sys", "tem()")));
        assert_eq!(report.violations[0].line, 2);
    }

    #[test]
    fn hardcoded_secret_is_caught() {
        let tmp = TempDir::new().unwrap();
        let fake_pat = format!("{}{}", "ghp_", "A1b2C3".repeat(6));
        fs::write(
            tmp.path().join("config.py"),
            format!("TOKEN = \"{}\"\n", fake_pat),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(!report.is_clean());
        assert_eq!(report.violations[0].rule, "hardcoded-secret");
    }

    #[test]
    fn hardcoded_secret_lowercase_is_caught() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join("config.py"),
            concat!("db_", "password = \"Sup3rRahasia123\"\n"),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            rules(&report).contains(&"hardcoded-secret".to_string()),
            "kunci secret huruf kecil lolos: {:?}",
            report.violations
        );
    }

    #[test]
    fn env_example_file_is_not_flagged_as_secret() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join(".env.example"),
            "# contoh konfigurasi, isi asli diisi tiap mesin\ndb_password = \nAPI_KEY =\n",
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            rules(&report).is_empty(),
            "berkas contoh tidak boleh dianggap bocor: {:?}",
            report.violations
        );
    }

    /// DSN dengan sandi sungguhan harus tertangkap di pre-commit.
    #[test]
    fn dsn_dengan_sandi_ditangkap() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join(".env"),
            concat!(
                "DATABASE_URL=postgres",
                "://user:",
                "SandiManusia",
                "@db:5432/app\n"
            ),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            rules(&report).contains(&"hardcoded-secret".to_string()),
            "DSN bersandi lolos gate: {:?}",
            report.violations
        );
    }

    /// Sandi contoh (`changeme`) bukan temuan.
    #[test]
    fn dsn_dengan_placeholder_dilewati() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join(".env"),
            concat!(
                "DATABASE_URL=postgres",
                "://user:",
                "changeme",
                "@db:5432/app\n"
            ),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            report.violations.is_empty(),
            "placeholder DSN ikut ditandai: {:?}",
            report.violations
        );
    }

    /// Rujukan variabel (`${DB_URL}`) bukan DSN, jadi tidak dipindai.
    #[test]
    fn rujukan_variabel_bukan_dsn() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join(".env"),
            concat!("DATABASE_URL=", "${DB_", "URL}\n"),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            report.violations.is_empty(),
            "rujukan variabel ikut ditandai: {:?}",
            report.violations
        );
    }

    /// Elipsis dokumentasi bukan temuan.
    #[test]
    fn dsn_dengan_elipsis_dilewati() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join("README.md"),
            concat!("contoh: postgres", "://user:", "...", "@db:5432/app\n"),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            report.violations.is_empty(),
            "contoh dokumentasi ikut ditandai: {:?}",
            report.violations
        );
    }

    /// Skema di luar daftar (mis. http) tidak dipindai.
    #[test]
    fn skema_luar_daftar_dilewati() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join("app.conf"),
            concat!("proxy=http", "://user:", "SandiManusia", "@host:8080\n"),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            report.violations.is_empty(),
            "skema di luar daftar ikut ditandai: {:?}",
            report.violations
        );
    }

    #[test]
    fn secret_tanpa_kutip_ditangkap() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join(".env"),
            concat!("DB_", "PASS", "=", "RahasiaManusia", "\n"),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            rules(&report).contains(&"hardcoded-secret".to_string()),
            "password polos tanpa kutip lolos gate: {:?}",
            report.violations
        );
    }

    #[test]
    fn secret_berkutip_tetap_ditangkap() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join("config.py"),
            concat!("API_", "KEY=\"", "abc123def456\",\n"),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(rules(&report).contains(&"hardcoded-secret".to_string()));
    }

    #[test]
    fn placeholder_dan_rujukan_env_dilewati() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join(".env.example"),
            concat!(
                "DB_",
                "PASS",
                "=",
                "changeme",
                "\n",
                "AUTH_",
                "TOKEN=${DB_PASSWORD}\n",
                "openai_",
                "key=your_key_here\n"
            ),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(
            rules(&report).is_empty(),
            "contoh/rujukan tidak boleh dianggap bocor: {:?}",
            report.violations
        );
    }

    #[test]
    fn token_berawalan_tetap_ditangkap() {
        let tmp = TempDir::new().unwrap();
        let token = format!("{}{}", "glpat-", "A1b2C3".repeat(4));
        fs::write(
            tmp.path().join("catatan.txt"),
            format!("pakai {token} untuk clone\n"),
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(rules(&report).contains(&"hardcoded-secret".to_string()));
    }

    #[test]
    fn dockerfile_without_non_root_user_is_caught() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join("Dockerfile"),
            "FROM python:3.12-slim\nCMD [\"python\", \"app.py\"]\n",
        )
        .unwrap();

        let report = scan_directory(tmp.path()).unwrap();
        assert!(!report.is_clean());
        assert_eq!(report.violations[0].rule, "dockerfile-non-root-user");
    }

    // ---- H-2 / M-2 regressions -------------------------------------------
    // Fixtures are assembled with concat! so this source file does not itself
    // contain the dangerous patterns (no filename-based exemptions anymore).
    const OS_SYSTEM: &str = concat!("import os\nos.sys", "tem('id')\n");

    fn rules(report: &ScanReport) -> Vec<String> {
        report.violations.iter().map(|v| v.rule.clone()).collect()
    }

    #[test]
    fn latin1_file_is_scanned_as_bytes() {
        let tmp = TempDir::new().unwrap();
        let mut body = b"x = '\xe9t\xe9'\n".to_vec();
        body.extend_from_slice(OS_SYSTEM.as_bytes());
        fs::write(tmp.path().join("app.py"), body).unwrap();
        let report = scan_directory(tmp.path()).unwrap();
        assert!(!report.is_clean(), "invalid UTF-8 treated as clean");
    }

    #[test]
    fn rust_shell_command_is_scanned() {
        let tmp = TempDir::new().unwrap();
        fs::write(
            tmp.path().join("app.rs"),
            concat!(
                "fn main() { std::process::Command::new(\"s",
                "h\").arg(\"-c\"); }\n"
            ),
        )
        .unwrap();
        let report = scan_directory(tmp.path()).unwrap();
        assert_eq!(report.scanned_files, 1);
        assert!(!report.is_clean(), "app.rs shell exec not detected");
    }

    #[test]
    fn nested_file_is_scanned() {
        let tmp = TempDir::new().unwrap();
        let deep = tmp.path().join("app/routes/v1");
        fs::create_dir_all(&deep).unwrap();
        fs::write(deep.join("api.py"), OS_SYSTEM).unwrap();
        assert!(!scan_directory(tmp.path()).unwrap().is_clean());
    }

    #[test]
    fn test_files_are_scanned() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("test_app.py"), OS_SYSTEM).unwrap();
        assert!(
            !scan_directory(tmp.path()).unwrap().is_clean(),
            "test_* skipped"
        );
    }

    #[test]
    fn config_files_without_code_extension_are_scanned_for_secrets() {
        for name in [".env", "settings.toml", "config.json", "app.properties"] {
            let tmp = TempDir::new().unwrap();
            fs::write(
                tmp.path().join(name),
                concat!("API_K", "EY = \"abcdef123456\"\n"),
            )
            .unwrap();
            let report = scan_directory(tmp.path()).unwrap();
            assert!(
                rules(&report).contains(&"hardcoded-secret".to_string()),
                "{name} not scanned"
            );
        }
    }

    #[test]
    fn dependency_and_build_dirs_are_scanned_in_authoritative_mode() {
        let tmp = TempDir::new().unwrap();
        fs::create_dir_all(tmp.path().join("node_modules/pkg")).unwrap();
        fs::write(tmp.path().join("node_modules/pkg/index.py"), OS_SYSTEM).unwrap();
        assert!(
            !scan_directory(tmp.path()).unwrap().is_clean(),
            "node_modules skipped"
        );
    }

    #[cfg(unix)]
    #[test]
    fn symlink_cycle_terminates_and_counts_once() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("bad.py"), OS_SYSTEM).unwrap();
        std::os::unix::fs::symlink(tmp.path(), tmp.path().join("loop")).unwrap();
        let report = scan_directory(tmp.path()).unwrap();
        let hits = rules(&report)
            .iter()
            .filter(|r| r.contains("os.system"))
            .count();
        assert_eq!(hits, 1, "symlink followed: {:?}", report.violations);
    }

    #[cfg(unix)]
    #[test]
    fn symlink_escaping_root_is_not_followed_and_is_reported() {
        let outside = TempDir::new().unwrap();
        fs::write(outside.path().join("secret.py"), OS_SYSTEM).unwrap();
        let tmp = TempDir::new().unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.py"), tmp.path().join("link.py"))
            .unwrap();
        let report = scan_directory(tmp.path()).unwrap();
        let r = rules(&report);
        assert!(
            !r.iter().any(|x| x.contains("os.system")),
            "followed symlink outside root"
        );
        assert!(r.contains(&"symlink-escape".to_string()), "{r:?}");
    }

    #[cfg(unix)]
    #[test]
    fn unreadable_file_fails_closed() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new().unwrap();
        let f = tmp.path().join("hidden.py");
        fs::write(&f, OS_SYSTEM).unwrap();
        fs::set_permissions(&f, fs::Permissions::from_mode(0o000)).unwrap();
        // Sebagai root (mis. di container builder) file 000 tetap terbaca, premis test hilang.
        if fs::read(&f).is_ok() {
            return;
        }
        let report = scan_directory(tmp.path()).unwrap();
        fs::set_permissions(&f, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(
            rules(&report).contains(&"unreadable-file".to_string()),
            "{:?}",
            report.violations
        );
    }

    #[test]
    fn file_with_huge_number_of_matches_is_caught() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("app.py"), OS_SYSTEM.repeat(100_000)).unwrap();
        assert!(!scan_directory(tmp.path()).unwrap().is_clean());
    }

    #[test]
    fn local_mode_may_skip_build_dirs() {
        let tmp = TempDir::new().unwrap();
        fs::create_dir_all(tmp.path().join("target")).unwrap();
        fs::write(tmp.path().join("target/x.py"), OS_SYSTEM).unwrap();
        let opts = ScanOptions {
            skip_build_dirs: true,
        };
        assert!(scan_directory_with(tmp.path(), &opts).unwrap().is_clean());
    }

    #[test]
    fn skip_build_dirs_covers_next_and_worktrees() {
        let tmp = TempDir::new().unwrap();
        for dir in [".next/cache", ".next-e2e/cache", ".worktrees/app"] {
            fs::create_dir_all(tmp.path().join(dir)).unwrap();
            fs::write(tmp.path().join(dir).join("bundle.js"), OS_SYSTEM).unwrap();
        }
        let opts = ScanOptions {
            skip_build_dirs: true,
        };
        assert!(scan_directory_with(tmp.path(), &opts).unwrap().is_clean());
    }

    #[test]
    fn skip_build_dirs_covers_playwright_report() {
        let tmp = TempDir::new().unwrap();
        let report = tmp.path().join("playwright-report");
        fs::create_dir_all(&report).unwrap();
        let bundle = concat!("ex", "ec('id');\n");
        fs::write(report.join("index.html"), bundle).unwrap();

        assert!(!scan_directory(tmp.path()).unwrap().is_clean());
        let opts = ScanOptions {
            skip_build_dirs: true,
        };
        assert!(scan_directory_with(tmp.path(), &opts).unwrap().is_clean());
    }

    #[test]
    fn skip_build_dirs_covers_static_site_build() {
        let tmp = TempDir::new().unwrap();
        let build = tmp.path().join("docs/site/build");
        fs::create_dir_all(&build).unwrap();
        fs::write(build.join("bundle.js"), OS_SYSTEM).unwrap();
        fs::create_dir_all(tmp.path().join("build")).unwrap();
        fs::write(tmp.path().join("build/x.js"), OS_SYSTEM).unwrap();

        assert!(
            !scan_directory(tmp.path()).unwrap().is_clean(),
            "tanpa skip, artefak build tetap harus diperiksa"
        );
        let opts = ScanOptions {
            skip_build_dirs: true,
        };
        assert!(scan_directory_with(tmp.path(), &opts).unwrap().is_clean());
    }

    #[test]
    fn skip_build_dirs_covers_stale_next_dirs() {
        let tmp = TempDir::new().unwrap();
        for dir in [".next-lama", ".next-baru"] {
            fs::create_dir_all(tmp.path().join(dir)).unwrap();
            fs::write(tmp.path().join(dir).join("bundle.js"), OS_SYSTEM).unwrap();
        }
        let opts = ScanOptions {
            skip_build_dirs: true,
        };
        assert!(scan_directory_with(tmp.path(), &opts).unwrap().is_clean());
    }

    #[test]
    fn skip_build_dirs_keeps_similar_names() {
        let tmp = TempDir::new().unwrap();
        for dir in ["builder", "buildtools"] {
            fs::create_dir_all(tmp.path().join(dir)).unwrap();
            fs::write(tmp.path().join(dir).join("app.py"), OS_SYSTEM).unwrap();
        }
        let opts = ScanOptions {
            skip_build_dirs: true,
        };
        assert!(
            !scan_directory_with(tmp.path(), &opts).unwrap().is_clean(),
            "hanya nama persis 'build' yang dilewati"
        );
    }

    #[test]
    fn gate_reason_file_does_not_poison_later_scans() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join(".security-gate-reason"), OS_SYSTEM).unwrap();
        assert!(scan_directory(tmp.path()).unwrap().is_clean());
    }

    // ---- H-3 regressions --------------------------------------------------

    #[test]
    fn dockerfile_user_root_or_zero_variants_are_caught() {
        for bad_user in [
            "root:root",
            "root:1000",
            "ROOT:app",
            "0:0",
            "0:1000",
            "00",
            "000:1000",
            "$APP_USER",
            "${APP_USER}",
        ] {
            let tmp = TempDir::new().unwrap();
            fs::write(
                tmp.path().join("Dockerfile"),
                format!("FROM python:3.12-slim\nUSER {bad_user}\nCMD [\"python\", \"app.py\"]\n"),
            )
            .unwrap();
            let report = scan_directory(tmp.path()).unwrap();
            assert!(
                rules(&report).contains(&"dockerfile-non-root-user".to_string()),
                "USER {bad_user} bypassed non-root check"
            );
        }
    }

    #[test]
    fn dockerfile_non_root_user_with_group_passes() {
        for good_user in ["appuser:appgroup", "1000:1000", "65532"] {
            let tmp = TempDir::new().unwrap();
            fs::write(
                tmp.path().join("Dockerfile"),
                format!("FROM python:3.12-slim\nUSER {good_user}\nCMD [\"python\", \"app.py\"]\n"),
            )
            .unwrap();
            let report = scan_directory(tmp.path()).unwrap();
            assert!(
                report.is_clean(),
                "USER {good_user} falsely rejected: {:?}",
                report.violations
            );
        }
    }
}

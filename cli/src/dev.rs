//! `autore dev` — jalankan project di laptop tanpa ribet: Dockerfile dibuat kalau
//! belum ada, image dibangun, container jalan di foreground. Repo GitHub, Jenkins,
//! dan deploy VPS tetap di luar cakupan perintah ini.

use crate::connect::{deteksi_port_aplikasi, deteksi_stack};
use crate::templates::{
    render_dockerfile_untuk, render_dockerignore, validate_app_name, InitConfig, TechStack,
};
use crate::workspace;
use colored::Colorize;
use std::ffi::{OsStr, OsString};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

/// Rentang port host untuk `dev`, dijauhkan dari ledger deploy (8300-8399)
/// supaya tidak bertabrakan dengan container staging/production di mesin yang sama.
pub(crate) const PORT_AWAL: u16 = 8400;
pub(crate) const PORT_AKHIR: u16 = 8499;

pub(crate) struct DevArgs {
    pub(crate) app_name: Option<String>,
    pub(crate) stack: Option<String>,
    pub(crate) app_port: Option<u16>,
    pub(crate) port: Option<u16>,
    pub(crate) project_name: Option<String>,
    pub(crate) no_watch: bool,
    pub(crate) health_path: Option<String>,
}

pub(crate) fn jalankan(args: DevArgs) -> i32 {
    let dir = match std::env::current_dir() {
        Ok(dir) => dir,
        Err(error) => {
            eprintln!(
                "{} tidak bisa membaca folder ini: {error}",
                "ERROR:".red().bold()
            );
            return 1;
        }
    };
    let nama = match nama_app(&dir, args.app_name.as_deref()) {
        Ok(nama) => nama,
        Err(error) => {
            eprintln!("{} {error}", "ERROR:".red().bold());
            return 1;
        }
    };
    let stack = match stack_pilihan(&dir, args.stack.as_deref()) {
        Ok(stack) => stack,
        Err(error) => {
            eprintln!("{} {error}", "ERROR:".red().bold());
            return 1;
        }
    };
    let app_port = args
        .app_port
        .unwrap_or_else(|| deteksi_port_aplikasi(&dir).unwrap_or_else(|| stack.default_port()));
    if app_port == 0 {
        eprintln!("{} --app-port harus antara 1-65535", "ERROR:".red().bold());
        return 1;
    }

    let path_health = match args.health_path.as_deref() {
        Some(path) => match crate::validasi_path_health(path) {
            Ok(path) => path,
            Err(error) => {
                eprintln!("{} {error}", "ERROR:".red().bold());
                return 1;
            }
        },
        None => path_health_repo(&dir),
    };

    let interrupted = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    // SigId WAJIB disimpan sampai program selesai: signal-hook mencabut handler
    // begitu SigId dibuang. Kalau dicabut, SIGINT tetap "tertangkap" (proses
    // tidak mati) tetapi flag tidak pernah terisi — akibatnya Compose berhenti
    // dengan kode 0 dan `autore dev` mengira pemantau mati sendiri, lalu
    // menyalakan ulang aplikasi padahal pengguna baru menekan Ctrl+C.
    let _penjaga_sigint = match pasang_penjaga_sigint(interrupted.clone()) {
        Ok(penjaga) => penjaga,
        Err(error) => {
            eprintln!("{} {error}", "ERROR:".red().bold());
            return 1;
        }
    };
    match run_compose_watch_with(
        &dir,
        ComposeWatchOptions {
            stack,
            app_port,
            requested_port: args.port,
            app_name: nama.clone(),
            project_name: args.project_name,
            no_watch: args.no_watch,
            health_path: Some(path_health),
        },
        || compose_watch_version().map(|_| ()),
        || {
            let _ = sapu_project_mati(&dir, daftar_project_compose, pid_hidup, |id| {
                turunkan_project(&dir, id)
            });
        },
        || {
            let cfg = InitConfig {
                app_name: nama.clone(),
                stack,
                app_port,
                deploy_port: args.port.unwrap_or(PORT_AWAL),
            };
            let dibuat = tulis_pipeline_kurang(&dir, &cfg)?;
            if dibuat.is_empty() {
                println!("{} pakai Dockerfile & .dockerignore yang ada", "i".dimmed());
            } else {
                for file in &dibuat {
                    println!("  • dibuat: {}", file.display());
                }
            }
            Ok(dibuat)
        },
        workspace::port_bebas,
        |command_args, project_dir, _| {
            run_compose_watch_child(command_args, project_dir, &interrupted)
        },
    ) {
        Ok(code) => code,
        Err(error) => {
            eprintln!("{} {error}", "ERROR:".red().bold());
            1
        }
    }
}

/// Nama aplikasi: `--app-name` bila diisi, kalau tidak nama folder (huruf kecil).
/// Ditolak sebelum docker disentuh, dengan saran flag-nya.
fn nama_app(dir: &Path, pilihan: Option<&str>) -> Result<String, String> {
    let nama = match pilihan {
        Some(n) => n.trim().to_string(),
        None => dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_lowercase(),
    };
    validate_app_name(&nama).map_err(|e| format!("{e}; sebut namanya: --app-name <nama>"))?;
    Ok(nama)
}

fn stack_pilihan(dir: &Path, pilihan: Option<&str>) -> Result<TechStack, String> {
    if let Some(s) = pilihan {
        return TechStack::from_str_loose(s).ok_or_else(|| {
            format!("Stack '{s}' tidak dikenali. Pilih: python, nodejs, java, go, dotnet, php")
        });
    }
    deteksi_stack(dir).ok_or_else(|| {
        "tidak menemukan kode aplikasi di folder ini; sebut stack-nya: --stack python|nodejs|java|go|dotnet|php"
            .to_string()
    })
}

static TEMP_COMPOSE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

fn parse_compose_version(output: &str) -> Result<(u64, u64, u64), String> {
    for token in output.split_whitespace() {
        let token = token.strip_prefix('v').unwrap_or(token);
        if let Some(version) = parse_version_token(token) {
            return Ok(version);
        }
    }
    Err(format!(
        "Docker Compose returned malformed version output: {output:?}"
    ))
}

fn parse_version_token(token: &str) -> Option<(u64, u64, u64)> {
    let bytes = token.as_bytes();
    let mut index = 0;
    let major = parse_version_component(bytes, &mut index)?;
    if bytes.get(index) != Some(&b'.') {
        return None;
    }
    index += 1;
    let minor = parse_version_component(bytes, &mut index)?;
    if bytes.get(index) != Some(&b'.') {
        return None;
    }
    index += 1;
    let patch = parse_version_component(bytes, &mut index)?;
    let suffix = &token[index..];
    if !suffix.is_empty()
        && (!matches!(suffix.as_bytes()[0], b'-' | b'+' | b'~')
            || suffix.len() == 1
            || !suffix
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b".+-~_".contains(&byte)))
    {
        return None;
    }
    Some((major, minor, patch))
}

fn parse_version_component(bytes: &[u8], index: &mut usize) -> Option<u64> {
    let start = *index;
    while bytes.get(*index).is_some_and(u8::is_ascii_digit) {
        *index += 1;
    }
    if start == *index {
        return None;
    }
    std::str::from_utf8(&bytes[start..*index])
        .ok()?
        .parse()
        .ok()
}

fn compose_watch_supported(version: (u64, u64, u64)) -> bool {
    version >= (2, 23, 0)
}

fn compose_command(program: &OsStr, args: &[OsString], project_dir: Option<&Path>) -> Command {
    let mut command = Command::new(program);
    command.args(args);
    if let Some(dir) = project_dir {
        command.current_dir(dir);
    }
    command
}

fn compose_watch_version_with(
    program: &OsStr,
    run: impl FnOnce(&mut Command) -> Result<String, String>,
) -> Result<(u64, u64, u64), String> {
    let args = ["compose", "version", "--short"].map(OsString::from);
    let mut command = compose_command(program, &args, None);
    let output = run(&mut command).map_err(|error| {
        format!(
            "could not run `docker compose version --short`: {error}. Install Docker Compose 2.23.0 or newer."
        )
    })?;
    let version = parse_compose_version(&output).map_err(|_| {
        "could not read Docker Compose version; run `docker compose version --short` and install Docker Compose 2.23.0 or newer".to_string()
    })?;
    if !compose_watch_supported(version) {
        return Err(format!(
            "Docker Compose {}.{}.{} is too old; `autore dev` watch requires Docker Compose 2.23.0 or newer. Upgrade Docker Compose and retry.",
            version.0, version.1, version.2
        ));
    }
    Ok(version)
}

fn compose_watch_version() -> Result<(u64, u64, u64), String> {
    compose_watch_version_with(OsStr::new("docker"), |command| {
        let output = command.output().map_err(|error| error.to_string())?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
    })
}

struct TempComposeFile {
    path: PathBuf,
    removed: bool,
}

impl TempComposeFile {
    fn create(project_dir: &Path, contents: &str) -> Result<Self, String> {
        let project_dir = project_dir
            .canonicalize()
            .map_err(|error| format!("could not resolve project directory: {error}"))?;
        let temp_dir = std::env::temp_dir()
            .canonicalize()
            .map_err(|error| format!("could not resolve temporary directory: {error}"))?;
        if temp_dir.starts_with(&project_dir) {
            return Err(format!(
                "temporary directory {} is inside project {}; cannot safely create temporary Compose file",
                temp_dir.display(),
                project_dir.display()
            ));
        }

        for _ in 0..100 {
            let sequence = TEMP_COMPOSE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
            let path = temp_dir.join(format!("autore-dev-{}-{sequence}.yaml", std::process::id()));
            let mut file = match std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
            {
                Ok(file) => file,
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => {
                    return Err(format!(
                        "could not create temporary Compose file {}: {error}",
                        path.display()
                    ));
                }
            };
            if let Err(error) = file.write_all(contents.as_bytes()) {
                drop(file);
                let _ = std::fs::remove_file(&path);
                return Err(format!(
                    "could not write temporary Compose file {}: {error}",
                    path.display()
                ));
            }
            return Ok(Self {
                path,
                removed: false,
            });
        }
        Err("could not reserve a unique temporary Compose file name".to_string())
    }

    fn path(&self) -> &Path {
        &self.path
    }

    fn cleanup(&mut self) -> Result<(), String> {
        if self.removed {
            return Ok(());
        }
        match std::fs::remove_file(&self.path) {
            Ok(()) => self.removed = true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => self.removed = true,
            Err(error) => {
                return Err(format!(
                    "could not remove temporary Compose file {}: {error}",
                    self.path.display()
                ));
            }
        }
        Ok(())
    }
}

impl Drop for TempComposeFile {
    fn drop(&mut self) {
        let _ = self.cleanup();
    }
}

fn compose_watch_yaml(
    dir: &Path,
    stack: TechStack,
    watch: bool,
    sync_enabled: bool,
    host_port: u16,
    app_port: u16,
) -> Result<String, String> {
    let root = dir
        .canonicalize()
        .map_err(|e| format!("gagal menentukan folder project: {e}"))?;
    let root = tanpa_prefix_verbatim(&root);
    let context = yaml_scalar(&root.to_string_lossy().replace('\\', "/"));
    let mut yaml = format!(
        r#"services:
  app:
    build:
      context: {context}
    ports:
      - "{host_port}:{app_port}"
"#
    );
    if !watch {
        return Ok(yaml);
    }
    yaml.push_str("    develop:\n      watch:\n");
    let base_ignores = [
        ".git/",
        ".env",
        ".env.*",
        "*.secret",
        "*.pem",
        "*.key",
        "*.p12",
        "__pycache__/",
        "*.py[cod]",
        ".venv/",
        "venv/",
        "node_modules/",
        "target/",
        "build/",
        "dist/",
        ".next/",
        ".nuxt/",
    ];
    // Artefak build di host tidak boleh memicu rebuild: `dotnet build`/`dotnet test`
    // menulis `bin/` & `obj/`, `composer install` menulis `vendor/`. Tanpa abaikan
    // ini watch berputar rebuild sendiri. Tidak ditaruh di `base_ignores` karena
    // repo Node/Python boleh punya `bin/` berisi sumber — mengabaikannya di sana
    // mematikan watch-nya. Hanya stack yang artefaknya ditulis ke dalam repo yang
    // diperluas, dan daftar ini satu-satunya pemakainya.
    let artefak: &[&str] = match stack {
        TechStack::Java | TechStack::Go | TechStack::DotNet => &["bin/", "obj/"],
        TechStack::Php => &["vendor/"],
        TechStack::Python | TechStack::NodeJs => &[],
    };
    let rebuild = |path: &str, yaml: &mut String| {
        yaml.push_str(&format!(
            "        - action: rebuild\n          path: {}\n",
            yaml_scalar(path)
        ));
    };
    let rebuild_all = |yaml: &mut String| {
        yaml.push_str("        - action: rebuild\n          path: '.'\n          ignore:\n");
        for pattern in base_ignores.iter().chain(artefak.iter()) {
            yaml.push_str(&format!("            - {}\n", yaml_scalar(pattern)));
        }
    };
    let sync = |ignores: &[&str], yaml: &mut String| {
        yaml.push_str("        - action: sync+restart\n          path: '.'\n          target: /app\n          ignore:\n");
        let mut seen = std::collections::BTreeSet::new();
        for pattern in base_ignores.iter().chain(ignores) {
            if seen.insert(*pattern) {
                yaml.push_str(&format!("            - {}\n", yaml_scalar(pattern)));
            }
        }
    };
    // Stack terkompilasi (Java/Go/.NET) tidak disinkronkan: yang jalan di container
    // adalah artefak hasil kompilasi, jadi menyalin berkas sumber ke /app tidak
    // mengubah apa pun. PHP ikut di sini bukan karena dikompilasi, tapi karena
    // document root image-nya /var/www/html — `sync+restart` di bawah selalu
    // menyalin ke /app, folder yang tidak dilayani Apache.
    if !sync_enabled
        || matches!(
            stack,
            TechStack::Java | TechStack::Go | TechStack::DotNet | TechStack::Php
        )
    {
        rebuild_all(&mut yaml);
        return Ok(yaml);
    }
    match stack {
        TechStack::Python => {
            for path in [
                "requirements.txt",
                "requirements-dev.txt",
                "requirements-test.txt",
                "requirements-prod.txt",
                "requirements-local.txt",
                "requirements-ci.txt",
                "requirements-dev-requirements.txt",
                "requirements-prod-requirements.txt",
                "pyproject.toml",
                "setup.py",
                "setup.cfg",
                "Pipfile",
                "Pipfile.lock",
                "poetry.lock",
                "uv.lock",
                "Dockerfile",
                ".dockerignore",
            ] {
                rebuild(path, &mut yaml);
            }
            sync(
                &[
                    "requirements.txt",
                    "requirements-dev.txt",
                    "requirements-test.txt",
                    "requirements-prod.txt",
                    "requirements-local.txt",
                    "requirements-ci.txt",
                    "requirements-dev-requirements.txt",
                    "requirements-prod-requirements.txt",
                    "pyproject.toml",
                    "setup.py",
                    "setup.cfg",
                    "Pipfile",
                    "Pipfile.lock",
                    "poetry.lock",
                    "uv.lock",
                    "Dockerfile",
                    ".dockerignore",
                    "__pycache__/",
                    "*.py[cod]",
                    ".venv/",
                    "venv/",
                    "target/",
                    "build/",
                    "dist/",
                ],
                &mut yaml,
            );
        }
        TechStack::NodeJs => {
            for path in [
                "package.json",
                "package-lock.json",
                "npm-shrinkwrap.json",
                "yarn.lock",
                "pnpm-lock.yaml",
                "bun.lock",
                "bun.lockb",
                ".npmrc",
                "Dockerfile",
                ".dockerignore",
            ] {
                rebuild(path, &mut yaml);
            }
            sync(
                &[
                    "package.json",
                    "package-lock.json",
                    "npm-shrinkwrap.json",
                    "yarn.lock",
                    "pnpm-lock.yaml",
                    "bun.lock",
                    "bun.lockb",
                    ".npmrc",
                    "Dockerfile",
                    ".dockerignore",
                    "node_modules/",
                    "target/",
                    "build/",
                    "dist/",
                    ".next/",
                    ".nuxt/",
                ],
                &mut yaml,
            );
        }
        TechStack::Java | TechStack::Go | TechStack::DotNet | TechStack::Php => unreachable!(),
    }
    Ok(yaml)
}

fn yaml_scalar(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn generated_watch_enabled(dir: &Path) -> bool {
    std::fs::read_to_string(dir.join("Dockerfile")).is_ok_and(|dockerfile| {
        dockerfile
            .lines()
            .any(|line| line.trim() == "# AUTORE_WATCH_SYNC_APP_V1")
    })
}

fn validate_project_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 63
        || !name.as_bytes()[0].is_ascii_lowercase() && !name.as_bytes()[0].is_ascii_digit()
        || !name.bytes().all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_' || byte == b'-'
        })
    {
        return Err(format!("nama project Compose tidak valid: {name}"));
    }
    Ok(())
}

fn cari_port_host(bebas: impl Fn(u16) -> bool) -> Option<u16> {
    (PORT_AWAL..=PORT_AKHIR).find(|p| bebas(*p))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ComposeRunResult {
    Exited(i32),
    Interrupted,
}

/// Windows `canonicalize` memberi bentuk verbatim `\\?\C:\...`; Docker Compose
/// gagal mengevaluasinya (`failed to evaluate path "/?/C:/..."`), jadi prefix
/// dibuang sebelum path dikirim ke Compose. `Path::strip_prefix(r"\\?\")` tidak
/// bisa dipakai: prefix Windows adalah satu komponen utuh (`VerbatimDisk('C')`),
/// bukan potongan teks yang bisa dicocokkan sebagian — jadi buang sebagai teks.
fn tanpa_prefix_verbatim(path: &Path) -> PathBuf {
    let teks = path.to_string_lossy();
    if let Some(sisa) = teks.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{sisa}"));
    }
    match teks.strip_prefix(r"\\?\") {
        Some(sisa) => PathBuf::from(sisa),
        None => path.to_path_buf(),
    }
}

/// Path yang dikirim ke Docker Compose: kanonik dan tanpa prefix verbatim. Di Windows
/// `%TEMP%` memberi nama 8.3 (`RUNNER~1`), sementara label `working_dir` Compose dan
/// `path_kunci` memakai bentuk panjang — bedanya membuat pembersihan sesi lama meleset.
fn path_compose(path: &Path) -> OsString {
    let kanonik = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    tanpa_prefix_verbatim(&kanonik).into_os_string()
}

fn compose_watch_args(
    project_id: &str,
    project_dir: &Path,
    compose_file: &Path,
    command: &[&str],
) -> Vec<OsString> {
    [
        OsString::from("compose"),
        OsString::from("-p"),
        OsString::from(project_id),
        OsString::from("-f"),
        path_compose(compose_file),
        OsString::from("--project-directory"),
        path_compose(project_dir),
    ]
    .into_iter()
    .chain(command.iter().map(OsString::from))
    .collect()
}

struct ComposeWatchOptions {
    stack: TechStack,
    app_port: u16,
    requested_port: Option<u16>,
    app_name: String,
    project_name: Option<String>,
    no_watch: bool,
    /// `Some(path)` = periksa pintu kesehatan setelah container naik.
    /// `None` dipakai tes supaya tidak ada thread yang menembak jaringan.
    health_path: Option<String>,
}

const PROJECT_PREFIX: &str = "autore-dev-";

/// Batas tunggu pemeriksaan pintu kesehatan di `autore dev`. Container butuh
/// waktu boot (Java paling lama), tapi developer tidak boleh menunggu lama.
pub(crate) const BATAS_HEALTH_DEV: Duration = Duration::from_secs(30);
/// Batas tunggu Compose berhenti sendiri setelah Ctrl+C sebelum dimatikan paksa.
const BATAS_HENTI_SIGINT: Duration = Duration::from_secs(15);
pub(crate) const JEDA_HEALTH_DEV: Duration = Duration::from_secs(1);

/// Hasil pemeriksaan pintu kesehatan.
///
/// `BodyTidakSah` sengaja dipisah dari `TidakMenjawab`: gate deploy menolak
/// `200` yang body-nya bukan JSON `status: ok`/`UP`, jadi melaporkannya sebagai
/// sehat akan membuat developer kaget di Jenkins. Pesan `dev` harus memakai
/// aturan yang sama dengan gate, bukan aturan yang lebih longgar.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum HasilHealth {
    Sehat {
        path: String,
        body: String,
    },
    BodyTidakSah {
        path: String,
        status: u16,
        body: String,
    },
    TidakMenjawab {
        path: String,
        alasan: String,
    },
}

/// Path health yang dipakai gate: `healthPath` di `Jenkinsfile` repo ini, lalu
/// deteksi dari kode, lalu `/health`.
///
/// `Jenkinsfile` didahulukan supaya `autore dev` memeriksa path yang **sama**
/// dengan yang dipakai Jenkins. Kalau `dev` mendeteksi ulang, app yang benar
/// bisa dilaporkan gagal hanya karena dua tempat menebak berbeda.
pub(crate) fn path_health_repo(dir: &Path) -> String {
    if let Some(path) = path_health_dari_jenkinsfile(dir) {
        return path;
    }
    crate::path_health(dir)
        .unwrap_or(crate::templates::PATH_HEALTH_BAWAAN)
        .to_string()
}

fn path_health_dari_jenkinsfile(dir: &Path) -> Option<String> {
    let teks = std::fs::read_to_string(dir.join("Jenkinsfile")).ok()?;
    let pola = regex::Regex::new(r"healthPath:\s*'([^']+)'").ok()?;
    let path = pola.captures(&teks)?.get(1)?.as_str().trim().to_string();
    crate::validasi_path_health(&path).ok()
}

/// GET minimal lewat `std::net` — CLI sengaja tanpa crate HTTP. Body dibaca
/// maksimal 8 KiB, cukup untuk JSON status.
fn get_http(port: u16, path: &str, batas: Duration) -> Result<(u16, String), String> {
    use std::io::{Read, Write};

    let alamat = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let batas_konek = batas.min(Duration::from_secs(2));
    let mut stream = std::net::TcpStream::connect_timeout(&alamat, batas_konek)
        .map_err(|error| format!("tidak bisa terhubung: {error}"))?;
    let batas_io = batas.max(Duration::from_millis(500));
    let _ = stream.set_read_timeout(Some(batas_io));
    let _ = stream.set_write_timeout(Some(batas_io));
    let permintaan = format!(
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(permintaan.as_bytes())
        .map_err(|error| format!("gagal mengirim permintaan: {error}"))?;

    let mut mentah = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        match stream.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                mentah.extend_from_slice(&buf[..n]);
                if mentah.len() >= 8192 {
                    break;
                }
            }
            Err(error)
                if error.kind() == std::io::ErrorKind::WouldBlock
                    || error.kind() == std::io::ErrorKind::TimedOut =>
            {
                break
            }
            Err(error) => return Err(format!("gagal membaca jawaban: {error}")),
        }
    }
    if mentah.is_empty() {
        return Err("tidak ada jawaban".to_string());
    }
    let teks = String::from_utf8_lossy(&mentah).to_string();
    let Some((kepala, badan)) = teks.split_once("\r\n\r\n") else {
        return Err("jawaban bukan HTTP".to_string());
    };
    let status = kepala
        .lines()
        .next()
        .and_then(|baris| baris.split_whitespace().nth(1))
        .and_then(|kode| kode.parse::<u16>().ok())
        .ok_or_else(|| "status HTTP tidak terbaca".to_string())?;
    let badan = if kepala
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked")
    {
        lepas_chunk(badan)
    } else {
        badan.to_string()
    };
    Ok((status, badan))
}

/// Jawaban `Transfer-Encoding: chunked` dibongkar seadanya; Spring Actuator
/// kadang memakainya untuk body pendek.
fn lepas_chunk(badan: &str) -> String {
    let mut hasil = String::new();
    let mut sisa = badan;
    while let Some((ukuran, ekor)) = sisa.split_once("\r\n") {
        let Ok(panjang) = usize::from_str_radix(ukuran.trim(), 16) else {
            break;
        };
        if panjang == 0 || ekor.len() < panjang {
            break;
        }
        hasil.push_str(&ekor[..panjang]);
        sisa = ekor[panjang..]
            .strip_prefix("\r\n")
            .unwrap_or(&ekor[panjang..]);
    }
    hasil
}

/// Aturan sehat sama dengan gate: 2xx **dan** JSON dengan `status` `ok`/`UP`
/// (tanpa beda huruf besar/kecil).
fn body_sehat(body: &str) -> bool {
    let Ok(nilai) = serde_json::from_str::<serde_json::Value>(body.trim()) else {
        return false;
    };
    match nilai.get("status").and_then(|status| status.as_str()) {
        Some(status) => matches!(status.to_ascii_lowercase().as_str(), "ok" | "up"),
        None => false,
    }
}

pub(crate) fn cek_health_sekali(port: u16, path: &str, batas: Duration) -> HasilHealth {
    match get_http(port, path, batas) {
        Ok((status, body)) if (200..300).contains(&status) => {
            if body_sehat(&body) {
                HasilHealth::Sehat {
                    path: path.to_string(),
                    body: potong(&body),
                }
            } else {
                HasilHealth::BodyTidakSah {
                    path: path.to_string(),
                    status,
                    body: potong(&body),
                }
            }
        }
        Ok((status, _)) => HasilHealth::TidakMenjawab {
            path: path.to_string(),
            alasan: format!("HTTP {status}"),
        },
        Err(alasan) => HasilHealth::TidakMenjawab {
            path: path.to_string(),
            alasan,
        },
    }
}

/// Ulangi sampai sehat atau batas habis, seperti gate yang mencoba 10 kali.
/// Jawaban yang salah body tetap diulang: saat boot, app bisa sempat menjawab
/// halaman sementara sebelum route health siap.
pub(crate) fn tunggu_health(port: u16, path: &str, batas: Duration, jeda: Duration) -> HasilHealth {
    let mulai = std::time::Instant::now();
    loop {
        let hasil = cek_health_sekali(port, path, Duration::from_secs(2).min(batas));
        if matches!(hasil, HasilHealth::Sehat { .. }) {
            return hasil;
        }
        let lewat = mulai.elapsed();
        if lewat >= batas {
            return hasil;
        }
        std::thread::sleep(jeda.min(batas.saturating_sub(lewat)));
    }
}

/// Pemeriksa berjalan di thread sendiri: `compose up --watch` memblokir, jadi
/// hasil tidak boleh ditunggu di jalur utama.
/// Batas menunggu port host mulai dilayani container. Build pertama
/// (`compose up --build` mengunduh base image lalu kompilasi) bisa bermenit-
/// menit; jendela health baru boleh berputar setelah ada yang mendengarkan.
pub(crate) const BATAS_KONEK_DEV: Duration = Duration::from_secs(600);

fn port_terbuka(port: u16) -> bool {
    let alamat = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    std::net::TcpStream::connect_timeout(&alamat, Duration::from_millis(500)).is_ok()
}

/// Tunggu sampai port host dilayani container; `false` kalau batas habis.
fn tunggu_port_terbuka(port: u16, batas: Duration, jeda: Duration) -> bool {
    let mulai = std::time::Instant::now();
    loop {
        if port_terbuka(port) {
            return true;
        }
        let lewat = mulai.elapsed();
        if lewat >= batas {
            return false;
        }
        std::thread::sleep(jeda.min(batas.saturating_sub(lewat)));
    }
}

pub(crate) fn mulai_pemeriksa_health<F>(
    port: u16,
    path: String,
    batas: Duration,
    jeda: Duration,
    lapor: F,
) where
    F: FnOnce(HasilHealth) + Send + 'static,
{
    std::thread::spawn(move || {
        // Tunggu container benar-benar melayani port dulu. Kalau `batas` dihitung
        // sejak sekarang (sebelum build), build pertama yang lebih lama dari 30
        // detik memunculkan peringatan palsu "Pintu kesehatan belum menjawab".
        tunggu_port_terbuka(port, BATAS_KONEK_DEV, jeda);
        let hasil = tunggu_health(port, &path, batas, jeda);
        lapor(hasil);
    });
}

fn potong(body: &str) -> String {
    let bersih = body.trim().replace(['\n', '\r'], " ");
    let bersih = bersih.split_whitespace().collect::<Vec<_>>().join(" ");
    if bersih.chars().count() > 120 {
        format!("{}…", bersih.chars().take(120).collect::<String>())
    } else {
        bersih
    }
}

/// Peringatan, bukan error: `autore dev` tidak pernah gagal karena health.
fn laporkan_health(hasil: &HasilHealth, port: u16) {
    match hasil {
        HasilHealth::Sehat { path, body } => {
            println!(
                "\n{} Pintu kesehatan menjawab: {path} → {body}",
                "✔".green().bold()
            );
        }
        HasilHealth::BodyTidakSah { path, status, body } => {
            eprintln!(
                "\n{} Pintu kesehatan menjawab HTTP {status} tapi body tidak sah: {path}",
                "✘".red().bold()
            );
            eprintln!("  body: {body}");
            eprintln!(
                "  Body wajib JSON {{\"status\":\"ok\"}} atau {{\"status\":\"UP\"}} — Jenkins akan menolak deploy ini."
            );
            eprintln!(
                "  Ini peringatan, bukan error: aplikasi tetap jalan di http://localhost:{port}."
            );
        }
        HasilHealth::TidakMenjawab { path, alasan } => {
            eprintln!(
                "\n{} Pintu kesehatan belum menjawab: {path} ({alasan})",
                "✘".red().bold()
            );
            eprintln!(
                "  Ini peringatan, bukan error: aplikasi tetap jalan di http://localhost:{port}."
            );
            eprintln!("  Perbaiki salah satu:");
            eprintln!("    • tambahkan route health (contoh per stack: docs → Health check)");
            eprintln!("    • kalau path-mu lain: autore dev --health-path /status/live");
            eprintln!("  Uji manual: curl -i http://127.0.0.1:{port}{path}");
            eprintln!(
                "  Hasil ini dari pemeriksaan saat dev dinyalakan; setelah kode diubah, jalankan ulang autore dev."
            );
        }
    }
}

/// Nama project Compose: `--project-name` apa adanya; kalau kosong
/// `autore-dev-<nama-app>-<pid>`, dipotong agar tetap ≤63 karakter. PID
/// membuat dua sesi di folder yang sama tidak saling recreate container.
fn nama_project(app_name: &str, pilihan: Option<&str>) -> Result<String, String> {
    if let Some(nama) = pilihan {
        let nama = nama.trim();
        validate_project_name(nama).map_err(|e| {
            format!("{e}; sebut nama lain: --project-name <huruf-kecil-angka-dash>")
        })?;
        return Ok(nama.to_string());
    }
    let akhiran = format!("-{}", std::process::id());
    let batas = 63 - PROJECT_PREFIX.len() - akhiran.len();
    let isi: String = app_name.chars().take(batas).collect();
    let id = format!(
        "{PROJECT_PREFIX}{}{akhiran}",
        isi.trim_end_matches(['-', '_'])
    );
    validate_project_name(&id)?;
    Ok(id)
}

/// Project Compose `autore-dev-<app>-<pid>` yang PID-nya sudah mati ditinggal
/// container-nya saat terminal ditutup paksa (tidak ada Ctrl+C → tanpa `down`).
/// Hanya project di folder ini yang disentuh, dan hanya kalau PID-nya benar-benar
/// mati, supaya sesi hidup di terminal lain tidak ikut turun.
/// ponytail: PID bisa dipakai ulang proses lain → project dianggap hidup dan
/// dibiarkan; arah aman (tidak pernah menghapus yang salah).
fn sapu_project_mati(
    project_dir: &Path,
    daftar: impl FnOnce() -> Result<Vec<(String, String)>, String>,
    pid_hidup: impl Fn(u32) -> bool,
    mut down: impl FnMut(&str) -> Result<(), String>,
) -> Vec<String> {
    let Ok(daftar) = daftar() else {
        return Vec::new();
    };
    let dir = path_kunci(project_dir);
    let mut dibuang = Vec::new();
    for (id, workdir) in daftar {
        if path_kunci(Path::new(&workdir)) != dir || !id.starts_with(PROJECT_PREFIX) {
            continue;
        }
        let Some(pid) = id.rsplit('-').next().and_then(|s| s.parse::<u32>().ok()) else {
            continue;
        };
        if pid_hidup(pid) {
            continue;
        }
        match down(&id) {
            Ok(()) => {
                println!("  • dibersihkan: {id} (sisa sesi lama)");
                dibuang.push(id);
            }
            Err(error) => eprintln!("{} gagal membersihkan {id}: {error}", "!".yellow()),
        }
    }
    dibuang
}

fn path_kunci(path: &Path) -> String {
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    tanpa_prefix_verbatim(&path)
        .to_string_lossy()
        .to_lowercase()
}

fn daftar_project_compose() -> Result<Vec<(String, String)>, String> {
    let format = "{{.Label \"com.docker.compose.project\"}}\t{{.Label \"com.docker.compose.project.working_dir\"}}";
    let args = ["ps", "-a", "--format", format].map(OsString::from);
    let mut command = compose_command(OsStr::new("docker"), &args, None);
    let output = command
        .output()
        .map_err(|error| format!("docker ps gagal: {error}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .filter(|(id, dir)| !id.is_empty() && !dir.is_empty())
        .map(|(id, dir)| (id.to_string(), dir.to_string()))
        .collect())
}

fn turunkan_project(project_dir: &Path, id: &str) -> Result<(), String> {
    let args: Vec<OsString> = vec![
        OsString::from("compose"),
        OsString::from("-p"),
        OsString::from(id),
        OsString::from("--project-directory"),
        tanpa_prefix_verbatim(project_dir).into_os_string(),
        OsString::from("down"),
        OsString::from("--remove-orphans"),
    ];
    let mut command = compose_command(OsStr::new("docker"), &args, Some(project_dir));
    let output = command
        .output()
        .map_err(|error| format!("docker compose down gagal: {error}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(())
}

#[cfg(unix)]
fn pid_hidup(pid: u32) -> bool {
    Command::new("kill")
        .args(["-0", &pid.to_string()])
        .status()
        .map(|status| status.success())
        .unwrap_or(true)
}

#[cfg(windows)]
fn pid_hidup(pid: u32) -> bool {
    let filter = format!("PID eq {pid}");
    Command::new("tasklist")
        .args(["/FI", &filter, "/NH"])
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).contains(&pid.to_string()))
        .unwrap_or(true)
}

#[cfg(not(any(unix, windows)))]
fn pid_hidup(_pid: u32) -> bool {
    true
}

fn run_compose_watch_with(
    project_dir: &Path,
    options: ComposeWatchOptions,
    check_version: impl FnOnce() -> Result<(), String>,
    sapu_sisa: impl FnOnce(),
    ensure_files: impl FnOnce() -> Result<Vec<PathBuf>, String>,
    port_is_free: impl Fn(u16) -> bool,
    mut run: impl FnMut(&[OsString], &Path, &Path) -> Result<ComposeRunResult, String>,
) -> Result<i32, String> {
    let ComposeWatchOptions {
        stack,
        app_port,
        requested_port,
        app_name,
        project_name,
        no_watch,
        health_path,
    } = options;
    if !no_watch {
        check_version()?;
    }
    sapu_sisa();
    let generated_files = ensure_files()?;
    let host_port = match requested_port {
        Some(port) if port > 0 && port_is_free(port) => port,
        Some(port) => {
            return Err(format!(
                "port {port} tidak valid atau sedang dipakai; pilih port bebas"
            ))
        }
        None => cari_port_host(port_is_free)
            .ok_or_else(|| format!("tidak ada port bebas di {PORT_AWAL}-{PORT_AKHIR}"))?,
    };
    let sync_enabled = generated_watch_enabled(project_dir);
    let project_id = nama_project(&app_name, project_name.as_deref())?;
    let yaml = compose_watch_yaml(
        project_dir,
        stack,
        !no_watch,
        sync_enabled,
        host_port,
        app_port,
    )?;
    let mut compose_file = TempComposeFile::create(project_dir, &yaml)?;
    println!("{} http://localhost:{host_port}", "➜".green().bold());
    println!("  Ctrl+C untuk berhenti");
    println!("  • project : {project_id}\n");
    for file in generated_files {
        println!("  • dibuat: {}", file.display());
    }

    if let Some(path) = health_path {
        mulai_pemeriksa_health(
            host_port,
            path,
            BATAS_HEALTH_DEV,
            JEDA_HEALTH_DEV,
            move |hasil| laporkan_health(&hasil, host_port),
        );
    }

    let up: &[&str] = if no_watch {
        &["up", "--build", "--remove-orphans"]
    } else {
        &["up", "--build", "--watch", "--remove-orphans"]
    };
    let up_args = compose_watch_args(&project_id, project_dir, compose_file.path(), up);
    let mut hasil = run(&up_args, project_dir, compose_file.path())?;
    // Mode `--watch` yang berhenti dengan kode 0 tanpa Ctrl+C bukan "selesai normal":
    // pemantau berkas mati sendiri (di Windows kerap `context canceled`) setelah
    // container lama terlanjur dimatikan (exit 137). Tinggalkan pengguna dengan
    // aplikasi mati? Tidak — lanjutkan sekali tanpa pemantau.
    let mut tanpa_pemantau = no_watch;
    if !no_watch {
        if let ComposeRunResult::Exited(0) = &hasil {
            eprintln!("{}", pesan_pemantau_berhenti(&project_id));
            tanpa_pemantau = true;
            let lanjut = compose_watch_args(
                &project_id,
                project_dir,
                compose_file.path(),
                &["up", "--build", "--remove-orphans"],
            );
            hasil = run(&lanjut, project_dir, compose_file.path())?;
        }
    }
    match hasil {
        ComposeRunResult::Exited(code) => {
            compose_file.cleanup()?;
            if let Some(pesan) = ringkasan_keluar(stack, &project_id, code, tanpa_pemantau) {
                eprintln!("{pesan}");
            }
            Ok(code)
        }
        ComposeRunResult::Interrupted => {
            let down_args = compose_watch_args(
                &project_id,
                project_dir,
                compose_file.path(),
                &["down", "--remove-orphans"],
            );
            let cleanup = run(&down_args, project_dir, compose_file.path());
            compose_file.cleanup()?;
            if let Err(error) = cleanup {
                eprintln!("ERROR: gagal membersihkan project Compose {project_id}: {error}");
            }
            Ok(130)
        }
    }
}

/// Pesan saat `docker compose up --watch` berhenti sendiri dengan kode 0.
///
/// Kode 0 dari Compose tidak berarti "selesai baik-baik": pemantau berkas bisa
/// mati di tengah jalan (di Windows Docker Desktop kerap menjawab
/// `context canceled`), dan container lama sudah terlanjur dimatikan sehingga
/// muncul `app-1 exited with code 137`. Pengguna perlu tahu bahwa 137 itu bukan
/// aplikasinya crash, dan bahwa Autore melanjutkan tanpa pemantau.
fn pesan_pemantau_berhenti(project_id: &str) -> String {
    format!(
        "autore dev: pemantau berkas berhenti sendiri (kode 0), bukan aplikasimu yang selesai.\n  \
         • `exited with code 137` di atas = container lama dimatikan saat mau restart; wajar di mode watch.\n  \
         • penyebab umum: Docker Desktop tersendat (di Windows sering `context canceled`).\n  \
         • Autore lanjut sekali tanpa pemantau supaya aplikasi tetap hidup.\n  \
         • mulai berikutnya: `autore dev --no-watch` (ubah kode = Ctrl+C lalu jalankan lagi)\n  \
         • project : {project_id}"
    )
}

fn ringkasan_keluar(
    stack: TechStack,
    project_id: &str,
    code: i32,
    no_watch: bool,
) -> Option<String> {
    if code == 130 {
        return None;
    }
    if code == 0 {
        return Some(format!(
            "autore dev: docker compose selesai (kode 0); container mungkin masih ada atau berjalan (detach).\n  • cek: docker ps -a --filter label=com.docker.compose.project={project_id}\n  • stop: docker rm -f <nama-container-dari-daftar-itu> (atau hentikan dari Docker Desktop)"
        ));
    }
    let tes = match stack {
        TechStack::Python => "python -m unittest discover -v",
        TechStack::NodeJs => "npm test",
        TechStack::Java => "mvn test (pom.xml) atau ./gradlew test (gradlew)",
        TechStack::Go => "go test ./...",
        TechStack::DotNet => "dotnet test",
        TechStack::Php => "composer test (atau php -l public/index.php)",
    };
    let saran_watch = if no_watch {
        ""
    } else {
        "\n  • tanpa watch: autore dev --no-watch"
    };
    Some(format!(
        "autore dev: docker compose berhenti dengan kode {code}; baca keluaran Compose di atas untuk penyebabnya.\n  • bila build berhenti di tahap tes: perbarui tes repo agar sesuai perilaku app\n  • tes lokal: {tes}{saran_watch}"
    ))
}

/// Pegangan penjaga sinyal.
///
/// `SigId` WAJIB hidup selama `autore dev` berjalan: membuangnya mencabut
/// handler, sehingga Ctrl+C tidak pernah sampai ke flag.
struct PenjagaSinyal {
    _ids: Vec<signal_hook::SigId>,
}

/// Pasang penjaga yang mengisi `interrupted` saat pengguna minta berhenti.
///
/// Selain SIGINT, di Unix SIGTERM dan SIGHUP ikut ditangani supaya menutup
/// terminal atau `kill` ke Autore tetap membersihkan project Compose, bukan
/// meninggalkan container hidup tanpa pemilik.
fn pasang_penjaga_sigint(
    interrupted: std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<PenjagaSinyal, String> {
    let mut ids = Vec::new();
    daftarkan_sinyal(signal_hook::consts::SIGINT, &interrupted, &mut ids)?;
    #[cfg(unix)]
    {
        daftarkan_sinyal(signal_hook::consts::SIGTERM, &interrupted, &mut ids)?;
        daftarkan_sinyal(signal_hook::consts::SIGHUP, &interrupted, &mut ids)?;
    }
    Ok(PenjagaSinyal { _ids: ids })
}

fn daftarkan_sinyal(
    sinyal: i32,
    interrupted: &std::sync::Arc<std::sync::atomic::AtomicBool>,
    ids: &mut Vec<signal_hook::SigId>,
) -> Result<(), String> {
    let id = signal_hook::flag::register(sinyal, interrupted.clone())
        .map_err(|error| format!("tidak bisa menangani sinyal berhenti: {error}"))?;
    ids.push(id);
    Ok(())
}

fn run_compose_watch_child(
    args: &[OsString],
    project_dir: &Path,
    interrupted: &std::sync::Arc<std::sync::atomic::AtomicBool>,
) -> Result<ComposeRunResult, String> {
    // Compose sengaja TIDAK dipisah ke grup proses sendiri: di terminal nyata ia
    // jadi proses latar, lalu kernel menghentikannya (status `T`) begitu ia
    // menyentuh terminal — container berhenti di tahap Created dan aplikasi
    // tidak pernah jalan. Jadi Autore dan Compose tetap berbagi grup proses
    // terminal; Autore hanya membaca sinyalnya lewat penjaga di bawah.
    let mut command = compose_command(OsStr::new("docker"), args, Some(project_dir));
    // Compose tidak boleh memegang terminal.
    //
    // Kalau stdin-nya tty, Compose mengaktifkan mode raw untuk menangani tombol
    // pintas; akibatnya Ctrl+C dibaca sebagai byte oleh Compose dan tidak pernah
    // menjadi sinyal ke Autore. Autore lalu melihat Compose selesai dengan kode 0,
    // menyimpulkan pemantau mati sendiri, dan menyalakan ulang aplikasi — itulah
    // sebabnya Ctrl+C harus ditekan dua kali. Dengan stdin dialihkan ke /dev/null,
    // mode raw tidak aktif, Ctrl+C tetap menjadi SIGINT, dan Autore yang memutuskan
    // berhenti.
    command.stdin(std::process::Stdio::null());
    let mut child = command
        .spawn()
        .map_err(|error| format!("docker compose failed to start: {error}"))?;
    loop {
        match child.try_wait() {
            Ok(Some(status))
                if interrupted.swap(false, Ordering::SeqCst) || status.code() == Some(130) =>
            {
                return Ok(ComposeRunResult::Interrupted)
            }
            Ok(Some(status)) => return Ok(ComposeRunResult::Exited(status.code().unwrap_or(1))),
            Ok(None) if interrupted.swap(false, Ordering::SeqCst) => {
                // Compose juga menerima SIGINT dari terminal dan berhenti sendiri
                // dengan rapi; beri waktu, jangan langsung SIGKILL. Batas waktu
                // menjaga Ctrl+C tidak menggantung bila Compose tersendat.
                let batas = std::time::Instant::now() + BATAS_HENTI_SIGINT;
                loop {
                    match child.try_wait() {
                        Ok(Some(_)) => break,
                        Ok(None) if std::time::Instant::now() >= batas => {
                            let _ = child.kill();
                            let _ = child.wait();
                            break;
                        }
                        Ok(None) => std::thread::sleep(std::time::Duration::from_millis(50)),
                        Err(_) => break,
                    }
                }
                return Ok(ComposeRunResult::Interrupted);
            }
            Ok(None) => std::thread::sleep(std::time::Duration::from_millis(50)),
            Err(error) => return Err(format!("failed waiting for docker compose: {error}")),
        }
    }
}

/// `Jenkinsfile` tidak dibuat di sini — `connect`/`deploy` yang menambahkannya
/// saat repo didaftarkan ke Jenkins.
fn tulis_pipeline_kurang(dir: &Path, cfg: &InitConfig) -> Result<Vec<PathBuf>, String> {
    let mut dibuat = Vec::new();
    let dockerfile = dir.join("Dockerfile");
    if !dockerfile.is_file() {
        std::fs::write(&dockerfile, render_dockerfile_untuk(cfg, dir))
            .map_err(|e| format!("gagal menulis {}: {e}", dockerfile.display()))?;
        dibuat.push(dockerfile);
    }
    let dockerignore = dir.join(".dockerignore");
    if !dockerignore.is_file() {
        std::fs::write(&dockerignore, render_dockerignore())
            .map_err(|e| format!("gagal menulis {}: {e}", dockerignore.display()))?;
        dibuat.push(dockerignore);
    }
    Ok(dibuat)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn penjaga_sigint_mengisi_flag_selama_sigid_disimpan() {
        let interrupted = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let penjaga = pasang_penjaga_sigint(interrupted.clone()).unwrap();
        signal_hook::low_level::raise(signal_hook::consts::SIGINT).unwrap();
        for _ in 0..100 {
            if interrupted.load(Ordering::SeqCst) {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            interrupted.load(Ordering::SeqCst),
            "SIGINT harus mengisi flag; kalau gagal, SigId kemungkinan dibuang"
        );
        // `penjaga` sengaja tetap hidup sampai akhir tes: kalau dibuang lebih
        // awal, handler dicabut dan flag tidak akan terisi.
        let _ = &penjaga;
    }

    #[test]
    fn compose_watch_lifecycle_orders_setup_and_uses_unique_project_without_named_removal() {
        use std::cell::RefCell;
        use std::rc::Rc;

        let project = tempfile::Builder::new()
            .prefix("watch project ")
            .tempdir()
            .unwrap();
        let events = Rc::new(RefCell::new(Vec::new()));
        let version_events = events.clone();
        let files_events = events.clone();
        let port_events = events.clone();
        let runner_events = events.clone();
        let mut up_args = Vec::new();
        let mut compose_file = None;
        let mut workdir = None;
        let code = run_compose_watch_with(
            project.path(),
            ComposeWatchOptions {
                stack: TechStack::Python,
                app_port: 8000,
                requested_port: Some(8301),
                app_name: "watch-project".to_string(),
                project_name: None,
                no_watch: false,
                health_path: None,
            },
            || {
                version_events.borrow_mut().push("version".to_string());
                Ok(())
            },
            || {},
            || {
                files_events.borrow_mut().push("files".to_string());
                std::fs::write(
                    project.path().join("Dockerfile"),
                    "# AUTORE_WATCH_SYNC_APP_V1\n",
                )
                .unwrap();
                Ok(Vec::new())
            },
            |port| {
                port_events.borrow_mut().push(format!("port:{port}"));
                true
            },
            |args, dir, file| {
                runner_events.borrow_mut().push("compose".to_string());
                up_args = args.to_vec();
                compose_file = Some(file.to_path_buf());
                workdir = Some(dir.to_path_buf());
                assert!(file.is_file());
                Ok(ComposeRunResult::Exited(23))
            },
        )
        .unwrap();

        assert_eq!(code, 23, "child exit code must survive");
        assert_eq!(
            *events.borrow(),
            ["version", "files", "port:8301", "compose"]
        );
        assert_eq!(workdir.as_deref(), Some(project.path()));
        let project_dir = path_compose(project.path());
        assert!(
            up_args.windows(2).any(|pair| {
                pair[0] == "--project-directory" && pair[1] == project_dir.as_os_str()
            }),
            "up argv must select canonical project directory: {up_args:?}"
        );
        assert_eq!(up_args[0], "compose");
        assert_eq!(up_args[1], "-p");
        assert_eq!(up_args[3], "-f");
        assert_eq!(up_args[5], "--project-directory");
        assert_eq!(up_args[6], project_dir.as_os_str());
        assert_eq!(up_args[7], "up");
        assert_eq!(up_args[8..], ["--build", "--watch", "--remove-orphans"]);
        let project_id = up_args[2].to_string_lossy();
        assert!(project_id.starts_with("autore-dev-"), "{project_id}");
        assert!(validate_project_name(&project_id).is_ok());
        let temporary_file = compose_file.unwrap();
        assert!(
            !temporary_file.exists(),
            "temporary Compose config must be removed after child exits"
        );
        assert_eq!(
            std::fs::read_dir(project.path()).unwrap().count(),
            1,
            "only generated Dockerfile may remain"
        );
        assert!(
            !up_args.iter().any(|arg| arg == "rm" || arg == "docker"),
            "Compose Watch must not remove the old named container: {up_args:?}"
        );
    }

    #[test]
    fn compose_watch_version_failure_precedes_file_creation_and_compose() {
        let project = tempfile::tempdir().unwrap();
        let files_called = std::cell::Cell::new(false);
        let compose_called = std::cell::Cell::new(false);
        let error = run_compose_watch_with(
            project.path(),
            ComposeWatchOptions {
                stack: TechStack::Python,
                app_port: 8000,
                requested_port: Some(8301),
                app_name: "watch-project".to_string(),
                project_name: None,
                no_watch: false,
                health_path: None,
            },
            || Err("Compose too old".to_string()),
            || {},
            || {
                files_called.set(true);
                Ok(Vec::new())
            },
            |_| true,
            |_, _, _| {
                compose_called.set(true);
                Ok(ComposeRunResult::Exited(0))
            },
        )
        .unwrap_err();

        assert_eq!(error, "Compose too old");
        assert!(!files_called.get());
        assert!(!compose_called.get());
        assert_eq!(std::fs::read_dir(project.path()).unwrap().count(), 0);
    }

    #[test]
    fn compose_watch_port_collision_never_starts_compose() {
        let project = tempfile::tempdir().unwrap();
        let compose_called = std::cell::Cell::new(false);
        let error = run_compose_watch_with(
            project.path(),
            ComposeWatchOptions {
                stack: TechStack::Python,
                app_port: 8000,
                requested_port: Some(8301),
                app_name: "watch-project".to_string(),
                project_name: None,
                no_watch: false,
                health_path: None,
            },
            || Ok(()),
            || {},
            || Ok(Vec::new()),
            |_| false,
            |_, _, _| {
                compose_called.set(true);
                Ok(ComposeRunResult::Exited(0))
            },
        )
        .unwrap_err();

        assert!(error.contains("8301"), "{error}");
        assert!(!compose_called.get());
    }

    fn opsi_watch(no_watch: bool) -> ComposeWatchOptions {
        ComposeWatchOptions {
            stack: TechStack::Python,
            app_port: 8000,
            requested_port: Some(8301),
            app_name: "watch-project".to_string(),
            project_name: None,
            no_watch,
            health_path: None,
        }
    }

    #[test]
    fn pemantau_mati_kode_0_lanjut_sekali_tanpa_pemantau() {
        let project = tempfile::tempdir().unwrap();
        let calls = std::cell::RefCell::new(Vec::new());
        let code = run_compose_watch_with(
            project.path(),
            opsi_watch(false),
            || Ok(()),
            || {},
            || Ok(Vec::new()),
            |_| true,
            |args, _, file| {
                assert!(file.is_file());
                calls.borrow_mut().push(args.to_vec());
                if calls.borrow().len() == 1 {
                    // pemantau berkas mati sendiri: Compose keluar dengan kode 0
                    Ok(ComposeRunResult::Exited(0))
                } else {
                    Ok(ComposeRunResult::Interrupted)
                }
            },
        )
        .unwrap();

        assert_eq!(code, 130, "Ctrl+C pada putaran kedua tetap dilaporkan 130");
        let calls = calls.into_inner();
        // putaran 1: up --watch, putaran 2: up tanpa pemantau, lalu `down` saat Ctrl+C
        assert_eq!(
            calls.len(),
            3,
            "pemantau mati harus memicu tepat satu putaran tanpa pemantau, lalu down: {calls:?}"
        );
        assert!(
            calls[0].iter().any(|arg| arg == "--watch"),
            "putaran pertama memakai pemantau: {:?}",
            calls[0]
        );
        assert!(
            !calls[1].iter().any(|arg| arg == "--watch"),
            "putaran kedua tidak boleh memakai pemantau: {:?}",
            calls[1]
        );
        assert_eq!(calls[1][7], "up");
        assert_eq!(calls[1][8..], ["--build", "--remove-orphans"]);
        assert_eq!(calls[2][7], "down", "Ctrl+C tetap membersihkan project");
    }

    #[test]
    fn ctrl_c_pada_putaran_pertama_tidak_menyalakan_ulang() {
        let project = tempfile::tempdir().unwrap();
        let calls = std::cell::RefCell::new(Vec::new());
        let code = run_compose_watch_with(
            project.path(),
            opsi_watch(false),
            || Ok(()),
            || {},
            || Ok(Vec::new()),
            |_| true,
            |args, _, _| {
                calls.borrow_mut().push(args.to_vec());
                Ok(ComposeRunResult::Interrupted)
            },
        )
        .unwrap();

        assert_eq!(code, 130);
        let calls = calls.into_inner();
        assert_eq!(
            calls.len(),
            2,
            "Ctrl+C pada putaran pertama hanya boleh `up` lalu `down`: {calls:?}"
        );
        assert_eq!(calls[1][7], "down", "sisa project tetap dibersihkan");
    }

    #[test]
    fn pemantau_mati_lalu_putaran_tanpa_pemantau_kode_0_tetap_dilaporkan() {
        let project = tempfile::tempdir().unwrap();
        let calls = std::cell::RefCell::new(Vec::new());
        let code = run_compose_watch_with(
            project.path(),
            opsi_watch(false),
            || Ok(()),
            || {},
            || Ok(Vec::new()),
            |_| true,
            |args, _, _| {
                calls.borrow_mut().push(args.to_vec());
                Ok(ComposeRunResult::Exited(0))
            },
        )
        .unwrap();

        assert_eq!(code, 0);
        assert_eq!(
            calls.borrow().len(),
            2,
            "jatuh ke mode tanpa pemantau tidak boleh berulang tanpa batas"
        );
    }

    #[test]
    fn tanpa_pemantau_kode_0_tidak_dijalankan_dua_kali() {
        let project = tempfile::tempdir().unwrap();
        let calls = std::cell::RefCell::new(Vec::new());
        let code = run_compose_watch_with(
            project.path(),
            opsi_watch(true),
            || Ok(()),
            || {},
            || Ok(Vec::new()),
            |_| true,
            |args, _, _| {
                calls.borrow_mut().push(args.to_vec());
                Ok(ComposeRunResult::Exited(0))
            },
        )
        .unwrap();

        assert_eq!(code, 0);
        assert_eq!(calls.borrow().len(), 1, "mode tanpa pemantau tidak diulang");
    }

    #[test]
    fn pesan_pemantau_berhenti_menjelaskan_137_dan_jalan_keluar() {
        let pesan = pesan_pemantau_berhenti("autore-dev-a-1");
        assert!(pesan.contains("137"), "{pesan}");
        assert!(pesan.contains("autore dev --no-watch"), "{pesan}");
        assert!(pesan.contains("autore-dev-a-1"), "{pesan}");
        assert!(pesan.contains("context canceled"), "{pesan}");
    }

    #[test]
    fn ringkasan_keluar_membedakan_sukses_gagal_ctrl_c_dan_mode() {
        assert!(ringkasan_keluar(TechStack::Python, "autore-dev-a-1", 130, false).is_none());
        let gagal = ringkasan_keluar(TechStack::Python, "autore-dev-a-1", 1, false).unwrap();
        assert!(gagal.contains("kode 1"));
        assert!(gagal.contains("python -m unittest discover -v"));
        assert!(gagal.contains("--no-watch"));
        let tanpa_watch = ringkasan_keluar(TechStack::Python, "p", 1, true).unwrap();
        assert!(
            !tanpa_watch.contains("autore dev --no-watch"),
            "{tanpa_watch}"
        );
        let berhenti = ringkasan_keluar(TechStack::NodeJs, "autore-dev-a-1", 0, false).unwrap();
        assert!(berhenti.contains("autore-dev-a-1"));
        assert!(berhenti.contains("docker ps"));
        assert!(
            berhenti
                .contains("docker ps -a --filter label=com.docker.compose.project=autore-dev-a-1"),
            "{berhenti}"
        );
        assert!(berhenti.contains("docker rm -f"), "{berhenti}");
        assert!(!berhenti.contains(" down"), "{berhenti}");
        let java = ringkasan_keluar(TechStack::Java, "p", 1, false).unwrap();
        assert!(java.contains("mvn test"), "{java}");
        assert!(java.contains("./gradlew test"), "{java}");
        assert!(ringkasan_keluar(TechStack::Go, "p", 1, false)
            .unwrap()
            .contains("go test ./..."));
    }

    #[test]
    fn compose_watch_startup_failure_removes_temporary_config() {
        let project = tempfile::tempdir().unwrap();
        let temporary_file = std::cell::RefCell::new(None);
        let calls = std::cell::RefCell::new(Vec::new());
        let code = run_compose_watch_with(
            project.path(),
            ComposeWatchOptions {
                stack: TechStack::Python,
                app_port: 8000,
                requested_port: Some(8301),
                app_name: "watch-project".to_string(),
                project_name: None,
                no_watch: false,
                health_path: None,
            },
            || Ok(()),
            || {},
            || Ok(Vec::new()),
            |_| true,
            |args, _, file| {
                assert!(file.is_file());
                calls.borrow_mut().push(args.to_vec());
                *temporary_file.borrow_mut() = Some(file.to_path_buf());
                Ok(ComposeRunResult::Exited(17))
            },
        )
        .unwrap();

        assert_eq!(code, 17);
        assert_eq!(calls.borrow().len(), 1, "Exited tidak boleh memanggil down");
        assert_eq!(calls.borrow()[0][7], "up");
        assert!(!temporary_file.borrow().as_ref().unwrap().exists());
    }

    #[test]
    fn compose_watch_interrupt_runs_down_for_same_generated_project_only() {
        let project = tempfile::tempdir().unwrap();
        let mut calls = Vec::new();
        let code = run_compose_watch_with(
            project.path(),
            ComposeWatchOptions {
                stack: TechStack::Python,
                app_port: 8000,
                requested_port: Some(8301),
                app_name: "watch-project".to_string(),
                project_name: None,
                no_watch: false,
                health_path: None,
            },
            || Ok(()),
            || {},
            || Ok(Vec::new()),
            |_| true,
            |args, _, file| {
                assert!(file.is_file());
                calls.push(args.to_vec());
                if calls.len() == 1 {
                    Ok(ComposeRunResult::Interrupted)
                } else {
                    Ok(ComposeRunResult::Exited(0))
                }
            },
        )
        .unwrap();

        assert_eq!(code, 130);
        assert_eq!(calls.len(), 2, "interrupt must call Compose down");
        let up = &calls[0];
        let down = &calls[1];
        assert_eq!(up[3], "-f");
        assert_eq!(up[5], "--project-directory");
        assert_eq!(up[6], path_compose(project.path()));
        assert_eq!(up[7], "up");
        assert_eq!(up[8..], ["--build", "--watch", "--remove-orphans"]);
        assert_eq!(down[0], "compose");
        assert_eq!(down[1], "-p");
        assert_eq!(down[2], up[2], "cleanup project ID must match up");
        assert_eq!(down[3], "-f");
        assert_eq!(down[4], up[4], "cleanup must use same Compose file");
        assert_eq!(down[5], "--project-directory");
        assert_eq!(down[6], path_compose(project.path()));
        assert_eq!(down[7], "down");
        assert_eq!(down[8..], ["--remove-orphans"]);
        assert!(!down
            .iter()
            .any(|arg| { arg == "--rmi" || arg == "-v" || arg == "--volumes" }));
    }

    #[test]
    fn tanpa_prefix_verbatim_membuang_prefix_windows_untuk_compose() {
        assert_eq!(
            tanpa_prefix_verbatim(Path::new(r"\\?\D:\Users\Magang\tes-dari-nol")),
            PathBuf::from(r"D:\Users\Magang\tes-dari-nol"),
            "drive verbatim prefix must be removed"
        );
        assert_eq!(
            tanpa_prefix_verbatim(Path::new(r"\\?\UNC\server\share\app")),
            PathBuf::from(r"\\server\share\app"),
            "UNC verbatim prefix must become a plain UNC path"
        );
        assert_eq!(
            tanpa_prefix_verbatim(Path::new(r"C:\Users\app")),
            PathBuf::from(r"C:\Users\app"),
            "plain Windows path must stay untouched"
        );
        assert_eq!(
            tanpa_prefix_verbatim(Path::new("/home/app")),
            PathBuf::from("/home/app"),
            "unix path must stay untouched"
        );
    }

    #[test]
    fn sapu_project_membuang_hanya_pid_mati_di_folder_yang_sama() {
        let project = tempfile::tempdir().unwrap();
        let dir = project.path().canonicalize().unwrap();
        let dir = dir.to_string_lossy().to_string();
        let lain = tempfile::tempdir().unwrap();
        let daftar = vec![
            ("autore-dev-tes-111".to_string(), dir.clone()),
            ("autore-dev-tes-222".to_string(), dir.clone()),
            (
                "autore-dev-tes-333".to_string(),
                lain.path().to_string_lossy().to_string(),
            ),
            ("autore-dev-tes-bukan-angka".to_string(), dir.clone()),
            ("project-manual".to_string(), dir.clone()),
        ];
        let mut down = Vec::new();

        let dibuang = sapu_project_mati(
            project.path(),
            || Ok(daftar.clone()),
            |pid| pid == 222,
            |id| {
                down.push(id.to_string());
                Ok(())
            },
        );

        assert_eq!(dibuang, ["autore-dev-tes-111"]);
        assert_eq!(down, ["autore-dev-tes-111"]);
    }

    #[test]
    fn sapu_project_abaikan_docker_yang_gagal_dibaca() {
        let project = tempfile::tempdir().unwrap();
        let mut down = Vec::new();

        let dibuang = sapu_project_mati(
            project.path(),
            || Err("docker tidak ada".to_string()),
            |_| false,
            |id| {
                down.push(id.to_string());
                Ok(())
            },
        );

        assert!(dibuang.is_empty());
        assert!(
            down.is_empty(),
            "gagal membaca daftar tidak boleh menurunkan apa pun"
        );
    }

    #[test]
    fn sapu_project_tetap_jalan_walau_satu_project_gagal_diturunkan() {
        let project = tempfile::tempdir().unwrap();
        let dir = project.path().canonicalize().unwrap();
        let dir = dir.to_string_lossy().to_string();
        let daftar = vec![
            ("autore-dev-tes-111".to_string(), dir.clone()),
            ("autore-dev-tes-222".to_string(), dir.clone()),
        ];

        let dibuang = sapu_project_mati(
            project.path(),
            || Ok(daftar.clone()),
            |_| false,
            |id| {
                if id == "autore-dev-tes-111" {
                    Err("compose down gagal".to_string())
                } else {
                    Ok(())
                }
            },
        );

        assert_eq!(dibuang, ["autore-dev-tes-222"]);
    }

    #[test]
    fn compose_watch_supported_requires_minimum_version() {
        assert!(compose_watch_supported((2, 23, 0)));
        assert!(compose_watch_supported((2, 23, 1)));
        assert!(compose_watch_supported((2, 24, 0)));
        assert!(compose_watch_supported((3, 0, 0)));
        assert!(!compose_watch_supported((2, 22, 9)));
        assert!(!compose_watch_supported((1, 99, 99)));
    }

    #[test]
    fn parse_compose_version_accepts_release_and_suffixes() {
        assert_eq!(parse_compose_version("2.23.0").unwrap(), (2, 23, 0));
        assert_eq!(parse_compose_version("v2.24.1-rc2").unwrap(), (2, 24, 1));
        assert_eq!(
            parse_compose_version("Docker Compose version v2.27.0-desktop.1").unwrap(),
            (2, 27, 0)
        );
        assert_eq!(
            parse_compose_version("2.23.0-1~ubuntu.1").unwrap(),
            (2, 23, 0)
        );
        assert_eq!(parse_compose_version("2.23.0+build.4").unwrap(), (2, 23, 0));
    }

    #[test]
    fn parse_compose_version_rejects_missing_or_malformed_version() {
        for output in [
            "",
            "Docker Compose version",
            "2.23",
            "2.23.x",
            "2.23.0-",
            "abc2.23.0bad",
        ] {
            assert!(
                parse_compose_version(output).is_err(),
                "accepted malformed version {output:?}"
            );
        }
    }

    #[test]
    fn compose_command_and_version_probe_are_injectable() {
        let project = tempfile::tempdir().unwrap();
        let args = ["compose", "up", "--watch"].map(OsString::from);
        let command = compose_command(OsStr::new("docker"), &args, Some(project.path()));
        assert_eq!(command.get_program(), OsStr::new("docker"));
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            args.iter().map(OsString::as_os_str).collect::<Vec<_>>()
        );
        assert_eq!(command.get_current_dir(), Some(project.path()));

        let version = compose_watch_version_with(OsStr::new("docker-test"), |command| {
            assert_eq!(command.get_program(), OsStr::new("docker-test"));
            assert_eq!(
                command
                    .get_args()
                    .map(|arg| arg.to_string_lossy())
                    .collect::<Vec<_>>(),
                ["compose", "version", "--short"]
            );
            Ok("2.23.0-desktop.1".to_string())
        })
        .unwrap();
        assert_eq!(version, (2, 23, 0));

        let error =
            compose_watch_version_with(OsStr::new("fake-docker"), |_| Ok("2.22.9".to_string()))
                .unwrap_err();
        assert!(error.contains("2.23.0 or newer"), "{error}");
    }

    #[test]
    fn temp_compose_file_explicit_cleanup_removes_file_outside_project() {
        let project_dir = tempfile::tempdir().unwrap();
        let project_path = project_dir.path().canonicalize().unwrap();
        let mut compose = TempComposeFile::create(&project_path, "services: {}\n").unwrap();
        let path = compose.path().to_path_buf();
        assert!(path.is_file());
        assert!(
            !path.starts_with(&project_path),
            "{} inside {}",
            path.display(),
            project_path.display()
        );
        let temp_dir = std::env::temp_dir().canonicalize().unwrap();
        assert_eq!(path.parent(), Some(temp_dir.as_path()));

        compose.cleanup().unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn temp_compose_file_drop_removes_file() {
        let project = tempfile::tempdir().unwrap();
        let path = {
            let compose = TempComposeFile::create(project.path(), "services: {}\n").unwrap();
            let path = compose.path().to_path_buf();
            assert!(path.is_file());
            path
        };
        assert!(!path.exists());
    }

    #[test]
    fn compose_watch_yaml_dotnet_mengabaikan_artefak_build_host() {
        let dir = tempfile::tempdir().unwrap();
        let yaml =
            compose_watch_yaml(dir.path(), TechStack::DotNet, true, true, 8300, 8080).unwrap();
        assert!(yaml.contains("- 'bin/'"), "{yaml}");
        assert!(yaml.contains("- 'obj/'"), "{yaml}");

        // PHP: `vendor/` hasil composer di host juga artefak, bukan sumber.
        let php = compose_watch_yaml(dir.path(), TechStack::Php, true, true, 8300, 8080).unwrap();
        assert!(php.contains("- 'vendor/'"), "{php}");
        assert!(
            php.contains("action: rebuild"),
            "PHP harus rebuild, bukan sync ke /app: {php}"
        );

        // Stack sumber tidak ikut: repo Node/Python boleh punya `bin/` berisi
        // kode, dan mengabaikannya berarti perubahan di sana tak pernah tersalin.
        let node =
            compose_watch_yaml(dir.path(), TechStack::NodeJs, true, true, 8300, 3000).unwrap();
        assert!(!node.contains("'bin/'"), "{node}");
    }

    #[test]
    fn compose_watch_yaml_emits_unique_sync_ignores() {
        for stack in [TechStack::Python, TechStack::NodeJs] {
            let dir = tempfile::tempdir().unwrap();
            let yaml = compose_watch_yaml(dir.path(), stack, true, true, 8300, 8000).unwrap();
            let mut seen = std::collections::BTreeSet::new();
            let mut in_ignores = false;
            for line in yaml.lines() {
                if line.trim() == "ignore:" {
                    in_ignores = true;
                    continue;
                }
                if !in_ignores {
                    continue;
                }
                let Some(pattern) = line.trim().strip_prefix("- ") else {
                    break;
                };
                assert!(
                    seen.insert(pattern),
                    "duplicate watch ignore: {pattern}\n{yaml}"
                );
            }
        }
    }

    #[test]
    fn compose_watch_yaml_syncs_python_and_rebuilds_dependencies() {
        let dir = tempfile::Builder::new()
            .prefix("my app ")
            .tempdir()
            .unwrap();
        let yaml =
            compose_watch_yaml(dir.path(), TechStack::Python, true, true, 8301, 8000).unwrap();
        let context = path_compose(dir.path())
            .to_string_lossy()
            .into_owned()
            .replace('\\', "/");
        assert!(
            yaml.contains(&format!("context: {}", yaml_scalar(&context))),
            "{yaml}"
        );
        assert!(yaml.contains("\"8301:8000\""), "{yaml}");
        assert!(yaml.contains("action: sync+restart"), "{yaml}");
        for path in [
            "requirements.txt",
            "requirements-dev.txt",
            "requirements-test.txt",
            "requirements-prod.txt",
            "requirements-local.txt",
            "requirements-ci.txt",
            "requirements-dev-requirements.txt",
            "requirements-prod-requirements.txt",
            "pyproject.toml",
            "setup.py",
            "setup.cfg",
            "Pipfile",
            "Pipfile.lock",
            "poetry.lock",
            "uv.lock",
            "Dockerfile",
            ".dockerignore",
        ] {
            assert!(
                yaml.contains(&format!("path: '{}'", path)),
                "missing rebuild rule for {path}: {yaml}"
            );
        }
        for ignored in [
            "'.git/'",
            "'.env'",
            "'.env.*'",
            "'*.secret'",
            "'*.pem'",
            "'*.key'",
            "'*.p12'",
            "'__pycache__/'",
            "'*.py[cod]'",
            "'.venv/'",
            "'venv/'",
            "'target/'",
            "'build/'",
            "'dist/'",
        ] {
            assert!(yaml.contains(ignored), "missing ignore {ignored}: {yaml}");
        }
    }

    /// .NET termasuk stack terkompilasi: walau Dockerfile-nya bertanda
    /// AUTORE_WATCH_SYNC_APP_V1 (sync_enabled=true), watch harus rebuild penuh —
    /// sumber yang disalin ke /app tidak mengubah Api.dll yang sedang jalan.
    #[test]
    fn compose_watch_yaml_paksa_rebuild_untuk_dotnet() {
        let dir = tempfile::tempdir().unwrap();
        let yaml =
            compose_watch_yaml(dir.path(), TechStack::DotNet, true, true, 8301, 8080).unwrap();
        assert!(yaml.contains("\"8301:8080\""), "{yaml}");
        assert!(yaml.contains("action: rebuild"), "{yaml}");
        assert!(
            !yaml.contains("action: sync"),
            "stack terkompilasi tidak boleh sync: {yaml}"
        );
        assert!(
            yaml.contains("path: '.'"),
            "watch harus seluruh project: {yaml}"
        );
        for ignored in ["'.git/'", "'.env'", "'*.pem'", "'target/'", "'build/'"] {
            assert!(yaml.contains(ignored), "missing ignore {ignored}: {yaml}");
        }
    }

    #[test]
    fn compose_watch_yaml_rebuilds_custom_java_go_and_node_dependencies() {
        for stack in [TechStack::Java, TechStack::Go] {
            let dir = tempfile::tempdir().unwrap();
            let yaml = compose_watch_yaml(dir.path(), stack, true, false, 8300, 8080).unwrap();
            assert!(yaml.contains("action: rebuild"), "{yaml}");
            assert!(
                !yaml.contains("action: sync"),
                "compiled app must rebuild only: {yaml}"
            );
            assert!(
                yaml.contains("path: '.'"),
                "whole-project watch missing: {yaml}"
            );
            for ignored in [
                "'.git/'",
                "'.env'",
                "'.env.*'",
                "'*.secret'",
                "'*.pem'",
                "'*.key'",
                "'*.p12'",
                "'__pycache__/'",
                "'*.py[cod]'",
                "'.venv/'",
                "'venv/'",
                "'node_modules/'",
                "'target/'",
                "'build/'",
                "'dist/'",
                "'.next/'",
                "'.nuxt/'",
            ] {
                assert!(
                    yaml.contains(ignored),
                    "missing rebuild ignore {ignored}: {yaml}"
                );
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let custom =
            compose_watch_yaml(dir.path(), TechStack::Python, true, false, 8300, 8000).unwrap();
        assert!(custom.contains("action: rebuild"), "{custom}");
        assert!(
            !custom.contains("action: sync"),
            "custom Dockerfile must rebuild only: {custom}"
        );
        assert!(
            custom.contains("path: '.'"),
            "custom Dockerfile watches whole project: {custom}"
        );

        let dir = tempfile::tempdir().unwrap();
        let node =
            compose_watch_yaml(dir.path(), TechStack::NodeJs, true, true, 8300, 3000).unwrap();
        assert!(node.contains("path: '.'"), "{node}");
        assert!(node.contains("action: sync+restart"), "{node}");
        let sync_at = node.find("action: sync+restart").unwrap();
        let mut rebuild_rules = node[..sync_at].lines().filter_map(|line| {
            line.trim_start()
                .strip_prefix("path: '")
                .and_then(|path| path.strip_suffix('\''))
        });
        for manifest in [
            "package.json",
            "package-lock.json",
            "npm-shrinkwrap.json",
            "yarn.lock",
            "pnpm-lock.yaml",
            "bun.lock",
            "bun.lockb",
            ".npmrc",
            "Dockerfile",
            ".dockerignore",
        ] {
            assert_eq!(rebuild_rules.next(), Some(manifest), "{node}");
        }
        assert_eq!(
            rebuild_rules.next(),
            None,
            "unexpected rebuild path: {node}"
        );
        let sync_rules = &node[sync_at..];
        for manifest in [
            "package.json",
            "package-lock.json",
            "npm-shrinkwrap.json",
            "yarn.lock",
            "pnpm-lock.yaml",
            "bun.lock",
            "bun.lockb",
            ".npmrc",
            "Dockerfile",
            ".dockerignore",
        ] {
            assert!(
                sync_rules.contains(&format!("            - '{manifest}'")),
                "sync must ignore rebuild input {manifest}: {node}"
            );
        }
    }

    #[test]
    fn generated_watch_marker_is_exact_and_project_name_is_validated() {
        let tmp = tempfile::TempDir::new().unwrap();
        let dockerfile = tmp.path().join("Dockerfile");
        assert!(!generated_watch_enabled(tmp.path()));
        std::fs::write(&dockerfile, "# custom\n").unwrap();
        assert!(!generated_watch_enabled(tmp.path()));
        std::fs::write(&dockerfile, "# AUTORE_WATCH_SYNC_APP_V1\n").unwrap();
        assert!(generated_watch_enabled(tmp.path()));
        assert!(validate_project_name("autore-dev-123-456").is_ok());
        for invalid in ["", "Upper", "bad name", "-leading", "period.name", "a/b"] {
            assert!(
                validate_project_name(invalid).is_err(),
                "accepted {invalid:?}"
            );
        }
    }

    #[test]
    fn nama_project_compose_bawaan_dari_nama_app() {
        let pid = std::process::id();
        assert_eq!(
            nama_project("tes-dari-nol", None).unwrap(),
            format!("autore-dev-tes-dari-nol-{pid}")
        );
        let panjang = "a".repeat(60);
        let id = nama_project(&panjang, None).unwrap();
        assert_eq!(id.len(), 63, "nama harus dipotong agar muat: {id}");
        assert!(id.ends_with(&format!("-{pid}")), "{id}");
        assert!(validate_project_name(&id).is_ok());
    }

    #[test]
    fn nama_project_pilihan_dev_menang_dan_divalidasi() {
        assert_eq!(
            nama_project("tes-dari-nol", Some("cek-app")).unwrap(),
            "cek-app",
            "--project-name menang atas nama folder"
        );
        let e = nama_project("tes-dari-nol", Some("Bad Name")).unwrap_err();
        assert!(e.contains("--project-name"), "saran flag wajib ada: {e}");
    }

    #[test]
    fn compose_watch_memakai_nama_app_sebagai_project_id() {
        let project = tempfile::tempdir().unwrap();
        let mut up_args = Vec::new();
        let pid = std::process::id();
        run_compose_watch_with(
            project.path(),
            ComposeWatchOptions {
                stack: TechStack::Python,
                app_port: 8000,
                requested_port: Some(8301),
                app_name: "tes-dari-nol".to_string(),
                project_name: None,
                no_watch: false,
                health_path: None,
            },
            || Ok(()),
            || {},
            || Ok(Vec::new()),
            |_| true,
            |args, _, _| {
                up_args = args.to_vec();
                Ok(ComposeRunResult::Exited(0))
            },
        )
        .unwrap();
        assert_eq!(
            up_args[2],
            OsString::from(format!("autore-dev-tes-dari-nol-{pid}"))
        );
    }

    #[test]
    fn nama_folder_jadi_nama_aplikasi_huruf_kecil() {
        assert_eq!(
            nama_app(&PathBuf::from("/tmp/Hello-App"), None).unwrap(),
            "hello-app"
        );
        assert_eq!(
            nama_app(&PathBuf::from("/tmp/hello"), Some("nama-lain")).unwrap(),
            "nama-lain",
            "--app-name menang atas nama folder"
        );
    }

    #[test]
    fn nama_tidak_sah_ditolak_sebelum_docker_dipanggil() {
        let e = nama_app(&PathBuf::from("/tmp/my app"), None).unwrap_err();
        assert!(e.contains("--app-name"), "saran --app-name wajib ada: {e}");
    }

    #[test]
    fn stack_dipaksa_flag_menang_atas_deteksi() {
        let kosong = PathBuf::from("/tmp/autore-dev-kosong");
        std::fs::create_dir_all(&kosong).unwrap();
        let e = stack_pilihan(&kosong, None).unwrap_err();
        assert!(e.contains("--stack"), "saran --stack wajib ada: {e}");
        assert!(e.contains("php"), "daftar stack wajib memuat php: {e}");
        let e = stack_pilihan(&kosong, Some("bukan-stack")).unwrap_err();
        assert!(e.contains("php"), "pesan stack salah wajib memuat php: {e}");
        assert_eq!(stack_pilihan(&kosong, Some("go")).unwrap(), TechStack::Go);
        std::fs::remove_dir_all(&kosong).ok();
    }

    #[test]
    fn port_host_yang_terpakai_dilewati() {
        let pertama = cari_port_host(|_| true).unwrap();
        assert!(
            pertama > 8399,
            "rentang dev tidak boleh menabrak ledger 8300-8399"
        );
        let mulai = PORT_AWAL + 1;
        assert_eq!(cari_port_host(|p| p >= mulai), Some(mulai));
        assert_eq!(cari_port_host(|_| false), None);
    }

    #[test]
    fn argv_docker_berbentuk_array_tanpa_shell() {
        let build = ["build", "-t", "web:dev", "."].map(OsString::from);
        assert_eq!(
            build
                .iter()
                .map(|arg| arg.to_string_lossy())
                .collect::<Vec<_>>(),
            ["build", "-t", "web:dev", "."]
        );
        let run = [
            "run",
            "--rm",
            "--name",
            "web-dev",
            "-p",
            "8300:8000",
            "web:dev",
        ]
        .map(OsString::from);
        assert_eq!(
            run.iter()
                .map(|arg| arg.to_string_lossy())
                .collect::<Vec<_>>(),
            [
                "run",
                "--rm",
                "--name",
                "web-dev",
                "-p",
                "8300:8000",
                "web:dev"
            ]
        );
    }

    #[test]
    fn dockerfile_yang_sudah_ada_tidak_ditimpa() {
        let tmp = tempfile::TempDir::new().unwrap();
        std::fs::write(tmp.path().join("Dockerfile"), "FROM scratch\n").unwrap();
        let cfg = InitConfig {
            app_name: "web".into(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8300,
        };
        let dibuat = tulis_pipeline_kurang(tmp.path(), &cfg).unwrap();
        assert_eq!(dibuat, vec![tmp.path().join(".dockerignore")]);
        assert_eq!(
            std::fs::read_to_string(tmp.path().join("Dockerfile")).unwrap(),
            "FROM scratch\n"
        );
    }

    #[test]
    fn compose_watch_args_no_watch_omits_watch_flag() {
        let project = tempfile::tempdir().unwrap();
        let file = project.path().join("compose.yaml");
        let args = compose_watch_args(
            "p",
            project.path(),
            &file,
            &["up", "--build", "--remove-orphans"],
        );
        assert_eq!(args[7], "up");
        assert_eq!(args[8..], ["--build", "--remove-orphans"]);
    }

    #[test]
    fn compose_watch_yaml_no_watch_has_no_develop_block() {
        let project = tempfile::tempdir().unwrap();
        let yaml =
            compose_watch_yaml(project.path(), TechStack::Python, false, true, 8300, 8000).unwrap();
        assert!(!yaml.contains("develop:"), "{yaml}");
        assert!(yaml.contains("\"8300:8000\""), "{yaml}");
    }

    #[test]
    fn run_compose_watch_with_no_watch_skips_version_gate() {
        let project = tempfile::tempdir().unwrap();
        let mut up_args = Vec::new();
        let code = run_compose_watch_with(
            project.path(),
            ComposeWatchOptions {
                stack: TechStack::Python,
                app_port: 8000,
                requested_port: Some(8301),
                app_name: "watch-project".to_string(),
                project_name: None,
                no_watch: true,
                health_path: None,
            },
            || panic!("version gate harus dilewati"),
            || {},
            || Ok(Vec::new()),
            |_| true,
            |args, _, _| {
                up_args = args.to_vec();
                Ok(ComposeRunResult::Exited(0))
            },
        )
        .unwrap();

        assert_eq!(code, 0);
        assert_eq!(up_args[7], "up");
        assert_eq!(up_args[8..], ["--build", "--remove-orphans"]);
    }

    /// Server HTTP kecil untuk tes: menjawab sekali dengan teks mentah.
    fn server_sekali(jawaban: &'static str) -> u16 {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                // Permintaan wajib dibaca dulu: menutup socket dengan data
                // masuk yang belum dibaca membuat kernel mengirim RST, dan
                // klien melihat "connection reset" alih-alih jawaban.
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(jawaban.as_bytes());
                let _ = stream.flush();
            }
        });
        port
    }

    fn jawaban_http(status: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    #[test]
    fn path_health_repo_memakai_healthpath_jenkinsfile() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("Jenkinsfile"),
            "pipeline {\n  environment {\n    healthPath: '/actuator/health'\n  }\n}\n",
        )
        .unwrap();
        assert_eq!(path_health_repo(dir.path()), "/actuator/health");
    }

    #[test]
    fn path_health_repo_fallback_ke_health_tanpa_jenkinsfile() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(path_health_repo(dir.path()), "/health");
    }

    #[test]
    fn path_health_repo_abaikan_healthpath_tidak_sah() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("Jenkinsfile"), "healthPath: 'health'\n").unwrap();
        assert_eq!(
            path_health_repo(dir.path()),
            "/health",
            "path tanpa '/' harus ditolak, bukan dipakai apa adanya"
        );
    }

    #[test]
    fn cek_health_menerima_status_ok_dan_up() {
        for body in ["{\"status\":\"ok\"}", "{\"status\":\"UP\"}"] {
            let port = server_sekali(Box::leak(jawaban_http("200 OK", body).into_boxed_str()));
            let hasil = cek_health_sekali(port, "/health", Duration::from_secs(2));
            assert!(
                matches!(hasil, HasilHealth::Sehat { .. }),
                "body {body} harus sehat, dapat {hasil:?}"
            );
        }
    }

    #[test]
    fn cek_health_menolak_body_down_walau_http_200() {
        let port = server_sekali(Box::leak(
            jawaban_http("200 OK", "{\"status\":\"DOWN\"}").into_boxed_str(),
        ));
        let hasil = cek_health_sekali(port, "/health", Duration::from_secs(2));
        match hasil {
            HasilHealth::BodyTidakSah { status, .. } => assert_eq!(status, 200),
            lain => panic!("200 + DOWN harus BodyTidakSah, dapat {lain:?}"),
        }
    }

    #[test]
    fn cek_health_404_bukan_sehat() {
        let port = server_sekali(Box::leak(
            jawaban_http("404 Not Found", "tidak ada").into_boxed_str(),
        ));
        let hasil = cek_health_sekali(port, "/health", Duration::from_secs(2));
        match hasil {
            HasilHealth::TidakMenjawab { alasan, .. } => {
                assert!(alasan.contains("404"), "{alasan}")
            }
            lain => panic!("404 harus TidakMenjawab, dapat {lain:?}"),
        }
    }

    #[test]
    fn tunggu_health_berhenti_saat_batas_habis_tanpa_server() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let mulai = std::time::Instant::now();
        let hasil = tunggu_health(
            port,
            "/health",
            Duration::from_millis(300),
            Duration::from_millis(50),
        );
        assert!(
            matches!(hasil, HasilHealth::TidakMenjawab { .. }),
            "{hasil:?}"
        );
        assert!(
            mulai.elapsed() < Duration::from_secs(5),
            "pemeriksaan harus berhenti sendiri, bukan menggantung"
        );
    }

    #[test]
    fn tunggu_health_menunggu_container_siap() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(400));
            // Layani SEMUA percobaan, bukan hanya yang pertama: pemeriksa mencoba
            // berulang, dan satu percobaan yang keburu ditutup tidak boleh membuat
            // listener hilang lalu sisanya ditolak (connection refused) — itu yang
            // dulu membuat tes ini gagal acak saat suite berjalan paralel.
            for koneksi in listener.incoming().take(50) {
                let Ok(mut stream) = koneksi else { continue };
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(jawaban_http("200 OK", "{\"status\":\"ok\"}").as_bytes());
                let _ = stream.flush();
            }
        });
        let hasil = tunggu_health(
            port,
            "/health",
            Duration::from_secs(5),
            Duration::from_millis(100),
        );
        assert!(
            matches!(hasil, HasilHealth::Sehat { .. }),
            "app yang siap setelah 400 ms harus lulus, dapat {hasil:?}"
        );
    }
    #[test]
    fn mulai_pemeriksa_health_menunggu_port_sebelum_menghitung_batas() {
        use std::io::{Read, Write};
        use std::sync::mpsc;

        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let (tx, rx) = mpsc::channel();
        mulai_pemeriksa_health(
            port,
            "/health".to_string(),
            Duration::from_millis(300),
            Duration::from_millis(50),
            move |hasil| {
                let _ = tx.send(hasil);
            },
        );
        // "Build" baru selesai setelah jendela 300 ms lewat: pemeriksa tidak
        // boleh menyerah sebelum port dilayani (itu peringatan palsu yang dulu
        // muncul di Go/Java/.NET/PHP saat build pertama lebih lama dari 30 detik).
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(600));
            let listener = std::net::TcpListener::bind(("127.0.0.1", port)).unwrap();
            for koneksi in listener.incoming().take(50) {
                let Ok(mut stream) = koneksi else { continue };
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(jawaban_http("200 OK", "{\"status\":\"ok\"}").as_bytes());
                let _ = stream.flush();
            }
        });
        let hasil = rx
            .recv_timeout(Duration::from_secs(10))
            .expect("pemeriksa harus melapor");
        assert!(
            matches!(hasil, HasilHealth::Sehat { .. }),
            "dapat {hasil:?}"
        );
    }

    #[test]
    fn tunggu_port_terbuka_menyerah_saat_batas_habis() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        let mulai = std::time::Instant::now();
        assert!(!tunggu_port_terbuka(
            port,
            Duration::from_millis(200),
            Duration::from_millis(50),
        ));
        assert!(
            mulai.elapsed() < Duration::from_secs(5),
            "harus berhenti sendiri saat batas habis"
        );
    }
}

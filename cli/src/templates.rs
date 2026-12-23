use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TechStack {
    Python,
    NodeJs,
    Java,
    Go,
    DotNet,
    Php,
}

impl TechStack {
    pub fn all() -> Vec<TechStack> {
        vec![
            TechStack::Python,
            TechStack::NodeJs,
            TechStack::Java,
            TechStack::Go,
            TechStack::DotNet,
            TechStack::Php,
        ]
    }

    pub fn from_str_loose(s: &str) -> Option<TechStack> {
        match s.trim().to_lowercase().as_str() {
            "python" | "py" => Some(TechStack::Python),
            "nodejs" | "node" | "js" | "javascript" => Some(TechStack::NodeJs),
            "java" | "spring" | "maven" => Some(TechStack::Java),
            "go" | "golang" => Some(TechStack::Go),
            "dotnet" | "net" | "csharp" | "cs" | ".net" => Some(TechStack::DotNet),
            "php" | "laravel" | "symfony" => Some(TechStack::Php),
            _ => None,
        }
    }

    pub fn default_port(&self) -> u16 {
        match self {
            TechStack::Python => 8000,
            TechStack::NodeJs => 3000,
            TechStack::Java => 8080,
            TechStack::Go => 8080,
            TechStack::DotNet => 8080,
            TechStack::Php => 8080,
        }
    }
}

impl fmt::Display for TechStack {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TechStack::Python => write!(f, "Python (3.12-slim)"),
            TechStack::NodeJs => write!(f, "Node.js (20-alpine)"),
            TechStack::Java => write!(f, "Java (Eclipse Temurin 21)"),
            TechStack::Go => write!(f, "Go (1.22-alpine multi-stage)"),
            TechStack::DotNet => write!(f, ".NET (ASP.NET runtime, versi ikut proyek)"),
            TechStack::Php => write!(f, "PHP (8.3, Apache)"),
        }
    }
}

#[derive(Debug, Clone)]
pub struct InitConfig {
    pub app_name: String,
    pub stack: TechStack,
    pub app_port: u16,
    pub deploy_port: u16,
}

/// Tag image .NET bila proyek tidak menyebut versinya; .NET 10 = LTS terbaru.
pub const VERSI_DOTNET_BAWAAN: &str = "10.0";

/// Tag image .NET (`10.0`, `8.0`, `3.1`, ...) dari `<TargetFramework>` di proyek
/// `*.csproj` / `*.fsproj` di `dir`. `None` bila tidak ada proyek .NET, atau
/// targetnya tidak bisa dibangun di Linux (`net48`, `net8.0-windows`).
/// Beberapa TFM (`net8.0;net10.0`) -> ambil yang tertinggi.
pub fn versi_dotnet_dari(dir: &Path) -> Option<String> {
    fn tag(tfm: &str) -> Option<(u32, u32)> {
        let t = tfm.trim().to_lowercase();
        if t.is_empty() || t.contains("-windows") {
            return None;
        }
        let inti = t.split('-').next().unwrap_or("");
        if let Some(v) = inti.strip_prefix("netcoreapp") {
            let (a, b) = v.split_once('.').unwrap_or((v, "0"));
            return Some((a.parse().ok()?, b.parse().ok()?));
        }
        let v = inti.strip_prefix("net")?;
        if v.starts_with("standard") {
            return None;
        }
        // Ada titik = .NET 5+ (net10.0, net8.0). Tanpa titik = .NET Framework
        // (net48, net472) yang tidak punya image Linux.
        let (a, b) = v.split_once('.')?;
        let (a, b) = (a.parse::<u32>().ok()?, b.parse::<u32>().ok()?);
        (a >= 5).then_some((a, b))
    }

    fn cari_proyek(dir: &Path, kedalaman: u8) -> Vec<PathBuf> {
        let mut hasil = Vec::new();
        let Ok(isi) = fs::read_dir(dir) else {
            return hasil;
        };
        for entri in isi.flatten() {
            let p = entri.path();
            let nama = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if p.is_file() && (nama.ends_with(".csproj") || nama.ends_with(".fsproj")) {
                hasil.push(p);
            } else if p.is_dir()
                && kedalaman > 0
                && !matches!(nama, "bin" | "obj" | ".git" | "node_modules")
            {
                hasil.extend(cari_proyek(&p, kedalaman - 1));
            }
        }
        hasil
    }

    let mut tertinggi: Option<(u32, u32)> = None;
    for proyek in cari_proyek(dir, 3) {
        let Ok(teks) = fs::read_to_string(&proyek) else {
            continue;
        };
        let mut sisa = teks.as_str();
        while let Some(pos) = sisa.find("<TargetFramework") {
            sisa = &sisa[pos + "<TargetFramework".len()..];
            let Some(awal) = sisa.find('>') else { break };
            let isi = &sisa[awal + 1..];
            let Some(akhir) = isi.find('<') else { break };
            for tfm in isi[..akhir].split(';') {
                if let Some(k) = tag(tfm) {
                    tertinggi = Some(match tertinggi {
                        Some(lama) if lama >= k => lama,
                        _ => k,
                    });
                }
            }
            sisa = &isi[akhir..];
        }
    }
    tertinggi.map(|(a, b)| format!("{a}.{b}"))
}

pub fn render_dockerfile(cfg: &InitConfig) -> String {
    render_dockerfile_versi(cfg, VERSI_DOTNET_BAWAAN)
}

/// Seperti `render_dockerfile`, tapi untuk .NET versi image-nya mengikuti
/// `<TargetFramework>` proyek di `dir` (app 10 dapat image 10, app 8 dapat 8).
pub fn render_dockerfile_untuk(cfg: &InitConfig, dir: &Path) -> String {
    match cfg.stack {
        TechStack::DotNet => render_dockerfile_versi(
            cfg,
            &versi_dotnet_dari(dir).unwrap_or_else(|| VERSI_DOTNET_BAWAAN.to_string()),
        ),
        _ => render_dockerfile(cfg),
    }
}

fn render_dockerfile_versi(cfg: &InitConfig, versi_dotnet: &str) -> String {
    let versi = versi_dotnet;
    match cfg.stack {
        TechStack::Python => format!(
            r#"# Generated by Autore CLI — Multi-stage Python Dockerfile (Auto-detect entrypoint)
# AUTORE_WATCH_SYNC_APP_V1
FROM python:3.12-slim AS test
WORKDIR /app
COPY . .
RUN --mount=type=cache,target=/root/.cache/pip if [ -f requirements.txt ]; then pip install -r requirements.txt; \
    elif [ -f pyproject.toml ]; then pip install .; fi
RUN if find . -maxdepth 3 \( -name 'test_*.py' -o -name '*_test.py' \) | grep -q .; then \
        python -m unittest discover -v; \
    else \
        python -m compileall -q .; \
    fi

FROM python:3.12-slim
WORKDIR /app
# Tambal paket OS dari repo security. Base `python:3.12-slim` masih membawa apt
# 3.0.3, dan CVE-2026-109518 sudah punya perbaikan (3.0.4 di trixie-security),
# sehingga gerbang Trivy memblokir image. Hanya stage ini yang dikirim, jadi
# menambal di stage `test` tidak menolong. Tanpa pin versi: `upgrade` ikut
# membawa perbaikan berikutnya tanpa perlu menyunting template lagi.
# Cache-bust dari pipeline: Jenkins mengisi ARG ini dengan nomor build, jadi
# nilai berubah tiap build dan cache layer di bawahnya batal — `apt-get upgrade`
# benar-benar dieksekusi ulang. Tanpa ini image memakai layer cache berhari-hari
# lalu (terukur: zlib1g 1+b1, 2 CVE HIGH) dan gerbang Trivy kembali merah.
# Harus mendahului COPY kode: kalau tidak, tiap perubahan kode membatalkan cache
# layer apt dan `apt-get upgrade` (jaringan + dpkg) jalan ulang di tiap rebuild.
ARG AUTORE_APT_REFRESH=0
RUN apt-get update \
    && apt-get -y upgrade \
    && rm -rf /var/lib/apt/lists/*
RUN useradd --system --no-create-home appuser
COPY --from=test /usr/local /usr/local
COPY --from=test /app /app
# AUTORE_WATCH_SYNC_APP_V1
RUN chown -R appuser:appuser /app
USER appuser
EXPOSE {port}
CMD ["sh", "-c", "if [ -f app.py ]; then exec python app.py; elif [ -f main.py ]; then exec python main.py; elif [ -f run.py ]; then exec python run.py; elif [ -f manage.py ]; then exec python manage.py runserver 0.0.0.0:{port}; else echo 'Entrypoint Python tidak ditemukan (app.py / main.py / run.py / manage.py)' >&2; exit 1; fi"]
"#,
            port = cfg.app_port
        ),
        TechStack::NodeJs => format!(
            r#"# Generated by Autore CLI — Multi-stage Node.js Dockerfile (Auto-detect entrypoint)
# AUTORE_WATCH_SYNC_APP_V1
FROM node:20-alpine AS test
WORKDIR /app
COPY . .
RUN --mount=type=cache,target=/root/.npm if [ -f package-lock.json ]; then npm ci; elif [ -f package.json ]; then npm install; fi
RUN if [ -f package.json ]; then npm run build --if-present && npm test --if-present; fi

FROM node:20-alpine
WORKDIR /app
COPY --from=test /app /app
ENV PORT={port}
# AUTORE_WATCH_SYNC_APP_V1
RUN chown -R node:node /app
USER node
EXPOSE {port}
CMD ["sh", "-c", "if [ -f package.json ] && node -e \"const p=require('./package.json'); process.exit(p.scripts && p.scripts.start ? 0 : 1)\"; then exec npm start; elif [ -f dist/main.js ]; then exec node dist/main.js; elif [ -f dist/index.js ]; then exec node dist/index.js; elif [ -f server.js ]; then exec node server.js; elif [ -f index.js ]; then exec node index.js; elif [ -f app.js ]; then exec node app.js; else echo 'Entrypoint Node.js tidak ditemukan (npm start / server.js / index.js / app.js)' >&2; exit 1; fi"]
"#,
            port = cfg.app_port
        ),
        TechStack::Java => format!(
            r#"# Generated by Autore CLI — Multi-stage Java 21 Dockerfile (Auto-detect Maven / Gradle / JDK polos)
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY . .
RUN --mount=type=cache,target=/root/.m2 --mount=type=cache,target=/root/.gradle mkdir -p /out && \
    if [ -f pom.xml ]; then \
        mvn -B test package && cp target/*.jar /out/app.jar; \
    elif [ -f gradlew ]; then \
        chmod +x gradlew && ./gradlew test bootJar --no-daemon && cp build/libs/*.jar /out/app.jar; \
    elif [ -f Main.java ]; then \
        javac -d /out Main.java; \
    else \
        echo "Tidak ada pom.xml / gradlew / Main.java di folder ini" >&2 && exit 1; \
    fi

FROM eclipse-temurin:21-jre-jammy
WORKDIR /app
COPY --from=build /out /app
# Tambal paket OS di stage runtime (hanya stage ini yang dikirim & dipindai Trivy).
# Terukur: tanpa ini, apt bawaan punya CVE-2026-109518 HIGH (2.4.14 -> 2.4.15ubuntu0.1).
# Cache-bust dari pipeline: Jenkins mengisi ARG ini dengan nomor build, jadi
# nilai berubah tiap build dan cache layer di bawahnya batal — `apt-get upgrade`
# benar-benar dieksekusi ulang. Tanpa ini image memakai layer cache berhari-hari
# lalu (terukur: zlib1g 1+b1, 2 CVE HIGH) dan gerbang Trivy kembali merah.
ARG AUTORE_APT_REFRESH=0
RUN apt-get update \
    && apt-get -y upgrade \
    && rm -rf /var/lib/apt/lists/*
RUN useradd --system --no-create-home appuser
USER appuser
EXPOSE {port}
CMD ["sh", "-c", "if [ -f app.jar ]; then exec java -jar app.jar; elif [ -f Main.class ]; then exec java -cp /app Main; else echo 'Artefak Java tidak ditemukan di /app' >&2; exit 1; fi"]
"#,
            port = cfg.app_port
        ),
        TechStack::Go => format!(
            r#"# Generated by Autore CLI — Multi-stage Go Dockerfile (Auto-detect module / cmd)
# Toolchain 1.27 (bukan 1.22): stdlib Go 1.22 terukur punya 26 CVE HIGH/CRITICAL
# (CVE-2025-68121 CRITICAL crypto/tls; perbaikannya baru ada di 1.27.x). Tag minor
# sengaja tidak di-pin ke patch supaya perbaikan CVE berikutnya ikut terbawa.
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build --mount=type=cache,target=/go/pkg/mod if [ -f go.mod ]; then \
        go test ./... && \
        if [ -d ./cmd/server ]; then CGO_ENABLED=0 go build -o /out/app ./cmd/server; \
        elif [ -d ./cmd/api ]; then CGO_ENABLED=0 go build -o /out/app ./cmd/api; \
        else CGO_ENABLED=0 go build -o /out/app .; fi; \
    else \
        CGO_ENABLED=0 go build -o /out/app *.go; \
    fi

# alpine 3.21, bukan 3.20: 3.20 sudah EOL sehingga Trivy menandai image tanpa
# perbaikan keamanan. 3.21 terukur bersih untuk paket OS-nya.
FROM alpine:3.21
WORKDIR /app
COPY --from=build /out/app /app/app
RUN adduser -D -H appuser
USER appuser
EXPOSE {port}
ENTRYPOINT ["/app/app"]
"#,
            port = cfg.app_port
        ),
        TechStack::DotNet => format!(
            r#"# Generated by Autore CLI — Multi-stage .NET Dockerfile (Auto-detect *.csproj / *.fsproj)
# AUTORE_WATCH_SYNC_APP_V1
FROM mcr.microsoft.com/dotnet/sdk:{versi} AS test
WORKDIR /src
ENV DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
COPY . .
RUN --mount=type=cache,target=/root/.nuget/packages proyek="$(ls *.csproj *.fsproj 2>/dev/null | head -1)"; \
    if [ -z "$proyek" ]; then \
        proyek="$(find . -name '*.csproj' -o -name '*.fsproj' | grep -v '/obj/' | head -1)"; \
    fi; \
    if [ -z "$proyek" ]; then echo 'Tidak ada *.csproj / *.fsproj di folder ini' >&2; exit 1; fi; \
    dotnet publish "$proyek" -c Release -o /out

# aspnet (bukan sdk) di stage runtime: hanya runtime + ASP.NET yang dikirim,
# dan hanya stage ini yang dipindai Trivy. Tag minor tidak dipin ke patch
# supaya perbaikan CVE berikutnya ikut terbawa.
FROM mcr.microsoft.com/dotnet/aspnet:{versi}
WORKDIR /app
# Tambal paket OS di stage runtime (pola yang sama dengan template Java/Python):
# tanpa ini paket bawaan image tetap versi lama dan gerbang Trivy bisa merah.
# Cache-bust dari pipeline: Jenkins mengisi ARG ini dengan nomor build, jadi
# cache layer di bawahnya batal dan `apt-get upgrade` benar-benar dijalankan ulang.
# Harus mendahului COPY kode supaya perubahan kode tidak membatalkan cache apt.
ARG AUTORE_APT_REFRESH=0
RUN apt-get update \
    && apt-get -y upgrade \
    && rm -rf /var/lib/apt/lists/*
# Port aplikasi di dalam container dibaca aplikasi dari env ini (lihat Program.cs
# pada `--kode contoh`), jadi appPort dan EXPOSE selalu sinkron.
ENV ASPNETCORE_URLS=http://+:{port}
COPY --from=test /out /app
# AUTORE_WATCH_SYNC_APP_V1
RUN useradd --system --no-create-home appuser && chown -R appuser:appuser /app
USER appuser
EXPOSE {port}
CMD ["sh", "-c", "dll=$(ls /app/*.dll 2>/dev/null | grep -v '\\.ref\\.' | head -1); if [ -n \"$dll\" ]; then exec dotnet \"$dll\"; else echo 'Artefak .NET tidak ditemukan di /app' >&2; exit 1; fi"]
"#,
            port = cfg.app_port
        ),
        TechStack::Php => format!(
            r#"# Generated by Autore CLI — Multi-stage PHP Dockerfile (composer + Apache)
# AUTORE_WATCH_SYNC_APP_V1
FROM composer:2 AS vendor
WORKDIR /src
COPY . .
# --no-scripts: repo aplikasi tidak menjalankan kodenya sendiri saat build image.
RUN --mount=type=cache,target=/root/.cache/composer if [ -f composer.json ]; then \
        composer install --no-dev --no-interaction --no-progress --prefer-dist --no-scripts; \
    fi

# Dua hal di level image, supaya aplikasi tidak perlu tahu detail Apache:
# document root pindah ke public/ (pola Symfony/Laravel), dan request yang bukan
# berkas nyata jatuh ke index.php — rute seperti /health jadi dijawab aplikasi
# tanpa .htaccess dari repo. Listen pindah ke {port} karena proses berjalan
# sebagai www-data (non-root) dan port <1024 butuh root.
FROM php:8.3-apache
WORKDIR /var/www/html
RUN apt-get update \
    && apt-get -y upgrade \
    && rm -rf /var/lib/apt/lists/* \
    && printf '%s\n' \
       '<Directory /var/www/html/public>' \
       '    AllowOverride None' \
       '    FallbackResource /index.php' \
       '</Directory>' > /etc/apache2/conf-available/autore-fallback.conf \
    && a2enconf autore-fallback
ENV APACHE_DOCUMENT_ROOT=/var/www/html/public
RUN sed -ri -e 's!/var/www/html!${{APACHE_DOCUMENT_ROOT}}!g' /etc/apache2/sites-available/*.conf \
    && sed -ri -e 's!^Listen 80$!Listen {port}!g' /etc/apache2/ports.conf \
    && sed -ri -e 's!:80>!:{port}>!g' /etc/apache2/sites-available/*.conf
COPY --from=vendor /src /var/www/html
# AUTORE_WATCH_SYNC_APP_V1
RUN chown -R www-data:www-data /var/www/html
USER www-data
EXPOSE {port}
CMD ["apache2-foreground"]
"#,
            port = cfg.app_port
        ),
    }
}

pub fn render_dockerignore() -> &'static str {
    r#"# Generated by Autore CLI — Prevent secrets & build artifacts from entering Docker image
.git
.gitignore
.env
.env.*
*.secret
*.pem
*.key
*.p12
__pycache__/
*.py[cod]
node_modules/
target/
.venv/
venv/
.superpowers/
Jenkinsfile
"#
}

/// `staging_port` datang dari ledger lingkungan (bukan port registry), supaya
/// container pertama yang dibangun pipeline langsung berstatus staging dan
/// menunggu persetujuan promotion, bukan production tanpa gate.
#[allow(dead_code)] // dipakai tes; jalur produksi memakai versi ber-health
pub fn render_jenkinsfile(cfg: &InitConfig, staging_port: u16) -> String {
    render_jenkinsfile_dengan_health(cfg, staging_port, PATH_HEALTH_BAWAAN)
}

/// Versi yang menerima path health aplikasi. Pipeline memakai path ini apa adanya
/// (mis. `/actuator/health` untuk Spring Boot), sehingga aplikasi tidak wajib
/// menambah route `/health` hanya demi lolos gate deploy.
pub fn render_jenkinsfile_dengan_health(
    cfg: &InitConfig,
    staging_port: u16,
    health_path: &str,
) -> String {
    format!(
        r#"// Generated by Autore CLI — Standard DevSecOps Pipeline for {app_name}
// Authoritative 10-Stage Fail-Closed / Default-Deny pipeline via Trusted Shared Library.
// Security scanner (/usr/local/bin/autore, root-owned) & runtime UID != 0 check
// are enforced centrally by vars/autorePipeline.groovy on the Jenkins controller.
// Push pertama membangun staging; production hanya lewat persetujuan promotion.
@Library('autore') _
autorePipeline(
    appName: '{app_name}',
    appPort: {app_port},
    deployPort: {staging_port},
    deployName: '{app_name}-staging',
    releaseEnvironment: 'staging',
    healthPath: '{health_path}'
)
"#,
        app_name = cfg.app_name,
        app_port = cfg.app_port,
        staging_port = staging_port,
        health_path = health_path,
    )
}

/// Path health bawaan kalau kode aplikasi tidak menyebut path yang dikenal.
pub const PATH_HEALTH_BAWAAN: &str = "/health";

pub const RESERVED_INFRA_PORTS: &[(u16, &str)] = &[
    (5000, "Nexus Docker Registry"),
    (8080, "Jenkins Controller"),
    (8082, "Nexus Web UI"),
    (9000, "SonarQube Server"),
];

pub fn validate_deploy_port(port: u16) -> Result<(), String> {
    if port < 1024 {
        return Err(format!(
            "Port deploy {port} terlalu rendah (gunakan port >= 1024 agar tidak butuh root)"
        ));
    }
    for (reserved, service) in RESERVED_INFRA_PORTS {
        if port == *reserved {
            return Err(format!(
                "Port {port} sudah dipakai oleh infrastruktur CI/CD ({service}). Pilih port lain di rentang ledger (contoh: 8310, 8311)"
            ));
        }
    }
    Ok(())
}

/// Nama organisasi GitHub: lebih longgar dari nama aplikasi (boleh huruf besar
/// dan titik), tetap satu elemen argv yang aman.
pub fn validate_org_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > 39 {
        return Err("Nama organisasi wajib 1-39 karakter".into());
    }
    let mut chars = name.chars();
    let first = chars.next().unwrap();
    if !first.is_ascii_alphanumeric() {
        return Err("Nama organisasi harus diawali huruf atau angka".into());
    }
    if !chars.all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.') {
        return Err("Nama organisasi hanya boleh berisi huruf, angka, '-', '_', atau '.'".into());
    }
    Ok(())
}

pub fn validate_app_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > 63 {
        return Err(
            "Nama aplikasi wajib diisi (1-63 karakter, huruf kecil, angka, '-', atau '_')".into(),
        );
    }
    let mut chars = name.chars();
    let first = chars.next().unwrap();
    if !first.is_ascii_lowercase() && !first.is_ascii_digit() {
        return Err("Nama aplikasi harus diawali huruf kecil (a-z) atau angka (0-9)".into());
    }
    if !chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_') {
        return Err(
            "Nama aplikasi hanya boleh berisi huruf kecil (a-z), angka (0-9), '-', atau '_'".into(),
        );
    }
    Ok(())
}

#[allow(dead_code)]
pub fn generate_project_files(cfg: &InitConfig, output_dir: &Path) -> Result<Vec<PathBuf>, String> {
    generate_project_files_with(cfg, output_dir, false, cfg.deploy_port)
}

/// Buat hanya file pipeline yang belum ada; file kustom repo tidak pernah ditimpa.
#[allow(dead_code)] // dipakai tes; jalur produksi memakai versi ber-health
pub fn ensure_missing_pipeline_files(
    cfg: &InitConfig,
    output_dir: &Path,
    staging_port: u16,
) -> Result<Vec<PathBuf>, String> {
    ensure_missing_pipeline_files_dengan_health(cfg, output_dir, staging_port, PATH_HEALTH_BAWAAN)
}

/// Sama seperti `ensure_missing_pipeline_files`, tapi Jenkinsfile yang dibuat
/// memakai `health_path` milik aplikasi (bukan selalu `/health`).
pub fn ensure_missing_pipeline_files_dengan_health(
    cfg: &InitConfig,
    output_dir: &Path,
    staging_port: u16,
    health_path: &str,
) -> Result<Vec<PathBuf>, String> {
    use std::io::Write;

    validate_app_name(&cfg.app_name)?;
    validate_deploy_port(cfg.deploy_port)?;
    validate_deploy_port(staging_port)?;
    fs::create_dir_all(output_dir)
        .map_err(|e| format!("Gagal membuat direktori '{}': {e}", output_dir.display()))?;

    let targets = [
        ("Dockerfile", render_dockerfile_untuk(cfg, output_dir)),
        (
            "Jenkinsfile",
            render_jenkinsfile_dengan_health(cfg, staging_port, health_path),
        ),
        (".dockerignore", render_dockerignore().to_string()),
        (BERKAS_VERSI, format!("{VERSI_AWAL}\n")),
    ];
    let mut created = Vec::new();
    for (name, content) in targets {
        let path = output_dir.join(name);
        let mut file = match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && path.is_file() => continue,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                hapus_file_baru(&created);
                return Err(format!("'{}' sudah ada tapi bukan file", path.display()));
            }
            Err(e) => {
                hapus_file_baru(&created);
                return Err(format!("Gagal membuat '{}': {e}", path.display()));
            }
        };
        if let Err(e) = file.write_all(content.as_bytes()) {
            let _ = fs::remove_file(&path);
            hapus_file_baru(&created);
            return Err(format!("Gagal menulis '{}': {e}", path.display()));
        }
        created.push(path);
    }
    Ok(created)
}

/// Samakan angka `deployPort:` di Jenkinsfile yang sudah ada dengan port yang
/// dipesan server. Jenkinsfile buatan `autore init` di mesin lain membawa port
/// milik ledger mesin itu, jadi bisa bentrok dengan app lain di server ini.
///
/// `Ok(Some(lama))` bila angkanya diganti, `Ok(None)` bila sudah cocok atau
/// barisnya tidak ada (pipeline kustom yang tidak memakai parameter itu).
pub fn selaraskan_deploy_port(
    jenkinsfile: &Path,
    staging_port: u16,
) -> Result<Option<u16>, String> {
    let isi = match fs::read_to_string(jenkinsfile) {
        Ok(isi) => isi,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Gagal membaca '{}': {e}", jenkinsfile.display())),
    };

    let kunci = "deployPort:";
    let mut lama = None;
    let mut hasil = String::with_capacity(isi.len() + 8);
    for baris in isi.lines() {
        let mut baris_baru = baris.to_string();
        if let Some(pos) = baris.find(kunci) {
            let setelah = &baris[pos + kunci.len()..];
            let spasi = setelah.len() - setelah.trim_start().len();
            let sisa = &setelah[spasi..];
            let digit = sisa.chars().take_while(char::is_ascii_digit).count();
            if digit > 0 {
                if let Ok(angka) = sisa[..digit].parse::<u16>() {
                    if angka != staging_port {
                        lama = Some(angka);
                        baris_baru = format!(
                            "{}{}{}{}",
                            &baris[..pos + kunci.len() + spasi],
                            staging_port,
                            &sisa[digit..],
                            ""
                        );
                    }
                }
            }
        }
        hasil.push_str(&baris_baru);
        hasil.push('\n');
    }

    if lama.is_some() {
        fs::write(jenkinsfile, hasil)
            .map_err(|e| format!("Gagal menulis '{}': {e}", jenkinsfile.display()))?;
    }
    Ok(lama)
}

fn hapus_file_baru(paths: &[PathBuf]) {
    for path in paths {
        let _ = fs::remove_file(path);
    }
}

pub fn generate_project_files_with(
    cfg: &InitConfig,
    output_dir: &Path,
    force: bool,
    staging_port: u16,
) -> Result<Vec<PathBuf>, String> {
    generate_project_files_dengan_health(cfg, output_dir, force, staging_port, PATH_HEALTH_BAWAAN)
}

/// Sama seperti `generate_project_files_with`, tapi Jenkinsfile memakai `health_path`.
pub fn generate_project_files_dengan_health(
    cfg: &InitConfig,
    output_dir: &Path,
    force: bool,
    staging_port: u16,
    health_path: &str,
) -> Result<Vec<PathBuf>, String> {
    validate_app_name(&cfg.app_name)?;
    validate_deploy_port(cfg.deploy_port)?;
    validate_deploy_port(staging_port)?;
    fs::create_dir_all(output_dir)
        .map_err(|e| format!("Gagal membuat direktori '{}': {}", output_dir.display(), e))?;

    let dockerfile_path = output_dir.join("Dockerfile");
    let jenkinsfile_path = output_dir.join("Jenkinsfile");
    let dockerignore_path = output_dir.join(".dockerignore");
    let versi_path = output_dir.join(BERKAS_VERSI);
    let targets = [
        (&dockerfile_path, render_dockerfile_untuk(cfg, output_dir)),
        (
            &jenkinsfile_path,
            render_jenkinsfile_dengan_health(cfg, staging_port, health_path),
        ),
        (&dockerignore_path, render_dockerignore().to_string()),
        (&versi_path, format!("{VERSI_AWAL}\n")),
    ];

    if !force {
        for (path, _) in &targets {
            if path.exists() {
                return Err(format!(
                    "File '{}' sudah ada (gunakan --force untuk menimpa). Aplikasi lama yang sudah punya Dockerfile/Jenkinsfile sendiri lebih baik disambungkan dengan `autore connect --repo <url>`, yang memakai berkas kustomnya apa adanya",
                    path.display(),
                ));
            }
        }
    }

    for (path, content) in &targets {
        fs::write(path, content)
            .map_err(|e| format!("Gagal menulis '{}': {}", path.display(), e))?;
    }

    Ok(vec![
        dockerfile_path,
        jenkinsfile_path,
        dockerignore_path,
        versi_path,
    ])
}

/// Versi awal aplikasi baru. Gerbang versi membaca berkas `VERSION`; tanpa berkas
/// ini aplikasi lahir tanpa versi dan gerbangnya dilaporkan "dilewati", jadi
/// promosi production tidak pernah punya angka untuk dibandingkan. Ditulis sebagai
/// bagian scaffold supaya setiap aplikasi baru langsung punya versi.
pub const VERSI_AWAL: &str = "0.1.0";

/// Nama berkas versi yang dibaca `scripts/ci-cek-versi.py` dan `cli/src/pindai.rs`.
pub const BERKAS_VERSI: &str = "VERSION";

/// Kode contoh minimal yang langsung bisa dibuka (endpoint `/` + `/health`).
/// Isinya sama dengan yang dipakai sandbox, jadi satu sumber kebenaran.
pub const CONTOH_APP_PY: &str = include_str!("../../sandbox/dummy-app/app.py");
// Contoh tes untuk developer: mengetuk aplikasi dari luar (HTTP), bukan
// mengimpor isi `app.py`. Dengan begitu contoh ini tetap hijau walau developer
// menulis ulang aplikasinya — satu-satunya hal yang diuji adalah kontrak yang
// juga dipakai gate deploy: `python app.py` jalan dan `/health` menjawab ok.
pub const CONTOH_TEST_PY: &str = include_str!("../../sandbox/contoh-kontrak/test_app.py");

/// Contoh Node.js juga datang dari sandbox supaya tidak ada dua versi contoh.
/// `package.json`-nya memakai `npm start` + `npm test` (`node --test`), jadi
/// Dockerfile hasil generate langsung menemukan entrypoint dan menjalankan tes.
pub const CONTOH_PACKAGE_JSON: &str = include_str!("../../sandbox/dummy-app-node/package.json");
pub const CONTOH_APP_JS: &str = include_str!("../../sandbox/dummy-app-node/app.js");
pub const CONTOH_TEST_JS: &str = include_str!("../../sandbox/dummy-app-node/test.js");

/// Contoh Java: satu berkas, tanpa Maven/Gradle, langsung menjawab `/` & `/health`.
/// Dockerfile hasil generate punya cabang `Main.java` khusus untuk bentuk ini.
pub const CONTOH_MAIN_JAVA: &str = include_str!("../../sandbox/dummy-app-java/Main.java");

/// Contoh Go: `go.mod` bikin Dockerfile memakai cabang `go test ./...` + `go build .`,
/// jadi tesnya benar-benar jalan sebelum image jadi.
pub const CONTOH_GO_MOD: &str = include_str!("../../sandbox/dummy-app-go/go.mod");
pub const CONTOH_MAIN_GO: &str = include_str!("../../sandbox/dummy-app-go/main.go");
pub const CONTOH_MAIN_TEST_GO: &str = include_str!("../../sandbox/dummy-app-go/main_test.go");

/// Contoh PHP: `public/index.php` menjawab `/` & `/health`. Dockerfile hasil
/// generate menaruh document root di `public/`, jadi contoh dan image sepakat.
pub const CONTOH_COMPOSER_JSON: &str = include_str!("../../sandbox/dummy-app-php/composer.json");
pub const CONTOH_INDEX_PHP: &str = include_str!("../../sandbox/dummy-app-php/public/index.php");

pub const CONTOH_PROGRAM_DOTNET: &str = include_str!("../../sandbox/dummy-app-dotnet/Program.cs");
pub const CONTOH_CSPROJ: &str = include_str!("../../sandbox/dummy-app-dotnet/Api.csproj");

const GITIGNORE_PYTHON: &str = "__pycache__/\n*.py[cod]\n.venv/\n";
const GITIGNORE_NODE_JS: &str = "node_modules/\nnpm-debug.log*\nyarn-debug.log*\nyarn-error.log*\n";
const GITIGNORE_JAVA: &str = "*.class\ntarget/\nbuild/\n";
const GITIGNORE_GO: &str = "/autore\n*.test\n";
const GITIGNORE_DOTNET: &str = "bin/\nobj/\n";
const GITIGNORE_PHP: &str = "/vendor/\ncomposer.phar\n";

/// Berkas contoh per stack. Semua stack punya contoh yang langsung jalan (endpoint
/// `/` + `/health` di port bawaan stack); tanpa itu, `--kode contoh` menulis folder
/// kosong dan tahap deploy selalu ditolak.
fn berkas_contoh(stack: TechStack) -> &'static [(&'static str, &'static str)] {
    match stack {
        TechStack::Python => &[
            ("app.py", CONTOH_APP_PY),
            ("test_app.py", CONTOH_TEST_PY),
            (".gitignore", GITIGNORE_PYTHON),
        ],
        TechStack::NodeJs => &[
            ("package.json", CONTOH_PACKAGE_JSON),
            ("app.js", CONTOH_APP_JS),
            ("test.js", CONTOH_TEST_JS),
            (".gitignore", GITIGNORE_NODE_JS),
        ],
        TechStack::Java => &[
            ("Main.java", CONTOH_MAIN_JAVA),
            (".gitignore", GITIGNORE_JAVA),
        ],
        TechStack::Go => &[
            ("go.mod", CONTOH_GO_MOD),
            ("main.go", CONTOH_MAIN_GO),
            ("main_test.go", CONTOH_MAIN_TEST_GO),
            (".gitignore", GITIGNORE_GO),
        ],
        TechStack::DotNet => &[
            ("Api.csproj", CONTOH_CSPROJ),
            ("Program.cs", CONTOH_PROGRAM_DOTNET),
            (".gitignore", GITIGNORE_DOTNET),
        ],
        TechStack::Php => &[
            ("composer.json", CONTOH_COMPOSER_JSON),
            ("public/index.php", CONTOH_INDEX_PHP),
            (".gitignore", GITIGNORE_PHP),
        ],
    }
}

/// Tulis kode contoh ke folder project supaya tahap deploy tidak ditolak karena
/// folder kosong. File yang sudah ada TIDAK ditimpa.
pub fn tulis_kode_contoh(dir: &Path, stack: TechStack) -> std::io::Result<Vec<&'static str>> {
    let mut dibuat = Vec::new();
    for (nama, isi) in berkas_contoh(stack) {
        let tujuan = dir.join(nama);
        // Contoh PHP menulis `public/index.php`, jadi folder induknya ikut dibuat.
        if let Some(induk) = tujuan.parent() {
            fs::create_dir_all(induk)?;
        }
        let mut file = match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tujuan)
        {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        };
        std::io::Write::write_all(&mut file, isi.as_bytes())?;
        dibuat.push(*nama);
    }
    Ok(dibuat)
}

#[cfg(test)]
mod zona_contoh {
    /// Contoh kode harus menyebut sendiri apa yang boleh dan tidak boleh dihapus;
    /// tanpa penanda itu orang menghapus kerangka server lalu bingung gate gagal.
    #[test]
    fn contoh_kode_memuat_penanda_zona() {
        for (nama, isi) in [
            ("app.py", super::CONTOH_APP_PY),
            ("app.js", super::CONTOH_APP_JS),
        ] {
            assert!(
                isi.contains("JANGAN DIHAPUS"),
                "{nama} harus menandai bagian yang wajib dipertahankan"
            );
            assert!(
                isi.contains("BOLEH DIGANTI / DIHAPUS"),
                "{nama} harus menandai bagian yang boleh diubah"
            );
            for zona in ["ZONA 1", "ZONA 2", "ZONA 3"] {
                assert!(isi.contains(zona), "{nama} harus memuat penanda {zona}");
            }
        }
        // Berkas tes, kebalikannya: build tetap hijau tanpa berkas ini, jadi
        // penandanya "BOLEH" — bukan "JANGAN".
        for (nama, isi) in [
            ("test_app.py", super::CONTOH_TEST_PY),
            ("test.js", super::CONTOH_TEST_JS),
        ] {
            assert!(
                isi.contains("BOLEH DIGANTI"),
                "{nama} harus menandai bahwa berkasnya boleh diganti atau dihapus"
            );
        }
    }
}

#[cfg(test)]
mod tes_port_jenkinsfile {
    use super::selaraskan_deploy_port;
    use std::fs;

    fn tmp() -> tempfile::TempDir {
        tempfile::TempDir::new().unwrap()
    }

    #[test]
    fn port_beda_diganti_dan_dilaporkan() {
        let dir = tmp();
        let jf = dir.path().join("Jenkinsfile");
        fs::write(
            &jf,
            "autorePipeline(\n    appName: 'x',\n    deployPort: 8300,\n)\n",
        )
        .unwrap();

        let hasil = selaraskan_deploy_port(&jf, 8325).unwrap();

        assert_eq!(hasil, Some(8300), "port lama harus dilaporkan");
        let isi = fs::read_to_string(&jf).unwrap();
        assert!(
            isi.contains("deployPort: 8325,"),
            "port harus diganti: {isi}"
        );
        assert!(
            isi.contains("appName: 'x',"),
            "baris lain tidak boleh berubah"
        );
    }

    #[test]
    fn port_sama_tidak_menyentuh_berkas() {
        let dir = tmp();
        let jf = dir.path().join("Jenkinsfile");
        let asli = "autorePipeline(\n    deployPort: 8325,\n)\n";
        fs::write(&jf, asli).unwrap();

        assert_eq!(selaraskan_deploy_port(&jf, 8325).unwrap(), None);
        assert_eq!(fs::read_to_string(&jf).unwrap(), asli);
    }

    #[test]
    fn pipeline_tanpa_parameter_port_dibiarkan() {
        let dir = tmp();
        let jf = dir.path().join("Jenkinsfile");
        let asli = "node { sh './build.sh' }\n";
        fs::write(&jf, asli).unwrap();

        assert_eq!(selaraskan_deploy_port(&jf, 8325).unwrap(), None);
        assert_eq!(fs::read_to_string(&jf).unwrap(), asli);
    }

    #[test]
    fn berkas_tidak_ada_bukan_galat() {
        let dir = tmp();
        assert_eq!(
            selaraskan_deploy_port(&dir.path().join("Jenkinsfile"), 8325).unwrap(),
            None
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scanner::scan_directory;
    use tempfile::TempDir;

    /// Aplikasi baru harus lahir dengan berkas versi: tanpa itu gerbang versi
    /// dilaporkan "dilewati" dan promosi production tidak punya angka pembanding.
    #[test]
    fn scaffold_menulis_berkas_versi() {
        let tmp = TempDir::new().unwrap();
        let cfg = InitConfig {
            app_name: "uji-versi".into(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8081,
        };
        let dibuat =
            generate_project_files_dengan_health(&cfg, tmp.path(), false, 8084, PATH_HEALTH_BAWAAN)
                .unwrap();

        let versi = tmp.path().join(BERKAS_VERSI);
        assert!(versi.is_file(), "scaffold tidak membuat {BERKAS_VERSI}");
        assert!(
            dibuat.contains(&versi),
            "berkas versi tidak dilaporkan sebagai dibuat"
        );
        assert_eq!(
            std::fs::read_to_string(&versi).unwrap().trim(),
            VERSI_AWAL,
            "isi berkas versi bukan {VERSI_AWAL}"
        );
    }

    /// `VERSION` yang sudah ada milik pengguna tidak boleh ditimpa: repo yang
    /// di-`connect` membawa versinya sendiri.
    #[test]
    fn berkas_versi_lama_tidak_ditimpa() {
        let tmp = TempDir::new().unwrap();
        let versi = tmp.path().join(BERKAS_VERSI);
        std::fs::write(&versi, "9.8.7\n").unwrap();

        let cfg = InitConfig {
            app_name: "uji-versi-lama".into(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8081,
        };
        ensure_missing_pipeline_files_dengan_health(&cfg, tmp.path(), 8084, PATH_HEALTH_BAWAAN)
            .unwrap();

        assert_eq!(
            std::fs::read_to_string(&versi).unwrap().trim(),
            "9.8.7",
            "VERSION milik repo ditimpa scaffold"
        );
    }

    #[test]
    fn aplikasi_lama_diarahkan_ke_connect_bukan_ditimpa() {
        let dir = TempDir::new().unwrap();
        fs::write(dir.path().join("Dockerfile"), "custom dockerfile\n").unwrap();
        let cfg = InitConfig {
            app_name: "uji-lama".into(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8083,
        };

        let galat = generate_project_files_with(&cfg, dir.path(), false, 8083).unwrap_err();

        assert!(
            galat.contains("autore connect"),
            "pesan harus menunjuk connect: {galat}"
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("Dockerfile")).unwrap(),
            "custom dockerfile\n",
            "berkas aplikasi lama tidak boleh disentuh"
        );
    }

    #[test]
    fn generated_watch_contract() {
        let cfg = |stack| InitConfig {
            app_name: "watch-app".into(),
            stack,
            app_port: stack.default_port(),
            deploy_port: 8300,
        };
        for (stack, user, ownership) in [
            (
                TechStack::Python,
                "USER appuser",
                "RUN chown -R appuser:appuser /app",
            ),
            (
                TechStack::NodeJs,
                "USER node",
                "RUN chown -R node:node /app",
            ),
            (
                TechStack::Php,
                "USER www-data",
                "RUN chown -R www-data:www-data /var/www/html",
            ),
        ] {
            let dockerfile = render_dockerfile(&cfg(stack));
            let marker = dockerfile
                .find("# AUTORE_WATCH_SYNC_APP_V1")
                .expect("generated Python/Node image must declare sync contract");
            let ownership = dockerfile
                .find(ownership)
                .expect("runtime user must own synced app files");
            let user = dockerfile.find(user).expect("runtime stays non-root");
            assert!(marker < ownership && ownership < user);
        }
        for stack in [TechStack::Java, TechStack::Go] {
            let dockerfile = render_dockerfile(&cfg(stack));
            assert!(!dockerfile.contains("AUTORE_WATCH_SYNC_APP_V1"));
            assert!(!dockerfile.contains("chown -R"));
        }
    }

    #[test]
    fn connect_generates_only_missing_pipeline_files() {
        let tmp = TempDir::new().unwrap();
        let cfg = InitConfig {
            app_name: "uji-connect".into(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8083,
        };
        fs::write(tmp.path().join("Dockerfile"), "custom dockerfile\n").unwrap();

        let created = ensure_missing_pipeline_files(&cfg, tmp.path(), 8084).unwrap();

        assert_eq!(
            created,
            vec![
                tmp.path().join("Jenkinsfile"),
                tmp.path().join(".dockerignore"),
                tmp.path().join(BERKAS_VERSI),
            ]
        );
        assert_eq!(
            fs::read_to_string(tmp.path().join("Dockerfile")).unwrap(),
            "custom dockerfile\n"
        );
        let jenkinsfile = fs::read_to_string(tmp.path().join("Jenkinsfile")).unwrap();
        assert!(jenkinsfile.contains("appName: 'uji-connect'"));
        assert!(jenkinsfile.contains("deployPort: 8084"));
    }

    #[test]
    fn connect_preserves_all_existing_pipeline_files() {
        let tmp = TempDir::new().unwrap();
        let cfg = InitConfig {
            app_name: "uji-connect".into(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8083,
        };
        let contents = [
            ("Dockerfile", "custom dockerfile\n"),
            ("Jenkinsfile", "custom jenkinsfile\n"),
            (".dockerignore", "custom dockerignore\n"),
            (BERKAS_VERSI, "7.6.5\n"),
        ];
        for (name, value) in contents {
            fs::write(tmp.path().join(name), value).unwrap();
        }

        let created = ensure_missing_pipeline_files(&cfg, tmp.path(), 8084).unwrap();

        assert!(created.is_empty());
        for (name, value) in contents {
            assert_eq!(fs::read_to_string(tmp.path().join(name)).unwrap(), value);
        }
    }

    #[test]
    fn connect_preserves_partial_jenkinsfile_and_dockerignore() {
        let tmp = TempDir::new().unwrap();
        let cfg = InitConfig {
            app_name: "uji-connect".into(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8083,
        };
        fs::write(tmp.path().join("Jenkinsfile"), "custom jenkinsfile\n").unwrap();
        fs::write(tmp.path().join(".dockerignore"), "custom dockerignore\n").unwrap();

        let created = ensure_missing_pipeline_files(&cfg, tmp.path(), 8084).unwrap();

        assert_eq!(
            created,
            vec![tmp.path().join("Dockerfile"), tmp.path().join(BERKAS_VERSI)]
        );
        assert_eq!(
            fs::read_to_string(tmp.path().join("Jenkinsfile")).unwrap(),
            "custom jenkinsfile\n"
        );
        assert_eq!(
            fs::read_to_string(tmp.path().join(".dockerignore")).unwrap(),
            "custom dockerignore\n"
        );
        assert!(tmp.path().join("Dockerfile").is_file());
    }

    #[test]
    fn connect_cleans_up_files_it_created_after_a_partial_write_error() {
        let tmp = TempDir::new().unwrap();
        let cfg = InitConfig {
            app_name: "uji-connect".into(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8083,
        };
        fs::create_dir(tmp.path().join(".dockerignore")).unwrap();

        let error = ensure_missing_pipeline_files(&cfg, tmp.path(), 8084).unwrap_err();

        assert!(error.contains(".dockerignore"));
        assert!(!tmp.path().join("Dockerfile").exists());
        assert!(!tmp.path().join("Jenkinsfile").exists());
        assert!(tmp.path().join(".dockerignore").is_dir());
    }

    #[test]
    fn kode_contoh_ditulis_sekali_dan_tidak_menimpa() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let dibuat = tulis_kode_contoh(dir, TechStack::Python).unwrap();
        assert_eq!(dibuat, vec!["app.py", "test_app.py", ".gitignore"]);
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            GITIGNORE_PYTHON
        );
        assert!(fs::read_to_string(dir.join("app.py"))
            .unwrap()
            .contains("8000"));

        fs::write(dir.join("app.py"), "punya saya").unwrap();
        let lagi = tulis_kode_contoh(dir, TechStack::Python).unwrap();
        assert!(lagi.is_empty(), "file yang sudah ada tidak boleh ditimpa");
        assert_eq!(
            fs::read_to_string(dir.join("app.py")).unwrap(),
            "punya saya"
        );
    }

    #[test]
    fn tes_contoh_tidak_menempel_ke_isi_kode_aplikasi() {
        // Jebakan lama: `from app import make_server` membuat build gagal begitu
        // developer menulis ulang app.py — padahal aplikasinya benar. Contoh tes
        // harus mengetuk dari luar, seperti gate deploy.
        let isi = CONTOH_TEST_PY;
        assert!(
            !isi.contains("from app import") && !isi.contains("import app"),
            "tes contoh tidak boleh mengimpor isi app.py:\n{isi}"
        );
        assert!(
            isi.contains("subprocess") && isi.contains("/health"),
            "tes contoh harus menjalankan aplikasi lalu mengetuk /health"
        );
    }

    #[test]
    fn kode_contoh_membuat_folder_yang_belum_ada() {
        let tmp = TempDir::new().unwrap();
        let belum = tmp.path().join("belum-ada");
        let dibuat = tulis_kode_contoh(&belum, TechStack::Python).unwrap();
        assert_eq!(dibuat.len(), 3);
        assert!(belum.join("app.py").exists());
        // Stack yang contohnya di subfolder (PHP) harus ikut membuat foldernya.
        let php = tmp.path().join("belum-ada-php");
        let dibuat_php = tulis_kode_contoh(&php, TechStack::Php).unwrap();
        assert!(dibuat_php.contains(&"public/index.php"), "{dibuat_php:?}");
        assert!(php.join("public/index.php").is_file());
    }

    #[test]
    fn gitignore_contoh_mencakup_artefak_per_stack() {
        let cases: [(TechStack, &[&str]); 5] = [
            (TechStack::Python, &["__pycache__/", "*.py[cod]", ".venv/"]),
            (TechStack::NodeJs, &["node_modules/", "npm-debug.log*"]),
            (TechStack::Java, &["*.class", "target/", "build/"]),
            (TechStack::Go, &["/autore", "*.test"]),
            (TechStack::Php, &["/vendor/", "composer.phar"]),
        ];

        for (stack, expected_rules) in cases {
            let tmp = TempDir::new().unwrap();
            let created = tulis_kode_contoh(tmp.path(), stack).unwrap();
            assert!(created.contains(&".gitignore"), "missing for {stack:?}");
            let ignore = fs::read_to_string(tmp.path().join(".gitignore")).unwrap();
            for rule in expected_rules {
                assert!(
                    ignore.lines().any(|line| line == *rule),
                    "{stack:?}: {rule}"
                );
            }
            assert!(
                tulis_kode_contoh(tmp.path(), stack).unwrap().is_empty(),
                "second generation must be idempotent for {stack:?}"
            );
        }
    }

    #[test]
    fn kode_contoh_menjaga_gitignore_yang_sudah_ada() {
        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join(".gitignore"), "user-owned\n").unwrap();

        let created = tulis_kode_contoh(tmp.path(), TechStack::Python).unwrap();

        assert!(!created.contains(&".gitignore"));
        assert_eq!(
            fs::read_to_string(tmp.path().join(".gitignore")).unwrap(),
            "user-owned\n"
        );
    }

    #[cfg(unix)]
    #[test]
    fn kode_contoh_tidak_mengikuti_symlink_gitignore_putus() {
        use std::os::unix::fs::symlink;

        let tmp = TempDir::new().unwrap();
        let project = tmp.path().join("project");
        let outside = tmp.path().join("outside");
        fs::create_dir_all(&project).unwrap();
        fs::create_dir_all(&outside).unwrap();
        let target = outside.join("gitignore-target");
        symlink(&target, project.join(".gitignore")).unwrap();

        let created = tulis_kode_contoh(&project, TechStack::Python).unwrap();

        assert!(!created.contains(&".gitignore"));
        assert!(
            !target.exists(),
            "generation must not follow dangling symlink"
        );
        assert!(fs::symlink_metadata(project.join(".gitignore"))
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn semua_stack_punya_kode_contoh() {
        // Dulu tes ini menuntut stack "tanpa template" menghasilkan folder kosong, dan
        // itulah bug-nya: `--kode contoh` di stack Java/Go menulis nol berkas, sehingga
        // tahap deploy selalu ditolak ("folder belum berisi kode aplikasi").
        for stack in TechStack::all() {
            let tmp = TempDir::new().unwrap();
            let dibuat = tulis_kode_contoh(tmp.path(), stack).unwrap();
            assert!(
                !dibuat.is_empty(),
                "stack {stack:?} belum punya kode contoh sama sekali"
            );
        }
    }

    #[test]
    fn kode_contoh_java_langsung_jalan_di_port_bawaan() {
        let tmp = TempDir::new().unwrap();
        let dibuat = tulis_kode_contoh(tmp.path(), TechStack::Java).unwrap();

        assert_eq!(dibuat, vec!["Main.java", ".gitignore"]);
        let isi = fs::read_to_string(tmp.path().join("Main.java")).unwrap();
        assert!(
            isi.contains("public static void main"),
            "butuh entrypoint:\n{isi}"
        );
        assert!(
            isi.contains("/health"),
            "health check deploy menembak /health"
        );
        // `scripts/ci-deploy-by-digest.sh` menjalankan container dan menembak port
        // aplikasi, jadi contoh wajib mendengarkan port bawaan stack-nya.
        assert!(
            isi.contains(&TechStack::Java.default_port().to_string()),
            "contoh harus mendengarkan port bawaan ({})",
            TechStack::Java.default_port()
        );
    }

    #[test]
    fn kode_contoh_go_langsung_jalan_dengan_go_test() {
        let tmp = TempDir::new().unwrap();
        let dibuat = tulis_kode_contoh(tmp.path(), TechStack::Go).unwrap();

        assert_eq!(
            dibuat,
            vec!["go.mod", "main.go", "main_test.go", ".gitignore"]
        );
        // Ada go.mod -> Dockerfile memakai cabang `go test ./...` + `go build .`.
        assert!(fs::read_to_string(tmp.path().join("go.mod"))
            .unwrap()
            .contains("module "));
        let main = fs::read_to_string(tmp.path().join("main.go")).unwrap();
        assert!(
            main.contains("/health"),
            "health check deploy menembak /health"
        );
        assert!(
            main.contains(&format!(":{}", TechStack::Go.default_port())),
            "contoh harus mendengarkan port bawaan ({})",
            TechStack::Go.default_port()
        );
        assert!(fs::read_to_string(tmp.path().join("main_test.go"))
            .unwrap()
            .contains("httptest"));
    }

    #[test]
    fn kode_contoh_node_langsung_jalan_dengan_npm_start_dan_npm_test() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();

        let dibuat = tulis_kode_contoh(dir, TechStack::NodeJs).unwrap();

        assert_eq!(
            dibuat,
            vec!["package.json", "app.js", "test.js", ".gitignore"]
        );
        let pkg: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join("package.json")).unwrap()).unwrap();
        // Dockerfile hasil generate memanggil `npm start` kalau scripts.start ada dan
        // `npm test --if-present` di stage test: dua-duanya harus benar-benar ada,
        // kalau tidak image node ter-deploy tanpa entrypoint atau tanpa tes.
        assert_eq!(pkg["main"], "app.js");
        assert_eq!(pkg["scripts"]["start"], "node app.js");
        assert_eq!(pkg["scripts"]["test"], "node --test");
        assert!(fs::read_to_string(dir.join("app.js"))
            .unwrap()
            .contains("/health"));
    }

    #[test]
    fn dockerfile_python_menambal_paket_os_di_stage_runtime() {
        let cfg = InitConfig {
            app_name: "sample-service".to_string(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8081,
        };
        let dockerfile = render_dockerfile(&cfg);

        // Tarikan terakhir adalah stage yang dikirim: menambal paket OS di stage
        // `test` tidak menolong image yang dipindai Trivy, karena stage runtime
        // memulai lagi dari base yang sama (kasus nyata: apt 3.0.3 → 3.0.4).
        let stage_runtime = dockerfile
            .rfind("FROM python:3.12-slim")
            .expect("stage runtime ada");
        let tambalan = dockerfile
            .find("apt-get -y upgrade")
            .expect("paket OS ditambal di image akhir");
        assert!(
            tambalan > stage_runtime,
            "tambalan harus di stage runtime, bukan stage test"
        );
        // `apt-get upgrade` butuh root, jadi harus mendahului `USER appuser`.
        let jadi_non_root = dockerfile.find("USER appuser").expect("USER non-root ada");
        assert!(
            tambalan < jadi_non_root,
            "tambalan harus jalan sebagai root sebelum USER appuser"
        );
        assert!(
            dockerfile.contains("rm -rf /var/lib/apt/lists/*"),
            "daftar paket apt wajib dibersihkan supaya image tidak membengkak"
        );
        // Cache-bust: pipeline mengisi ARG ini tiap build, dan ARG harus
        // mendahului RUN apt supaya perubahannya membatalkan cache layer apt.
        let arg_bust = dockerfile
            .find("ARG AUTORE_APT_REFRESH=0")
            .expect("ARG cache-bust ada di template");
        assert!(arg_bust < tambalan, "ARG cache-bust harus sebelum RUN apt");
        // Cache layer: kode aplikasi berubah tiap commit, jadi COPY kode harus
        // SETELAH tambalan apt. Kalau mendahului, `apt-get upgrade` (jaringan +
        // dpkg, terukur puluhan detik) dieksekusi ulang di tiap rebuild.
        let salin_kode = dockerfile
            .rfind("COPY --from=test /app /app")
            .expect("COPY kode dari stage test ada");
        assert!(
            tambalan < salin_kode,
            "tambalan apt harus mendahului COPY kode supaya cache-nya tidak batal tiap perubahan"
        );
    }

    #[test]
    fn all_stack_templates_pass_security_scanner() {
        for stack in TechStack::all() {
            let tmp = TempDir::new().unwrap();
            let cfg = InitConfig {
                app_name: "sample-service".to_string(),
                stack,
                app_port: stack.default_port(),
                deploy_port: 8081,
            };
            let created = generate_project_files(&cfg, tmp.path()).unwrap();
            assert_eq!(
                created.len(),
                4,
                "Dockerfile, Jenkinsfile, .dockerignore, VERSION"
            );
            let contoh = tulis_kode_contoh(tmp.path(), stack).unwrap();
            assert!(
                !contoh.is_empty(),
                "stack {stack:?} belum punya kode contoh"
            );

            let report = scan_directory(tmp.path()).unwrap();
            assert!(
                report.is_clean(),
                "Stack {:?} failed security scan: {:?}",
                stack,
                report.violations
            );
        }
    }

    #[test]
    fn rejects_invalid_or_injection_app_names() {
        for bad in [
            "",
            "bad'name",
            "vuln'; echo pwned; echo '",
            "UpperCase",
            "-leading",
            "with space",
            "../escape",
            "a/b",
        ] {
            assert!(
                validate_app_name(bad).is_err(),
                "Invalid app_name {bad:?} was accepted"
            );
        }
        for good in ["my-tugure-app", "service_1", "autore-dummy"] {
            assert!(validate_app_name(good).is_ok(), "{good:?} rejected");
        }
    }

    #[test]
    fn org_name_boleh_huruf_besar_tapi_tetap_satu_elemen_argv() {
        for good in ["tugure-reasuransi", "Tugure.Dev", "org_1"] {
            assert!(validate_org_name(good).is_ok(), "{good:?} ditolak");
        }
        for bad in [
            "",
            "-leading",
            "ada spasi",
            "a/b",
            "../escape",
            "--force",
            "a'b",
        ] {
            assert!(validate_org_name(bad).is_err(), "{bad:?} diterima");
        }
        assert!(validate_org_name(&"a".repeat(40)).is_err());
    }

    #[test]
    fn rejects_reserved_infra_and_privileged_deploy_ports() {
        for bad in [80, 443, 1023, 5000, 8080, 8082, 9000] {
            assert!(
                validate_deploy_port(bad).is_err(),
                "Reserved/privileged port {bad} should be rejected"
            );
        }
        for good in [8081, 8083, 8084, 3000, 8000] {
            assert!(
                validate_deploy_port(good).is_ok(),
                "Valid deploy port {good} rejected"
            );
        }
    }

    #[test]
    fn refuses_to_overwrite_existing_files_without_force() {
        let tmp = TempDir::new().unwrap();
        let cfg = InitConfig {
            app_name: "sample-service".to_string(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8081,
        };
        generate_project_files(&cfg, tmp.path()).unwrap();
        fs::write(tmp.path().join("Dockerfile"), "# custom\n").unwrap();

        assert!(
            generate_project_files(&cfg, tmp.path()).is_err(),
            "clobbered existing Dockerfile without --force"
        );
        assert_eq!(
            fs::read_to_string(tmp.path().join("Dockerfile")).unwrap(),
            "# custom\n"
        );

        generate_project_files_with(&cfg, tmp.path(), true, cfg.deploy_port).unwrap();
        assert!(fs::read_to_string(tmp.path().join("Dockerfile"))
            .unwrap()
            .contains("FROM python:3.12-slim"));
    }

    #[test]
    fn generates_dockerignore_excluding_secrets_and_git() {
        let tmp = TempDir::new().unwrap();
        let cfg = InitConfig {
            app_name: "sample-service".to_string(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8081,
        };
        generate_project_files(&cfg, tmp.path()).unwrap();
        let ignore = fs::read_to_string(tmp.path().join(".dockerignore")).unwrap();
        for pattern in [".git", ".env", "*.secret", "*.key", "Jenkinsfile"] {
            assert!(
                ignore.contains(pattern),
                "missing {pattern} in .dockerignore"
            );
        }
    }

    #[test]
    fn python_template_copies_installed_packages_into_runtime_stage() {
        let cfg = InitConfig {
            app_name: "sample-service".to_string(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8081,
        };
        let df = render_dockerfile(&cfg);
        assert!(
            df.contains("COPY --from=test /usr/local /usr/local"),
            "runtime stage loses pip-installed dependencies:\n{df}"
        );
        assert!(
            df.contains("main.py") && df.contains("manage.py"),
            "missing Python entrypoint auto-detect:\n{df}"
        );
    }

    #[test]
    fn templates_auto_detect_common_entrypoints_and_build_tools() {
        let node_df = render_dockerfile(&InitConfig {
            app_name: "node-svc".to_string(),
            stack: TechStack::NodeJs,
            app_port: 3000,
            deploy_port: 8081,
        });
        assert!(
            node_df.contains("npm start")
                && node_df.contains("server.js")
                && node_df.contains("dist/main.js")
        );

        let java_df = render_dockerfile(&InitConfig {
            app_name: "java-svc".to_string(),
            stack: TechStack::Java,
            app_port: 8080,
            deploy_port: 8081,
        });
        assert!(java_df.contains("pom.xml") && java_df.contains("gradlew"));
    }

    #[test]
    fn jenkinsfile_enforces_fail_closed_security_gate() {
        let cfg = InitConfig {
            app_name: "secure-app".to_string(),
            stack: TechStack::Python,
            app_port: 5000,
            deploy_port: 8081,
        };
        let content = render_jenkinsfile(&cfg, 8300);

        // Enforces authoritative Trusted Shared Library (Fail-Closed / Default-Deny)
        assert!(content.contains("@Library('autore') _"));
        assert!(content.contains("autorePipeline("));
        assert!(content.contains("appName: 'secure-app'"));
        assert!(content.contains("appPort: 5000"));
        assert!(content.contains("deployPort: 8300"));
        assert!(content.contains("deployName: 'secure-app-staging'"));
        assert!(content.contains("releaseEnvironment: 'staging'"));
    }

    #[test]
    fn jenkinsfile_app_baru_langsung_staging_bukan_production() {
        let cfg = InitConfig {
            app_name: "app-baru".to_string(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8101,
        };
        let content = render_jenkinsfile(&cfg, 8310);

        assert!(
            content.contains("releaseEnvironment: 'staging'"),
            "app baru harus mendarat di staging, bukan production"
        );
        assert!(
            content.contains("deployName: 'app-baru-staging'"),
            "nama container harus <app>-staging supaya promotion bisa menggantikan"
        );
        assert!(
            !content.contains("releaseEnvironment: 'production'"),
            "production hanya lewat promotion, bukan pipeline push"
        );
    }

    #[test]
    fn jenkinsfile_security_gate_uses_only_trusted_scanner() {
        let cfg = InitConfig {
            app_name: "secure-app".to_string(),
            stack: TechStack::Python,
            app_port: 8000,
            deploy_port: 8081,
        };
        let content = render_jenkinsfile(&cfg, 8300);
        // C-2 & H-1: Repo Jenkinsfile delegates to @Library('autore') _ and never
        // executes repo-controlled scripts or --no-docker flags.
        assert!(content.contains("@Library('autore') _"));
        assert!(
            !content.contains("command -v autore"),
            "PATH lookup is repo-controllable"
        );
        assert!(
            !content.contains("security-check.sh"),
            "repo script must not be the gate"
        );
        assert!(
            !content.contains("--no-docker"),
            "CI must run Gitleaks + Trivy"
        );
    }

    #[test]
    fn dockerfile_java_jalan_tanpa_maven_atau_gradle() {
        let cfg = InitConfig {
            app_name: "java-svc".to_string(),
            stack: TechStack::Java,
            app_port: 8080,
            deploy_port: 8081,
        };
        let df = render_dockerfile(&cfg);

        // Project Java yang cuma punya satu berkas (tanpa pom.xml/gradlew) harus tetap
        // bisa dibangun: kasus nyata tes-java #1 mati di `docker build` step 4 karena
        // tidak ada pom.xml, padahal Dockerfile ada.
        let cabang_pom = df.find("[ -f pom.xml ]").expect("cabang Maven ada");
        let cabang_gradle = df.find("[ -f gradlew ]").expect("cabang Gradle ada");
        let cabang_polos = df.find("[ -f Main.java ]").expect("cabang JDK polos ada");
        assert!(
            cabang_pom < cabang_gradle && cabang_gradle < cabang_polos,
            "project Maven/Gradle nyata tidak boleh keburu diambil cabang JDK polos:\n{df}"
        );
        assert!(
            df.contains("javac -d /out Main.java"),
            "tanpa javac, folder berisi Main.java saja tidak bisa jadi image:\n{df}"
        );
        // Pesan error wajib menyebut ketiga jalur supaya orang tahu apa yang kurang.
        for jalur in ["pom.xml", "gradlew", "Main.java"] {
            assert!(
                df.contains(jalur),
                "percabangan/pesan tidak menyebut {jalur}"
            );
        }
        assert!(
            df.contains("java -cp /app Main"),
            "runtime harus bisa menjalankan kelas hasil javac:\n{df}"
        );
    }

    #[test]
    fn dockerfile_java_menambal_paket_os_sebelum_jadi_non_root() {
        let cfg = InitConfig {
            app_name: "java-svc".to_string(),
            stack: TechStack::Java,
            app_port: 8080,
            deploy_port: 8081,
        };
        let df = render_dockerfile(&cfg);

        // Terukur: tanpa tambalan, image runtime (eclipse-temurin:21-jre-jammy) punya
        // 2 CVE HIGH dari paket apt. Hanya stage terakhir yang dipindai Trivy, jadi
        // tambalan harus ada di stage runtime dan jalan sebagai root.
        let stage_runtime = df
            .rfind("FROM eclipse-temurin:21-jre-jammy")
            .expect("stage runtime Java ada");
        let tambalan = df.find("apt-get -y upgrade").expect("paket OS ditambal");
        assert!(
            tambalan > stage_runtime,
            "tambalan harus di stage runtime, bukan stage build"
        );
        let jadi_non_root = df.find("USER appuser").expect("USER non-root ada");
        assert!(
            tambalan < jadi_non_root,
            "apt-get upgrade butuh root: harus sebelum USER appuser"
        );
        assert!(df.contains("rm -rf /var/lib/apt/lists/*"));
        let arg_bust = df
            .find("ARG AUTORE_APT_REFRESH=0")
            .expect("ARG cache-bust ada di template Java");
        assert!(arg_bust < tambalan, "ARG cache-bust harus sebelum RUN apt");
    }

    #[test]
    fn dockerfile_semua_stack_punya_cache_mount_dependensi() {
        for (stack, potongan) in [
            (
                TechStack::Python,
                "--mount=type=cache,target=/root/.cache/pip",
            ),
            (TechStack::NodeJs, "--mount=type=cache,target=/root/.npm"),
            (TechStack::Java, "--mount=type=cache,target=/root/.m2"),
            (
                TechStack::Go,
                "--mount=type=cache,target=/root/.cache/go-build",
            ),
            (
                TechStack::DotNet,
                "--mount=type=cache,target=/root/.nuget/packages",
            ),
            (
                TechStack::Php,
                "--mount=type=cache,target=/root/.cache/composer",
            ),
        ] {
            let cfg = InitConfig {
                app_name: "uji-cache".into(),
                stack,
                app_port: 8080,
                deploy_port: 8300,
            };
            let df = render_dockerfile(&cfg);
            assert!(
                df.contains(potongan),
                "{stack:?} tidak punya {potongan}:\n{df}"
            );
        }
    }

    #[test]
    fn dockerfile_dotnet_multistage_dan_port() {
        let cfg = InitConfig {
            app_name: "uji".into(),
            stack: TechStack::DotNet,
            app_port: 8080,
            deploy_port: 8083,
        };
        let df = render_dockerfile(&cfg);
        assert!(df.contains("mcr.microsoft.com/dotnet/sdk:10.0"), "{df}");
        assert!(df.contains("mcr.microsoft.com/dotnet/aspnet:10.0"), "{df}");
        assert!(df.contains("EXPOSE 8080"), "{df}");
        assert!(df.contains("ASPNETCORE_URLS=http://+:8080"), "{df}");
    }

    #[test]
    fn dockerfile_node_menyetel_port_ke_app_port() {
        let cfg = InitConfig {
            app_name: "uji-node".into(),
            stack: TechStack::NodeJs,
            app_port: 3000,
            deploy_port: 8300,
        };
        let df = render_dockerfile(&cfg);
        assert!(df.contains("ENV PORT=3000"), "{df}");
    }

    /// Stage runtime .NET memakai pola yang sama dengan Java/Python: tambal paket
    /// OS dengan cache-bust ARG, dan jalan sebagai non-root.
    #[test]
    fn dockerfile_dotnet_menambal_os_dan_non_root() {
        let cfg = InitConfig {
            app_name: "uji".into(),
            stack: TechStack::DotNet,
            app_port: 8080,
            deploy_port: 8083,
        };
        let df = render_dockerfile(&cfg);
        assert!(df.contains("ARG AUTORE_APT_REFRESH=0"), "{df}");
        assert!(df.contains("apt-get -y upgrade"), "{df}");
        assert!(df.contains("USER appuser"), "{df}");
        assert!(df.contains("# AUTORE_WATCH_SYNC_APP_V1"), "{df}");
        // Cache-bust harus mendahului COPY kode, kalau tidak cache apt batal tiap rebuild.
        let apt = df.find("ARG AUTORE_APT_REFRESH=0").unwrap();
        let copy = df.find("COPY --from=test").unwrap();
        assert!(apt < copy, "ARG harus sebelum COPY kode:\n{df}");
    }

    #[test]
    fn versi_dotnet_dari_target_framework_proyek() {
        let tmp = TempDir::new().unwrap();
        let tulis = |tfm: &str| {
            std::fs::write(
                tmp.path().join("Api.csproj"),
                format!("<Project><PropertyGroup><TargetFramework>{tfm}</TargetFramework></PropertyGroup></Project>"),
            )
            .unwrap();
        };
        tulis("net10.0");
        assert_eq!(versi_dotnet_dari(tmp.path()).as_deref(), Some("10.0"));
        tulis("net8.0");
        assert_eq!(versi_dotnet_dari(tmp.path()).as_deref(), Some("8.0"));
        tulis("netcoreapp3.1");
        assert_eq!(versi_dotnet_dari(tmp.path()).as_deref(), Some("3.1"));
        tulis("net48");
        assert_eq!(
            versi_dotnet_dari(tmp.path()),
            None,
            ".NET Framework bukan image Linux"
        );
        tulis("net8.0-windows");
        assert_eq!(
            versi_dotnet_dari(tmp.path()),
            None,
            "TFM -windows tidak jalan di Linux"
        );
        std::fs::write(
            tmp.path().join("Api.csproj"),
            "<Project><PropertyGroup><TargetFrameworks>net8.0;net10.0</TargetFrameworks></PropertyGroup></Project>",
        )
        .unwrap();
        assert_eq!(versi_dotnet_dari(tmp.path()).as_deref(), Some("10.0"));
    }

    #[test]
    fn dockerfile_dotnet_ikut_versi_proyek() {
        let tmp = TempDir::new().unwrap();
        std::fs::write(
            tmp.path().join("Api.csproj"),
            "<Project><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>",
        )
        .unwrap();
        let cfg = InitConfig {
            app_name: "uji".into(),
            stack: TechStack::DotNet,
            app_port: 8080,
            deploy_port: 8083,
        };
        let df = render_dockerfile_untuk(&cfg, tmp.path());
        assert!(df.contains("mcr.microsoft.com/dotnet/sdk:10.0"), "{df}");
        assert!(df.contains("mcr.microsoft.com/dotnet/aspnet:10.0"), "{df}");
    }

    #[test]
    fn dockerfile_dotnet_tanpa_proyek_pakai_versi_bawaan() {
        let tmp = TempDir::new().unwrap();
        let cfg = InitConfig {
            app_name: "uji".into(),
            stack: TechStack::DotNet,
            app_port: 8080,
            deploy_port: 8083,
        };
        let df = render_dockerfile_untuk(&cfg, tmp.path());
        assert!(
            df.contains(&format!("dotnet/sdk:{VERSI_DOTNET_BAWAAN}")),
            "{df}"
        );
        assert!(
            !df.contains("dotnet/sdk:8.0"),
            "tanpa proyek tidak boleh menebak 8.0:\n{df}"
        );
    }

    #[test]
    fn ensure_missing_dockerfile_dotnet_ikut_versi_proyek() {
        let tmp = TempDir::new().unwrap();
        std::fs::write(
            tmp.path().join("Api.csproj"),
            "<Project><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>",
        )
        .unwrap();
        let cfg = InitConfig {
            app_name: "uji".into(),
            stack: TechStack::DotNet,
            app_port: 8080,
            deploy_port: 8083,
        };
        ensure_missing_pipeline_files(&cfg, tmp.path(), 8081).unwrap();
        let df = std::fs::read_to_string(tmp.path().join("Dockerfile")).unwrap();
        assert!(df.contains("mcr.microsoft.com/dotnet/sdk:10.0"), "{df}");
    }

    #[test]
    fn contoh_dotnet_menyediakan_health_dan_port_dari_env() {
        let berkas = berkas_contoh(TechStack::DotNet);
        let nama: Vec<&str> = berkas.iter().map(|(n, _)| *n).collect();
        assert!(nama.contains(&"Api.csproj"), "{nama:?}");
        let isi: String = berkas.iter().map(|(_, isi)| *isi).collect();
        assert!(
            isi.contains("/health"),
            "kode contoh .NET tanpa /health:\n{isi}"
        );
        assert!(
            isi.contains("ASPNETCORE_URLS"),
            "port tidak dibaca dari env:\n{isi}"
        );
        assert!(
            isi.contains("APP_VERSION"),
            "versi tidak dibedakan staging vs production"
        );
    }

    #[test]
    fn dockerfile_go_pakai_toolchain_dan_runtime_yang_bebas_cve() {
        let cfg = InitConfig {
            app_name: "go-svc".to_string(),
            stack: TechStack::Go,
            app_port: 8080,
            deploy_port: 8081,
        };
        let df = render_dockerfile(&cfg);

        // Terukur: golang 1.22 (stdlib v1.22.12) = 26 CVE HIGH/CRITICAL di hasil pindai
        // `gobinary`, termasuk CVE-2025-68121 CRITICAL; perbaikan CVE-2025-68121 &
        // CVE-2026-111943 baru ada di 1.27.x. Jangan turunkan plafon ini.
        let toolchain = df
            .lines()
            .find(|l| l.starts_with("FROM golang:"))
            .expect("base build Go ada");
        let minor: u32 = toolchain
            .trim_start_matches("FROM golang:1.")
            .split(|c: char| !c.is_ascii_digit())
            .next()
            .and_then(|v| v.parse().ok())
            .expect("tag minor golang terbaca");
        assert!(minor >= 27, "stdlib golang terlalu tua: {toolchain}");

        // alpine 3.20 sudah EOL (Trivy: "security updates are not provided"); 3.21
        // terukur bersih untuk paket OS-nya.
        let runtime = df
            .lines()
            .rev()
            .find(|l| l.starts_with("FROM alpine:"))
            .expect("runtime Go ada");
        let minor_runtime: u32 = runtime
            .trim_start_matches("FROM alpine:3.")
            .split(|c: char| !c.is_ascii_digit())
            .next()
            .and_then(|v| v.parse().ok())
            .expect("tag minor alpine terbaca");
        assert!(minor_runtime >= 21, "runtime alpine sudah EOL: {runtime}");
    }
}

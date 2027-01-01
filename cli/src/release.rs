//! Event log staging. Modul ini hanya menulis fakta mentah; status release
//! dihitung oleh fold TypeScript, bukan di sini.

use crate::jenkins;
use crate::tandatangan;
use crate::workspace;
use clap::{Args, Subcommand};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

const APPEND_LOCK: &str = "release-state.append.lock";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Event {
    pub id: String,
    pub ts: String,
    pub kind: String,
    pub app: String,
    pub environment: String,
    pub request_id: String,
    pub commit: String,
    pub build_number: u64,
    /// Subjek commit (`git log -1 --pretty=%s`) direkam saat build, bukan
    /// ditanyakan ulang ke GitHub: dashboard dan audit trail tetap terbaca
    /// walau GitHub tidak bisa dihubungi.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit_subject: Option<String>,
    /// Branch asal build, sudah dinormalkan (tanpa `refs/heads/` atau `origin/`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// URL repo asal; dipakai dashboard menyusun tautan commit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo_url: Option<String>,
    /// Versi aplikasi saat build dibangun (`scripts/ci-cek-versi.py`). Hilang dari JSON
    /// kalau tidak dideklarasikan — "tidak ada versi" dibedakan dari "versi berubah".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub versi: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub digest: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_ref: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deployment_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_before: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_after: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub health: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub health_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Ledger {
    pub version: u32,
    pub events: Vec<Event>,
}

#[derive(Subcommand)]
pub enum ReleaseAction {
    /// Catat event mentah dari hasil deploy atau kegagalan pipeline
    Record(RecordArgs),
    /// Tampilkan event mentah dan lock append
    Status {
        #[arg(long)]
        json: bool,
    },
    /// Picu job Jenkins rollback by digest (dipanggil API; kredensial tetap di CLI)
    TriggerRollback(TriggerRollbackArgs),
    /// Cetak id event rollback berikutnya untuk satu build
    RollbackId(RollbackIdArgs),
    /// Picu job Jenkins promosi production by digest (dipanggil API)
    TriggerPromote(TriggerPromoteArgs),
    /// Cetak id event promosi berikutnya untuk satu build
    PromoteId(PromoteIdArgs),
    /// Pastikan release disetujui oleh orang lain sebelum promosi production
    /// (dipakai Jenkinsfile.promote: jalur Jenkins pun kena gerbang empat mata)
    VerifyApproval(VerifyApprovalArgs),
    /// Buat token tanda tangan approval (dipakai `trigger-promote` dan tes)
    SignApproval(SignApprovalArgs),
    /// Pastikan token rollback sah sebelum port aktif diganti
    /// (dipakai Jenkinsfile.rollback: job yang dipicu langsung tanpa kunci ditolak)
    VerifyRollback(VerifyRollbackArgs),
    /// Buat token tanda tangan rollback (dipakai `trigger-rollback` dan tes)
    SignRollback(SignRollbackArgs),
}

#[derive(Args)]
pub struct SignApprovalArgs {
    /// Release berformat app:commit:build
    #[arg(long)]
    release_id: String,
    /// Login pelaku promosi yang akan ditandatangani
    #[arg(long)]
    actor: String,
    #[arg(long)]
    digest: String,
    #[arg(long, default_value_t = 8080)]
    container_port: u16,
    #[arg(long)]
    deploy_port: u16,
    #[arg(long, default_value = "/health")]
    health_path: String,
    /// Masa berlaku token dalam detik
    #[arg(long, default_value_t = 600)]
    ttl: u64,
    /// Berkas kunci HMAC approval
    #[arg(long)]
    secret_file: Option<PathBuf>,
}

#[derive(Args)]
pub struct TriggerRollbackArgs {
    #[arg(long)]
    job: String,
    #[arg(long)]
    app: String,
    #[arg(long)]
    environment: String,
    #[arg(long)]
    digest: String,
    #[arg(long)]
    deployment_id: String,
    #[arg(long)]
    release_id: String,
    #[arg(long)]
    build: u64,
    #[arg(long)]
    actor: String,
    /// Port host untuk container rollback; wajib kalau container aktif sudah hilang
    /// (port tidak bisa disimpulkan lagi oleh ci-deploy-by-digest.sh)
    #[arg(long)]
    deploy_port: Option<u16>,
    /// Path health app (mis. /actuator/health untuk Spring); sama dengan jalur promosi
    #[arg(long, default_value = "/health")]
    health_path: String,
    /// Sumber definisi job `Jenkinsfile.rollback`; XML job diperbarui setiap
    /// trigger supaya daftar parameter tidak basi (Jenkins membuang parameter
    /// yang tidak dideklarasikan).
    #[arg(long)]
    git_url: Option<String>,
    #[arg(long, default_value = "main")]
    branch: String,
    /// Berkas kunci HMAC approval (default: env AUTORE_APPROVAL_SECRET_FILE
    /// atau /etc/autore/approval.key)
    #[arg(long)]
    secret_file: Option<PathBuf>,
}

#[derive(Args)]
pub struct SignRollbackArgs {
    /// Release berformat app:commit:build
    #[arg(long)]
    release_id: String,
    /// Login pelaku rollback yang akan ditandatangani
    #[arg(long)]
    actor: String,
    /// staging atau production; ikut ditandatangani
    #[arg(long)]
    environment: String,
    /// Deployment ID target rollback; ikut ditandatangani
    #[arg(long)]
    deployment_id: String,
    #[arg(long)]
    digest: String,
    /// Port host rollback; 0 kalau port disimpulkan dari container aktif
    #[arg(long, default_value_t = 0)]
    deploy_port: u16,
    #[arg(long, default_value = "/health")]
    health_path: String,
    /// Masa berlaku token dalam detik
    #[arg(long, default_value_t = 600)]
    ttl: u64,
    /// Berkas kunci HMAC approval
    #[arg(long)]
    secret_file: Option<PathBuf>,
}

#[derive(Args)]
pub struct VerifyRollbackArgs {
    /// Release berformat app:commit:build
    #[arg(long)]
    release_id: String,
    /// Login yang memicu rollback
    #[arg(long)]
    actor: String,
    #[arg(long)]
    environment: String,
    #[arg(long)]
    deployment_id: String,
    /// Digest yang benar-benar akan dipasang; ikut ditandatangani
    #[arg(long)]
    digest: String,
    /// Port host rollback; 0 kalau port disimpulkan dari container aktif
    #[arg(long, default_value_t = 0)]
    deploy_port: u16,
    #[arg(long, default_value = "/health")]
    health_path: String,
    /// Token dari `release trigger-rollback` (v1:<kedaluwarsa>:<mac>)
    #[arg(long)]
    token: String,
    /// Berkas kunci HMAC approval
    #[arg(long)]
    secret_file: Option<PathBuf>,
}

#[derive(Args)]
pub struct TriggerPromoteArgs {
    #[arg(long)]
    job: String,
    #[arg(long)]
    app: String,
    #[arg(long)]
    digest: String,
    #[arg(long)]
    release_id: String,
    #[arg(long)]
    build: u64,
    #[arg(long)]
    actor: String,
    /// Port container di dalam image
    #[arg(long, default_value_t = 8080)]
    container_port: u16,
    /// Port host untuk production
    #[arg(long, default_value_t = 8154)]
    deploy_port: u16,
    /// Path health app di production (mis. /actuator/health untuk Spring).
    /// Dipaku eksplisit karena jalur promote tidak memakai fallback smoke.
    #[arg(long, default_value = "/health")]
    health_path: String,
    /// Berkas kunci HMAC approval (default: env AUTORE_APPROVAL_SECRET_FILE
    /// atau /etc/autore/approval.key)
    #[arg(long)]
    secret_file: Option<PathBuf>,
}

#[derive(Args)]
pub struct VerifyApprovalArgs {
    /// Release berformat app:commit:build
    #[arg(long)]
    release_id: String,
    /// Login yang memicu promosi production
    #[arg(long)]
    actor: String,
    /// Token tanda tangan dari `release trigger-promote` (v1:<kedaluwarsa>:<mac>).
    /// Tanpa token, promosi production ditolak: parameter job saja tidak cukup,
    /// karena siapa pun yang bisa memicu job bisa mengisi actor sembarang.
    #[arg(long)]
    token: String,
    /// Digest yang benar-benar akan dipasang; ikut ditandatangani
    #[arg(long)]
    digest: String,
    /// Port container di dalam image; ikut ditandatangani
    #[arg(long, default_value_t = 8080)]
    container_port: u16,
    /// Port host production; ikut ditandatangani
    #[arg(long)]
    deploy_port: u16,
    /// Path health production; ikut ditandatangani
    #[arg(long, default_value = "/health")]
    health_path: String,
    /// Berkas kunci HMAC approval (default: env AUTORE_APPROVAL_SECRET_FILE
    /// atau /etc/autore/approval.key)
    #[arg(long)]
    secret_file: Option<PathBuf>,
}

#[derive(Args)]
pub struct PromoteIdArgs {
    #[arg(long)]
    app: String,
    #[arg(long)]
    build: u64,
}

#[derive(Args)]
pub struct RollbackIdArgs {
    #[arg(long)]
    app: String,
    #[arg(long)]
    build: u64,
}

/// Environment rollback tidak punya default: nilai asing ditolak di sini juga,
/// supaya job tidak pernah menerima environment yang tidak dikenal.
pub fn validasi_environment_rollback(environment: &str) -> Result<(), String> {
    match environment {
        "staging" | "production" => Ok(()),
        "" => Err("environment rollback wajib: \"staging\" atau \"production\"".into()),
        lain => Err(format!(
            "environment rollback tidak dikenal: {lain:?} (hanya \"staging\" atau \"production\")"
        )),
    }
}

#[derive(Args)]
pub struct RecordArgs {
    #[arg(long)]
    from_deploy_result: Option<PathBuf>,
    #[arg(long)]
    event: Option<String>,
    #[arg(long)]
    app: String,
    #[arg(long, default_value = "staging")]
    environment: String,
    #[arg(long)]
    build: u64,
    #[arg(long)]
    commit: String,
    #[arg(long, default_value = "pipeline")]
    request_id: String,
    #[arg(long)]
    error: Option<String>,
    /// Id event eksplisit (rollback: `<app>-<build>-rollback-<n>`)
    #[arg(long)]
    id: Option<String>,
    /// Pelaku atas nama dashboard; dipakai event rollback
    #[arg(long)]
    actor: Option<String>,
    /// Subjek commit dari pipeline (`git log -1 --pretty=%s`)
    #[arg(long)]
    commit_subject: Option<String>,
    /// Branch asal build; `refs/heads/` dan `origin/` dibuang saat disimpan
    #[arg(long)]
    branch: Option<String>,
    /// URL repo asal, untuk tautan commit di dashboard
    #[arg(long)]
    repo_url: Option<String>,
    /// Versi aplikasi dari pipeline (`scripts/ci-cek-versi.py`)
    #[arg(long)]
    versi: Option<String>,
}

/// Teks opsional dari pipeline: spasi saja dianggap tidak ada supaya event lama
/// dan event baru punya bentuk yang sama (field hilang, bukan string kosong).
fn teks_pipeline(nilai: Option<&String>) -> Option<String> {
    let teks = nilai?.trim();
    if teks.is_empty() {
        return None;
    }
    Some(teks.chars().take(300).collect())
}

/// Jenkins memberi `GIT_BRANCH` sebagai `origin/main` atau `refs/heads/main`;
/// yang disimpan cukup nama branch-nya.
fn rapikan_branch(nilai: Option<&String>) -> Option<String> {
    let teks = nilai?.trim();
    let teks = teks
        .strip_prefix("refs/heads/")
        .or_else(|| teks.strip_prefix("origin/"))
        .unwrap_or(teks);
    if teks.is_empty() {
        None
    } else {
        Some(teks.to_string())
    }
}

pub fn run(action: ReleaseAction) -> i32 {
    match action {
        ReleaseAction::Record(args) => match record(args) {
            Ok(event) => {
                println!("{}", serde_json::to_string(&event).unwrap_or_default());
                0
            }
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
        ReleaseAction::Status { json } => match status(json) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
        ReleaseAction::TriggerRollback(args) => match trigger_rollback(args) {
            Ok(url) => {
                println!("{url}");
                0
            }
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
        ReleaseAction::TriggerPromote(args) => match trigger_promote(args) {
            Ok(url) => {
                println!("{url}");
                0
            }
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
        ReleaseAction::PromoteId(args) => match promote_id_at(&workspace::workspace_dir(), &args) {
            Ok(id) => {
                println!("{id}");
                0
            }
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
        ReleaseAction::VerifyApproval(args) => match verify_approval(&args) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
        ReleaseAction::SignApproval(args) => match sign_approval(&args) {
            Ok(token) => {
                println!("{token}");
                0
            }
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
        ReleaseAction::VerifyRollback(args) => match verify_rollback(&args) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
        ReleaseAction::SignRollback(args) => match sign_rollback(&args) {
            Ok(token) => {
                println!("{token}");
                0
            }
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
        ReleaseAction::RollbackId(args) => match rollback_id_at(&workspace::workspace_dir(), &args)
        {
            Ok(id) => {
                println!("{id}");
                0
            }
            Err(e) => {
                eprintln!("ERROR: {e}");
                1
            }
        },
    }
}

fn trigger_rollback(args: TriggerRollbackArgs) -> Result<String, String> {
    validasi_environment_rollback(&args.environment)?;
    if !args.digest.starts_with("sha256:") || args.digest.len() != 71 {
        return Err("digest rollback bukan sha256:64hex".into());
    }
    let health_path = crate::validasi_path_health(&args.health_path)?;
    let conf_path = jenkins::default_config_path();
    let cfg = jenkins::load_config_from(&conf_path)
        .ok_or_else(|| format!("konfigurasi Jenkins belum ada di {}", conf_path.display()))?;
    // Token mengikat release, pelaku, environment, deployment target, digest, dan
    // port. Jenkins memverifikasinya sebelum menyentuh docker, jadi memicu job
    // `<app>-rollback` langsung dengan parameter karangan ditolak.
    let token = buat_token_rollback(
        &args.release_id,
        &args.actor,
        &args.environment,
        &args.deployment_id,
        &args.digest,
        args.deploy_port.unwrap_or(0),
        &health_path,
        600,
        args.secret_file.as_deref(),
    )?;
    let port = args.deploy_port.map(|p| p.to_string());
    let mut params = vec![
        ("ROLLBACK_APP", args.app.as_str()),
        ("ROLLBACK_ENVIRONMENT", args.environment.as_str()),
        ("ROLLBACK_DIGEST", args.digest.as_str()),
        ("ROLLBACK_DEPLOYMENT_ID", args.deployment_id.as_str()),
        ("ROLLBACK_RELEASE_ID", args.release_id.as_str()),
        ("ROLLBACK_ACTOR", args.actor.as_str()),
        ("ROLLBACK_HEALTH_PATH", health_path.as_str()),
        ("ROLLBACK_APPROVAL_TOKEN", token.as_str()),
    ];
    if let Some(ref port) = port {
        params.push(("ROLLBACK_DEPLOY_PORT", port.as_str()));
    }
    // Job rollback lama masih membawa daftar parameter tanpa token, dan Jenkins
    // membuang parameter yang tidak dideklarasikan. XML disegarkan setiap trigger
    // (sama seperti job promosi) supaya job lama tidak gagal karena parameter basi.
    if let Some(ref git_url) = args.git_url {
        jenkins::register_rollback_job(&cfg, &args.job, git_url, &args.branch)?;
    }
    jenkins::trigger_parameterized(&cfg, &args.job, &params)
}

fn trigger_promote(args: TriggerPromoteArgs) -> Result<String, String> {
    if !args.digest.starts_with("sha256:") || args.digest.len() != 71 {
        return Err("digest promosi bukan sha256:64hex".into());
    }
    // Divalidasi sebelum menyentuh Jenkins: path yang salah bentuk akan membuat
    // Jenkinsfile.promote menolak di stage 1 setelah job terdaftar.
    let health_path = crate::validasi_path_health(&args.health_path)?;
    let conf_path = jenkins::default_config_path();
    let cfg = jenkins::load_config_from(&conf_path)
        .ok_or_else(|| format!("konfigurasi Jenkins belum ada di {}", conf_path.display()))?;
    let build = args.build.to_string();
    let container_port = args.container_port.to_string();
    let deploy_port = args.deploy_port.to_string();
    // Token mengikat release, pelaku, digest, dan port. Jenkins memverifikasinya
    // sebelum deploy, jadi memicu job langsung dengan actor karangan ditolak.
    let token = buat_token_approval(
        &args.release_id,
        &args.actor,
        &args.digest,
        args.container_port,
        args.deploy_port,
        &health_path,
        600,
        args.secret_file.as_deref(),
    )?;
    let params = [
        ("PROMOTE_APP", args.app.as_str()),
        ("PROMOTE_DIGEST", args.digest.as_str()),
        ("PROMOTE_RELEASE_ID", args.release_id.as_str()),
        ("PROMOTE_BUILD", build.as_str()),
        ("PROMOTE_ACTOR", args.actor.as_str()),
        ("PROMOTE_JOB", args.job.as_str()),
        ("PROMOTE_CONTAINER_PORT", container_port.as_str()),
        ("PROMOTE_DEPLOY_PORT", deploy_port.as_str()),
        ("PROMOTE_HEALTH_PATH", health_path.as_str()),
        ("PROMOTE_APPROVAL_TOKEN", token.as_str()),
    ];
    jenkins::register_promote_job(&cfg, &args.job)?;
    jenkins::trigger_parameterized(&cfg, &args.job, &params)
}

/// Bangun token approval untuk satu promosi konkret.
#[allow(clippy::too_many_arguments)]
fn buat_token_approval(
    release_id: &str,
    actor: &str,
    digest: &str,
    container_port: u16,
    deploy_port: u16,
    health_path: &str,
    ttl: u64,
    secret_file: Option<&Path>,
) -> Result<String, String> {
    let kunci = baca_kunci_approval(secret_file)?;
    let isi = tandatangan::muatan(
        release_id,
        actor,
        digest,
        container_port,
        deploy_port,
        health_path,
    );
    Ok(tandatangan::buat_token(
        &kunci,
        &isi,
        tandatangan::sekarang().saturating_add(ttl),
    ))
}

fn sign_approval(args: &SignApprovalArgs) -> Result<String, String> {
    buat_token_approval(
        &args.release_id,
        &args.actor,
        &args.digest,
        args.container_port,
        args.deploy_port,
        &args.health_path,
        args.ttl,
        args.secret_file.as_deref(),
    )
}

/// Bangun token approval untuk satu rollback konkret.
#[allow(clippy::too_many_arguments)]
fn buat_token_rollback(
    release_id: &str,
    actor: &str,
    environment: &str,
    deployment_id: &str,
    digest: &str,
    deploy_port: u16,
    health_path: &str,
    ttl: u64,
    secret_file: Option<&Path>,
) -> Result<String, String> {
    let kunci = baca_kunci_approval(secret_file)?;
    let isi = tandatangan::muatan_rollback(
        release_id,
        actor,
        environment,
        deployment_id,
        digest,
        deploy_port,
        health_path,
    );
    Ok(tandatangan::buat_token(
        &kunci,
        &isi,
        tandatangan::sekarang().saturating_add(ttl),
    ))
}

fn sign_rollback(args: &SignRollbackArgs) -> Result<String, String> {
    buat_token_rollback(
        &args.release_id,
        &args.actor,
        &args.environment,
        &args.deployment_id,
        &args.digest,
        args.deploy_port,
        &args.health_path,
        args.ttl,
        args.secret_file.as_deref(),
    )
}

/// Gerbang rollback: token tanda tangan saja. Aturan empat mata tidak berlaku —
/// yang dikembalikan adalah deployment yang dulu sudah disetujui.
fn verify_rollback(args: &VerifyRollbackArgs) -> Result<(), String> {
    let kunci = baca_kunci_approval(args.secret_file.as_deref())?;
    let isi = tandatangan::muatan_rollback(
        &args.release_id,
        &args.actor,
        &args.environment,
        &args.deployment_id,
        &args.digest,
        args.deploy_port,
        &args.health_path,
    );
    tandatangan::periksa_token(&kunci, &isi, &args.token, tandatangan::sekarang())
}

/// Lokasi kunci HMAC approval: argumen eksplisit, env, lalu lokasi baku runner.
fn jalur_kunci_approval(eksplisit: Option<&Path>) -> PathBuf {
    if let Some(path) = eksplisit {
        return path.to_path_buf();
    }
    if let Ok(nilai) = std::env::var("AUTORE_APPROVAL_SECRET_FILE") {
        if !nilai.trim().is_empty() {
            return PathBuf::from(nilai);
        }
    }
    PathBuf::from("/etc/autore/approval.key")
}

fn baca_kunci_approval(eksplisit: Option<&Path>) -> Result<Vec<u8>, String> {
    tandatangan::baca_kunci(&jalur_kunci_approval(eksplisit))
}

/// Gerbang promosi production: token tanda tangan + aturan empat mata di ledger.
/// Token lebih dulu, supaya job yang dipicu langsung tanpa kunci ditolak sebelum
/// menyentuh apa pun.
fn verify_approval(args: &VerifyApprovalArgs) -> Result<(), String> {
    let kunci = baca_kunci_approval(args.secret_file.as_deref())?;
    let isi = tandatangan::muatan(
        &args.release_id,
        &args.actor,
        &args.digest,
        args.container_port,
        args.deploy_port,
        &args.health_path,
    );
    tandatangan::periksa_token(&kunci, &isi, &args.token, tandatangan::sekarang())?;
    verify_approval_at(&workspace::workspace_dir(), args)
}

/// Gerbang empat mata untuk production. Dashboard (`web/apps/api/src/release-promote.ts`)
/// menolak promosi oleh penyetuju; jalur Jenkins tidak melewati API, jadi aturan
/// yang sama diperiksa di sini atas ledger yang sama. Keputusan yang dipakai =
/// event approve/reject TERAKHIR, sama seperti fold TypeScript.
fn verify_approval_at(dir: &Path, args: &VerifyApprovalArgs) -> Result<(), String> {
    let bagian: Vec<&str> = args.release_id.trim().split(':').collect();
    if bagian.len() != 3 || bagian[0].is_empty() || bagian[2].is_empty() {
        return Err(format!(
            "release id harus berbentuk app:commit:build, diterima: {:?}",
            args.release_id
        ));
    }
    let (app, build) = (bagian[0], bagian[2]);
    let id_setuju = format!("{app}-{build}-approved");
    let id_tolak = format!("{app}-{build}-rejected");
    let ledger = read_ledger_at(dir)?;
    let terakhir = ledger
        .events
        .iter()
        .rev()
        .find(|event| event.id == id_setuju || event.id == id_tolak);
    let Some(event) = terakhir else {
        return Err(format!(
            "release {} belum disetujui; promosi production butuh approval",
            args.release_id
        ));
    };
    if event.id == id_tolak {
        let alasan = event.error.as_deref().unwrap_or("tanpa alasan");
        return Err(format!("release {} ditolak ({alasan})", args.release_id));
    }
    let penyetuju = event
        .actor
        .as_deref()
        .map(str::trim)
        .filter(|teks| !teks.is_empty())
        .ok_or_else(|| format!("event approval {} tidak punya actor", event.id))?;
    if penyetuju.to_lowercase() == args.actor.trim().to_lowercase() {
        return Err(format!(
            "promosi production harus oleh orang berbeda dari penyetuju ({penyetuju})"
        ));
    }
    Ok(())
}

fn promote_id_at(dir: &Path, args: &PromoteIdArgs) -> Result<String, String> {
    let ledger = read_ledger_at(dir)?;
    let awalan = format!("{}-{}-promote-", args.app, args.build);
    let terpakai = ledger
        .events
        .iter()
        .filter(|event| event.id.starts_with(&awalan))
        .count();
    Ok(format!("{awalan}{}", terpakai + 1))
}

/// Id event rollback `<app>-<build>-rollback-<n>`. `n` dihitung dari ledger,
/// jadi dua job paralel bisa memakai `n` yang sama; append idempoten di
/// `append_event_at` menahan duplikatnya (hanya satu yang tercatat).
fn rollback_id_at(dir: &Path, args: &RollbackIdArgs) -> Result<String, String> {
    let ledger = read_ledger_at(dir)?;
    let awalan = format!("{}-{}-rollback-", args.app, args.build);
    let terpakai = ledger
        .events
        .iter()
        .filter(|event| event.id.starts_with(&awalan))
        .count();
    Ok(format!("{awalan}{}", terpakai + 1))
}

fn record(args: RecordArgs) -> Result<Event, String> {
    record_at(&workspace::workspace_dir(), args)
}

/// Inti `record`, tapi arah workspace eksplisit supaya tes tidak menulis ke
/// ledger nyata `~/autore-workspace/release-state.json`.
fn record_at(dir: &Path, args: RecordArgs) -> Result<Event, String> {
    let commit_subject = teks_pipeline(args.commit_subject.as_ref());
    let branch = rapikan_branch(args.branch.as_ref());
    let repo_url = teks_pipeline(args.repo_url.as_ref());
    let versi = teks_pipeline(args.versi.as_ref());
    let event = if let Some(ref path) = args.from_deploy_result {
        from_result(path, &args, commit_subject, branch, repo_url)?
    } else if args.event.as_deref() == Some("build_failed") {
        Event {
            id: args
                .id
                .clone()
                .unwrap_or_else(|| format!("{}-{}-build_failed", args.app, args.build)),
            ts: crate::status::now_iso8601(),
            kind: "build_failed".into(),
            app: args.app,
            environment: args.environment,
            request_id: args.request_id,
            commit: args.commit,
            build_number: args.build,
            commit_subject,
            branch,
            repo_url,
            versi,
            actor: args.actor.clone(),
            digest: None,
            image_ref: None,
            deployment_id: None,
            outcome: None,
            active_before: None,
            active_after: None,
            health: None,
            health_url: None,
            error: Some(args.error.unwrap_or_else(|| "pipeline gagal".into())),
        }
    } else {
        return Err("pakai --from-deploy-result atau --event build_failed".into());
    };
    append_event_at(dir, event.clone())?;
    Ok(event)
}

fn from_result(
    path: &Path,
    args: &RecordArgs,
    commit_subject: Option<String>,
    branch: Option<String>,
    repo_url: Option<String>,
) -> Result<Event, String> {
    let versi = teks_pipeline(args.versi.as_ref());
    let raw =
        fs::read_to_string(path).map_err(|e| format!("gagal baca {}: {e}", path.display()))?;
    let value: Value = serde_json::from_str(&raw).map_err(|e| format!("result bukan JSON: {e}"))?;
    let digest = value
        .get("requested_digest")
        .and_then(Value::as_str)
        .ok_or("result tanpa requested_digest")?;
    if !digest.starts_with("sha256:") || digest.len() != 71 {
        return Err("requested_digest bukan sha256:64hex".into());
    }
    let outcome = value
        .get("outcome")
        .and_then(Value::as_str)
        .ok_or("result tanpa outcome")?;
    let deployment_id = value
        .get("deployment_id")
        .and_then(Value::as_str)
        .ok_or("result tanpa deployment_id")?;
    Ok(Event {
        id: args
            .id
            .clone()
            .unwrap_or_else(|| format!("{}-{}-deploy_result", args.app, args.build)),
        ts: crate::status::now_iso8601(),
        kind: "deploy_result".into(),
        app: args.app.clone(),
        environment: args.environment.clone(),
        request_id: args.request_id.clone(),
        commit: args.commit.clone(),
        build_number: args.build,
        commit_subject,
        branch,
        repo_url,
        versi,
        actor: args.actor.clone(),
        digest: Some(digest.into()),
        image_ref: value
            .get("image_ref")
            .and_then(Value::as_str)
            .map(str::to_string),
        deployment_id: Some(deployment_id.into()),
        outcome: Some(outcome.into()),
        active_before: value.get("active_before").cloned(),
        active_after: value.get("active_after").cloned(),
        health: value
            .get("health")
            .and_then(Value::as_str)
            .map(str::to_string),
        health_url: value
            .get("health_url")
            .and_then(Value::as_str)
            .map(str::to_string),
        error: value
            .get("error")
            .and_then(Value::as_str)
            .map(str::to_string),
    })
}

fn status(json: bool) -> Result<(), String> {
    let ledger = read_ledger_at(&workspace::workspace_dir())?;
    if json {
        println!(
            "{}",
            serde_json::to_string(&ledger).map_err(|e| e.to_string())?
        );
    } else {
        println!("{} event", ledger.events.len());
        for event in ledger.events.iter().rev().take(10) {
            println!(
                "{} {} {}#{}",
                event.ts, event.kind, event.app, event.build_number
            );
        }
    }
    Ok(())
}

/// Baca seluruh riwayat rilis.
///
/// Masa transisi: segmen bulanan (`release-state/YYYY-MM.jsonl`) dan ledger lama
/// (`release-state.json`) sama-sama dibaca lalu digabung per id, karena penulis
/// lama masih menulis ke berkas tunggal. Event yang id-nya sama diambil dari
/// ledger lama (penulis aktif), lalu hasilnya diurutkan menurut `ts`.
///
/// Tidak ada pemangkasan di sini: riwayat hanya boleh dipangkas lewat perintah
/// manual yang disengaja.
pub(crate) fn read_ledger_at(dir: &Path) -> Result<Ledger, String> {
    // Penggabungan segmen + ledger lama ada di satu tempat (`ledger::baca_gabungan`)
    // supaya CLI, perintah `autore ledger`, dan pembaca lain tidak punya aturan urutan
    // yang berbeda-beda.
    let (nilai, _baris_rusak) = crate::ledger::baca_gabungan(dir)?;
    let mut events = Vec::with_capacity(nilai.len());
    let mut dilewati = 0usize;
    for item in nilai {
        match serde_json::from_value::<Event>(item) {
            Ok(event) => events.push(event),
            // Satu event berbentuk asing tidak boleh menjatuhkan seluruh riwayat.
            Err(_) => dilewati += 1,
        }
    }
    if dilewati > 0 {
        eprintln!("peringatan: {dilewati} event tidak dikenali dan dilewati");
    }
    Ok(Ledger { version: 1, events })
}

pub(crate) fn append_event_at(dir: &Path, event: Event) -> Result<(), String> {
    let lock = dir.join(APPEND_LOCK);
    let _guard = acquire_append_lock(&lock)?;
    // Idempoten berdasarkan id: event yang sudah ada (di segmen maupun di ledger
    // lama) tidak ditulis dua kali. Penulisan sendiri hanya menambah satu baris ke
    // segmen bulan berjalan, jadi biayanya tetap walau riwayat sudah bertahun-tahun.
    if read_ledger_at(dir)?
        .events
        .iter()
        .any(|item| item.id == event.id)
    {
        return Ok(());
    }
    let nilai =
        serde_json::to_value(&event).map_err(|e| format!("event tidak bisa diserialisasi: {e}"))?;
    crate::ledger::tambah(dir, &nilai)?;
    Ok(())
}

struct LockGuard(PathBuf);

impl Drop for LockGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// Lock dianggap "sedang dipakai" (coba lagi), bukan gagal permanen.
///
/// Di Windows, `create_new` pada berkas yang sedang dibuat atau baru dihapus thread
/// lain bisa dilaporkan sebagai `Access is denied` (5) atau `sharing violation` (32),
/// bukan `AlreadyExists`. Tanpa perlakuan ini, penulisan ledger paralel gagal acak di
/// Windows padahal di Linux lulus — persis yang membuat gate CI merah sesekali.
fn kunci_sibuk(e: &std::io::Error) -> bool {
    #[cfg(windows)]
    {
        e.kind() == std::io::ErrorKind::AlreadyExists
            || matches!(e.raw_os_error(), Some(5) | Some(32))
    }
    #[cfg(not(windows))]
    {
        e.kind() == std::io::ErrorKind::AlreadyExists
    }
}

fn acquire_append_lock(path: &Path) -> Result<LockGuard, String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("gagal buat lock dir: {e}"))?;
    }
    let mut terakhir: Option<std::io::Error> = None;
    for _ in 0..100 {
        match OpenOptions::new().write(true).create_new(true).open(path) {
            Ok(mut file) => {
                let _ = writeln!(file, "{}", std::process::id());
                return Ok(LockGuard(path.to_path_buf()));
            }
            Err(e) if kunci_sibuk(&e) => {
                terakhir = Some(e);
                thread::sleep(Duration::from_millis(25));
            }
            Err(e) => return Err(format!("gagal acquire append lock: {e}")),
        }
    }
    Err(match terakhir {
        Some(e) => format!(
            "append lock sibuk setelah 100 percobaan: {} ({e})",
            path.display()
        ),
        None => format!("append lock sibuk: {}", path.display()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn event(id: &str) -> Event {
        Event {
            id: id.into(),
            ts: "2026-11-13T04:00:00Z".into(),
            kind: "requested".into(),
            app: "tes-testing".into(),
            environment: "staging".into(),
            request_id: "req".into(),
            commit: "a".repeat(40),
            build_number: 1,
            commit_subject: None,
            branch: None,
            repo_url: None,
            versi: None,
            actor: Some("operator".into()),
            digest: None,
            image_ref: None,
            deployment_id: None,
            outcome: None,
            active_before: None,
            active_after: None,
            health: None,
            health_url: None,
            error: None,
        }
    }

    #[test]
    fn append_paralel_tidak_kehilangan_event() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().to_path_buf();
        let mut handles = Vec::new();
        for i in 0..8 {
            let dir = dir.clone();
            handles.push(std::thread::spawn(move || {
                append_event_at(&dir, event(&format!("evt-{i}"))).unwrap();
            }));
        }
        for handle in handles {
            handle.join().unwrap();
        }
        let ledger = read_ledger_at(&dir).unwrap();
        assert_eq!(ledger.events.len(), 8);
        assert!(!dir.join(APPEND_LOCK).exists(), "lock append harus dilepas");
    }

    #[test]
    fn lock_sibuk_dikenali_dari_kind_bereaksi_seperti_dipakai() {
        let ada = std::io::Error::from(std::io::ErrorKind::AlreadyExists);
        assert!(kunci_sibuk(&ada));
        let hilang = std::io::Error::from(std::io::ErrorKind::NotFound);
        assert!(!kunci_sibuk(&hilang));
    }

    #[cfg(windows)]
    #[test]
    fn lock_sibuk_windows_mengenali_access_denied_dan_sharing_violation() {
        // create_new pada berkas yang sedang dibuat/dihapus thread lain di Windows
        // muncul sebagai 5 (Access is denied) atau 32 (sharing violation).
        assert!(kunci_sibuk(&std::io::Error::from_raw_os_error(5)));
        assert!(kunci_sibuk(&std::io::Error::from_raw_os_error(32)));
        assert!(!kunci_sibuk(&std::io::Error::from_raw_os_error(2)));
    }

    #[test]
    fn append_idempoten_untuk_id_sama() {
        let tmp = TempDir::new().unwrap();
        append_event_at(tmp.path(), event("sama")).unwrap();
        append_event_at(tmp.path(), event("sama")).unwrap();
        assert_eq!(read_ledger_at(tmp.path()).unwrap().events.len(), 1);
    }

    #[test]
    fn id_rollback_berurutan_per_build() {
        let tmp = TempDir::new().unwrap();
        let args = RollbackIdArgs {
            app: "tes-testing".into(),
            build: 7,
        };
        assert_eq!(
            rollback_id_at(tmp.path(), &args).unwrap(),
            "tes-testing-7-rollback-1"
        );

        append_event_at(tmp.path(), event("tes-testing-7-rollback-1")).unwrap();
        append_event_at(tmp.path(), event("tes-testing-7-deploy_result")).unwrap();
        assert_eq!(
            rollback_id_at(tmp.path(), &args).unwrap(),
            "tes-testing-7-rollback-2"
        );

        // Build lain punya deret sendiri.
        let lain = RollbackIdArgs {
            app: "tes-testing".into(),
            build: 8,
        };
        assert_eq!(
            rollback_id_at(tmp.path(), &lain).unwrap(),
            "tes-testing-8-rollback-1"
        );
    }

    #[test]
    fn id_promote_berurutan_per_build() {
        let tmp = TempDir::new().unwrap();
        let args = PromoteIdArgs {
            app: "tes-testing".into(),
            build: 4,
        };
        assert_eq!(
            promote_id_at(tmp.path(), &args).unwrap(),
            "tes-testing-4-promote-1"
        );
        append_event_at(tmp.path(), event("tes-testing-4-promote-1")).unwrap();
        assert_eq!(
            promote_id_at(tmp.path(), &args).unwrap(),
            "tes-testing-4-promote-2"
        );
    }

    #[test]
    fn trigger_promote_menolak_digest_bukan_sha256() {
        let args = TriggerPromoteArgs {
            job: "tes-testing-promote".into(),
            app: "tes-testing".into(),
            digest: "latest".into(),
            release_id: "tes-testing:abc:1".into(),
            build: 1,
            actor: "budi".into(),
            container_port: 8080,
            deploy_port: 8154,
            health_path: "/health".into(),
            secret_file: None,
        };
        let err = trigger_promote(args).unwrap_err();
        assert!(err.contains("sha256"), "pesan harus menyebut sha256: {err}");
    }

    #[test]
    fn trigger_promote_menolak_path_health_tidak_sah() {
        let dasar = |health_path: &str| TriggerPromoteArgs {
            job: "tes-testing-promote".into(),
            app: "tes-testing".into(),
            digest: format!("sha256:{}", "a".repeat(64)),
            release_id: "tes-testing:abc:1".into(),
            build: 1,
            actor: "budi".into(),
            container_port: 8080,
            deploy_port: 8154,
            health_path: health_path.into(),
            secret_file: None,
        };
        for tidak_sah in [
            "actuator/health",
            "health",
            "",
            "/health?x=1",
            "/health'bad",
        ] {
            let err = trigger_promote(dasar(tidak_sah)).unwrap_err();
            assert!(
                err.contains("Path health"),
                "{tidak_sah:?} seharusnya ditolak sebagai path health, dapat: {err}"
            );
        }
    }

    #[test]
    fn environment_rollback_tanpa_default() {
        assert!(validasi_environment_rollback("staging").is_ok());
        assert!(validasi_environment_rollback("production").is_ok());
        for asing in ["", "Prod", "PRODUCTION", "prod", "staging "] {
            assert!(
                validasi_environment_rollback(asing).is_err(),
                "{asing:?} seharusnya ditolak"
            );
        }
    }

    #[test]
    fn record_rollback_memakai_id_dan_actor_eksplisit() {
        let tmp = TempDir::new().unwrap();
        let hasil = tmp.path().join("result.json");
        fs::write(
            &hasil,
            serde_json::json!({
                "requested_digest": "sha256:".to_string() + &"a".repeat(64),
                "outcome": "rolled_back",
                "deployment_id": "dep-lama",
                "health": "ok",
                "active_before": { "deployment_id": "dep-baru", "digest": "sha256:".to_string() + &"b".repeat(64) },
            })
            .to_string(),
        )
        .unwrap();
        let args = RecordArgs {
            from_deploy_result: Some(hasil),
            event: None,
            app: "tes-testing".into(),
            environment: "staging".into(),
            build: 7,
            commit: "a".repeat(40),
            request_id: "pipeline".into(),
            error: None,
            id: Some("tes-testing-7-rollback-1".into()),
            actor: Some("budi".into()),
            commit_subject: None,
            branch: None,
            repo_url: None,
            versi: None,
        };

        let tmp_ws = TempDir::new().unwrap();
        let event = record_at(tmp_ws.path(), args).unwrap();
        assert_eq!(event.id, "tes-testing-7-rollback-1");
        assert_eq!(event.actor.as_deref(), Some("budi"));
        assert_eq!(event.environment, "staging");
        assert_eq!(event.outcome.as_deref(), Some("rolled_back"));
        assert_eq!(event.health.as_deref(), Some("ok"));
        // Dashboard menolak seluruh muatan kalau ts bukan ISO-8601; ts berbentuk
        // "<epoch>Z" lolos ke ledger dan UI mati dengan kartu "Terjadi Kesalahan".
        assert_eq!(
            event.ts.len(),
            20,
            "ts harus ISO-8601, bukan epoch: {}",
            event.ts
        );
        assert!(event.ts.ends_with('Z'), "ts={}", event.ts);
    }

    #[test]
    fn record_menyimpan_metadata_commit_dan_branch() {
        let tmp = TempDir::new().unwrap();
        let hasil = tmp.path().join("result.json");
        fs::write(
            &hasil,
            serde_json::json!({
                "requested_digest": "sha256:".to_string() + &"a".repeat(64),
                "outcome": "success",
                "deployment_id": "dep-1",
                "health": "ok",
            })
            .to_string(),
        )
        .unwrap();
        let args = RecordArgs {
            from_deploy_result: Some(hasil),
            event: None,
            app: "tes-testing".into(),
            environment: "staging".into(),
            build: 9,
            commit: "a".repeat(40),
            request_id: "build-9".into(),
            error: None,
            id: None,
            actor: None,
            commit_subject: Some("  perbaiki login  ".into()),
            branch: Some("origin/main".into()),
            repo_url: Some("https://github.com/tugure-git-intern/tes-testing".into()),
            versi: None,
        };

        let tmp_ws = TempDir::new().unwrap();
        let event = record_at(tmp_ws.path(), args).unwrap();
        assert_eq!(event.commit_subject.as_deref(), Some("perbaiki login"));
        assert_eq!(event.branch.as_deref(), Some("main"));
        assert_eq!(
            event.repo_url.as_deref(),
            Some("https://github.com/tugure-git-intern/tes-testing")
        );
    }

    #[test]
    fn build_failed_membawa_metadata_commit_dan_menolak_teks_kosong() {
        let tmp = TempDir::new().unwrap();
        let args = RecordArgs {
            from_deploy_result: None,
            event: Some("build_failed".into()),
            app: "tes-testing".into(),
            environment: "staging".into(),
            build: 10,
            commit: "b".repeat(40),
            request_id: "build-10".into(),
            error: Some("4. Clippy".into()),
            id: None,
            actor: None,
            commit_subject: Some("   ".into()),
            branch: Some("refs/heads/main".into()),
            repo_url: Some("".into()),
            versi: None,
        };

        let event = record_at(tmp.path(), args).unwrap();
        // Spasi/kosong berarti "tidak diketahui", bukan string kosong di ledger.
        assert_eq!(event.commit_subject, None);
        assert_eq!(event.branch.as_deref(), Some("main"));
        assert_eq!(event.repo_url, None);
        assert_eq!(event.kind, "build_failed");
    }

    #[test]
    fn ledger_kosong_dibaca_sebagai_event_kosong() {
        let tmp = TempDir::new().unwrap();
        assert!(read_ledger_at(tmp.path()).unwrap().events.is_empty());
    }

    fn tulis_ledger_lama(dir: &Path, events: Vec<Event>) {
        let ledger = Ledger { version: 1, events };
        fs::write(
            dir.join(crate::ledger::LEDGER_LAMA),
            serde_json::to_string_pretty(&ledger).unwrap(),
        )
        .unwrap();
    }

    fn tulis_segmen(dir: &Path, events: &[Event]) {
        for event in events {
            let nilai = serde_json::to_value(event).unwrap();
            crate::ledger::tambah(dir, &nilai).unwrap();
        }
    }

    #[test]
    fn segmen_dan_ledger_lama_digabung_tanpa_duplikat() {
        let tmp = TempDir::new().unwrap();
        let mut a = event("sama");
        a.ts = "2026-11-26T10:00:00Z".into();
        let mut b = event("baru");
        b.ts = "2026-11-27T10:00:00Z".into();
        tulis_ledger_lama(tmp.path(), vec![a.clone()]);
        tulis_segmen(tmp.path(), &[a, b]);
        let ledger = read_ledger_at(tmp.path()).unwrap();
        assert_eq!(ledger.events.len(), 2);
        assert_eq!(ledger.events[0].id, "sama");
        assert_eq!(ledger.events[1].id, "baru");
    }

    #[test]
    fn hanya_segmen_tanpa_ledger_lama_tetap_terbaca() {
        let tmp = TempDir::new().unwrap();
        tulis_segmen(tmp.path(), &[event("satu"), event("dua")]);
        let ledger = read_ledger_at(tmp.path()).unwrap();
        assert_eq!(ledger.events.len(), 2);
    }

    #[test]
    fn membaca_tidak_lagi_memangkas_riwayat() {
        let tmp = TempDir::new().unwrap();
        let banyak: Vec<Event> = (0..600)
            .map(|i| {
                let mut e = event(&format!("e{i}"));
                e.ts = format!("2026-11-{:02}T10:00:00Z", (i % 28) + 1);
                e
            })
            .collect();
        tulis_ledger_lama(tmp.path(), banyak);
        let ledger = read_ledger_at(tmp.path()).unwrap();
        assert_eq!(ledger.events.len(), 600);
    }

    #[test]
    fn event_build_failed_membawa_versi_dari_pipeline() {
        let tmp = TempDir::new().unwrap();
        let args = |versi: &str| RecordArgs {
            from_deploy_result: None,
            event: Some("build_failed".into()),
            app: "tes-web".into(),
            environment: "staging".into(),
            build: 12,
            commit: "a".repeat(40),
            request_id: "pipeline".into(),
            error: None,
            id: None,
            actor: None,
            commit_subject: None,
            branch: None,
            repo_url: None,
            versi: Some(versi.into()),
        };
        let event = record_at(tmp.path(), args("1.2.3")).unwrap();
        assert_eq!(event.versi.as_deref(), Some("1.2.3"));
        // Spasi saja = tidak dideklarasikan: field hilang, bukan string kosong.
        let kosong = record_at(tmp.path(), args("   ")).unwrap();
        assert_eq!(kosong.versi, None);
    }

    fn event_keputusan(id: &str, kind: &str, actor: &str) -> Event {
        Event {
            kind: kind.into(),
            actor: Some(actor.into()),
            ..event(id)
        }
    }

    fn args_release(release_id: &str, actor: &str) -> VerifyApprovalArgs {
        VerifyApprovalArgs {
            release_id: release_id.into(),
            actor: actor.into(),
            token: concat!("v1:", "0:00").into(),
            digest: format!("sha256:{}", "a".repeat(64)),
            container_port: 8080,
            deploy_port: 8154,
            health_path: "/health".into(),
            secret_file: None,
        }
    }

    const RILIS: &str = "tes-testing:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:4";

    fn args_rollback(release_id: &str, actor: &str) -> VerifyRollbackArgs {
        VerifyRollbackArgs {
            release_id: release_id.into(),
            actor: actor.into(),
            environment: "production".into(),
            deployment_id: "tes-testing-production-3".into(),
            digest: format!("sha256:{}", "b".repeat(64)),
            deploy_port: 8154,
            health_path: "/health".into(),
            token: String::new(),
            secret_file: None,
        }
    }

    /// Kunci uji ditulis ke TempDir; tidak menyentuh /etc/autore/approval.key.
    fn kunci_uji(dir: &TempDir) -> std::path::PathBuf {
        let jalur = dir.path().join("approval.key");
        std::fs::write(&jalur, "a".repeat(64)).unwrap();
        jalur
    }

    #[test]
    fn token_rollback_terikat_ke_setiap_field() {
        let tmp = TempDir::new().unwrap();
        let kunci = kunci_uji(&tmp);
        let args = args_rollback(RILIS, "admin-dua");
        let token = sign_rollback(&SignRollbackArgs {
            release_id: args.release_id.clone(),
            actor: args.actor.clone(),
            environment: args.environment.clone(),
            deployment_id: args.deployment_id.clone(),
            digest: args.digest.clone(),
            deploy_port: args.deploy_port,
            health_path: args.health_path.clone(),
            ttl: 600,
            secret_file: Some(kunci.clone()),
        })
        .unwrap();

        // Token sah diterima apa adanya.
        let sah = VerifyRollbackArgs {
            token: token.clone(),
            secret_file: Some(kunci.clone()),
            ..args_rollback(RILIS, "admin-dua")
        };
        assert!(verify_rollback(&sah).is_ok());

        // Setiap field yang berubah membatalkan token: kalau satu saja lolos,
        // parameter job yang bisa diisi siapa pun akan menentukan rollback.
        let mut beda_digest = args_rollback(RILIS, "admin-dua");
        beda_digest.digest = format!("sha256:{}", "c".repeat(64));
        let mut beda_env = args_rollback(RILIS, "admin-dua");
        beda_env.environment = "staging".into();
        let mut beda_deployment = args_rollback(RILIS, "admin-dua");
        beda_deployment.deployment_id = "tes-testing-production-1".into();
        let mut beda_actor = args_rollback(RILIS, "orang-lain");
        let mut beda_port = args_rollback(RILIS, "admin-dua");
        beda_port.deploy_port = 8153;
        for kasus in [
            beda_digest,
            beda_env,
            beda_deployment,
            beda_actor,
            beda_port,
        ] {
            let hasil = VerifyRollbackArgs {
                token: token.clone(),
                secret_file: Some(kunci.clone()),
                ..kasus
            };
            let err = verify_rollback(&hasil).unwrap_err();
            assert!(
                err.contains("tidak cocok"),
                "token seharusnya ditolak untuk field yang berbeda, dapat: {err}"
            );
        }
    }

    #[test]
    fn token_promosi_tidak_bisa_dipakai_untuk_rollback() {
        let tmp = TempDir::new().unwrap();
        let kunci = kunci_uji(&tmp);
        // Muatan promosi dan muatan rollback berbeda (penanda + field berbeda),
        // jadi token yang ditandatangani untuk satu jalur tidak sah di jalur lain.
        let token_promosi = buat_token_approval(
            RILIS,
            "admin-dua",
            &format!("sha256:{}", "b".repeat(64)),
            8080,
            8154,
            "/health",
            600,
            Some(kunci.as_path()),
        )
        .unwrap();
        let args = VerifyRollbackArgs {
            token: token_promosi,
            secret_file: Some(kunci),
            ..args_rollback(RILIS, "admin-dua")
        };
        let err = verify_rollback(&args).unwrap_err();
        assert!(err.contains("tidak cocok"), "{err}");
    }

    #[test]
    fn verify_approval_menolak_pelaku_yang_sama_dengan_penyetuju() {
        let tmp = TempDir::new().unwrap();
        append_event_at(
            tmp.path(),
            event_keputusan("tes-testing-4-approved", "approved", "Tugure-Git-Intern"),
        )
        .unwrap();
        let err =
            verify_approval_at(tmp.path(), &args_release(RILIS, "tugure-git-intern")).unwrap_err();
        assert!(err.contains("orang berbeda dari penyetuju"), "{err}");
    }

    #[test]
    fn verify_approval_menerima_penyetuju_berbeda() {
        let tmp = TempDir::new().unwrap();
        append_event_at(
            tmp.path(),
            event_keputusan("tes-testing-4-approved", "approved", "qa-satu"),
        )
        .unwrap();
        assert!(verify_approval_at(tmp.path(), &args_release(RILIS, "admin-dua")).is_ok());
    }

    #[test]
    fn verify_approval_menolak_tanpa_approval_dan_penolakan_terakhir() {
        let args = args_release(RILIS, "admin-dua");

        let kosong = TempDir::new().unwrap();
        let err = verify_approval_at(kosong.path(), &args).unwrap_err();
        assert!(err.contains("belum disetujui"), "{err}");

        let ditolak = TempDir::new().unwrap();
        append_event_at(
            ditolak.path(),
            event_keputusan("tes-testing-4-approved", "approved", "qa-satu"),
        )
        .unwrap();
        let mut tolak = event_keputusan("tes-testing-4-rejected", "rejected", "qa-dua");
        tolak.error = Some("health staging merah".into());
        append_event_at(ditolak.path(), tolak).unwrap();
        let err = verify_approval_at(ditolak.path(), &args).unwrap_err();
        assert!(err.contains("ditolak"), "{err}");
    }

    #[test]
    fn verify_approval_menolak_release_id_malformed() {
        let tmp = TempDir::new().unwrap();
        let err = verify_approval_at(tmp.path(), &args_release("tes-testing:aaaa", "admin-dua"))
            .unwrap_err();
        assert!(err.contains("app:commit:build"), "{err}");
    }
}

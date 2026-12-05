//! `autore pipeline identity` — identitas aplikasi yang tidak bisa dipalsukan repo.
//!
//! Jenkinsfile di repo aplikasi bisa mengirim `appName`/`deployPort` apa pun ke
//! shared library. Kalau pipeline memakai nilai itu, satu repo bisa publish dan
//! deploy atas nama aplikasi lain. Modul ini menyediakan sumber kebenaran lain:
//! **nama job Jenkins** (dibuat admin lewat `autore connect`) dipetakan ke
//! ledger workspace (`registry.tsv` + `environments.json`).
//!
//! Keluaran modul ini dipakai `vars/autorePipeline.groovy`, bukan Jenkinsfile.
//! Read-only: tidak pernah menulis ledger.

use clap::Args;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Job promosi/rollback memakai nama `<app>-promote` / `<app>-rollback`.
const SUFIKS_JOB: [&str; 2] = ["-promote", "-rollback"];

/// Satu identitas aplikasi hasil pemetaan job.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identitas {
    pub app: String,
    pub app_port: u16,
    pub deploy_port: u16,
    pub deploy_name: String,
    /// Port deploy menurut `registry.tsv`, kalau berbeda dari port yang benar-benar
    /// dipakai (`environments.json`). Bukan kegagalan: registry.tsv bisa basi.
    pub port_registry: Option<u16>,
}

#[derive(Debug, Clone, Args)]
pub struct Tanya {
    /// Nama job Jenkins (`env.JOB_NAME`); sufiks -promote/-rollback dipetakan ke app-nya
    #[arg(long, value_name = "JOB")]
    pub job: String,

    /// Folder ledger (default: $AUTORE_WORKSPACE, lalu ~/autore-workspace)
    #[arg(long, value_name = "DIR")]
    pub workspace: Option<PathBuf>,

    /// Cetak dokumen JSON (dipakai pipeline)
    #[arg(long)]
    pub json: bool,
}

/// Nama aplikasi dari nama job: buang sufiks promote/rollback.
pub fn app_dari_job(job: &str) -> &str {
    let job = job.trim();
    for sufiks in SUFIKS_JOB {
        if let Some(dasar) = job.strip_suffix(sufiks) {
            if !dasar.is_empty() {
                return dasar;
            }
        }
    }
    job
}

/// Nama aplikasi yang boleh dipakai di path registry, nama container, dan tag
/// image: huruf kecil/angka/tanda hubung, diawali huruf atau angka, maksimal 63.
pub fn nama_sah(nama: &str) -> bool {
    if nama.is_empty() || nama.len() > 63 {
        return false;
    }
    let mut karakter = nama.chars();
    let pertama = karakter.next().unwrap_or('-');
    if !pertama.is_ascii_lowercase() && !pertama.is_ascii_digit() {
        return false;
    }
    karakter.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn workspace_bawaan() -> PathBuf {
    if let Ok(dir) = std::env::var("AUTORE_WORKSPACE") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    crate::workspace::workspace_dir()
}

/// Port staging dari `environments.json` untuk aplikasi ini (kalau ada).
fn port_staging(workspace: &Path, app: &str) -> Result<Option<u16>, String> {
    let path = workspace.join("environments.json");
    let Ok(isi) = std::fs::read_to_string(&path) else {
        return Ok(None);
    };
    let dokumen: Value = serde_json::from_str(&isi)
        .map_err(|e| format!("environments.json tidak bisa dibaca: {e}"))?;
    Ok(dokumen
        .get(app)
        .and_then(|a| a.get("staging"))
        .and_then(|s| s.get("deploy_port"))
        .and_then(|p| p.as_u64())
        .and_then(|p| u16::try_from(p).ok()))
}

/// Cari identitas untuk sebuah job. `Ok(None)` = job tidak terdaftar (build
/// Autore sendiri, mis. `autore-e2e`), bukan kegagalan.
pub fn cari(workspace: &Path, job: &str) -> Result<Option<Identitas>, String> {
    let app = app_dari_job(job);
    if !nama_sah(app) {
        return Err(format!(
            "nama aplikasi dari job '{job}' tidak sah: '{app}' (harus ^[a-z0-9][a-z0-9-]{{0,62}}$)"
        ));
    }

    let entri = crate::workspace::entri_registry(workspace)
        .into_iter()
        .find(|(nama, _, _)| nama == app);
    let staging = port_staging(workspace, app)?;

    // Port yang BENAR-BENAR dipakai deploy adalah yang tercatat di
    // environments.json (container yang hidup memakai port itu). registry.tsv
    // hanya cadangan: isinya bisa basi karena dua alokator port yang berbeda.
    let deploy_port = match (staging, entri.as_ref().map(|(_, _, d)| *d)) {
        (Some(port), _) => port,
        (None, Some(port)) => port,
        (None, None) => return Ok(None),
    };
    let app_port = match entri.as_ref().map(|(_, a, _)| *a) {
        Some(port) => port,
        None => port_container(workspace, app)?.unwrap_or(8000),
    };
    let port_registry = entri
        .as_ref()
        .map(|(_, _, d)| *d)
        .filter(|d| *d != deploy_port);

    Ok(Some(Identitas {
        app: app.to_string(),
        app_port,
        deploy_port,
        deploy_name: app.to_string(),
        port_registry,
    }))
}

fn port_container(workspace: &Path, app: &str) -> Result<Option<u16>, String> {
    let path = workspace.join("environments.json");
    let Ok(isi) = std::fs::read_to_string(&path) else {
        return Ok(None);
    };
    let dokumen: Value = serde_json::from_str(&isi)
        .map_err(|e| format!("environments.json tidak bisa dibaca: {e}"))?;
    Ok(dokumen
        .get(app)
        .and_then(|a| a.get("production"))
        .and_then(|p| p.get("container_port"))
        .and_then(|p| p.as_u64())
        .and_then(|p| u16::try_from(p).ok()))
}

impl Tanya {
    pub fn jalankan(&self) -> i32 {
        let workspace = self.workspace.clone().unwrap_or_else(workspace_bawaan);
        let app = app_dari_job(&self.job);

        match cari(&workspace, &self.job) {
            Ok(Some(id)) => {
                if self.json {
                    println!(
                        "{}",
                        json!({
                            "registered": true,
                            "job": self.job,
                            "app": id.app,
                            "appPort": id.app_port,
                            "deployPort": id.deploy_port,
                            "deployName": id.deploy_name,
                            "portRegistry": id.port_registry,
                            "workspace": workspace.to_string_lossy(),
                        })
                    );
                } else {
                    println!(
                        "app={} appPort={} deployPort={} deployName={}",
                        id.app, id.app_port, id.deploy_port, id.deploy_name
                    );
                    if let Some(basi) = id.port_registry {
                        eprintln!(
                            "PERINGATAN: registry.tsv menyebut deploy_port={basi}, tetapi yang dipakai {}. \
                             registry.tsv tidak dipakai untuk deploy.",
                            id.deploy_port
                        );
                    }
                }
                0
            }
            // Job tidak terdaftar = build Autore sendiri. Bukan kegagalan; pipeline
            // memakainya untuk mode "self build" (tanpa publish/deploy identity).
            Ok(None) => {
                if self.json {
                    println!(
                        "{}",
                        json!({
                            "registered": false,
                            "job": self.job,
                            "app": app,
                            "workspace": workspace.to_string_lossy(),
                        })
                    );
                } else {
                    println!(
                        "job '{}' tidak terdaftar di ledger ({}); mode self build",
                        self.job,
                        workspace.display()
                    );
                }
                3
            }
            Err(pesan) => {
                eprintln!("GAGAL: {pesan}");
                2
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn siapkan(isi_registry: &str, isi_env: Option<&str>) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("registry.tsv"), isi_registry).unwrap();
        if let Some(env) = isi_env {
            std::fs::write(dir.path().join("environments.json"), env).unwrap();
        }
        dir
    }

    #[test]
    fn job_biasa_dipetakan_ke_app_di_registry() {
        let dir = siapkan("e2e-staging-port\t8000\t8305\n", None);
        let id = cari(dir.path(), "e2e-staging-port").unwrap().unwrap();
        assert_eq!(id.app, "e2e-staging-port");
        assert_eq!(id.app_port, 8000);
        assert_eq!(id.deploy_port, 8305);
        assert_eq!(id.deploy_name, "e2e-staging-port");
        assert_eq!(id.port_registry, None);
    }

    #[test]
    fn job_promote_dan_rollback_memakai_app_yang_sama() {
        let dir = siapkan("health-smoke-java\t8000\t8314\n", None);
        for job in ["health-smoke-java-promote", "health-smoke-java-rollback"] {
            let id = cari(dir.path(), job).unwrap().unwrap();
            assert_eq!(id.app, "health-smoke-java");
            assert_eq!(id.deploy_port, 8314);
        }
    }

    #[test]
    fn job_tidak_terdaftar_mengembalikan_none_bukan_galat() {
        let dir = siapkan("tes-initt\t8000\t8305\n", None);
        assert_eq!(cari(dir.path(), "autore-e2e").unwrap(), None);
    }

    #[test]
    fn nama_job_tidak_sah_ditolak() {
        let dir = siapkan("", None);
        for job in ["../../etc", "App_Besar", "-awal", "a".repeat(64).as_str()] {
            assert!(cari(dir.path(), job).is_err(), "harus ditolak: {job}");
        }
    }

    #[test]
    fn port_staging_menang_dan_registry_yang_basi_dilaporkan() {
        // Kasus nyata: registry.tsv bilang 8083, environments.json bilang 8332,
        // dan container yang hidup memakai 8332.
        let dir = siapkan(
            "e2e-staging-port\t8000\t8083\n",
            Some(r#"{"e2e-staging-port":{"staging":{"deploy_port":8332}}}"#),
        );
        let id = cari(dir.path(), "e2e-staging-port").unwrap().unwrap();
        assert_eq!(id.deploy_port, 8332);
        assert_eq!(id.port_registry, Some(8083));
    }

    #[test]
    fn app_hanya_di_environments_json_tetap_dikenali() {
        let dir = siapkan(
            "",
            Some(
                r#"{"project-a":{"staging":{"deploy_port":8310},"production":{"container_port":8000,"deploy_port":8311}}}"#,
            ),
        );
        let id = cari(dir.path(), "project-a").unwrap().unwrap();
        assert_eq!(id.deploy_port, 8310);
        assert_eq!(id.app_port, 8000);
        assert_eq!(id.port_registry, None);
    }

    #[test]
    fn registry_rusak_dilewati_bukan_panik() {
        // Baris tanpa port deploy yang sah dilewati (perilaku entri_registry),
        // bukan membuat seluruh pencarian gagal.
        let dir = siapkan("baris-rusak\ntes\t8000\tbukan-angka\n", None);
        assert_eq!(cari(dir.path(), "tes").unwrap(), None);
    }
}

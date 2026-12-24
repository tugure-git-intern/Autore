//! `autore init` tanpa TTY: nilai yang tidak disebut memakai bawaan, deteksi
//! stack yang gagal berteriak. Semua tes menjalankan binary sungguhan dengan
//! stdin tertutup, seperti script/CI.

use std::fs;
use std::path::Path;
use std::process::{Command, Output, Stdio};

use tempfile::TempDir;

fn init(ws: &Path, cwd: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_autore"))
        .arg("init")
        .args(args)
        .current_dir(cwd)
        .env("AUTORE_WORKSPACE", ws)
        .env("AUTORE_TANPA_CEK_VERSI", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .expect("autore harus bisa dijalankan")
}

fn isi(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_else(|e| panic!("{} tidak terbaca: {e}", path.display()))
}

#[test]
fn tanpa_app_port_memakai_port_bawaan_stack() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().join("ws");
    fs::create_dir_all(&ws).unwrap();
    let out = init(
        &ws,
        tmp.path(),
        &[
            "--app-name",
            "uji",
            "--stack",
            "python",
            "--output-dir",
            "out",
        ],
    );
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(isi(&tmp.path().join("out/Dockerfile")).contains("EXPOSE 8000"));
    assert!(isi(&tmp.path().join("out/Jenkinsfile")).contains("appPort: 8000"));
}

#[test]
fn tanpa_app_name_memakai_nama_folder() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().join("ws");
    fs::create_dir_all(&ws).unwrap();
    let proyek = tmp.path().join("demo-folder");
    fs::create_dir_all(&proyek).unwrap();
    let out = init(&ws, &proyek, &["--stack", "python", "--output-dir", "out"]);
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(isi(&proyek.join("out/Jenkinsfile")).contains("appName: 'demo-folder'"));
}

#[test]
fn stack_tidak_bisa_dideteksi_ditolak_dengan_pesan_jelas() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().join("ws");
    fs::create_dir_all(&ws).unwrap();
    let out = init(
        &ws,
        tmp.path(),
        &["--app-name", "uji", "--output-dir", "out"],
    );
    assert_eq!(out.status.code(), Some(1));
    let err = String::from_utf8_lossy(&out.stderr);
    assert!(
        err.contains("--stack"),
        "stderr harus menyebut --stack: {err}"
    );
    assert!(!tmp.path().join("out/Dockerfile").exists());
}

#[test]
fn tanpa_stack_mendeteksi_dari_isi_folder() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().join("ws");
    fs::create_dir_all(&ws).unwrap();
    let proyek = tmp.path().join("layanan-go");
    fs::create_dir_all(&proyek).unwrap();
    fs::write(proyek.join("go.mod"), "module layanan-go\n").unwrap();
    let out = init(
        &ws,
        &proyek,
        &["--app-name", "layanan-go", "--output-dir", "out"],
    );
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    let dockerfile = isi(&proyek.join("out/Dockerfile"));
    assert!(dockerfile.contains("FROM golang:"), "{dockerfile}");
    assert!(dockerfile.contains("EXPOSE 8080"));
}

#[test]
fn init_mencatat_port_staging_di_registry() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().join("ws");
    fs::create_dir_all(&ws).unwrap();
    let out = init(
        &ws,
        tmp.path(),
        &[
            "--app-name",
            "uji",
            "--stack",
            "python",
            "--output-dir",
            "out",
        ],
    );
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );

    let baris = isi(&ws.join("registry.tsv"));
    let baris_uji = baris
        .lines()
        .find(|b| b.starts_with("uji\t"))
        .expect("baris 'uji' ada di registry.tsv");
    let kolom: Vec<&str> = baris_uji.split('\t').collect();
    let env: serde_json::Value = serde_json::from_str(&isi(&ws.join("environments.json")))
        .expect("environments.json harus JSON");
    let staging = env["uji"]["staging"]["deploy_port"]
        .as_u64()
        .expect("port staging tercatat di environments.json") as u16;

    assert_eq!(
        kolom[2].parse::<u16>().unwrap(),
        staging,
        "registry.tsv harus mencatat port staging dari ledger, bukan port workspace: {baris_uji}"
    );
}

#[test]
fn deploy_port_pilihan_dipakai_untuk_staging_dan_jenkinsfile() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().join("ws");
    fs::create_dir_all(&ws).unwrap();
    let probe = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = probe.local_addr().unwrap().port();
    drop(probe);
    let port_str = port.to_string();
    let out = init(
        &ws,
        tmp.path(),
        &[
            "--app-name",
            "uji",
            "--stack",
            "python",
            "--deploy-port",
            port_str.as_str(),
            "--output-dir",
            "out",
        ],
    );
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );

    let env: serde_json::Value = serde_json::from_str(&isi(&ws.join("environments.json")))
        .expect("environments.json harus JSON");
    let staging = env["uji"]["staging"]["deploy_port"]
        .as_u64()
        .expect("port staging tercatat") as u16;
    let production = env["uji"]["production"]["deploy_port"]
        .as_u64()
        .expect("port production tercatat") as u16;
    assert_eq!(staging, port, "port pilihan user harus jadi port staging");
    assert_ne!(
        production, staging,
        "production tidak boleh sama dengan staging"
    );
    assert!(
        isi(&tmp.path().join("out/Jenkinsfile")).contains(&format!("deployPort: {staging}")),
        "Jenkinsfile harus memakai port pilihan user"
    );
    let registri = isi(&ws.join("registry.tsv"));
    let baris = registri
        .lines()
        .find(|b| b.starts_with("uji\t"))
        .expect("baris uji di registry.tsv");
    assert_eq!(
        baris.split('\t').nth(2).unwrap().parse::<u16>().unwrap(),
        staging
    );
}

#[test]
fn init_memakai_port_lama_dan_stack_terdeteksi_tanpa_ditanya() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().join("ws");
    fs::create_dir_all(&ws).unwrap();
    fs::write(tmp.path().join("Jenkinsfile"), "appPort: 8081\n").unwrap();
    fs::write(
        tmp.path().join("Dockerfile"),
        "FROM python:3.12-slim\nEXPOSE 8081\n",
    )
    .unwrap();
    fs::write(tmp.path().join("app.py"), "print('ok')\n").unwrap();
    let out = init(
        &ws,
        tmp.path(),
        &["--app-name", "uji", "--force", "--output-dir", "."],
    );
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(isi(&tmp.path().join("Dockerfile")).contains("EXPOSE 8081"));
    assert!(isi(&tmp.path().join("Jenkinsfile")).contains("appPort: 8081"));
}

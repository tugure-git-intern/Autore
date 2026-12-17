//! Kontrak `autore cabang daftar` — sumber panel "Cabang (PR)" di dashboard.
//! Diuji lewat binari sungguhan + Jenkins palsu di loopback, seperti `runs_cli`:
//! yang diuji perilaku perintahnya, bukan fungsi internal.

use serde_json::Value;
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::sync::{Arc, Mutex};
use tempfile::TempDir;

const APP: &str = "tes-cek";

/// Jenkins palsu: membalas satu kode + satu badan untuk setiap permintaan, dan
/// mencatat permintaan pertama supaya bisa dipastikan job yang diminta benar
/// (`<app>-cabang`, bukan job utama) dan kredensialnya ikut terkirim.
fn fake_jenkins(kode: u16, body: String) -> (u16, Arc<Mutex<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let dicatat = Arc::new(Mutex::new(String::new()));
    let catatan = Arc::clone(&dicatat);
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = match stream {
                Ok(s) => s,
                Err(_) => break,
            };
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(5)));
            let mut head = Vec::new();
            let mut buf = [0u8; 1024];
            while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                match stream.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => head.extend_from_slice(&buf[..n]),
                }
            }
            if catatan.lock().unwrap().is_empty() {
                *catatan.lock().unwrap() = String::from_utf8_lossy(&head).to_lowercase();
            }
            let response = format!(
                "HTTP/1.1 {kode} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes());
            let _ = stream.flush();
        }
    });
    (port, dicatat)
}

fn tulis_config(home: &Path, port: u16) {
    let conf = home.join(".config").join("autore").join("jenkins.conf");
    fs::create_dir_all(conf.parent().unwrap()).unwrap();
    fs::write(
        &conf,
        format!("url=http://127.0.0.1:{port}\nuser=uji\ntoken=uji\n"),
    )
    .unwrap();
}

/// Balasan job multibranch Jenkins: satu cabang ber-build, satu cabang yang
/// baru terdeteksi (belum ada build), plus satu entri rusak tanpa nama yang
/// harus dilewati tanpa membatalkan seluruh laporan.
fn fixture() -> String {
    let sekarang = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64;
    format!(
        r#"{{"jobs":[
{{"name":"uji%2Fcabang-qa","url":"http://jenkins/job/tes-cek-cabang/job/uji%252Fcabang-qa/","builds":[
{{"number":2,"result":"SUCCESS","building":false,"timestamp":{},"duration":75589}},
{{"number":1,"result":"FAILURE","building":false,"timestamp":{},"duration":10}}
]}},
{{"builds":[]}},
{{"name":"uji%2Fbaru-dipindai","url":"http://jenkins/job/tes-cek-cabang/job/uji%252Fbaru-dipindai/","builds":[]}}
]}}"#,
        sekarang - 3_600_000,
        sekarang - 7_200_000
    )
}

fn jalankan(home: &TempDir, arg: &[&str]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_autore"))
        .args(["cabang", "daftar"])
        .args(arg)
        .env("HOME", home.path())
        .output()
        .unwrap()
}

#[test]
fn daftar_json_memuat_build_cabang_dan_job_yang_dipanggil() {
    let tmp = TempDir::new().unwrap();
    let (port, dicatat) = fake_jenkins(200, fixture());
    tulis_config(tmp.path(), port);

    let out = jalankan(&tmp, &["--app", APP, "--json"]);
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );

    let laporan: Value = serde_json::from_slice(&out.stdout).expect("stdout harus satu objek JSON");
    assert_eq!(laporan["app"], APP);
    assert_eq!(laporan["job"], "tes-cek-cabang");
    assert_eq!(laporan["ada_job"], true);
    assert!(laporan["generated_at"].as_str().unwrap().ends_with('Z'));

    // Satu baris PER BUILD, bukan per cabang: yang merapatkan jadi satu baris per
    // cabang adalah lapisan API dashboard (`ringkasPerCabang`). Entri job tanpa
    // nama dilewati, jadi tiga entri mentah menghasilkan tiga baris — dua build
    // cabang-qa + satu cabang yang belum dibangun.
    let cabang = laporan["cabang"].as_array().unwrap();
    assert_eq!(cabang.len(), 3, "baris per build: {cabang:?}");
    assert!(
        cabang
            .iter()
            .all(|c| !c["nama"].as_str().unwrap().is_empty()),
        "entri tanpa nama harus dilewati: {cabang:?}"
    );

    // Nama cabang datang ter-URL-encode dari Jenkins; laporan memakai nama asli.
    assert_eq!(cabang[1]["nama"], "uji/cabang-qa");
    assert_eq!(cabang[1]["build"], 2);
    assert_eq!(cabang[1]["status"], "passed");
    assert_eq!(cabang[1]["durasi_ms"], 75589);
    assert!(
        cabang[1]["url"]
            .as_str()
            .unwrap()
            .ends_with("/job/tes-cek-cabang/job/uji%252Fcabang-qa/2/"),
        "url harus menunjuk build: {}",
        cabang[1]["url"]
    );
    assert_eq!(cabang[2]["build"], 1);
    assert_eq!(cabang[2]["status"], "failed");

    // Cabang tanpa build tetap tampil supaya QA tahu cabang itu ada.
    assert_eq!(cabang[0]["nama"], "uji/baru-dipindai");
    assert_eq!(cabang[0]["build"], 0);
    assert_eq!(cabang[0]["status"], "belum_dibangun");

    let permintaan = dicatat.lock().unwrap().clone();
    assert!(
        permintaan.contains("get /job/tes-cek-cabang/api/json"),
        "harus membaca job cabang, bukan job utama: {permintaan}"
    );
    assert!(
        permintaan.contains("authorization: basic"),
        "kredensial Jenkins wajib ikut terkirim: {permintaan}"
    );
}

#[test]
fn daftar_tanpa_json_mencetak_baris_manusia() {
    let tmp = TempDir::new().unwrap();
    let (port, _) = fake_jenkins(200, fixture());
    tulis_config(tmp.path(), port);

    let out = jalankan(&tmp, &["--app", APP]);
    assert_eq!(out.status.code(), Some(0));
    let teks = String::from_utf8_lossy(&out.stdout);

    assert!(teks.contains("uji/cabang-qa"), "baris cabang: {teks}");
    assert!(teks.contains("#2"), "build terbaru ikut dicetak: {teks}");
    assert!(
        teks.contains("belum dibangun"),
        "cabang tanpa build ditandai, bukan disembunyikan: {teks}"
    );
}

#[test]
fn job_cabang_belum_ada_bukan_kegagalan() {
    let tmp = TempDir::new().unwrap();
    let (port, _) = fake_jenkins(404, "{\"jobs\":[]}".into());
    tulis_config(tmp.path(), port);

    let out = jalankan(&tmp, &["--app", APP, "--json"]);
    assert_eq!(
        out.status.code(),
        Some(0),
        "aplikasi tanpa job cabang bukan error: {}",
        String::from_utf8_lossy(&out.stderr)
    );

    let laporan: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(laporan["ada_job"], false);
    assert_eq!(laporan["cabang"].as_array().unwrap().len(), 0);

    let teks = jalankan(&tmp, &["--app", APP]);
    assert_eq!(teks.status.code(), Some(0));
    assert!(
        String::from_utf8_lossy(&teks.stdout).contains("belum punya job cabang"),
        "pesan manusia harus menjelaskan cara membuatnya: {}",
        String::from_utf8_lossy(&teks.stdout)
    );
}

#[test]
fn jenkins_menolak_kredensial_jadi_gagal_dengan_pesan_token() {
    let tmp = TempDir::new().unwrap();
    let (port, _) = fake_jenkins(403, "".into());
    tulis_config(tmp.path(), port);

    let out = jalankan(&tmp, &["--app", APP, "--json"]);
    assert_eq!(out.status.code(), Some(1));
    assert!(
        out.stdout.is_empty(),
        "gagal tidak boleh mengeluarkan laporan"
    );
    assert!(
        String::from_utf8_lossy(&out.stderr).contains("Autentikasi Jenkins ditolak"),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn nama_aplikasi_tidak_sah_ditolak_sebelum_menyentuh_jenkins() {
    let tmp = TempDir::new().unwrap();
    let (port, dicatat) = fake_jenkins(200, fixture());
    tulis_config(tmp.path(), port);

    let out = jalankan(&tmp, &["--app", "../etc", "--json"]);
    assert_eq!(out.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&out.stderr).contains("Nama aplikasi tidak sah"),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(
        dicatat.lock().unwrap().is_empty(),
        "nama tidak sah harus ditolak sebelum ada permintaan ke Jenkins"
    );
}

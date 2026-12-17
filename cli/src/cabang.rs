//! `autore cabang` — build cabang (PR) dari job multibranch Jenkins.
//!
//! Cabang selain `main` dibangun job `<app>-cabang` supaya pekerjaan yang sedang
//! direview punya build + hasil pindai + tes, dan QA bisa melihatnya sebelum
//! merge. Daftar ini **terpisah** dari Perjalanan Rilis: build cabang bukan
//! rilis, tidak pernah di-deploy, dan tidak ditulis ke ledger.
//!
//! Job cabang belum tentu ada (aplikasi lama dibuat sebelum fitur ini). Itu
//! bukan error: laporan keluar dengan `ada_job: false` supaya halaman bisa
//! membedakan "belum ada job cabang" dari "Jenkins tidak terbaca".

use crate::jenkins::JenkinsConfig;
use clap::{Args, Subcommand};
use colored::Colorize;
use serde::Serialize;

/// Build terakhir yang ditampilkan per cabang; halaman ini daftar, bukan histori.
const MAKS_BUILD_PER_CABANG: usize = 3;

#[derive(Subcommand)]
pub enum Aksi {
    /// Daftar build cabang (PR) satu aplikasi
    Daftar(DaftarArgs),
}

#[derive(Args)]
pub struct DaftarArgs {
    /// Nama aplikasi (job utamanya sudah terdaftar di Jenkins)
    #[arg(long)]
    pub app: String,

    /// Cetak laporan sebagai JSON (dipakai dashboard)
    #[arg(long)]
    pub json: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CabangBuild {
    pub nama: String,
    pub build: u64,
    pub status: String,
    pub mulai: String,
    pub durasi_ms: u64,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LaporanCabang {
    pub app: String,
    pub job: String,
    /// `false` = aplikasi ini belum punya job cabang (bukan kegagalan).
    pub ada_job: bool,
    pub generated_at: String,
    /// Build terbaru dulu.
    pub cabang: Vec<CabangBuild>,
}

pub fn jalankan(aksi: Aksi) -> i32 {
    match aksi {
        Aksi::Daftar(args) => {
            let Some(cfg) =
                crate::jenkins::load_config_from(&crate::jenkins::default_config_path())
            else {
                eprintln!(
                    "{} Jenkins belum disiapkan ({}) — jalankan `autore connect` dulu.",
                    "!".red().bold(),
                    crate::jenkins::default_config_path().display()
                );
                return 1;
            };
            match kumpulkan(&cfg, &args.app) {
                Ok(laporan) if args.json => match serde_json::to_string_pretty(&laporan) {
                    Ok(teks) => {
                        println!("{teks}");
                        0
                    }
                    Err(e) => {
                        eprintln!("{} Gagal menulis JSON: {e}", "!".red().bold());
                        1
                    }
                },
                Ok(laporan) if !laporan.ada_job => {
                    println!(
                        "{} Aplikasi '{}' belum punya job cabang. Buat dengan: autore jenkins cabang {}",
                        "i".yellow().bold(),
                        laporan.app,
                        laporan.app
                    );
                    0
                }
                Ok(laporan) => {
                    println!(
                        "{} cabang untuk '{}' ({}):",
                        "OK".green().bold(),
                        laporan.app,
                        laporan.job
                    );
                    for c in &laporan.cabang {
                        let build = if c.build == 0 {
                            "belum dibangun".to_string()
                        } else {
                            format!("#{}", c.build)
                        };
                        println!("   {:<28} {:<16} {}", c.nama, c.status, build);
                    }
                    0
                }
                Err(pesan) => {
                    eprintln!("{} {pesan}", "!".red().bold());
                    1
                }
            }
        }
    }
}

/// Satu build dari cabang menjadi satu baris laporan.
pub fn cabang_dari_jobs(jobs: &serde_json::Value, sekarang_ms: u64) -> Option<Vec<CabangBuild>> {
    let daftar = jobs.get("jobs")?.as_array()?;
    let mut hasil = Vec::new();
    for job in daftar {
        let Some(nama_mentah) = job.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let nama = persen_decode(nama_mentah);
        let url_job = job.get("url").and_then(|v| v.as_str()).unwrap_or("");
        let builds = job
            .get("builds")
            .and_then(|v| v.as_array())
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let mut terpakai = 0usize;
        for build in builds {
            if terpakai >= MAKS_BUILD_PER_CABANG {
                break;
            }
            let nomor = build.get("number").and_then(|v| v.as_u64()).unwrap_or(0);
            if nomor == 0 {
                continue;
            }
            let building = build
                .get("building")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let result = build.get("result").and_then(|v| v.as_str());
            let status = if building {
                "running".to_string()
            } else {
                crate::runs::status_dari_result(result).to_string()
            };
            let mulai_ms = build.get("timestamp").and_then(|v| v.as_u64()).unwrap_or(0);
            hasil.push(CabangBuild {
                nama: nama.clone(),
                build: nomor,
                status,
                mulai: crate::status::iso8601_from_unix(mulai_ms / 1000),
                durasi_ms: build.get("duration").and_then(|v| v.as_u64()).unwrap_or(0),
                url: format!("{url_job}{nomor}/"),
            });
            terpakai += 1;
        }
        if builds.is_empty() {
            // Cabang tanpa build tetap ditampilkan: QA perlu tahu cabang itu ada
            // dan buildnya belum jalan (baru dipindai).
            hasil.push(CabangBuild {
                nama,
                build: 0,
                status: "belum_dibangun".to_string(),
                mulai: crate::status::iso8601_from_unix(sekarang_ms / 1000),
                durasi_ms: 0,
                url: url_job.to_string(),
            });
        }
    }
    hasil.sort_by(|a, b| b.mulai.cmp(&a.mulai).then(a.nama.cmp(&b.nama)));
    Some(hasil)
}

/// Nama cabang dari Jenkins datang ter-URL-encode (`uji%2Fcabang-qa`).
pub fn persen_decode(teks: &str) -> String {
    let byte = teks.as_bytes();
    let mut keluar = Vec::with_capacity(byte.len());
    let mut i = 0;
    while i < byte.len() {
        if byte[i] == b'%' && i + 2 < byte.len() {
            let pasangan = std::str::from_utf8(&byte[i + 1..i + 3]).unwrap_or("");
            if let Ok(nilai) = u8::from_str_radix(pasangan, 16) {
                keluar.push(nilai);
                i += 3;
                continue;
            }
        }
        keluar.push(byte[i]);
        i += 1;
    }
    String::from_utf8_lossy(&keluar).to_string()
}

/// Susun laporan dari balasan Jenkins. Dipisah dari HTTP supaya bisa diuji tanpa
/// jaringan.
pub fn susun_laporan(
    app: &str,
    job: &str,
    ada_job: bool,
    body: &str,
    sekarang_ms: u64,
) -> Result<LaporanCabang, String> {
    let cabang = if ada_job {
        let nilai: serde_json::Value = serde_json::from_str(body)
            .map_err(|e| format!("Balasan Jenkins untuk job '{job}' bukan JSON: {e}"))?;
        cabang_dari_jobs(&nilai, sekarang_ms).ok_or_else(|| {
            format!("Balasan Jenkins untuk job '{job}' tidak memuat daftar cabang.")
        })?
    } else {
        Vec::new()
    };
    Ok(LaporanCabang {
        app: app.to_string(),
        job: job.to_string(),
        ada_job,
        generated_at: crate::status::iso8601_from_unix(sekarang_ms / 1000),
        cabang,
    })
}

/// Baca job cabang aplikasi dari Jenkins.
pub fn kumpulkan(cfg: &JenkinsConfig, app: &str) -> Result<LaporanCabang, String> {
    if !crate::connect::nama_sah(app) {
        return Err("Nama aplikasi tidak sah".to_string());
    }
    let base = crate::jenkins::normalize_jenkins_url(&cfg.url)?;
    let job = crate::jenkins::nama_job_cabang(app);
    let tree = "jobs%5Bname,url,builds%5Bnumber,result,building,timestamp,duration%5D%7B0,5%7D%5D";
    let url = format!("{base}/job/{job}/api/json?tree={tree}");
    let kredensial = format!("user = \"{}:{}\"\n", cfg.user, cfg.token);
    let (code, body) = crate::jenkins::curl_with_stdin_config(
        &[
            "-g",
            "-sS",
            "--max-time",
            "15",
            "-w",
            "\n__HTTP_CODE__:%{http_code}",
            "--config",
            "-",
            &url,
        ],
        &kredensial,
    )?;
    if code == 401 || code == 403 {
        return Err(crate::jenkins::pesan_tolak_jenkins(cfg));
    }
    let isi = body
        .split("\n__HTTP_CODE__:")
        .next()
        .unwrap_or("")
        .to_string();
    let sekarang_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    if code == 404 {
        // Belum ada job cabang: bukan kegagalan, halaman perlu tahu bedanya.
        return susun_laporan(app, &job, false, "", sekarang_ms);
    }
    if code != 200 {
        return Err(format!(
            "Jenkins membalas HTTP {code} untuk job cabang '{job}'."
        ));
    }
    susun_laporan(app, &job, true, &isi, sekarang_ms)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jobs(builds: &str) -> String {
        format!(
            "{{\"jobs\":[{{\"name\":\"uji%2Fcabang-qa\",\"url\":\"http://j/job/a-cabang/job/uji%252Fcabang-qa/\",\"builds\":{builds}}}]}}"
        )
    }

    #[test]
    fn nama_cabang_di_decode_dari_jenkins() {
        assert_eq!(persen_decode("uji%2Fcabang-qa"), "uji/cabang-qa");
        assert_eq!(persen_decode("main"), "main");
        assert_eq!(persen_decode("fix%25persen"), "fix%persen");
    }

    #[test]
    fn build_cabang_dipetakan_ke_status_dan_urut_terbaru() {
        let isi = jobs(
            r#"[{"number":2,"result":"SUCCESS","building":false,"timestamp":2000,"duration":900},
                {"number":1,"result":"FAILURE","building":false,"timestamp":1000,"duration":500}]"#,
        );
        let laporan = susun_laporan("cek-cek", "cek-cek-cabang", true, &isi, 5000).unwrap();
        assert_eq!(laporan.cabang.len(), 2);
        assert_eq!(laporan.cabang[0].nama, "uji/cabang-qa");
        assert_eq!(laporan.cabang[0].build, 2);
        assert_eq!(laporan.cabang[0].status, "passed");
        assert_eq!(laporan.cabang[0].mulai, "1970-01-01T00:00:02Z");
        assert_eq!(
            laporan.cabang[0].url,
            "http://j/job/a-cabang/job/uji%252Fcabang-qa/2/"
        );
        assert_eq!(laporan.cabang[1].status, "failed");
    }

    #[test]
    fn build_yang_masih_jalan_dan_dilewati_dibedakan() {
        let isi = jobs(
            r#"[{"number":3,"result":null,"building":true,"timestamp":3000,"duration":0},
                {"number":2,"result":"NOT_BUILT","building":false,"timestamp":2000,"duration":10}]"#,
        );
        let laporan = susun_laporan("cek-cek", "cek-cek-cabang", true, &isi, 9000).unwrap();
        assert_eq!(laporan.cabang[0].status, "running");
        assert_eq!(laporan.cabang[1].status, "dilewati");
    }

    #[test]
    fn cabang_tanpa_build_tetap_muncul_sebagai_belum_dibangun() {
        let isi = jobs("[]");
        let laporan = susun_laporan("cek-cek", "cek-cek-cabang", true, &isi, 9000).unwrap();
        assert_eq!(laporan.cabang.len(), 1);
        assert_eq!(laporan.cabang[0].build, 0);
        assert_eq!(laporan.cabang[0].status, "belum_dibangun");
    }

    #[test]
    fn job_cabang_belum_ada_bukan_kegagalan() {
        let laporan = susun_laporan("app-lama", "app-lama-cabang", false, "", 9000).unwrap();
        assert!(!laporan.ada_job);
        assert!(laporan.cabang.is_empty());
    }

    #[test]
    fn balasan_bukan_json_jadi_error_jelas() {
        let salah = susun_laporan("cek-cek", "cek-cek-cabang", true, "<html>", 9000).unwrap_err();
        assert!(salah.contains("bukan JSON"), "{salah}");
        let tanpa_jobs =
            susun_laporan("cek-cek", "cek-cek-cabang", true, "{\"x\":1}", 9000).unwrap_err();
        assert!(
            tanpa_jobs.contains("tidak memuat daftar cabang"),
            "{tanpa_jobs}"
        );
    }
    #[test]
    fn persen_decode_membiarkan_urutan_tidak_lengkap() {
        // Bukan escape sah: '%' diikuti pasangan non-hex, atau escape terpotong di
        // ujung — keduanya harus keluar apa adanya, bukan hilang atau panik.
        assert_eq!(persen_decode("%zz"), "%zz");
        assert_eq!(persen_decode("a%2"), "a%2");
        assert_eq!(persen_decode("a%"), "a%");
        assert_eq!(persen_decode("%2Fb"), "/b");
        assert_eq!(persen_decode(""), "");
    }

    #[test]
    fn build_tanpa_nomor_dilewati_bukan_jadi_baris_nol() {
        let isi = jobs(
            r#"[{"result":"SUCCESS","timestamp":5000},{"number":3,"result":"SUCCESS","building":true,"timestamp":2000,"duration":10}]"#,
        );
        let laporan = susun_laporan("cek-cek", "cek-cek-cabang", true, &isi, 9000).unwrap();
        assert_eq!(laporan.cabang.len(), 1, "{:?}", laporan.cabang);
        assert_eq!(laporan.cabang[0].build, 3);
        assert_eq!(laporan.cabang[0].status, "running");
    }
}

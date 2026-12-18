//! Penjaga port sebelum deploy.
//!
//! Deploy memakai nomor yang sudah dipatok di `Jenkinsfile` repo dan dicatat di
//! `environments.json`. Kalau nomor itu ternyata milik app lain, container baru
//! akan berebut port dengan yang lama — Docker menolak yang kedua, dan pesannya
//! tidak menyebut siapa pemiliknya. Perintah ini memeriksa kepemilikan **sebelum**
//! Docker disentuh, jadi kegagalan terjadi lebih awal dan alasannya jelas.
//!
//! Aturan keputusan (sengaja konservatif):
//! - tercatat untuk app ini -> lulus
//! - tercatat untuk app lain -> gagal, sebut pemiliknya
//! - tidak tercatat siapa pun -> lulus dengan peringatan; catatan yang tidak bisa
//!   membuktikan apa pun tidak boleh memblokir deploy app lama
//! - catatan tidak terbaca -> gagal (lebih baik berhenti daripada menebak)
//!
//! Saklar darurat: `AUTORE_PORT_GUARD=off` melewati pemeriksaan dan mengatakannya
//! dengan suara keras, bukan diam-diam.

use clap::{Args, Subcommand};
use colored::Colorize;
use serde_json::{Map, Value};
use std::path::Path;

#[derive(Subcommand)]
pub enum Aksi {
    /// Pastikan port yang akan dipakai deploy memang milik app ini
    Check(CekPort),
}

#[derive(Args)]
pub struct CekPort {
    /// Nama app yang sedang dideploy (harus sama dengan nama di ledger)
    #[arg(long)]
    pub app: String,

    /// Port yang akan dipakai. Boleh diulang: port aktif dan port kandidat.
    #[arg(long = "port", value_name = "PORT", required = true)]
    pub port: Vec<u16>,

    /// Lingkungan yang dideploy (staging/production); hanya untuk pesan
    #[arg(long)]
    pub env: Option<String>,

    /// Cetak hasil sebagai JSON (dipakai alat lain)
    #[arg(long)]
    pub json: bool,
}

/// Siapa pemilik sebuah port menurut ledger.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Kepemilikan {
    /// Tercatat untuk app yang sedang dideploy.
    Sendiri {
        /// Lingkungan tempat port itu tercatat (`staging`/`production`/`registry`).
        lingkungan: String,
    },
    /// Tercatat untuk app lain — deploy harus berhenti.
    Lain { app: String, lingkungan: String },
    /// Tidak ada catatan yang menyebut port ini.
    TidakTercatat,
}

/// Periksa satu port terhadap ledger. Murni: tidak menyentuh disk maupun Docker.
///
/// `doc` = isi `environments.json`; `registry` = baris `registry.tsv`
/// `(nama, container_port, deploy_port)`.
pub fn periksa(
    doc: &Map<String, Value>,
    registry: &[(String, u16, u16)],
    app: &str,
    port: u16,
) -> Kepemilikan {
    // environments.json lebih dulu: itu sumber yang dipakai promotion.
    for (nama, entri) in doc {
        for lingkungan in ["staging", "production"] {
            let cocok = entri
                .get(lingkungan)
                .and_then(|v| v.get("deploy_port"))
                .and_then(Value::as_u64)
                .and_then(|p| u16::try_from(p).ok())
                == Some(port);
            if !cocok {
                continue;
            }
            return if nama == app {
                Kepemilikan::Sendiri {
                    lingkungan: lingkungan.to_string(),
                }
            } else {
                Kepemilikan::Lain {
                    app: nama.clone(),
                    lingkungan: lingkungan.to_string(),
                }
            };
        }
    }

    // registry.tsv menyimpan port deploy untuk app yang belum punya entri
    // environments (mis. didaftarkan sebelum ledger dua lapis ada).
    for (nama, _, deploy) in registry {
        if *deploy != port {
            continue;
        }
        return if nama == app {
            Kepemilikan::Sendiri {
                lingkungan: "registry".to_string(),
            }
        } else {
            Kepemilikan::Lain {
                app: nama.clone(),
                lingkungan: "registry".to_string(),
            }
        };
    }

    Kepemilikan::TidakTercatat
}

/// Baca `environments.json` menjadi objek. `Err` bila isinya rusak — pemanggil
/// harus memperlakukannya sebagai "tidak bisa memverifikasi".
pub fn baca_ledger(path: &Path) -> Result<Map<String, Value>, String> {
    match std::fs::read_to_string(path) {
        Ok(isi) => {
            let nilai: Value = serde_json::from_str(&isi)
                .map_err(|e| format!("{} bukan JSON valid: {e}", path.display()))?;
            match nilai {
                Value::Object(map) => Ok(map),
                _ => Err(format!("{} harus berupa objek JSON", path.display())),
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Map::new()),
        Err(e) => Err(format!("gagal membaca {}: {e}", path.display())),
    }
}

pub fn jalankan(aksi: Aksi) -> i32 {
    match aksi {
        Aksi::Check(cek) => cek.jalankan(),
    }
}

impl CekPort {
    fn jalankan(&self) -> i32 {
        // Saklar darurat harus disebut namanya; jangan pernah mati diam-diam.
        if std::env::var("AUTORE_PORT_GUARD").as_deref() == Ok("off") {
            println!(
                "{} Penjaga port DIMATIKAN lewat AUTORE_PORT_GUARD=off — port {} tidak diperiksa.",
                "!".yellow().bold(),
                self.port
                    .iter()
                    .map(u16::to_string)
                    .collect::<Vec<_>>()
                    .join(", ")
            );
            return 0;
        }

        let workspace = crate::workspace::workspace_dir();
        let ledger_path = workspace.join("environments.json");
        let doc = match baca_ledger(&ledger_path) {
            Ok(doc) => doc,
            Err(e) => {
                eprintln!(
                    "{} Tidak bisa memverifikasi port: {e}\n    Perbaiki {}. Untuk melewati sekali (darurat): AUTORE_PORT_GUARD=off.",
                    "ERROR:".red().bold(),
                    ledger_path.display()
                );
                return 2;
            }
        };
        let registry = crate::workspace::entri_registry(&workspace);

        let mut pemilik_lain = Vec::new();
        let mut tidak_tercatat = Vec::new();
        let mut rincian = Vec::new();
        for port in &self.port {
            match periksa(&doc, &registry, &self.app, *port) {
                Kepemilikan::Sendiri { lingkungan } => {
                    rincian.push(format!("port {port}: milik '{}' ({lingkungan})", self.app))
                }
                Kepemilikan::Lain { app, lingkungan } => {
                    pemilik_lain.push(format!(
                        "port {port} milik '{app}' ({lingkungan}), bukan '{}'",
                        self.app
                    ));
                    rincian.push(format!("port {port}: milik '{app}' ({lingkungan})"));
                }
                Kepemilikan::TidakTercatat => {
                    tidak_tercatat.push(format!("port {port} tidak tercatat di ledger"));
                    rincian.push(format!("port {port}: tidak tercatat"));
                }
            }
        }

        // Satu aliran keluaran saja: kalau gagal, semuanya ke stderr supaya urutan
        // baris tidak tertukar saat log pipeline dipipe.
        let gagal = !pemilik_lain.is_empty();
        if self.json {
            println!(
                "{}",
                serde_json::json!({
                    "app": self.app,
                    "env": self.env,
                    "ports": self.port,
                    "ok": !gagal,
                    "details": rincian,
                })
            );
            return if gagal { 1 } else { 0 };
        }

        if gagal {
            eprintln!(
                "{} Port bentrok, deploy dihentikan sebelum Docker disentuh:",
                "ERROR:".red().bold()
            );
            for pesan in &pemilik_lain {
                eprintln!("  - {pesan}");
            }
            eprintln!(
                "    Pindah nomor untuk '{}': jalankan `autore connect --resume --app-name {}` lalu build ulang.",
                self.app, self.app
            );
            eprintln!("    Untuk melewati sekali (darurat): AUTORE_PORT_GUARD=off");
            return 1;
        }

        for baris in &rincian {
            println!("  {} {baris}", "•".cyan());
        }
        for pesan in &tidak_tercatat {
            println!(
                "  {} {pesan} — dilanjutkan, tapi tidak bisa dibuktikan",
                "!".yellow().bold()
            );
        }

        if !self.json {
            println!(
                "  {} Port aman untuk '{}'{}",
                "✔".green().bold(),
                self.app,
                self.env
                    .as_deref()
                    .map(|e| format!(" ({e})"))
                    .unwrap_or_default()
            );
        }
        0
    }
}

/// Satu masalah port yang ditemukan saat memeriksa ledger menyeluruh.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Masalah {
    pub pesan: String,
}

/// Periksa seluruh ledger: port ganda, dan port kandidat (`port + 100`) yang
/// bertabrakan dengan port lain. Murni supaya bisa dites tanpa disk/Docker.
pub fn periksa_ledger(doc: &Map<String, Value>, registry: &[(String, u16, u16)]) -> Vec<Masalah> {
    let mut peta: std::collections::BTreeMap<u16, Vec<String>> = std::collections::BTreeMap::new();

    for (nama, entri) in doc {
        for lingkungan in ["staging", "production"] {
            if let Some(port) = entri
                .get(lingkungan)
                .and_then(|v| v.get("deploy_port"))
                .and_then(Value::as_u64)
                .and_then(|p| u16::try_from(p).ok())
            {
                peta.entry(port)
                    .or_default()
                    .push(format!("{nama} ({lingkungan})"));
            }
        }
    }
    for (nama, _, deploy) in registry {
        let tercatat = peta
            .get(deploy)
            .map(|v| v.iter().any(|s| s.starts_with(nama)))
            .unwrap_or(false);
        if !tercatat {
            peta.entry(*deploy)
                .or_default()
                .push(format!("{nama} (registry)"));
        }
    }

    let mut masalah = Vec::new();

    // 1. Satu nomor dipakai lebih dari satu app: deploy berikutnya pasti bentrok.
    for (port, pemakai) in &peta {
        if pemakai.len() > 1 {
            masalah.push(Masalah {
                pesan: format!(
                    "port {port} tercatat untuk {} app: {}",
                    pemakai.len(),
                    pemakai.join(", ")
                ),
            });
        }
    }

    // 2. Port kandidat (port + 100) dipakai app lain: uji kesehatan akan gagal
    //    walaupun port utamanya benar.
    for (port, pemakai) in &peta {
        let kandidat = port.saturating_add(100);
        if let Some(lain) = peta.get(&kandidat) {
            if lain != pemakai {
                masalah.push(Masalah {
                    pesan: format!(
                        "port kandidat {kandidat} (dipakai {} untuk uji kesehatan) bertabrakan dengan port {}",
                        pemakai.join(", "),
                        lain.join(", ")
                    ),
                });
            }
        }
    }

    // Registry adalah cermin port staging; kalau angkanya beda dengan ledger,
    // daftar aplikasi/dashboard bisa menunjuk port yang salah.
    for (nama, _, deploy) in registry {
        let staging = doc
            .get(nama)
            .and_then(|e| e.get("staging"))
            .and_then(|e| e.get("deploy_port"))
            .and_then(Value::as_u64)
            .and_then(|p| u16::try_from(p).ok());
        if let Some(staging) = staging {
            if staging != *deploy {
                masalah.push(Masalah {
                    pesan: format!(
                        "registry.tsv '{nama}' mencatat port {deploy}, environments.json staging {staging}"
                    ),
                });
            }
        }
    }

    masalah
}

/// Bandingkan `deployPort:` di `Jenkinsfile` dengan port yang tercatat di ledger.
/// `None` = tidak ada yang perlu dilaporkan (berkas tak ada, atau baris tak ada).
pub fn periksa_jenkinsfile(isi: &str, app: &str, port_ledger: u16) -> Option<Masalah> {
    let baris = isi
        .lines()
        .find(|b| b.trim_start().starts_with("deployPort:"))?;
    let angka: String = baris
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(char::is_ascii_digit)
        .collect();
    let port_repo: u16 = angka.parse().ok()?;
    if port_repo == port_ledger {
        return None;
    }
    Some(Masalah {
        pesan: format!(
            "Jenkinsfile '{app}' memakai deployPort {port_repo}, ledger mencatat {port_ledger}; connect berikutnya akan menyelaraskannya"
        ),
    })
}

/// Bandingkan ledger dengan kenyataan: container mana yang benar-benar memegang
/// port itu. `ps` = keluaran `docker ps --format '{{.Names}} {{.Ports}}'`.
pub fn periksa_nyata(ps: &str, doc: &Map<String, Value>) -> Vec<Masalah> {
    let mut masalah = Vec::new();
    for (nama, entri) in doc {
        for lingkungan in ["staging", "production"] {
            let Some(port) = entri
                .get(lingkungan)
                .and_then(|v| v.get("deploy_port"))
                .and_then(Value::as_u64)
                .and_then(|p| u16::try_from(p).ok())
            else {
                continue;
            };
            let pola = format!(":{port}->");
            for baris in ps.lines() {
                if !baris.contains(&pola) {
                    continue;
                }
                let Some(pemilik) = baris.split_whitespace().next() else {
                    continue;
                };
                let milik_sendiri = pemilik == nama || pemilik.starts_with(&format!("{nama}-"));
                if !milik_sendiri {
                    masalah.push(Masalah {
                        pesan: format!(
                            "port {port} tercatat untuk '{nama}' ({lingkungan}), tapi dipegang container '{pemilik}'"
                        ),
                    });
                }
            }
        }
    }
    masalah
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ledger() -> Map<String, Value> {
        let nilai = json!({
            "tes-initt": {
                "staging": { "target": "vps-staging", "deploy_port": 8305 },
                "production": { "target": "127.0.0.1:8306", "deploy_port": 8306, "container_port": 8000 }
            },
            "tes-web": {
                "staging": { "target": "vps-staging", "deploy_port": 8003 },
                "production": { "target": "127.0.0.1:8004", "deploy_port": 8004, "container_port": 8000 }
            }
        });
        nilai.as_object().unwrap().clone()
    }

    #[test]
    fn port_milik_app_sendiri_lulus() {
        assert_eq!(
            periksa(&ledger(), &[], "tes-initt", 8305),
            Kepemilikan::Sendiri {
                lingkungan: "staging".to_string()
            }
        );
    }

    #[test]
    fn port_milik_app_lain_ditolak_dan_pemiliknya_disebut() {
        assert_eq!(
            periksa(&ledger(), &[], "tes-initt", 8003),
            Kepemilikan::Lain {
                app: "tes-web".to_string(),
                lingkungan: "staging".to_string()
            }
        );
    }

    #[test]
    fn port_production_app_lain_juga_dikenali() {
        assert_eq!(
            periksa(&ledger(), &[], "tes-initt", 8004),
            Kepemilikan::Lain {
                app: "tes-web".to_string(),
                lingkungan: "production".to_string()
            }
        );
    }

    #[test]
    fn port_tak_tercatat_tidak_memblokir() {
        assert_eq!(
            periksa(&ledger(), &[], "app-baru", 8123),
            Kepemilikan::TidakTercatat
        );
    }

    #[test]
    fn registry_menjadi_cadangan_bila_environments_kosong() {
        let registry = vec![("app-a".to_string(), 8000, 8101)];
        assert_eq!(
            periksa(&Map::new(), &registry, "app-a", 8101),
            Kepemilikan::Sendiri {
                lingkungan: "registry".to_string()
            }
        );
        assert_eq!(
            periksa(&Map::new(), &registry, "app-b", 8101),
            Kepemilikan::Lain {
                app: "app-a".to_string(),
                lingkungan: "registry".to_string()
            }
        );
    }

    #[test]
    fn ledger_rusak_dilaporkan_sebagai_galat() {
        let dir = tempfile::TempDir::new().unwrap();
        let path = dir.path().join("environments.json");
        std::fs::write(&path, "{ bukan json").unwrap();
        assert!(baca_ledger(&path).is_err());

        std::fs::write(&path, "[]").unwrap();
        assert!(baca_ledger(&path).is_err(), "array bukan objek");

        std::fs::remove_file(&path).unwrap();
        assert_eq!(
            baca_ledger(&path).unwrap().len(),
            0,
            "berkas hilang = kosong"
        );
    }

    fn ledger_ganda() -> Map<String, Value> {
        serde_json::from_value(serde_json::json!({
            "app-a": { "staging": { "deploy_port": 8300 }, "production": { "deploy_port": 8301 } },
            "app-b": { "staging": { "deploy_port": 8300 }, "production": { "deploy_port": 8400 } }
        }))
        .unwrap()
    }

    #[test]
    fn ledger_ganda_dilaporkan() {
        let masalah = periksa_ledger(&ledger_ganda(), &[]);
        assert!(
            masalah
                .iter()
                .any(|m| m.pesan.contains("port 8300") && m.pesan.contains("app-a")),
            "{masalah:?}"
        );
    }

    #[test]
    fn port_kandidat_yang_bentrok_dilaporkan() {
        // app-a staging 8300 -> kandidat 8400, dan 8400 milik app-b production.
        let masalah = periksa_ledger(&ledger_ganda(), &[]);
        assert!(
            masalah
                .iter()
                .any(|m| m.pesan.contains("port kandidat 8400")),
            "{masalah:?}"
        );
    }

    #[test]
    fn registry_basi_dibandingkan_dengan_staging_ledger() {
        let doc = serde_json::from_value(serde_json::json!({
            "app-a": { "staging": { "deploy_port": 8332 } }
        }))
        .unwrap();
        let masalah = periksa_ledger(&doc, &[("app-a".to_string(), 8000, 8083)]);
        assert!(
            masalah
                .iter()
                .any(|m| m.pesan.contains("8083") && m.pesan.contains("8332")),
            "{masalah:?}"
        );
    }

    #[test]
    fn ledger_sehat_tanpa_masalah() {
        let doc = serde_json::from_value(serde_json::json!({
            "app-a": { "staging": { "deploy_port": 8317 }, "production": { "deploy_port": 8318 } }
        }))
        .unwrap();
        assert!(periksa_ledger(&doc, &[]).is_empty());
    }

    #[test]
    fn jenkinsfile_beda_dengan_ledger_dilaporkan() {
        let isi = "pipeline {\n  deployPort: 8300,\n}\n";
        let m = periksa_jenkinsfile(isi, "app-a", 8305).expect("harus dilaporkan");
        assert!(
            m.pesan.contains("8300") && m.pesan.contains("8305"),
            "{}",
            m.pesan
        );
        assert!(periksa_jenkinsfile(isi, "app-a", 8300).is_none());
        assert!(periksa_jenkinsfile("pipeline { }", "app-a", 8300).is_none());
    }

    #[test]
    fn container_orang_lain_di_port_app_dilaporkan() {
        let doc = serde_json::from_value(serde_json::json!({
            "tes-initt": { "staging": { "deploy_port": 8305 } }
        }))
        .unwrap();
        let ps = "tes-initt-staging 127.0.0.1:8305->8000/tcp\norang-lain 0.0.0.0:8305->9000/tcp\n";
        let masalah = periksa_nyata(ps, &doc);
        assert_eq!(masalah.len(), 1, "{masalah:?}");
        assert!(masalah[0].pesan.contains("orang-lain"), "{masalah:?}");

        let aman = "tes-initt-staging 127.0.0.1:8305->8000/tcp\n";
        assert!(periksa_nyata(aman, &doc).is_empty());
    }
}

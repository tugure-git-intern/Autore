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
}

//! Pindai proyek sebelum Autore menulis berkas pipeline.
//!
//! Permintaan notulen 10 Des: *"saat autore init, tambahkan scanning project —
//! deteksi dulu apakah Dockerfile/Jenkinsfile sudah ada, lalu tanya: apakah Anda
//! mau menyesuaikan?"*. Sebelum ini Autore diam saja: berkas repo yang sudah ada
//! dipakai apa adanya (tidak ditimpa), tapi pemilik aplikasi lama tidak diberi
//! tahu berkas mana yang dipakai, port berapa yang terbaca, dan stack apa yang
//! terdeteksi. Pindai ini yang menjawabnya, dan dipakai jalur `init` maupun
//! `connect` supaya laporannya sama.

use std::fs;
use std::path::Path;

use regex::Regex;

use crate::templates::TechStack;

/// Berkas versi yang dibaca gerbang versi (`scripts/ci-cek-versi.py`);
/// `*.csproj` dicari terpisah karena namanya bebas.
const BERKAS_VERSI: [&str; 7] = [
    "VERSION",
    "package.json",
    "composer.json",
    "pom.xml",
    "Cargo.toml",
    "pyproject.toml",
    "build.gradle",
];

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Pindai {
    pub dockerfile: bool,
    pub jenkinsfile: bool,
    pub dockerignore: bool,
    /// Angka `EXPOSE` di Dockerfile yang sudah ada (port aplikasi di container).
    pub port_dockerfile: Option<u16>,
    /// Angka `deployPort` di Jenkinsfile yang sudah ada (port host di server).
    pub port_jenkinsfile: Option<u16>,
    pub stack: Option<TechStack>,
    /// Berkas versi yang ditemukan, relatif ke folder proyek.
    pub berkas_versi: Option<String>,
}

impl Pindai {
    /// Ada berkas pipeline milik repo. Yang ada **tidak** ditimpa: hanya `init
    /// --force` (atau jawaban "ya" pada prompt interaktif) yang menimpanya.
    pub fn ada_pipeline(&self) -> bool {
        self.dockerfile || self.jenkinsfile || self.dockerignore
    }

    /// Baris laporan siap cetak. Selalu menyebut berkas pipeline yang sudah ada,
    /// karena pertanyaan "dipakai apa adanya atau diubah?" itulah inti scanning —
    /// pemilik aplikasi lama berhak tahu sebelum Autore menyentuh apa pun.
    pub fn laporan(&self) -> Vec<String> {
        let mut baris = Vec::new();
        let mut ada = Vec::new();
        if self.dockerfile {
            ada.push(match self.port_dockerfile {
                Some(p) => format!("Dockerfile (EXPOSE {p})"),
                None => "Dockerfile".to_string(),
            });
        }
        if self.jenkinsfile {
            ada.push(match self.port_jenkinsfile {
                Some(p) => format!("Jenkinsfile (deployPort {p})"),
                None => "Jenkinsfile".to_string(),
            });
        }
        if self.dockerignore {
            ada.push(".dockerignore".to_string());
        }
        if ada.is_empty() {
            baris.push("Belum ada Dockerfile/Jenkinsfile — Autore akan membuatnya.".to_string());
        } else {
            baris.push(format!(
                "Sudah ada: {} — dipakai apa adanya, tidak ditimpa.",
                ada.join(", ")
            ));
        }
        baris.push(match self.stack {
            Some(stack) => format!("Stack terdeteksi: {stack}"),
            None => "Stack tidak terdeteksi dari isi folder (sebut --stack).".to_string(),
        });
        if let Some(berkas) = &self.berkas_versi {
            baris.push(format!("Berkas versi: {berkas} (dipakai gerbang versi)"));
        }
        baris
    }
}

/// Port aplikasi di dalam container dari baris `EXPOSE` di Dockerfile kustom.
pub fn baca_port_dockerfile(isi: &str) -> Option<u16> {
    for baris in isi.lines() {
        let baris = baris.trim();
        let Some(sisa) = baris.strip_prefix("EXPOSE") else {
            continue;
        };
        // `EXPOSE 8080/tcp` dan `EXPOSE 8080 8081` sama-sama sah; ambil yang pertama.
        let angka = sisa.split_whitespace().next()?.split('/').next()?.trim();
        return angka.parse().ok();
    }
    None
}

/// Angka `deployPort` dari Jenkinsfile kustom.
pub fn baca_port_jenkinsfile(isi: &str) -> Option<u16> {
    // Gaya Autore sendiri `deployPort: 8319,` (lihat `selaraskan_deploy_port`),
    // tapi Jenkinsfile lama bisa menulisnya sebagai parameter string atau `=`.
    let pola = Regex::new(r#"deployPort\s*[:=]\s*['\"]?(\d{2,5})"#).ok()?;
    pola.captures(isi)?.get(1)?.as_str().parse().ok()
}

fn baca(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_default()
}

/// Berkas versi pertama yang ada di folder proyek, dalam urutan yang sama dengan
/// `scripts/ci-cek-versi.py` (VERSION menang, lalu manifest per stack).
pub fn berkas_versi(dir: &Path) -> Option<String> {
    for nama in BERKAS_VERSI {
        if dir.join(nama).is_file() {
            return Some(nama.to_string());
        }
    }
    if let Ok(entri) = fs::read_dir(dir) {
        let mut csproj = entri
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|nama| nama.ends_with(".csproj") || nama.ends_with(".fsproj"))
            .collect::<Vec<_>>();
        csproj.sort();
        if let Some(nama) = csproj.into_iter().next() {
            return Some(nama);
        }
    }
    None
}

pub fn pindai(dir: &Path) -> Pindai {
    let dockerfile = dir.join("Dockerfile");
    let jenkinsfile = dir.join("Jenkinsfile");
    Pindai {
        dockerfile: dockerfile.is_file(),
        jenkinsfile: jenkinsfile.is_file(),
        dockerignore: dir.join(".dockerignore").is_file(),
        port_dockerfile: dockerfile
            .is_file()
            .then(|| baca_port_dockerfile(&baca(&dockerfile)))
            .flatten(),
        port_jenkinsfile: jenkinsfile
            .is_file()
            .then(|| baca_port_jenkinsfile(&baca(&jenkinsfile)))
            .flatten(),
        stack: crate::connect::deteksi_stack(dir),
        berkas_versi: berkas_versi(dir),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tulis(dir: &Path, nama: &str, isi: &str) {
        fs::write(dir.join(nama), isi).unwrap();
    }

    #[test]
    fn folder_kosong_dilaporkan_belum_ada_pipeline() {
        let dir = tempfile::tempdir().unwrap();

        let hasil = pindai(dir.path());

        assert!(!hasil.ada_pipeline());
        let laporan = hasil.laporan().join("\n");
        assert!(
            laporan.contains("Belum ada Dockerfile/Jenkinsfile"),
            "{laporan}"
        );
        assert!(laporan.contains("Stack tidak terdeteksi"), "{laporan}");
    }

    #[test]
    fn berkas_kustom_dibaca_beserta_port_dan_stack() {
        let dir = tempfile::tempdir().unwrap();
        tulis(
            dir.path(),
            "Dockerfile",
            "FROM python:3.12-slim\nEXPOSE 9000/tcp\n",
        );
        tulis(
            dir.path(),
            "Jenkinsfile",
            "autorePipeline(\n  deployPort: 8304,\n)\n",
        );
        tulis(dir.path(), ".dockerignore", "node_modules\n");
        tulis(dir.path(), "requirements.txt", "flask\n");
        tulis(dir.path(), "VERSION", "2.1.0\n");

        let hasil = pindai(dir.path());

        assert!(hasil.ada_pipeline());
        assert_eq!(hasil.port_dockerfile, Some(9000));
        assert_eq!(hasil.port_jenkinsfile, Some(8304));
        assert_eq!(hasil.stack, Some(TechStack::Python));
        assert_eq!(hasil.berkas_versi.as_deref(), Some("VERSION"));
        let laporan = hasil.laporan().join("\n");
        assert!(laporan.contains("Dockerfile (EXPOSE 9000)"), "{laporan}");
        assert!(
            laporan.contains("Jenkinsfile (deployPort 8304)"),
            "{laporan}"
        );
        assert!(
            laporan.contains("dipakai apa adanya, tidak ditimpa"),
            "{laporan}"
        );
    }

    #[test]
    fn port_jenkinsfile_dibaca_dari_gaya_autore_dan_gaya_lama() {
        assert_eq!(baca_port_jenkinsfile("    deployPort: 8319,\n"), Some(8319));
        assert_eq!(baca_port_jenkinsfile("stage('x') { }"), None);
    }

    #[test]
    fn dockerfile_tanpa_expose_tidak_menebak_port() {
        let dir = tempfile::tempdir().unwrap();
        tulis(dir.path(), "Dockerfile", "FROM alpine\nCMD [\"true\"]\n");

        let hasil = pindai(dir.path());

        assert_eq!(hasil.port_dockerfile, None);
        assert!(hasil.laporan().join("\n").contains("Dockerfile —"));
    }

    #[test]
    fn csproj_dikenali_sebagai_berkas_versi_app_dotnet() {
        let dir = tempfile::tempdir().unwrap();
        tulis(dir.path(), "Api.csproj", "<Project></Project>");

        assert_eq!(berkas_versi(dir.path()).as_deref(), Some("Api.csproj"));
    }
}

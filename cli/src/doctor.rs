use colored::Colorize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

// ===== Kebersihan: sampah yang menumpuk sendiri, bukan masalah fungsional =====
const SIMPAN_CADANGAN: usize = 3;
const AMBANG_TMP: usize = 100;
const AMBANG_IMAGE: usize = 3;
const AMBANG_DISK_PCT: u32 = 90;
/// Sampah /tmp baru boleh dihapus setelah 10 menit: cukup tua untuk bukan milik
/// tes yang sedang jalan, cukup muda supaya tidak menumpuk lama.
const TMP_BASI_DETIK: u64 = 600;
const DIR_CI: &str = "/usr/local/lib/autore-ci";

/// Berkas yang wajib ada di dir CI: job promote/rollback memanggil ketiganya dari
/// sana, sementara `install.sh` hanya memasang `autore` ke `/usr/local/bin`.
const BERKAS_CI: &[&str] = &["autore", "ci-deploy-by-digest.sh", "notify-kabar.sh"];

pub struct CheckResult {
    pub name: &'static str,
    pub ok: bool,
    pub detail: String,
}

fn run_cmd(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let e = String::from_utf8_lossy(&out.stderr).trim().to_string();
    let combined = if !s.is_empty() { s } else { e };
    combined.lines().next().map(|l| l.to_string())
}

fn run_cmd_all(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).to_string())
}

fn check_cmd(name: &'static str, prog: &str, args: &[&str], missing_msg: &str) -> CheckResult {
    match run_cmd(prog, args) {
        Some(v) => CheckResult {
            name,
            ok: true,
            detail: v,
        },
        None => CheckResult {
            name,
            ok: false,
            detail: missing_msg.to_string(),
        },
    }
}

fn check_container(name: &'static str, container: &str) -> CheckResult {
    let filter = format!("name={container}");
    match run_cmd(
        "docker",
        &["ps", "--filter", &filter, "--format", "{{.Status}}"],
    ) {
        Some(v) if !v.is_empty() => CheckResult {
            name,
            ok: true,
            detail: format!("{container} ({v})"),
        },
        _ => CheckResult {
            name,
            ok: false,
            detail: format!("container {container} tidak berjalan"),
        },
    }
}

/// Port di ledger harus tidak ganda, dan port kandidat (port + 100) tidak boleh
/// dipakai app lain: keduanya membuat deploy gagal jauh di ujung pipeline.
/// Satu sumber sampah: kondisi sekarang + cara membersihkannya.
pub struct Sampah {
    pub nama: &'static str,
    pub ok: bool,
    pub detail: String,
    aksi: Vec<Aksi>,
}

enum Aksi {
    /// Hapus berkas/direktori; kalau ditolak izin, ulangi dengan `sudo -n`.
    Hapus(Vec<PathBuf>),
    Jalankan(Vec<String>),
    /// Tidak aman dijalankan dari sini (mis. mengubah git): cetak saja.
    Perintah(String),
}

fn home_dir() -> PathBuf {
    std::env::var("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn ukuran(path: &Path) -> String {
    let p = path.to_string_lossy().to_string();
    run_cmd("du", &["-sh", &p])
        .and_then(|s| s.split_whitespace().next().map(|v| v.to_string()))
        .unwrap_or_else(|| "?".to_string())
}

/// Cadangan yang boleh dihapus: semua kecuali `simpan` terbaru.
/// `daftar` harus sudah urut terbaru-dulu.
fn cadangan_boleh_dihapus(daftar: &[String], simpan: usize) -> Vec<String> {
    daftar.iter().skip(simpan).cloned().collect()
}

/// Direktori aset yang bukan versi terpasang (nama `v<versi>`).
fn aset_lama(daftar: &[String], versi: &str) -> Vec<String> {
    daftar
        .iter()
        .filter(|d| d.trim_start_matches('v') != versi)
        .cloned()
        .collect()
}

/// Persen terpakai dari keluaran `df --output=pcent,avail` (" 72%  27G").
fn persen_disk(baris: &str) -> Option<u32> {
    baris
        .split_whitespace()
        .next()?
        .trim_end_matches('%')
        .parse()
        .ok()
}

/// Versi biner yang benar-benar terpasang (`/usr/local/bin/autore`), fallback versi crate.
fn versi_terpasang() -> String {
    run_cmd("/usr/local/bin/autore", &["--version"])
        .and_then(|s| s.split_whitespace().last().map(|v| v.to_string()))
        .unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_string())
}

fn daftar_dir(dir: &Path) -> Vec<String> {
    let Ok(isi) = fs::read_dir(dir) else {
        return Vec::new();
    };
    isi.flatten()
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect()
}

/// Cadangan biner di DIR_CI, terbaru dulu.
fn cadangan_ci() -> Vec<String> {
    let dir = Path::new(DIR_CI);
    let mut nama: Vec<String> = daftar_dir(dir)
        .into_iter()
        .filter(|n| n.starts_with("autore.bak-"))
        .collect();
    nama.sort_by_key(|n| fs::metadata(dir.join(n)).and_then(|m| m.modified()).ok());
    nama.reverse();
    nama
}

/// Folder sisa tes di /tmp (nama `autore-*`), beserta apakah sudah basi.
fn sampah_tmp() -> Vec<(PathBuf, bool)> {
    let mut out = Vec::new();
    let batas = std::time::SystemTime::now() - std::time::Duration::from_secs(TMP_BASI_DETIK);
    let Ok(isi) = fs::read_dir("/tmp") else {
        return out;
    };
    for e in isi.flatten() {
        let nama = e.file_name().to_string_lossy().to_string();
        if !nama.starts_with("autore-") || !e.path().is_dir() {
            continue;
        }
        let basi = e
            .metadata()
            .and_then(|m| m.modified())
            .map(|t| t < batas)
            .unwrap_or(false);
        out.push((e.path(), basi));
    }
    out
}

/// Sampah yang menumpuk sendiri. Semua baris di sini bisa dibersihkan lewat
/// `autore doctor --bersihkan`; tidak ada yang dihapus otomatis.
pub fn cek_kebersihan() -> Vec<Sampah> {
    let mut out = Vec::new();

    let bak = cadangan_ci();
    let buang = cadangan_boleh_dihapus(&bak, SIMPAN_CADANGAN);
    out.push(Sampah {
        nama: "Kebersihan: Cadangan Biner",
        ok: buang.is_empty(),
        detail: format!(
            "{} cadangan di {DIR_CI} ({})",
            bak.len(),
            if buang.is_empty() {
                format!("simpan {SIMPAN_CADANGAN} terbaru: cukup")
            } else {
                format!("{} boleh dihapus", buang.len())
            }
        ),
        aksi: vec![Aksi::Hapus(
            buang.iter().map(|n| Path::new(DIR_CI).join(n)).collect(),
        )],
    });

    let versi = versi_terpasang();
    let dir_aset = home_dir().join("autore-aset");
    let isi_aset: Vec<String> = daftar_dir(&dir_aset)
        .into_iter()
        .filter(|n| dir_aset.join(n).is_dir())
        .collect();
    let lama = aset_lama(&isi_aset, &versi);
    out.push(Sampah {
        nama: "Kebersihan: Aset Rilis Lama",
        ok: lama.is_empty(),
        detail: if lama.is_empty() {
            format!("hanya v{versi} tersimpan")
        } else {
            format!("{} aset versi lain: {}", lama.len(), lama.join(", "))
        },
        aksi: vec![Aksi::Hapus(lama.iter().map(|d| dir_aset.join(d)).collect())],
    });

    let dash = std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("web/apps/dashboard");
    let cache: Vec<PathBuf> = [".next-e2e", ".next-lama"]
        .iter()
        .map(|n| dash.join(*n))
        .filter(|p| p.exists())
        .collect();
    out.push(Sampah {
        nama: "Kebersihan: Cache Web Lama",
        ok: cache.is_empty(),
        detail: if cache.is_empty() {
            "tidak ada .next-e2e / .next-lama".to_string()
        } else {
            cache
                .iter()
                .map(|p| {
                    format!(
                        "{} {}",
                        p.file_name().unwrap_or_default().to_string_lossy(),
                        ukuran(p)
                    )
                })
                .collect::<Vec<_>>()
                .join(", ")
        },
        aksi: vec![Aksi::Hapus(cache)],
    });

    let tmp = sampah_tmp();
    let basi: Vec<PathBuf> = tmp
        .iter()
        .filter(|(_, b)| *b)
        .map(|(p, _)| p.clone())
        .collect();
    out.push(Sampah {
        nama: "Kebersihan: Sampah /tmp",
        ok: tmp.len() <= AMBANG_TMP,
        detail: format!("{} folder sisa tes di /tmp", tmp.len()),
        aksi: vec![Aksi::Hapus(basi)],
    });

    let git_bak = run_cmd("sh", &["-c", "git ls-files '*.bak*' | wc -l"])
        .and_then(|s| s.trim().parse::<usize>().ok());
    out.push(match git_bak {
        None => Sampah {
            nama: "Kebersihan: Cadangan di Git",
            ok: true,
            detail: "bukan repo git di sini - dilewati".to_string(),
            aksi: Vec::new(),
        },
        Some(0) => Sampah {
            nama: "Kebersihan: Cadangan di Git",
            ok: true,
            detail: "tidak ada berkas .bak ter-track".to_string(),
            aksi: Vec::new(),
        },
        Some(n) => Sampah {
            nama: "Kebersihan: Cadangan di Git",
            ok: false,
            detail: format!("{n} berkas .bak ter-track - butuh `git rm` lalu commit"),
            aksi: vec![Aksi::Perintah(
                "git rm <berkas.bak> lalu commit (chore: buang salinan .bak)".to_string(),
            )],
        },
    });

    let img = run_cmd("sh", &["-c", "docker images -f dangling=true -q | wc -l"])
        .and_then(|s| s.trim().parse::<usize>().ok());
    out.push(match img {
        None => Sampah {
            nama: "Kebersihan: Image Docker",
            ok: true,
            detail: "docker tidak terbaca - dilewati".to_string(),
            aksi: Vec::new(),
        },
        Some(n) => Sampah {
            nama: "Kebersihan: Image Docker",
            ok: n <= AMBANG_IMAGE,
            detail: format!("{n} image dangling (lapisan tak terpakai)"),
            aksi: if n == 0 {
                Vec::new()
            } else {
                vec![Aksi::Jalankan(vec![
                    "docker".to_string(),
                    "image".to_string(),
                    "prune".to_string(),
                    "-f".to_string(),
                ])]
            },
        },
    });

    out
}

fn hapus(path: &Path) -> Result<(), String> {
    let hasil = if path.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    };
    if hasil.is_ok() {
        return Ok(());
    }
    let p = path.to_string_lossy().to_string();
    let out = Command::new("sudo")
        .args(["-n", "rm", "-rf", p.as_str()])
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "gagal hapus {p} - jalankan manual: sudo rm -rf {p}"
        ))
    }
}

/// Bersihkan sampah aman (daftar putih di atas). Kembalikan jumlah aksi yang berhasil.
pub fn bersihkan_kebersihan() -> usize {
    println!(
        "\n{}",
        "=== AUTORE DOCTOR - Membersihkan Sampah Aman ==="
            .bold()
            .cyan()
    );
    let mut berhasil = 0usize;
    let mut manual: Vec<String> = Vec::new();
    for s in cek_kebersihan() {
        if s.ok {
            continue;
        }
        for aksi in &s.aksi {
            match aksi {
                Aksi::Hapus(paths) => {
                    for p in paths {
                        match hapus(p) {
                            Ok(()) => {
                                println!("  {} {}: {}", "•".green(), s.nama, p.display());
                                berhasil += 1;
                            }
                            Err(e) => println!("  {} {e}", "✘".red().bold()),
                        }
                    }
                }
                Aksi::Jalankan(argv) => {
                    if let Some((prog, args)) = argv.split_first() {
                        match Command::new(prog).args(args).output() {
                            Ok(o) if o.status.success() => {
                                println!("  {} {}: {}", "•".green(), s.nama, argv.join(" "));
                                berhasil += 1;
                            }
                            Ok(o) => println!(
                                "  {} {} gagal: {}",
                                "✘".red().bold(),
                                s.nama,
                                String::from_utf8_lossy(&o.stderr).trim()
                            ),
                            Err(e) => println!("  {} {e}", "✘".red().bold()),
                        }
                    }
                }
                Aksi::Perintah(t) => manual.push(format!("  -> {}: {t}", s.nama)),
            }
        }
    }
    if berhasil == 0 {
        println!("  (tidak ada sampah yang bisa dibersihkan otomatis)");
    }
    for baris in manual {
        println!("{baris}");
    }
    berhasil
}

fn cek_port_ledger() -> CheckResult {
    let ws = crate::workspace::workspace_dir();
    let doc = match crate::port::baca_ledger(&ws.join("environments.json")) {
        Ok(doc) => doc,
        Err(e) => {
            return CheckResult {
                name: "Port Ledger",
                ok: false,
                detail: format!("environments.json tidak bisa dibaca: {e}"),
            }
        }
    };
    let registry = crate::workspace::entri_registry(&ws);
    let masalah = crate::port::periksa_ledger(&doc, &registry);
    if masalah.is_empty() {
        CheckResult {
            name: "Port Ledger",
            ok: true,
            detail: format!("{} app tercatat, tanpa port ganda", doc.len()),
        }
    } else {
        CheckResult {
            name: "Port Ledger",
            ok: false,
            detail: format!("{} masalah: {}", masalah.len(), masalah[0].pesan),
        }
    }
}

/// `deployPort` di `Jenkinsfile` tiap app harus sama dengan ledger. Perbedaan
/// di sini adalah persis penyebab deploy "pindah port sendiri".
fn cek_port_jenkinsfile() -> CheckResult {
    let ws = crate::workspace::workspace_dir();
    let doc = match crate::port::baca_ledger(&ws.join("environments.json")) {
        Ok(doc) => doc,
        Err(_) => {
            return CheckResult {
                name: "Port vs Jenkinsfile",
                ok: true,
                detail: "dilewati (environments.json belum ada)".to_string(),
            }
        }
    };
    let mut diperiksa = 0usize;
    let mut beda: Vec<String> = Vec::new();
    for (nama, entri) in &doc {
        let Some(port) = entri
            .get("staging")
            .and_then(|v| v.get("deploy_port"))
            .and_then(serde_json::Value::as_u64)
            .and_then(|p| u16::try_from(p).ok())
        else {
            continue;
        };
        let path = ws.join(nama).join("Jenkinsfile");
        let Ok(isi) = std::fs::read_to_string(&path) else {
            continue;
        };
        diperiksa += 1;
        if let Some(m) = crate::port::periksa_jenkinsfile(&isi, nama, port) {
            beda.push(m.pesan);
        }
    }
    if beda.is_empty() {
        CheckResult {
            name: "Port vs Jenkinsfile",
            ok: true,
            detail: format!("{diperiksa} Jenkinsfile cocok dengan ledger"),
        }
    } else {
        CheckResult {
            name: "Port vs Jenkinsfile",
            ok: false,
            detail: format!("{} app beda: {}", beda.len(), beda[0]),
        }
    }
}

/// Kenyataan di server: container yang memegang port ledger harus milik app itu.
fn cek_port_nyata() -> CheckResult {
    let ws = crate::workspace::workspace_dir();
    let doc = match crate::port::baca_ledger(&ws.join("environments.json")) {
        Ok(doc) => doc,
        Err(e) => {
            return CheckResult {
                name: "Port Nyata (Docker)",
                ok: false,
                detail: format!("environments.json tidak bisa dibaca: {e}"),
            }
        }
    };
    let Some(ps) = run_cmd_all("docker", &["ps", "--format", "{{.Names}} {{.Ports}}"]) else {
        return CheckResult {
            name: "Port Nyata (Docker)",
            ok: false,
            detail: "docker ps tidak bisa dijalankan".to_string(),
        };
    };
    let masalah = crate::port::periksa_nyata(&ps, &doc);
    if masalah.is_empty() {
        CheckResult {
            name: "Port Nyata (Docker)",
            ok: true,
            detail: "port ledger dipegang container app yang benar".to_string(),
        }
    } else {
        CheckResult {
            name: "Port Nyata (Docker)",
            ok: false,
            detail: format!("{} masalah: {}", masalah.len(), masalah[0].pesan),
        }
    }
}

/// Nama berkas CI yang hilang atau tidak executable di `dir`.
fn berkas_ci_hilang(dir: &Path) -> Vec<String> {
    BERKAS_CI
        .iter()
        .filter(|nama| {
            let path = dir.join(nama);
            if !path.is_file() {
                return true;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::metadata(&path)
                    .map(|m| m.permissions().mode() & 0o111 == 0)
                    .unwrap_or(true)
            }
            #[cfg(not(unix))]
            false
        })
        .map(|nama| nama.to_string())
        .collect()
}

/// Runner baru bisa lolos doctor lalu gagal di promosi pertama kalau dir CI tidak
/// diperiksa: skrip deploy dan notifikasi tidak dipasang oleh `install.sh`.
fn cek_dir_ci() -> CheckResult {
    let hilang = berkas_ci_hilang(Path::new(DIR_CI));
    CheckResult {
        name: "Autore CI Library (/usr/local/lib/autore-ci)",
        ok: hilang.is_empty(),
        detail: if hilang.is_empty() {
            format!("{DIR_CI} (autore + skrip deploy/notifikasi siap)")
        } else {
            format!(
                "belum lengkap: {} hilang/tidak executable — promosi & rollback akan gagal (pasang lewat runner/setup-agent.sh)",
                hilang.join(", ")
            )
        },
    }
}

pub fn collect_checks() -> Vec<CheckResult> {
    let mut results = vec![
        check_cmd(
            "Git SCM",
            "git",
            &["--version"],
            "git tidak ditemukan di PATH",
        ),
        check_cmd(
            "Java Runtime (Agent)",
            "java",
            &["-version"],
            "java tidak ditemukan (jalankan runner/setup-agent.sh)",
        ),
        check_cmd(
            "Docker Engine",
            "docker",
            &["--version"],
            "docker tidak ditemukan",
        ),
        check_cmd(
            "Docker Compose",
            "docker",
            &["compose", "version"],
            "docker compose v2 tidak ditemukan",
        ),
        cek_port_ledger(),
        cek_port_jenkinsfile(),
        cek_port_nyata(),
    ];
    results.extend(cek_kebersihan().into_iter().map(|s| CheckResult {
        name: s.nama,
        ok: s.ok,
        detail: s.detail,
    }));

    let agent_active = run_cmd("systemctl", &["is-active", "jenkins-agent"])
        .map(|v| v == "active")
        .unwrap_or(false);
    results.push(CheckResult {
        name: "Jenkins Runner Service",
        ok: agent_active,
        detail: if agent_active {
            "jenkins-agent.service (active / online)"
        } else {
            "jenkins-agent.service tidak aktif"
        }
        .to_string(),
    });

    for (label, cname) in [
        ("Jenkins Controller (Sandbox)", "autore-jenkins"),
        ("SonarQube SAST Server", "autore-sonarqube"),
        ("Sonatype Nexus Registry", "autore-nexus"),
    ] {
        results.push(check_container(label, cname));
    }

    results.push(cek_dir_ci());

    let bin_ok = std::path::Path::new("/usr/local/bin/autore").exists();
    results.push(CheckResult {
        name: "Autore Global CLI (/usr/local/bin)",
        ok: bin_ok,
        detail: if bin_ok {
            "/usr/local/bin/autore (tersedia untuk runner)"
        } else {
            "/usr/local/bin/autore belum ada (butuh sudo install)"
        }
        .to_string(),
    });

    let disk_avail = Command::new("df")
        .args(["-h", "--output=pcent,avail", "/"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .nth(1)
                .map(|s| s.trim().to_string())
        });
    results.push(match disk_avail {
        Some(avail) => {
            let persen = persen_disk(&avail).unwrap_or(0);
            CheckResult {
                name: "Disk Storage (/)",
                ok: persen < AMBANG_DISK_PCT,
                detail: if persen < AMBANG_DISK_PCT {
                    format!("Terpakai / Sisa: {avail}")
                } else {
                    format!("Terpakai / Sisa: {avail} - jalankan `autore doctor --bersihkan`")
                },
            }
        }
        None => CheckResult {
            name: "Disk Storage (/)",
            ok: false,
            detail: "gagal mengecek disk".to_string(),
        },
    });

    results
}

pub fn print_doctor_report() -> bool {
    println!(
        "\n{}",
        "=== AUTORE DOCTOR — Diagnostik Kesiapan Platform CI/CD ==="
            .bold()
            .cyan()
    );
    let checks = collect_checks();
    let all_ok = checks.iter().all(|c| c.ok);

    for item in &checks {
        let icon = if item.ok {
            "✔".green().bold()
        } else {
            "✘".red().bold()
        };
        let detail = if item.ok {
            item.detail.dimmed()
        } else {
            item.detail.yellow()
        };
        println!("  {icon} {:<30} {detail}", item.name.bold());
    }

    println!();
    let summary = if all_ok {
        "Status Sistem: SEHAT 100% — Runner & Pipeline siap digunakan!"
            .green()
            .bold()
    } else {
        "Status Sistem: Beberapa komponen belum aktif (lihat tanda ✘ di atas)."
            .yellow()
            .bold()
    };
    println!("{summary}");
    all_ok
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collect_checks_includes_sonarqube_and_nexus() {
        let names: Vec<&str> = collect_checks().into_iter().map(|c| c.name).collect();
        assert!(names.contains(&"Jenkins Controller (Sandbox)"));
        assert!(names.contains(&"SonarQube SAST Server"));
        assert!(names.contains(&"Sonatype Nexus Registry"));
    }

    #[test]
    fn berkas_ci_hilang_menemukan_berkas_yang_belum_ada() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(berkas_ci_hilang(tmp.path()).len(), BERKAS_CI.len());

        for nama in BERKAS_CI {
            fs::write(tmp.path().join(nama), b"").unwrap();
        }
        assert_eq!(
            berkas_ci_hilang(tmp.path()),
            vec![
                "autore".to_string(),
                "ci-deploy-by-digest.sh".to_string(),
                "notify-kabar.sh".to_string()
            ],
            "berkas tanpa izin eksekusi harus dilaporkan"
        );

        for nama in BERKAS_CI {
            let path = tmp.path().join(nama);
            let mut izin = fs::metadata(&path).unwrap().permissions();
            use std::os::unix::fs::PermissionsExt;
            izin.set_mode(0o755);
            fs::set_permissions(&path, izin).unwrap();
        }
        assert!(berkas_ci_hilang(tmp.path()).is_empty());
    }

    #[test]
    fn doctor_memeriksa_port() {
        let names: Vec<&str> = collect_checks().into_iter().map(|c| c.name).collect();
        assert!(names.contains(&"Port Ledger"));
        assert!(names.contains(&"Port vs Jenkinsfile"));
        assert!(names.contains(&"Port Nyata (Docker)"));
    }

    /// Baris kebersihan harus ikut dilaporkan (bukan hanya sebagian).
    #[test]
    fn doctor_memeriksa_kebersihan() {
        let names: Vec<&str> = collect_checks().into_iter().map(|c| c.name).collect();
        for baris in [
            "Kebersihan: Cadangan Biner",
            "Kebersihan: Aset Rilis Lama",
            "Kebersihan: Cache Web Lama",
            "Kebersihan: Sampah /tmp",
            "Kebersihan: Cadangan di Git",
            "Kebersihan: Image Docker",
        ] {
            assert!(names.contains(&baris), "baris hilang: {baris}");
        }
    }

    #[test]
    fn cadangan_sisakan_tiga_terbaru() {
        let daftar: Vec<String> = ["e", "d", "c", "b", "a"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(
            cadangan_boleh_dihapus(&daftar, 3),
            vec!["b".to_string(), "a".to_string()]
        );
        assert!(cadangan_boleh_dihapus(&daftar[..2], 3).is_empty());
    }

    #[test]
    fn aset_lama_abaikan_versi_terpasang() {
        let daftar: Vec<String> = ["v0.6.55", "v0.6.54", "v0.6.53"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(
            aset_lama(&daftar, "0.6.55"),
            vec!["v0.6.54".to_string(), "v0.6.53".to_string()]
        );
        assert!(aset_lama(&["v0.6.55".to_string()], "0.6.55").is_empty());
    }

    #[test]
    fn persen_disk_ambil_angka_pertama() {
        assert_eq!(persen_disk(" 72%   27G"), Some(72));
        assert_eq!(persen_disk("100%  0"), Some(100));
        assert_eq!(persen_disk("bukan angka"), None);
    }
}

//! Kontrak status dashboard (`autore status --json`) + simpanan yang ditulis
//! pipeline Autore.
//!
//! Satu sumber kebenaran untuk data yang dibaca web: pipeline menulis
//! `dashboard-status.json` di workspace, CLI mencetaknya sebagai satu objek JSON.
//! Yang belum pernah dibangun pipeline-nya tetap `unknown` — jangan pernah
//! melaporkannya `passed`.
//!
//! ponytail: satu pekerjaan global (lihat `workspace.rs`). Naikkan ke riwayat per
//! aplikasi saat dashboard melayani banyak orang sekaligus.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Nama berkas simpanan di workspace. Web membacanya lewat `autore status --json`.
pub const SNAPSHOT_FILE: &str = "dashboard-status.json";

/// Batas yang diminta kontrak: log mentah tidak boleh tumbuh tanpa batas.
pub const MAX_LOG_LINES: usize = 500;
pub const MAX_SNAPSHOT_BYTES: usize = 64 * 1024;
/// Batas peta `penulis`: cukup untuk run terbaru, tidak menumbuhkan berkas terus.
pub const MAX_PENULIS: usize = 50;

/// Status infrastruktur yang tidak bisa ditanya (docker mati) — jangan menuduh.
pub const UNKNOWN: &str = "unknown";

/// Id tahap kanonik tahap 9 ("Deploy by Verified Digest"): satu-satunya bukti
/// aplikasi pernah benar-benar dideploy. Dipakai `pipeline record`.
pub const TAHAP_DEPLOY: &str = "periksa";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Infra {
    pub jenkins: String,
    pub nexus: String,
    /// Ditambahkan belakangan: simpanan lama tidak punya kunci ini.
    #[serde(default = "infra_unknown")]
    pub sonarqube: String,
    /// Agen Jenkins (`jenkins-agent.service`). Controller berjalan dengan
    /// `numExecutors=0`, jadi tanpa agen build hanya menumpuk di antrean
    /// sementara Jenkins sendiri tetap kelihatan hidup.
    #[serde(default = "infra_unknown")]
    pub agent: String,
}

fn infra_unknown() -> String {
    UNKNOWN.to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stats {
    pub total_apps: usize,
    pub running_containers: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Application {
    pub id: String,
    pub name: String,
    /// `passed` / `failed` / `unknown`. Aplikasi yang cuma ada di registry = `unknown`.
    pub status: String,
    pub last_build: String,
    pub commit_sha: String,
    pub security_issues: u32,
    /// Pembuat aplikasi (audit trail), dibaca dari config git lokal folder app:
    /// `Nama <email>`. Kosong kalau belum ada git, jadi opsional di kontrak.
    #[serde(default)]
    pub author: String,
    /// Pernah lewat tahap deploy (atau deploy lokal) — bukan "build terakhir deploy".
    /// Simpanan lama tidak punya field ini: `default` wajib supaya tetap dimuat.
    #[serde(default)]
    pub deployed: bool,
    /// Versi aplikasi dari build yang lulus (`scripts/ci-cek-versi.py`). Kosong = belum
    /// pernah lulus dengan versi yang dideklarasikan. Build yang gagal tidak menimpanya,
    /// jadi gerbang versi selalu membandingkan dengan versi yang benar-benar pernah lulus.
    #[serde(default)]
    pub versi: String,
}

impl Application {
    /// Baris registry yang belum pernah dibangun.
    pub fn baru(nama: &str) -> Self {
        Application {
            id: nama.to_string(),
            name: nama.to_string(),
            status: UNKNOWN.to_string(),
            last_build: String::new(),
            commit_sha: String::new(),
            security_issues: 0,
            author: String::new(),
            deployed: false,
            versi: String::new(),
        }
    }

    /// Tandai hasil akhir build: status, waktu, commit, dan fakta pernah deploy.
    /// `deployed` hanya pernah naik — build baru tidak menghapus riwayat deploy.
    pub fn tuntaskan(&mut self, status: &str, commit_sha: &str, lewat_deploy: bool) {
        self.status = status.to_string();
        self.last_build = now_iso8601();
        self.commit_sha = commit_sha.to_string();
        self.deployed |= lewat_deploy;
    }

    /// Catat versi build yang lulus. Hanya dipanggil untuk status `passed`, dan versi
    /// kosong (manifest tanpa versi / gerbang dilewati) tidak menimpa catatan lama.
    pub fn catat_versi(&mut self, versi: Option<&str>) {
        let versi = versi.unwrap_or("").trim();
        if !versi.is_empty() {
            self.versi = versi.to_string();
        }
    }

    /// Kelas kesehatan repo: gold = lulus & pernah deploy, silver = lulus tanpa
    /// deploy, bronze = belum ada kabar atau gagal.
    fn kelas(&self) -> Kelas {
        match self.status.as_str() {
            "passed" if self.deployed => Kelas::Gold,
            "passed" => Kelas::Silver,
            _ => Kelas::Bronze,
        }
    }
}

enum Kelas {
    Gold,
    Silver,
    Bronze,
}

/// Kesehatan repo: jumlah tiap kelas + skor terbobot untuk kartu dashboard.
/// `silver` ikut dihitung walau pipeline Autore selalu deploy sebelum lulus —
/// kalau ada Jenkinsfile tanpa tahap deploy, angkanya jujur, bukan nol palsu.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct RepositoryHealth {
    pub score_percent: u32,
    pub total_repos: u32,
    pub gold: u32,
    pub silver: u32,
    pub bronze: u32,
}

/// Skor = (gold * 100 + silver * 50) / total, dibulatkan ke bawah.
/// Total nol = skor nol (tanpa pembagian nol).
pub fn hitungan_kesehatan(apps: &[Application]) -> RepositoryHealth {
    let mut h = RepositoryHealth {
        total_repos: apps.len() as u32,
        ..RepositoryHealth::default()
    };
    for a in apps {
        match a.kelas() {
            Kelas::Gold => h.gold += 1,
            Kelas::Silver => h.silver += 1,
            Kelas::Bronze => h.bronze += 1,
        }
    }
    // Skor = (gold * 100 + silver * 50) / total, dibulatkan ke bawah.
    // Total nol = skor nol (tanpa pembagian nol).
    h.score_percent = (h.gold * 100 + h.silver * 50)
        .checked_div(h.total_repos)
        .unwrap_or(0);
    h
}

/// Waktu satu tahap selesai (pipeline memanggil `record` di akhir tiap tahap).
/// Dipakai web untuk menghitung durasi per tahap; bukan fakta baru, cuma jam.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct StageTime {
    pub id: String,
    /// ISO-8601 UTC, sama format dengan `now_iso8601`.
    pub at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct Pipeline {
    /// `idle` / `running` / `passed` / `failed`.
    pub status: String,
    pub failure_reason: String,
    pub stages: Vec<String>,
    pub security_summary: String,
    pub commit_sha: String,
    pub author: String,
    pub raw_log: Vec<String>,
    /// Satu entri per tahap di `stages`, urut. Simpanan lama tidak punya field
    /// ini: `default` wajib supaya `dashboard-status.json` versi lama tetap dimuat.
    #[serde(default)]
    pub stage_times: Vec<StageTime>,
    /// Waktu pipeline selesai (`passed`/`failed`); kosong selama masih jalan.
    #[serde(default)]
    pub finished_at: String,
    /// Gerbang keamanan yang lolos dan totalnya, dibaca dari `security_summary`.
    #[serde(default)]
    pub gates_passed: u32,
    #[serde(default)]
    pub gates_total: u32,
}

/// Dokumen kontrak: persis yang dicetak `autore status --json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    pub system_status: String,
    pub infra: Infra,
    pub stats: Stats,
    /// Ringkasan kesehatan repo; dihitung ulang tiap `build()`.
    #[serde(default)]
    pub repository_health: RepositoryHealth,
    pub applications: Vec<Application>,
    pub latest_pipeline: Pipeline,
    /// Peta `sha commit -> penulis` dari peristiwa build. Klon host di workspace
    /// tidak selalu punya commit yang dibangun (build dari mesin developer), jadi
    /// `runs` membacanya sebagai cadangan. Kosong = tidak ikut ditulis.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub penulis: Vec<(String, String)>,
}

impl Default for Snapshot {
    fn default() -> Self {
        Snapshot {
            system_status: "idle".to_string(),
            infra: Infra {
                jenkins: UNKNOWN.to_string(),
                nexus: UNKNOWN.to_string(),
                sonarqube: UNKNOWN.to_string(),
                agent: UNKNOWN.to_string(),
            },
            stats: Stats {
                total_apps: 0,
                running_containers: 0,
            },
            repository_health: RepositoryHealth::default(),
            applications: Vec::new(),
            penulis: Vec::new(),
            latest_pipeline: Pipeline {
                status: "idle".to_string(),
                failure_reason: String::new(),
                stages: Vec::new(),
                security_summary: String::new(),
                commit_sha: String::new(),
                author: String::new(),
                raw_log: Vec::new(),
                stage_times: Vec::new(),
                finished_at: String::new(),
                gates_passed: 0,
                gates_total: 0,
            },
        }
    }
}

/// Catat `sha -> penulis` dari satu peristiwa build. Dipakai `runs` sebagai
/// cadangan untuk commit yang tidak ada di klon host (build dari mesin developer).
/// Entri terbaru bertahan; yang tertua dibuang supaya berkas tidak tumbuh terus.
pub fn catat_penulis(snap: &mut Snapshot, sha: &str, nama: &str) {
    let (sha, nama) = (sha.trim(), nama.trim());
    if sha.is_empty() || nama.is_empty() {
        return;
    }
    snap.penulis.retain(|(s, _)| s != sha);
    snap.penulis.push((sha.to_string(), nama.to_string()));
    let lebih = snap.penulis.len().saturating_sub(MAX_PENULIS);
    snap.penulis.drain(..lebih);
}

/// Berkas simpanan di workspace.
pub fn file(workspace: &Path) -> PathBuf {
    workspace.join(SNAPSHOT_FILE)
}

/// Satu objek JSON kanonik (satu baris, urutan field tetap).
pub fn canonical(snapshot: &Snapshot) -> String {
    serde_json::to_string(snapshot).unwrap_or_default()
}

/// Baca simpanan. Berkas hilang/rusak = default (jangan bikin CLI gagal).
pub fn load(workspace: &Path) -> Snapshot {
    std::fs::read_to_string(file(workspace))
        .ok()
        .and_then(|isi| serde_json::from_str::<Snapshot>(&isi).ok())
        .map(capped)
        .unwrap_or_default()
}

/// Pangkas log mentah: maksimal 500 baris terakhir, dan total berkas ≤ 64KiB.
fn capped(mut snap: Snapshot) -> Snapshot {
    if snap.latest_pipeline.raw_log.len() > MAX_LOG_LINES {
        let lebih = snap.latest_pipeline.raw_log.len() - MAX_LOG_LINES;
        snap.latest_pipeline.raw_log.drain(..lebih);
    }
    while serde_json::to_string(&snap).map(|s| s.len()).unwrap_or(0) > MAX_SNAPSHOT_BYTES
        && !snap.latest_pipeline.raw_log.is_empty()
    {
        snap.latest_pipeline.raw_log.remove(0);
    }
    if snap.penulis.len() > MAX_PENULIS {
        let lebih = snap.penulis.len() - MAX_PENULIS;
        snap.penulis.drain(..lebih);
    }
    snap
}

/// Tulis simpanan secara atomik (tmp + rename) sambil memangkas log mentah.
/// Pemanggil yang memutuskan arti kegagalan: `serve` memperingatkan, `pipeline
/// record` keluar non-nol supaya pipeline tahu dashboard tidak terbarui.
pub fn save(workspace: &Path, snapshot: &Snapshot) -> Result<(), String> {
    let isi = serde_json::to_string(&capped(snapshot.clone()))
        .map_err(|e| format!("status dashboard tidak bisa disusun: {e}"))?;
    let target = file(workspace);
    // Nama unik per penulisan: `serve` dan `pipeline record` bisa menulis bersamaan,
    // dan nama tmp tetap membuat satu pihak menghapus berkas pihak lain sebelum rename.
    let unik = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let sementara = workspace.join(format!("{SNAPSHOT_FILE}.{}-{unik}.tmp", std::process::id()));
    std::fs::write(&sementara, &isi).map_err(|e| {
        format!(
            "status dashboard tidak tersimpan ({}): {e}",
            sementara.display()
        )
    })?;
    std::fs::rename(&sementara, &target).map_err(|e| {
        let _ = std::fs::remove_file(&sementara);
        format!(
            "status dashboard tidak tersimpan ({}): {e}",
            target.display()
        )
    })
}

/// Susun dokumen kontrak dari simpanan + `registry.tsv` + docker.
///
/// Daftar aplikasi tetap dari registry; aplikasi yang belum punya hasil build di
/// simpanan dilaporkan `unknown` — bukan `passed`.
/// Pembuat aplikasi dari config git lokalnya (`Nama <email>`).
///
/// Ditulis CLI saat scaffold, jadi sudah terisi sejak commit pertama — sebelum
/// Jenkins jalan. Baca config, bukan history commit: repo yang baru di-clone juga
/// punya jawabannya. `--local` wajib: tanpa itu identitas global mesin VPS ikut
/// terbaca dan semua aplikasi lama tampak dibuat orang yang sama. Folder tanpa
/// config lokal = string kosong, dan dashboard menyembunyikan barisnya.
fn cari_pembuat(dir_app: &Path) -> String {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(dir_app)
        .args(["config", "--local", "--get-regexp", r"^user\.(name|email)$"])
        .output();
    let teks = match out {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).to_string(),
        _ => return String::new(),
    };

    let mut nama = String::new();
    let mut email = String::new();
    for baris in teks.lines() {
        if let Some(v) = baris.strip_prefix("user.name ") {
            nama = v.trim().to_string();
        } else if let Some(v) = baris.strip_prefix("user.email ") {
            email = v.trim().to_string();
        }
    }
    match (nama.is_empty(), email.is_empty()) {
        (true, _) => String::new(),
        (false, true) => nama,
        (false, false) => format!("{nama} <{email}>"),
    }
}

pub fn build(workspace: &Path) -> Snapshot {
    let mut snap = load(workspace);

    // Baris ganda di registry (nama sama muncul dua kali) bukan dua aplikasi:
    // web memakai `id` sebagai key baris tabel dan tujuan link, jadi daftarnya
    // harus unik walau berkasnya berisi baris kembar. Ambil yang pertama.
    let mut terlihat: Vec<String> = Vec::new();
    snap.applications = crate::workspace::baca_registry(workspace)
        .into_iter()
        .filter(|p| {
            if terlihat.contains(&p.nama) {
                false
            } else {
                terlihat.push(p.nama.clone());
                true
            }
        })
        .map(|p| {
            let mut app = snap
                .applications
                .iter()
                .find(|a| a.name == p.nama)
                .cloned()
                .unwrap_or_else(|| Application::baru(&p.nama));
            app.author = cari_pembuat(&workspace.join(&p.nama));
            app
        })
        .collect();
    snap.stats.total_apps = snap.applications.len();
    snap.repository_health = hitungan_kesehatan(&snap.applications);

    let hidup = crate::workspace::container_jalan();
    snap.infra = Infra {
        jenkins: infra_status(&hidup, "autore-jenkins"),
        nexus: infra_status(&hidup, "autore-nexus"),
        sonarqube: infra_status(&hidup, "autore-sonarqube"),
        agent: unit_status("jenkins-agent.service"),
    };
    if let Some(nama) = hidup {
        snap.stats.running_containers = nama.len();
    }
    snap
}

/// Waktu sekarang dalam ISO-8601 UTC (`2026-11-03T10:00:00Z`).
pub fn now_iso8601() -> String {
    let detik = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    iso8601_from_unix(detik)
}

/// Detik epoch -> `YYYY-MM-DDTHH:MM:SSZ`. Tanpa crate tanggal: algoritma
/// civil-from-days (Howard Hinnant) cukup untuk kalender Gregorian UTC.
pub fn iso8601_from_unix(detik: u64) -> String {
    let hari = (detik / 86_400) as i64;
    let sisa = detik % 86_400;
    let (jam, menit, detik_ke) = (sisa / 3600, (sisa % 3600) / 60, sisa % 60);

    let z = hari + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };

    format!("{y:04}-{m:02}-{d:02}T{jam:02}:{menit:02}:{detik_ke:02}Z")
}

/// Status satu container infra. `None` = docker tidak bisa ditanya -> `unknown`.
fn infra_status(hidup: &Option<Vec<String>>, container: &str) -> String {
    match hidup {
        Some(nama) if nama.iter().any(|n| n == container) => "active".to_string(),
        Some(_) => "inactive".to_string(),
        None => UNKNOWN.to_string(),
    }
}

/// Status satu unit systemd host. `inactive` juga dipakai saat unitnya tidak
/// terpasang: itu jawaban yang pasti, bukan pertanyaan yang gagal. `systemctl`
/// yang tidak bisa dijalankan (mis. mesin tanpa systemd) tetap `unknown`.
fn unit_status(unit: &str) -> String {
    let keluaran = std::process::Command::new("systemctl")
        .args(["show", "-p", "LoadState", "-p", "ActiveState", unit])
        .output();
    match keluaran {
        Ok(k) if k.status.success() => baca_unit(&String::from_utf8_lossy(&k.stdout)),
        _ => UNKNOWN.to_string(),
    }
}

/// Terjemahkan keluaran `systemctl show` jadi status infra. Unit yang tidak
/// terpasang (`not-found`) dianggap mati, bukan `unknown`: itu jawaban pasti.
fn baca_unit(teks: &str) -> String {
    let nilai = |kunci: &str| {
        teks.lines()
            .find_map(|b| b.strip_prefix(kunci))
            .map(|v| v.trim().to_string())
            .unwrap_or_default()
    };
    if nilai("LoadState=") == "not-found" {
        return "inactive".to_string();
    }
    if nilai("ActiveState=") == "active" {
        "active".to_string()
    } else {
        "inactive".to_string()
    }
}

/// Direktori build dashboard yang disajikan unit `autore-web-dashboard`.
/// `AUTORE_WEB_DASHBOARD` menimpa; default mengikuti lokasi repo di mesin ini.
// ponytail: default satu path tetap, cukup untuk laptop + VPS yang sama-sama
// checkout di ~/Autore; jadikan config kalau lokasinya mulai bervariasi.
pub fn dir_dashboard() -> std::path::PathBuf {
    if let Some(p) = std::env::var_os("AUTORE_WEB_DASHBOARD") {
        let p = std::path::PathBuf::from(p);
        if !p.as_os_str().is_empty() {
            return p;
        }
    }
    crate::workspace::home_dir().join("Autore/web/apps/dashboard")
}

/// Versi yang benar-benar tertanam di build dashboard, dibaca dari
/// `.next/required-server-files.json` — `next build` menyalin `env` milik
/// `next.config.ts` ke situ, dan nilai yang sama ikut ke bundel klien.
/// Dibaca dari disk, bukan dari `Cargo.toml`: yang ingin diketahui adalah build
/// yang tersaji, bukan versi sumber.
pub fn versi_dashboard(dir: &Path) -> Option<String> {
    let teks = std::fs::read_to_string(dir.join(".next/required-server-files.json")).ok()?;
    let nilai: serde_json::Value = serde_json::from_str(&teks).ok()?;
    let versi = nilai["config"]["env"]["NEXT_PUBLIC_APP_VERSION"].as_str()?;
    let versi = versi.trim();
    (!versi.is_empty()).then(|| versi.to_string())
}

/// Peringatan saat build dashboard berasal dari CLI versi lain. `None` berarti
/// tidak ada dashboard di mesin ini atau versinya sudah sama. Hanya mendeteksi;
/// membangun ulang tetap tugas `scripts/deploy-web.sh`.
pub fn peringatan_versi_dashboard(dir: &Path, versi_cli: &str) -> Option<String> {
    let versi_dash = versi_dashboard(dir)?;
    let sama = |v: &str| v.trim_start_matches('v').to_string();
    if sama(&versi_dash) == sama(versi_cli) {
        return None;
    }
    Some(format!(
        "dashboard menyajikan {versi_dash}, CLI ini v{} — jalankan scripts/deploy-web.sh untuk menyamakan",
        sama(versi_cli)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn reg(mut apps: Vec<(&str, &str)>) -> TempDir {
        let tmp = TempDir::new().unwrap();
        let mut isi = String::new();
        for (nama, _) in apps.drain(..) {
            isi.push_str(&format!("{nama}\t8000\t8003\n"));
        }
        std::fs::write(tmp.path().join("registry.tsv"), isi).unwrap();
        tmp
    }

    fn siapkan_git(dir: &Path, nama: &str, email: &str) {
        for args in [
            vec!["init", "-q"],
            vec!["config", "user.name", nama],
            vec!["config", "user.email", email],
        ] {
            let st = std::process::Command::new("git")
                .arg("-C")
                .arg(dir)
                .args(&args)
                .status()
                .expect("git harus ada di mesin uji");
            assert!(st.success(), "git {args:?} gagal");
        }
    }

    #[test]
    fn pembuat_aplikasi_dibaca_dari_config_git_lokal() {
        let tmp = reg(vec![("audit-uji", "8000")]);
        let app = tmp.path().join("audit-uji");
        std::fs::create_dir_all(&app).unwrap();
        siapkan_git(&app, "Alif Fadlan", "alif@example.com");

        let snap = build(tmp.path());

        assert_eq!(
            snap.applications[0].author,
            "Alif Fadlan <alif@example.com>"
        );
    }

    #[test]
    fn pembuat_kosong_kalau_folder_belum_punya_git() {
        let tmp = reg(vec![("baru", "8000")]);

        assert_eq!(build(tmp.path()).applications[0].author, "");
    }

    #[test]
    fn identitas_global_mesin_tidak_dipakai_sebagai_pembuat() {
        // Repo ada, tapi identitas hanya di config global (kasus aplikasi lama yang
        // di-scaffold sebelum propagasi identitas): jangan mengarang pembuat.
        let tmp = reg(vec![("lama", "8000")]);
        let app = tmp.path().join("lama");
        std::fs::create_dir_all(&app).unwrap();
        let st = std::process::Command::new("git")
            .arg("-C")
            .arg(&app)
            .args(["init", "-q"])
            .status()
            .unwrap();
        assert!(st.success());

        assert_eq!(build(tmp.path()).applications[0].author, "");
    }

    #[test]
    fn snapshot_lama_tanpa_author_tetap_dimuat() {
        let mut snap = Snapshot::default();
        snap.applications.push(Application::baru("lama"));
        // Snapshot yang ditulis CLI sebelum field ini ada: objeknya tanpa `author`.
        let mut nilai: serde_json::Value = serde_json::from_str(&canonical(&snap)).unwrap();
        nilai["applications"][0]
            .as_object_mut()
            .unwrap()
            .remove("author");

        let dimuat: Snapshot = serde_json::from_value(nilai).unwrap();

        assert_eq!(dimuat.applications[0].author, "");
    }

    #[test]
    fn canonical_mencetak_satu_objek_json_dengan_field_kontrak() {
        // Satu aplikasi di registry supaya field per-aplikasi ikut muncul.
        let tmp = reg(vec![("portal-klaim", "8000")]);
        let json = canonical(&build(tmp.path()));
        assert!(json.starts_with('{') && json.ends_with('}'), "{json}");
        assert_eq!(
            json.lines().count(),
            1,
            "harus satu objek, bukan banyak baris"
        );
        for key in [
            "\"system_status\"",
            "\"infra\"",
            "\"jenkins\"",
            "\"nexus\"",
            "\"stats\"",
            "\"total_apps\"",
            "\"running_containers\"",
            "\"applications\"",
            "\"id\"",
            "\"name\"",
            "\"status\"",
            "\"last_build\"",
            "\"commit_sha\"",
            "\"security_issues\"",
            "\"latest_pipeline\"",
            "\"failure_reason\"",
            "\"stages\"",
            "\"security_summary\"",
            "\"author\"",
            "\"raw_log\"",
        ] {
            assert!(json.contains(key), "{key} hilang dari kontrak: {json}");
        }
        // urutan tetap: system_status sebelum infra sebelum stats sebelum applications
        let urut = |a: &str, b: &str| json.find(a).unwrap() < json.find(b).unwrap();
        assert!(urut("\"system_status\"", "\"infra\""));
        assert!(urut("\"infra\"", "\"stats\""));
        assert!(urut("\"stats\"", "\"applications\""));
        assert!(urut("\"applications\"", "\"latest_pipeline\""));
    }

    #[test]
    fn aplikasi_registry_saja_selalu_unknown() {
        let tmp = reg(vec![("portal-klaim", "8000")]);
        let snap = build(tmp.path());
        assert_eq!(snap.stats.total_apps, 1);
        assert_eq!(snap.applications.len(), 1);
        assert_eq!(snap.applications[0].name, "portal-klaim");
        assert_eq!(
            snap.applications[0].status, "unknown",
            "belum pernah dibangun = unknown, jangan diklaim passed"
        );
        assert_eq!(snap.system_status, "idle");
    }

    #[test]
    fn simpanan_pipeline_menang_atas_unknown() {
        let tmp = reg(vec![("portal-klaim", "8000"), ("app-baru", "8000")]);
        let mut snap = Snapshot::default();
        snap.applications.push(Application {
            id: "portal-klaim".to_string(),
            name: "portal-klaim".to_string(),
            status: "passed".to_string(),
            last_build: "2026-11-03T10:00:00Z".to_string(),
            commit_sha: "a1b2c3d4e5f6".to_string(),
            security_issues: 0,
            author: String::new(),
            deployed: false,
            versi: String::new(),
        });
        snap.latest_pipeline.status = "passed".to_string();
        snap.system_status = "passed".to_string();
        save(tmp.path(), &snap).unwrap();

        let gabung = build(tmp.path());
        assert_eq!(
            gabung.stats.total_apps, 2,
            "registry tetap sumber daftar aplikasi"
        );
        let klaim = gabung
            .applications
            .iter()
            .find(|a| a.name == "portal-klaim")
            .unwrap();
        assert_eq!(klaim.status, "passed");
        assert_eq!(klaim.commit_sha, "a1b2c3d4e5f6");
        let baru = gabung
            .applications
            .iter()
            .find(|a| a.name == "app-baru")
            .unwrap();
        assert_eq!(baru.status, "unknown");
        assert_eq!(gabung.latest_pipeline.status, "passed");
        assert_eq!(gabung.system_status, "passed");
    }

    #[test]
    fn save_lalu_load_bolak_balik_dan_tak_tinggalkan_file_sementara() {
        let tmp = TempDir::new().unwrap();
        let snap = Snapshot {
            system_status: "running".to_string(),
            latest_pipeline: Pipeline {
                status: "running".to_string(),
                stages: vec!["kerangka".to_string(), "repo".to_string()],
                ..Default::default()
            },
            ..Default::default()
        };
        save(tmp.path(), &snap).unwrap();

        assert!(file(tmp.path()).exists());
        let sisa: Vec<String> = std::fs::read_dir(tmp.path())
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|n| n != SNAPSHOT_FILE)
            .collect();
        assert!(sisa.is_empty(), "sisa file sementara: {sisa:?}");
        assert_eq!(
            load(tmp.path()).latest_pipeline.stages,
            snap.latest_pipeline.stages
        );
    }

    #[test]
    fn load_default_kalau_berkas_hilang_atau_rusak() {
        let tmp = TempDir::new().unwrap();
        assert_eq!(load(tmp.path()), Snapshot::default());
        std::fs::write(file(tmp.path()), "{ bukan json").unwrap();
        assert_eq!(load(tmp.path()), Snapshot::default());
    }

    #[test]
    fn raw_log_dipangkas_jadi_500_baris_terakhir() {
        let tmp = TempDir::new().unwrap();
        let mut snap = Snapshot::default();
        snap.latest_pipeline.raw_log = (0..900).map(|i| format!("baris-{i}")).collect();
        save(tmp.path(), &snap).unwrap();

        let isi = load(tmp.path());
        assert_eq!(isi.latest_pipeline.raw_log.len(), MAX_LOG_LINES);
        assert_eq!(isi.latest_pipeline.raw_log.last().unwrap(), "baris-899");
    }

    #[test]
    fn berkas_simpanan_tidak_lebih_dari_64_kib() {
        let tmp = TempDir::new().unwrap();
        let mut snap = Snapshot::default();
        snap.latest_pipeline.raw_log = (0..900)
            .map(|i| format!("{i}-{}", "x".repeat(200)))
            .collect();
        save(tmp.path(), &snap).unwrap();

        let ukuran = std::fs::metadata(file(tmp.path())).unwrap().len();
        assert!(ukuran <= MAX_SNAPSHOT_BYTES as u64, "berkas {ukuran} byte");
        let json = canonical(&load(tmp.path()));
        assert!(
            serde_json::from_str::<Snapshot>(&json).is_ok(),
            "JSON tetap sah"
        );
    }

    #[test]
    fn gagal_menulis_mengembalikan_error_dan_tidak_merusak_workspace() {
        let tmp = TempDir::new().unwrap();
        // Workspace berupa berkas biasa: tulis simpanan pasti gagal.
        let bukan_dir = tmp.path().join("bukan-folder");
        std::fs::write(&bukan_dir, "x").unwrap();
        assert!(
            save(&bukan_dir, &Snapshot::default()).is_err(),
            "kegagalan tulis harus terlihat oleh pemanggil"
        );
        assert!(bukan_dir.is_file(), "workspace tidak boleh dirusak");
    }

    #[test]
    fn waktu_iso_8601_utc_benar_untuk_epoch_diketahui() {
        assert_eq!(iso8601_from_unix(0), "1970-01-01T00:00:00Z");
        // 2026-11-03T10:00:00Z
        assert_eq!(iso8601_from_unix(1793700000), "2026-11-03T10:00:00Z");
        assert!(now_iso8601().ends_with('Z'));
        assert_eq!(now_iso8601().len(), 20, "format tetap YYYY-MM-DDTHH:MM:SSZ");
    }

    #[test]
    fn infra_unknown_kalau_docker_tidak_bisa_ditanya() {
        // `container_jalan()` -> None dipetakan ke UNKNOWN. Diuji langsung pada
        // pemetaannya: mengubah PATH global akan berlomba dengan test lain yang
        // menjalankan proses (mis. `git`) secara paralel.
        assert_eq!(infra_status(&None, "autore-jenkins"), UNKNOWN);
        assert_eq!(infra_status(&None, "autore-nexus"), UNKNOWN);
        assert_eq!(
            infra_status(&Some(vec!["autore-jenkins".to_string()]), "autore-jenkins"),
            "active"
        );
        assert_eq!(infra_status(&Some(vec![]), "autore-nexus"), "inactive");
        assert_eq!(
            infra_status(
                &Some(vec!["autore-sonarqube".to_string()]),
                "autore-sonarqube"
            ),
            "active"
        );
    }

    #[test]
    fn simpanan_lama_tanpa_kunci_infra_baru_tetap_terbaca() {
        // Snapshot yang ditulis CLI sebelum `sonarqube`/`agent` ada: kedua kunci
        // itu dihapus dari JSON yang sah, sisanya dibiarkan utuh.
        let mut nilai: serde_json::Value =
            serde_json::from_str(&canonical(&Snapshot::default())).unwrap();
        nilai["infra"]["jenkins"] = serde_json::json!("active");
        for kunci in ["sonarqube", "agent"] {
            assert!(nilai["infra"]
                .as_object_mut()
                .unwrap()
                .remove(kunci)
                .is_some());
        }
        let snap: Snapshot =
            serde_json::from_value(nilai).expect("snapshot lama harus tetap terbaca");
        assert_eq!(snap.infra.sonarqube, UNKNOWN);
        assert_eq!(snap.infra.agent, UNKNOWN);
        assert_eq!(snap.infra.jenkins, "active");
    }

    #[test]
    fn unit_tidak_terpasang_dibaca_inactive_bukan_unknown() {
        // `systemctl` menjawab `not-found`: itu jawaban pasti (mati), bukan
        // pertanyaan yang gagal. Hanya parsing murni yang diuji — memanggil
        // `systemctl` di tes membuat hasilnya bergantung host (container CI
        // tidak punya systemd).
        assert_eq!(
            baca_unit("LoadState=not-found\nActiveState=inactive\n"),
            "inactive"
        );
    }

    #[test]
    fn baca_unit_memetakan_keadaan_systemd() {
        assert_eq!(
            baca_unit("LoadState=loaded\nActiveState=active\n"),
            "active"
        );
        // Unit terpasang tapi berhenti (mis. agen Jenkins dimatikan manual).
        assert_eq!(
            baca_unit("LoadState=loaded\nActiveState=inactive\n"),
            "inactive"
        );
        assert_eq!(
            baca_unit("LoadState=loaded\nActiveState=failed\n"),
            "inactive"
        );
        // Keluaran tak dikenal jangan sampai terbaca "hidup".
        assert_eq!(baca_unit(""), "inactive");
    }

    #[test]
    fn baris_registry_ganda_hanya_jadi_satu_aplikasi() {
        let tmp = TempDir::new().unwrap();
        std::fs::write(
            tmp.path().join("registry.tsv"),
            "app-dua\t8000\t8033\napp-dua\t8000\t8043\napp-satu\t8000\t8053\n",
        )
        .unwrap();

        let snap = build(tmp.path());

        let nama: Vec<&str> = snap.applications.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(nama, vec!["app-dua", "app-satu"], "{nama:?}");
        assert_eq!(snap.stats.total_apps, 2);
        let mut id: Vec<&str> = snap.applications.iter().map(|a| a.id.as_str()).collect();
        id.sort_unstable();
        id.dedup();
        assert_eq!(
            id.len(),
            snap.applications.len(),
            "id aplikasi harus unik: dipakai sebagai key baris dan tujuan link"
        );
    }

    // Dua test berikut mengunci kontrak yang sudah benar (bukan hasil perbaikan):
    // konsumen web menolak `null`, jadi teks yang tidak tersedia wajib `""`.
    #[test]
    fn load_default_menghasilkan_kontrak_json_dengan_teks_kosong() {
        let tmp = TempDir::new().unwrap();
        let value: serde_json::Value =
            serde_json::from_str(&canonical(&build(tmp.path()))).unwrap();
        assert_eq!(value["latest_pipeline"]["failure_reason"], "");
        assert_eq!(value["latest_pipeline"]["security_summary"], "");
        assert_eq!(value["latest_pipeline"]["commit_sha"], "");
        assert_eq!(value["latest_pipeline"]["author"], "");
        assert_eq!(value["latest_pipeline"]["stages"], serde_json::json!([]));
    }

    #[test]
    fn canonical_tidak_mengubah_teks_kosong_menjadi_null() {
        let json = canonical(&Snapshot::default());
        assert!(!json.contains(":null"), "{json}");
    }

    fn dashboard_versi(tmp: &Path, versi: &str) {
        std::fs::create_dir_all(tmp.join(".next")).unwrap();
        std::fs::write(
            tmp.join(".next/required-server-files.json"),
            format!(r#"{{"config":{{"env":{{"NEXT_PUBLIC_APP_VERSION":"{versi}"}}}}}}"#),
        )
        .unwrap();
    }

    #[test]
    fn versi_dashboard_dibaca_dari_build_yang_tersaji() {
        let tmp = TempDir::new().unwrap();
        assert_eq!(versi_dashboard(tmp.path()), None, "tanpa build = tak tahu");

        dashboard_versi(tmp.path(), "v0.6.1");
        assert_eq!(versi_dashboard(tmp.path()).as_deref(), Some("v0.6.1"));
    }

    #[test]
    fn peringatan_hanya_kalau_versi_beda() {
        let tmp = TempDir::new().unwrap();

        // Tanpa build: tak ada yang perlu diperingatkan.
        assert_eq!(peringatan_versi_dashboard(tmp.path(), "0.6.8"), None);

        dashboard_versi(tmp.path(), "v0.6.8");
        assert_eq!(
            peringatan_versi_dashboard(tmp.path(), "0.6.8"),
            None,
            "v0.6.8 dan 0.6.8 adalah versi yang sama"
        );

        dashboard_versi(tmp.path(), "v0.6.1");
        let pesan = peringatan_versi_dashboard(tmp.path(), "0.6.8").expect("harus memperingatkan");
        assert!(pesan.contains("v0.6.1"), "{pesan}");
        assert!(pesan.contains("v0.6.8"), "{pesan}");
        assert!(pesan.contains("deploy-web.sh"), "{pesan}");
    }
}

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const PROMOTE_REPO: &str = "https://github.com/tugure-git-intern/Autore.git";
const PROMOTE_BRANCH: &str = "main";

/// Seberapa sering Jenkins memeriksa commit baru. Lima menit membuat commit
/// menunggu sampai 5 menit sebelum terlihat; satu menit menekan itu ke bawah
/// 60 detik dengan biaya satu `git ls-remote` per job per menit (~0,7 detik).
/// Webhook GitHub belum bisa dipakai: Jenkins di VPS tidak terjangkau dari
/// internet, dan pemicu ini tetap jadi jaring pengaman kalau webhook putus.
const JADWAL_PINDAI_SCM: &str = "* * * * *";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JenkinsConfig {
    pub url: String,
    pub user: String,
    pub token: String,
}

pub fn default_config_path() -> PathBuf {
    let base = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    base.join(".config").join("autore").join("jenkins.conf")
}

pub fn normalize_jenkins_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("URL Jenkins harus diawali http:// atau https://".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn save_config_to(path: &Path, cfg: &JenkinsConfig) -> Result<(), String> {
    let url = normalize_jenkins_url(&cfg.url)?;
    if cfg.user.trim().is_empty() || cfg.token.trim().is_empty() {
        return Err("Username dan token/password Jenkins tidak boleh kosong".to_string());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Gagal membuat folder konfigurasi {}: {e}", parent.display()))?;
    }
    let body = format!(
        "url={}\nuser={}\ntoken={}\n",
        url,
        cfg.user.trim(),
        cfg.token.trim()
    );
    // Token Jenkins ditulis lewat jalur rahasia: berkas dibuat 0600 sejak awal,
    // bukan 0644 lalu di-chmod (lihat rahasia.rs).
    crate::rahasia::tulis_rahasia(path, &body)
}

pub fn load_config_from(path: &Path) -> Option<JenkinsConfig> {
    let text = fs::read_to_string(path).ok()?;
    let mut url = String::new();
    let mut user = String::new();
    let mut token = String::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            match k.trim() {
                "url" => url = v.trim().to_string(),
                "user" => user = v.trim().to_string(),
                "token" => token = v.trim().to_string(),
                _ => {}
            }
        }
    }
    let normalized = normalize_jenkins_url(&url).ok()?;
    if user.is_empty() || token.is_empty() {
        return None;
    }
    Some(JenkinsConfig {
        url: normalized,
        user,
        token,
    })
}

/// Pesan saat Jenkins menolak kredensial. Penyebab tersering bukan salah ketik
/// username, melainkan token API yang sudah kedaluwarsa (kebijakan Jenkins bisa
/// membatasi umur token). Jadi pesannya menunjuk halaman pembuatan token dan cara
/// menyimpannya ulang, bukan menyuruh memeriksa username/password.
pub fn pesan_tolak_jenkins(cfg: &JenkinsConfig) -> String {
    let base = normalize_jenkins_url(&cfg.url).unwrap_or_else(|_| cfg.url.clone());
    format!(
        "Autentikasi Jenkins ditolak (HTTP 401/403). Token API kemungkinan sudah kedaluwarsa.\n\
         Buat token baru di {base}/user/{user}/configure, lalu simpan ulang: jalankan `autore` \
         (menu) dan isi ulang akses Jenkins, atau timpa baris `token=` di {}.",
        default_config_path().display(),
        user = cfg.user
    )
}

/// Versi tanpa konfigurasi (mis. saat menghapus job dari kode HTTP saja).
pub const PESAN_TOLAK_JENKINS: &str = "Autentikasi Jenkins ditolak (HTTP 401/403). \
     Token API kemungkinan sudah kedaluwarsa; buat token baru lalu isi ulang akses Jenkins \
     lewat menu `autore`.";

pub fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

/// Parameter job rollback. Didaftarkan di XML job supaya `buildWithParameters`
/// benar-benar mengantarkan nilainya (parameter yang tidak terdaftar diabaikan Jenkins).
pub const ROLLBACK_PARAMS: [&str; 7] = [
    "ROLLBACK_APP",
    "ROLLBACK_ENVIRONMENT",
    "ROLLBACK_DIGEST",
    "ROLLBACK_DEPLOYMENT_ID",
    "ROLLBACK_RELEASE_ID",
    "ROLLBACK_ACTOR",
    // Path health app: rollback production memakai gerbang yang sama ketatnya
    // dengan promosi, tidak ada fallback "/".
    "ROLLBACK_HEALTH_PATH",
];

/// Parameter job promosi production. Sama seperti rollback, harus terdaftar
/// di XML job atau Jenkins membuang nilainya.
pub const PROMOTE_PARAMS: [&str; 10] = [
    "PROMOTE_APP",
    "PROMOTE_DIGEST",
    "PROMOTE_RELEASE_ID",
    "PROMOTE_BUILD",
    "PROMOTE_ACTOR",
    "PROMOTE_JOB",
    "PROMOTE_CONTAINER_PORT",
    "PROMOTE_DEPLOY_PORT",
    // Path health app: production tidak punya fallback smoke, jadi jalur promosi
    // wajib memaku path yang sama dengan yang lolos staging.
    "PROMOTE_HEALTH_PATH",
    // Token tanda tangan approval. Wajib ada di daftar parameter job: Jenkins
    // membuang parameter yang tidak dideklarasikan, dan tanpa baris ini promosi
    // sah pun ditolak "PROMOTE_APPROVAL_TOKEN kosong".
    "PROMOTE_APPROVAL_TOKEN",
];

/// Persen-encode nilai query curl. Hanya karakter yang bisa memecah query yang
/// diubah; sisanya diteruskan apa adanya supaya URL tetap terbaca.
pub fn url_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b':' => {
                out.push(byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

fn render_job_xml(
    git_url: &str,
    branch: &str,
    script_path: &str,
    params: &[&str],
    pemicu_scm: bool,
) -> String {
    let safe_url = xml_escape(git_url.trim());
    let safe_branch = xml_escape(branch.trim().trim_start_matches("*/"));
    let definisi_param = if params.is_empty() {
        String::new()
    } else {
        let mut blok = String::from(
            "    <hudson.model.ParametersDefinitionProperty>\n      <parameterDefinitions>\n",
        );
        for nama in params {
            blok.push_str(&format!(
                "        <hudson.model.StringParameterDefinition>\n          <name>{}</name>\n          <description>Diisi API rollback; jangan diubah manual.</description>\n          <defaultValue></defaultValue>\n          <trim>false</trim>\n        </hudson.model.StringParameterDefinition>\n",
                xml_escape(nama)
            ));
        }
        blok.push_str(
            "      </parameterDefinitions>\n    </hudson.model.ParametersDefinitionProperty>\n",
        );
        blok
    };
    let pemicu = if pemicu_scm {
        format!(
            "    <org.jenkinsci.plugins.workflow.job.properties.PipelineTriggersJobProperty>\n      <triggers>\n        <hudson.triggers.SCMTrigger>\n          <spec>{JADWAL_PINDAI_SCM}</spec>\n          <ignorePostCommitHooks>false</ignorePostCommitHooks>\n        </hudson.triggers.SCMTrigger>\n      </triggers>\n    </org.jenkinsci.plugins.workflow.job.properties.PipelineTriggersJobProperty>\n"
        )
    } else {
        String::new()
    };
    format!(
        r#"<?xml version="1.1" encoding="UTF-8"?>
<flow-definition plugin="workflow-job">
  <description>Autore DevSecOps CI/CD Pipeline ({safe_url})</description>
  <keepDependencies>false</keepDependencies>
  <properties>
    <jenkins.model.BuildDiscarderProperty>
      <strategy class="hudson.tasks.LogRotator">
        <daysToKeep>-1</daysToKeep>
        <numToKeep>30</numToKeep>
        <artifactDaysToKeep>-1</artifactDaysToKeep>
        <artifactNumToKeep>-1</artifactNumToKeep>
        <removeLastBuild>false</removeLastBuild>
      </strategy>
    </jenkins.model.BuildDiscarderProperty>
    <org.jenkinsci.plugins.workflow.job.properties.DisableConcurrentBuildsJobProperty>
      <abortPrevious>false</abortPrevious>
    </org.jenkinsci.plugins.workflow.job.properties.DisableConcurrentBuildsJobProperty>
{pemicu}{definisi_param}  </properties>
  <definition class="org.jenkinsci.plugins.workflow.cps.CpsScmFlowDefinition" plugin="workflow-cps">
    <scm class="hudson.plugins.git.GitSCM" plugin="git">
      <configVersion>2</configVersion>
      <userRemoteConfigs>
        <hudson.plugins.git.UserRemoteConfig>
          <url>{safe_url}</url>
        </hudson.plugins.git.UserRemoteConfig>
      </userRemoteConfigs>
      <branches>
        <hudson.plugins.git.BranchSpec>
          <name>*/{safe_branch}</name>
        </hudson.plugins.git.BranchSpec>
      </branches>
      <doGenerateSubmoduleConfigurations>false</doGenerateSubmoduleConfigurations>
      <submoduleCfg class="empty-list"/>
      <extensions/>
    </scm>
    <scriptPath>{script_path}</scriptPath>
    <lightweight>true</lightweight>
  </definition>
  <disabled>false</disabled>
</flow-definition>
"#
    )
}

pub fn render_pipeline_job_xml(git_url: &str, branch: &str) -> String {
    render_job_xml(git_url, branch, "Jenkinsfile", &[], true)
}

/// Job rollback: pipeline `Jenkinsfile.rollback`, tanpa pemicu SCM (hanya dipicu
/// API), dengan parameter ROLLBACK_* yang sudah terdaftar sejak job dibuat.
pub fn render_rollback_job_xml(git_url: &str, branch: &str) -> String {
    render_job_xml(
        git_url,
        branch,
        "Jenkinsfile.rollback",
        &ROLLBACK_PARAMS,
        false,
    )
}

/// Job promosi production memakai definisi terkelola dari repo Autore `main`.
pub fn render_promote_job_xml() -> String {
    render_job_xml(
        PROMOTE_REPO,
        PROMOTE_BRANCH,
        "Jenkinsfile.promote",
        &PROMOTE_PARAMS,
        false,
    )
}

/// Trigger build berparameter; job harus sudah terdaftar.
pub fn trigger_parameterized(
    cfg: &JenkinsConfig,
    job_name: &str,
    params: &[(&str, &str)],
) -> Result<String, String> {
    // Nama masuk URL ber-kredensial: `../`, `?`, `#` bisa membelokkan sasaran POST.
    if !crate::connect::nama_sah(job_name) {
        return Err("Nama job tidak sah".to_string());
    }
    let base = normalize_jenkins_url(&cfg.url)?;
    let tmp_dir = dir_sementara("autore-jk-rollback");
    fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("Gagal menyiapkan direktori sementara: {e}"))?;
    let cookie_jar = tmp_dir.join("cookies.txt");

    let result = (|| -> Result<String, String> {
        let user_cfg = format!("user = \"{}:{}\"\n", cfg.user, cfg.token);
        let jar_str = cookie_jar.to_string_lossy().to_string();

        let crumb_url = format!("{base}/crumbIssuer/api/json");
        let (crumb_code, crumb_body) = curl_with_stdin_config(
            &[
                "-sS",
                "--max-time",
                "15",
                "-c",
                &jar_str,
                "-w",
                "\n__HTTP_CODE__:%{http_code}",
                "--config",
                "-",
                &crumb_url,
            ],
            &user_cfg,
        )?;
        if crumb_code == 401 || crumb_code == 403 {
            return Err(pesan_tolak_jenkins(cfg));
        }
        let crumb_header = if crumb_code == 200 {
            extract_crumb_pair(&crumb_body).map(|(k, v)| format!("{k}: {v}"))
        } else {
            None
        };

        let query: Vec<String> = params
            .iter()
            .map(|(k, v)| format!("{}={}", url_encode(k), url_encode(v)))
            .collect();
        let url = format!(
            "{base}/job/{job_name}/buildWithParameters?{}",
            query.join("&")
        );

        let mut args = vec!["-sS", "--max-time", "20", "-b", &jar_str, "-X", "POST"];
        if let Some(ref h) = crumb_header {
            args.push("-H");
            args.push(h);
        }
        args.extend_from_slice(&["-w", "\n__HTTP_CODE__:%{http_code}", "--config", "-", &url]);

        let (code, body) = curl_with_stdin_config(&args, &user_cfg)?;
        if code >= 400 {
            return Err(format!(
                "Gagal memicu job '{job_name}' (HTTP {code}): {}",
                body.lines().next().unwrap_or("")
            ));
        }

        Ok(format!("{base}/job/{job_name}/"))
    })();

    let _ = fs::remove_dir_all(&tmp_dir);
    result
}

/// Folder sementara unik per panggilan. Nama lama hanya `pid` + label, jadi dua
/// pendaftaran bersamaan (dua app dipromosikan sekaligus) saling menimpa XML dan
/// cookie jar, lalu salah satunya menghapus folder yang masih dipakai.
fn dir_sementara(awalan: &str) -> PathBuf {
    use std::sync::atomic::{AtomicU64, Ordering};
    static URUT: AtomicU64 = AtomicU64::new(0);
    std::env::temp_dir().join(format!(
        "{awalan}-{}-{}",
        std::process::id(),
        URUT.fetch_add(1, Ordering::Relaxed)
    ))
}

pub fn infer_project_job_name(project_dir: &Path) -> String {
    let jf = project_dir.join("Jenkinsfile");
    if let Ok(content) = fs::read_to_string(&jf) {
        for line in content.lines() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("appName:") {
                let cleaned = rest
                    .trim()
                    .trim_end_matches(',')
                    .trim()
                    .trim_matches('\'')
                    .trim_matches('"');
                if !cleaned.is_empty() {
                    return cleaned.to_string();
                }
            }
        }
    }
    project_dir
        .canonicalize()
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
        .or_else(|| {
            project_dir
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| "autore-app".to_string())
}

pub fn extract_crumb_pair(json: &str) -> Option<(String, String)> {
    let field = extract_json_string_field(json, "crumbRequestField")
        .unwrap_or_else(|| "Jenkins-Crumb".to_string());
    let crumb = extract_json_string_field(json, "crumb")?;
    Some((field, crumb))
}

fn extract_json_string_field(json: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let pos = json.find(&needle)?;
    let after = &json[pos + needle.len()..];
    let colon = after.find(':')?;
    let rest = after[colon + 1..].trim_start();
    let stripped = rest.strip_prefix('"')?;
    let end = stripped.find('"')?;
    Some(stripped[..end].to_string())
}

pub fn read_git_remote_origin(project_dir: &Path) -> Option<String> {
    let out = Command::new("git")
        .args(["remote", "get-url", "origin"])
        .current_dir(project_dir)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let url = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if url.is_empty() {
        None
    } else {
        Some(url)
    }
}

/// Identitas commit dari sesi dashboard (audit trail). Bukan input browser: API
/// hanya meneruskan `name`/`email` milik akun GitHub yang login.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Author {
    pub nama: String,
    pub email: String,
}

const NAMA_AUTHOR_MAKS: usize = 100;

/// Pesan commit scaffold; identitasnya yang berbeda, isinya tidak.
const PESAN_COMMIT_SCAFFOLD: &str = "chore: setup project for Jenkins CI/CD via Autore";

/// Pesan commit saat `deploy`/`Jalankan Ulang` dijalankan tanpa perubahan file.
/// Dibedakan dari pesan scaffold supaya history aplikasi terbaca: kapan dibuat,
/// kapan diulang, dan oleh siapa.
pub fn pesan_commit_ulang(nama: &str) -> String {
    format!("chore(deploy): dijalankan ulang oleh {nama}")
}

/// Nilai tidak sah dibuang ke `None` (= identitas bot), bukan digagalkan: aplikasi
/// tetap harus jadi walau nama GitHub-nya aneh. Karakter kontrol dibuang karena
/// nilai ini ditulis ke `.git/config`.
pub fn validasi_author(nama: Option<&str>, email: Option<&str>) -> Option<Author> {
    let bersih = |teks: Option<&str>| -> String {
        teks.unwrap_or("")
            .chars()
            .map(|c| if c.is_control() { ' ' } else { c })
            .collect::<String>()
            .trim()
            .to_string()
    };
    let nama = bersih(nama);
    let email = bersih(email);
    if nama.is_empty() || !email_polos(&email) {
        return None;
    }
    Some(Author {
        nama: nama.chars().take(NAMA_AUTHOR_MAKS).collect(),
        email,
    })
}

/// Cermin `EMAIL_POLOS` di `web/apps/api/src/session.ts`: satu `@`, tanpa spasi
/// atau kurung sudut, panjang wajar.
fn email_polos(email: &str) -> bool {
    match email.split_once('@') {
        Some((user, domain)) => {
            !user.is_empty()
                && !domain.is_empty()
                && !domain.contains('@')
                && user.len() <= 64
                && domain.len() <= 190
                && !email
                    .chars()
                    .any(|c| c.is_whitespace() || c == '<' || c == '>')
        }
        None => false,
    }
}

pub fn ensure_git_committed_and_remote(
    project_dir: &Path,
    remote_url: &str,
    author: Option<&Author>,
) -> Result<(), String> {
    if !project_dir.join(".git").exists() {
        let st = Command::new("git")
            .args(["init", "-q", "-b", "main"])
            .current_dir(project_dir)
            .status()
            .map_err(|e| format!("Gagal menjalankan git init: {e}"))?;
        if !st.success() {
            return Err("git init gagal dijalankan".to_string());
        }
    }
    let _ = Command::new("git")
        .args(["branch", "-M", "main"])
        .current_dir(project_dir)
        .status();

    let status_out = Command::new("git")
        .args(["status", "--porcelain"])
        .current_dir(project_dir)
        .output()
        .map_err(|e| format!("Gagal mengecek status git: {e}"))?;
    let has_head = Command::new("git")
        .args(["rev-parse", "--verify", "HEAD"])
        .current_dir(project_dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);

    if !has_head || !status_out.stdout.is_empty() {
        let _ = Command::new("git")
            .args(["add", "."])
            .current_dir(project_dir)
            .status();
        // Identitas dulu, commit kemudian: config lokal folder aplikasi ditulis
        // supaya siapa pembuatnya tetap terbaca setelah ini (dashboard membaca
        // config ini, bukan `-c` yang cuma berlaku sekali jalan).
        if let Some(a) = author {
            for (kunci, nilai) in [
                ("user.name", a.nama.as_str()),
                ("user.email", a.email.as_str()),
            ] {
                let st = Command::new("git")
                    .args(["config", kunci, nilai])
                    .current_dir(project_dir)
                    .status()
                    .map_err(|e| format!("Gagal menjalankan git config {kunci}: {e}"))?;
                if !st.success() {
                    return Err(format!("git config {kunci} gagal dijalankan"));
                }
            }
        }
        let mut cmd = Command::new("git");
        if author.is_none() {
            // Tanpa sesi (CLI dipanggil langsung): identitas bot seperti sebelumnya.
            cmd.args([
                "-c",
                "user.name=Autore CLI",
                "-c",
                "user.email=autore@tugu-re.com",
            ]);
        }
        let _ = cmd
            .args(["commit", "-q", "--no-verify", "-m", PESAN_COMMIT_SCAFFOLD])
            .current_dir(project_dir)
            .status();
    } else if let Some(a) = author {
        // Repo sudah bersih, tapi "Jalankan Ulang" tetap harus meninggalkan jejak.
        // Dulu cabang ini cuma `git branch -M main` + push, jadi tidak ada satu pun
        // record siapa yang menekan tombol — Jenkins hanya bisa menampilkan commit
        // lama. Commit kosong atas nama penekan tombol menaruh jejaknya di history.
        // Identitas dipasang per-commit (`-c`), bukan `git config`: config lokal
        // adalah PEMBUAT aplikasi dan tidak boleh ditimpa oleh yang mengulang.
        let _ = Command::new("git")
            .args([
                "-c",
                &format!("user.name={}", a.nama),
                "-c",
                &format!("user.email={}", a.email),
                "commit",
                "-q",
                "--allow-empty",
                "--no-verify",
                "-m",
                &pesan_commit_ulang(&a.nama),
            ])
            .current_dir(project_dir)
            .status();
    }

    let trimmed = remote_url.trim();
    if !trimmed.is_empty() {
        if read_git_remote_origin(project_dir).is_some() {
            let _ = Command::new("git")
                .args(["remote", "set-url", "origin", trimmed])
                .current_dir(project_dir)
                .status();
        } else {
            let _ = Command::new("git")
                .args(["remote", "add", "origin", trimmed])
                .current_dir(project_dir)
                .status();
        }
    }
    Ok(())
}

/// GET/POST ke Jenkins lewat curl dengan kredensial dari stdin (tidak pernah di
/// argv, jadi tidak muncul di `ps`). Dipakai juga oleh `runs` untuk daftar build.
pub(crate) fn curl_with_stdin_config(
    args: &[&str],
    config_stdin: &str,
) -> Result<(u16, String), String> {
    let mut child = Command::new("curl")
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Gagal menjalankan curl: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(config_stdin.as_bytes());
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("Gagal membaca hasil curl: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("Koneksi ke Jenkins gagal: {err}"));
    }
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    if let Some((body, code_str)) = text.rsplit_once("\n__HTTP_CODE__:") {
        let code = code_str.trim().parse::<u16>().unwrap_or(0);
        Ok((code, body.to_string()))
    } else {
        Ok((200, text))
    }
}

/// Pisahkan keluaran curl yang memakai `-D -`: header dulu, satu baris kosong,
/// lalu body. Dipakai `console` untuk membaca `X-Text-Size`/`X-More-Data`.
pub(crate) fn pisah_header_body(gabung: &str) -> (String, String) {
    match gabung.split_once("\r\n\r\n") {
        Some((h, b)) => (h.to_string(), b.to_string()),
        None => match gabung.split_once("\n\n") {
            Some((h, b)) => (h.to_string(), b.to_string()),
            None => (String::new(), gabung.to_string()),
        },
    }
}

/// Seperti `curl_with_stdin_config`, tapi menyisipkan `-D -` supaya header HTTP
/// ikut terbaca. Mengembalikan (kode, header, body).
pub(crate) fn curl_dengan_header(
    args: &[&str],
    config_stdin: &str,
) -> Result<(u16, String, String), String> {
    let mut args_dengan_header: Vec<&str> = vec!["-D", "-"];
    args_dengan_header.extend_from_slice(args);
    let (kode, gabung) = curl_with_stdin_config(&args_dengan_header, config_stdin)?;
    let (header, body) = pisah_header_body(&gabung);
    Ok((kode, header, body))
}

/// Daftarkan job pipeline aplikasi. Bila `picu` benar, build pertama langsung
/// dijalankan. Jalur quick-start memakai `picu = false`: aplikasi yang baru
/// dibuat belum punya kode developer, jadi tidak boleh menghasilkan rilis yang
/// lalu meminta persetujuan promosi.
pub fn register_jenkins(
    cfg: &JenkinsConfig,
    job_name: &str,
    git_url: &str,
    branch: &str,
    picu: bool,
) -> Result<String, String> {
    let base = normalize_jenkins_url(&cfg.url)?;
    let tmp_dir = dir_sementara("autore-jk");
    fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("Gagal menyiapkan direktori sementara: {e}"))?;
    let cookie_jar = tmp_dir.join("cookies.txt");
    let xml_file = tmp_dir.join("config.xml");

    let xml = render_pipeline_job_xml(git_url, branch);
    fs::write(&xml_file, xml).map_err(|e| format!("Gagal menulis XML konfigurasi Jenkins: {e}"))?;

    let result = (|| -> Result<String, String> {
        let user_cfg = format!("user = \"{}:{}\"\n", cfg.user, cfg.token);
        let jar_str = cookie_jar.to_string_lossy().to_string();
        let xml_str = xml_file.to_string_lossy().to_string();

        // 1. Ambil Crumb CSRF (opsional bila CSRF dimatikan)
        let crumb_url = format!("{base}/crumbIssuer/api/json");
        let (crumb_code, crumb_body) = curl_with_stdin_config(
            &[
                "-sS",
                "--max-time",
                "15",
                "-c",
                &jar_str,
                "-w",
                "\n__HTTP_CODE__:%{http_code}",
                "--config",
                "-",
                &crumb_url,
            ],
            &user_cfg,
        )?;
        if crumb_code == 401 || crumb_code == 403 {
            return Err(pesan_tolak_jenkins(cfg));
        }
        let crumb_header = if crumb_code == 200 {
            extract_crumb_pair(&crumb_body).map(|(k, v)| format!("{k}: {v}"))
        } else {
            None
        };

        // 2. Cek apakah job sudah ada
        let check_url = format!("{base}/job/{job_name}/api/json");
        let (check_code, _) = curl_with_stdin_config(
            &[
                "-sS",
                "--max-time",
                "15",
                "-b",
                &jar_str,
                "-w",
                "\n__HTTP_CODE__:%{http_code}",
                "--config",
                "-",
                &check_url,
            ],
            &user_cfg,
        )?;

        let post_url = if check_code == 200 {
            format!("{base}/job/{job_name}/config.xml")
        } else {
            format!("{base}/createItem?name={job_name}")
        };

        let mut post_args = vec![
            "-sS",
            "--max-time",
            "20",
            "-b",
            &jar_str,
            "-X",
            "POST",
            "-H",
            "Content-Type: application/xml; charset=UTF-8",
            "--data-binary",
        ];
        let data_arg = format!("@{xml_str}");
        post_args.push(&data_arg);
        if let Some(ref h) = crumb_header {
            post_args.push("-H");
            post_args.push(h);
        }
        post_args.extend_from_slice(&[
            "-w",
            "\n__HTTP_CODE__:%{http_code}",
            "--config",
            "-",
            &post_url,
        ]);

        let (save_code, save_body) = curl_with_stdin_config(&post_args, &user_cfg)?;
        if save_code >= 400 {
            return Err(format!(
                "Gagal mendaftarkan job '{job_name}' di Jenkins (HTTP {save_code}): {}",
                save_body.lines().next().unwrap_or("")
            ));
        }

        // 3. Trigger Build Now — hanya bila diminta. Quick-start tidak memicu
        // build supaya app baru belum punya rilis sebelum kode developer masuk.
        if picu {
            let build_url = format!("{base}/job/{job_name}/build");
            let mut build_args = vec!["-sS", "--max-time", "15", "-b", &jar_str, "-X", "POST"];
            if let Some(ref h) = crumb_header {
                build_args.push("-H");
                build_args.push(h);
            }
            build_args.extend_from_slice(&[
                "-w",
                "\n__HTTP_CODE__:%{http_code}",
                "--config",
                "-",
                &build_url,
            ]);

            let (b_code, _) = curl_with_stdin_config(&build_args, &user_cfg)?;
            if b_code >= 400 && b_code != 409 {
                return Err(format!(
                    "Job '{job_name}' terdaftar, tetapi gagal memicu build otomatis (HTTP {b_code})"
                ));
            }
        }

        Ok(format!("{base}/job/{job_name}/"))
    })();

    let _ = fs::remove_dir_all(&tmp_dir);
    result
}

/// Daftarkan job rollback dari `Jenkinsfile.rollback` (idempoten: XML job yang
/// sudah ada ditimpa supaya daftar parameter ROLLBACK_* ikut terpasang).
pub fn register_rollback_job(
    cfg: &JenkinsConfig,
    job_name: &str,
    git_url: &str,
    branch: &str,
) -> Result<String, String> {
    daftarkan_job(
        cfg,
        job_name,
        &render_rollback_job_xml(git_url, branch),
        "rollback",
    )
}

pub fn register_promote_job(cfg: &JenkinsConfig, job_name: &str) -> Result<String, String> {
    daftarkan_job(cfg, job_name, &render_promote_job_xml(), "promote")
}

/// Inti pendaftaran job pipeline berparameter; dipakai rollback dan promosi.
fn daftarkan_job(
    cfg: &JenkinsConfig,
    job_name: &str,
    xml: &str,
    label: &str,
) -> Result<String, String> {
    // Nama masuk URL ber-kredensial: `../`, `?`, `#` bisa membelokkan sasaran POST.
    if !crate::connect::nama_sah(job_name) {
        return Err("Nama job tidak sah".to_string());
    }
    let base = normalize_jenkins_url(&cfg.url)?;
    let tmp_dir = dir_sementara(&format!("autore-jk-{label}-xml"));

    fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("Gagal menyiapkan direktori sementara: {e}"))?;
    let cookie_jar = tmp_dir.join("cookies.txt");
    let xml_file = tmp_dir.join("config.xml");
    fs::write(&xml_file, xml).map_err(|e| format!("Gagal menulis XML konfigurasi Jenkins: {e}"))?;

    let result = (|| -> Result<u16, String> {
        let user_cfg = format!("user = \"{}:{}\"\n", cfg.user, cfg.token);
        let jar_str = cookie_jar.to_string_lossy().to_string();
        let xml_str = xml_file.to_string_lossy().to_string();

        let crumb_url = format!("{base}/crumbIssuer/api/json");
        let (crumb_code, crumb_body) = curl_with_stdin_config(
            &[
                "-sS",
                "--max-time",
                "15",
                "-c",
                &jar_str,
                "-w",
                "\n__HTTP_CODE__:%{http_code}",
                "--config",
                "-",
                &crumb_url,
            ],
            &user_cfg,
        )?;
        if crumb_code == 401 || crumb_code == 403 {
            return Err(pesan_tolak_jenkins(cfg));
        }
        let crumb_header = if crumb_code == 200 {
            extract_crumb_pair(&crumb_body).map(|(k, v)| format!("{k}: {v}"))
        } else {
            None
        };

        let check_url = format!("{base}/job/{job_name}/api/json");
        let (check_code, _) = curl_with_stdin_config(
            &[
                "-sS",
                "--max-time",
                "15",
                "-b",
                &jar_str,
                "-w",
                "\n__HTTP_CODE__:%{http_code}",
                "--config",
                "-",
                &check_url,
            ],
            &user_cfg,
        )?;

        if check_code == 401 || check_code == 403 {
            return Err(pesan_tolak_jenkins(cfg));
        }
        if check_code != 200 && check_code != 404 {
            return Err(format!(
                "Gagal memeriksa job {label} '{job_name}' di Jenkins (HTTP {check_code})"
            ));
        }
        let sudah_ada = check_code == 200;
        let post_url = if sudah_ada {
            format!("{base}/job/{job_name}/config.xml")
        } else {
            format!("{base}/createItem?name={job_name}")
        };

        let data_arg = format!("@{xml_str}");
        let mut post_args = vec![
            "-sS",
            "--max-time",
            "20",
            "-b",
            &jar_str,
            "-X",
            "POST",
            "-H",
            "Content-Type: application/xml; charset=UTF-8",
            "--data-binary",
            &data_arg,
        ];
        if let Some(ref h) = crumb_header {
            post_args.push("-H");
            post_args.push(h);
        }
        post_args.extend_from_slice(&[
            "-w",
            "\n__HTTP_CODE__:%{http_code}",
            "--config",
            "-",
            &post_url,
        ]);

        let (code, body) = curl_with_stdin_config(&post_args, &user_cfg)?;
        let sukses = if sudah_ada {
            code == 200 || code == 302
        } else {
            code == 200 || code == 201 || code == 302
        };
        if !sukses {
            return Err(format!(
                "Gagal mendaftarkan job {label} '{job_name}' (HTTP {code}): {}",
                body.lines().next().unwrap_or("")
            ));
        }
        Ok(code)
    })();

    let _ = fs::remove_dir_all(&tmp_dir);
    result?;
    Ok(format!("{base}/job/{job_name}/"))
}

/// Terjemahkan kode HTTP `doDelete`: 200/302 terhapus, 404 job memang tidak ada
/// (bukan kegagalan), 401/403 kredensial salah, selain itu gagal dengan kodenya.
pub fn kode_hapus_job(code: u16) -> Result<bool, String> {
    match code {
        200 | 302 => Ok(true),
        404 => Ok(false),
        401 | 403 => Err(PESAN_TOLAK_JENKINS.to_string()),
        lain => Err(format!("Gagal menghapus job Jenkins (HTTP {lain})")),
    }
}

/// Hapus job Jenkins lewat `POST doDelete`. Crumb opsional (CSRF bisa dimatikan);
/// kredensial lewat stdin curl, tidak pernah di argv.
pub fn hapus_job(cfg: &JenkinsConfig, job_name: &str) -> Result<bool, String> {
    // Nama masuk URL ber-kredensial: `../`, `?`, `#` bisa membelokkan sasaran POST.
    if !crate::connect::nama_sah(job_name) {
        return Err("Nama job tidak sah".to_string());
    }
    let base = normalize_jenkins_url(&cfg.url)?;
    let tmp_dir = dir_sementara("autore-jk-hapus");
    fs::create_dir_all(&tmp_dir)
        .map_err(|e| format!("Gagal menyiapkan direktori sementara: {e}"))?;
    let cookie_jar = tmp_dir.join("cookies.txt");

    let result = (|| -> Result<bool, String> {
        let user_cfg = format!("user = \"{}:{}\"\n", cfg.user, cfg.token);
        let jar_str = cookie_jar.to_string_lossy().to_string();

        let crumb_url = format!("{base}/crumbIssuer/api/json");
        let (crumb_code, crumb_body) = curl_with_stdin_config(
            &[
                "-sS",
                "--max-time",
                "15",
                "-c",
                &jar_str,
                "-w",
                "\n__HTTP_CODE__:%{http_code}",
                "--config",
                "-",
                &crumb_url,
            ],
            &user_cfg,
        )?;
        if crumb_code == 401 || crumb_code == 403 {
            return Err(pesan_tolak_jenkins(cfg));
        }
        let crumb_header = if crumb_code == 200 {
            extract_crumb_pair(&crumb_body).map(|(k, v)| format!("{k}: {v}"))
        } else {
            None
        };

        let delete_url = format!("{base}/job/{job_name}/doDelete");
        let mut args = vec!["-sS", "--max-time", "20", "-b", &jar_str, "-X", "POST"];
        if let Some(ref h) = crumb_header {
            args.push("-H");
            args.push(h);
        }
        args.extend_from_slice(&[
            "-w",
            "\n__HTTP_CODE__:%{http_code}",
            "--config",
            "-",
            &delete_url,
        ]);
        let (code, _) = curl_with_stdin_config(&args, &user_cfg)?;
        kode_hapus_job(code)
    })();

    let _ = fs::remove_dir_all(&tmp_dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    /// Jenkins membuang parameter yang tidak dideklarasikan di XML job. Tanpa
    /// PROMOTE_APPROVAL_TOKEN di daftar ini, promosi sah ditolak "token kosong".
    #[test]
    fn xml_job_promosi_mendeklarasikan_token_approval() {
        assert!(PROMOTE_PARAMS.contains(&"PROMOTE_APPROVAL_TOKEN"));
        let xml = render_promote_job_xml();
        assert!(
            xml.contains("<name>PROMOTE_APPROVAL_TOKEN</name>"),
            "XML job promosi tidak mendeklarasikan PROMOTE_APPROVAL_TOKEN"
        );
    }

    /// Nama job masuk URL ber-kredensial: `../`, `?`, `#` bisa membelokkan POST
    /// admin ke endpoint Jenkins lain, jadi harus ditolak sebelum menyentuh jaringan.
    #[test]
    fn jalur_job_menolak_nama_tidak_sah() {
        let cfg = JenkinsConfig {
            url: "http://127.0.0.1:1".to_string(),
            user: "u".to_string(),
            token: "t".to_string(),
        };
        for nama in ["", "../../x", "x?y=1", "x#", "x/y", "."] {
            for hasil in [
                trigger_parameterized(&cfg, nama, &[]),
                register_rollback_job(&cfg, nama, "https://github.com/o/r.git", "main"),
                register_promote_job(&cfg, nama),
            ] {
                assert_eq!(
                    hasil.unwrap_err(),
                    "Nama job tidak sah",
                    "nama {nama:?} harus ditolak karena namanya, bukan karena jaringan"
                );
            }
        }
    }

    /// Output git di folder uji (tanpa shell, argumen array).
    fn git(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .output()
            .expect("git harus ada di mesin uji");
        assert!(out.status.success(), "git {args:?} gagal");
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn repo_uji(nama: &str) -> (TempDir, std::path::PathBuf) {
        let tmp = TempDir::new().unwrap();
        let repo = tmp.path().join(nama);
        fs::create_dir_all(&repo).unwrap();
        fs::write(repo.join("app.py"), "print('hai')\n").unwrap();
        (tmp, repo)
    }

    #[test]
    fn job_pipeline_memeriksa_commit_tiap_menit() {
        // Lima menit berarti commit bisa diam tak terlihat selama itu; tim minta
        // rekap kerja sedekat mungkin dengan realtime, dan satu menit adalah
        // jadwal tercepat yang masih didukung cron Jenkins.
        let xml = render_pipeline_job_xml("https://github.com/x/y.git", "main");
        assert!(
            xml.contains("<spec>* * * * *</spec>"),
            "jadwal pindai SCM harus tiap menit, dapat: {xml}"
        );
        assert!(
            !xml.contains("H/5"),
            "jadwal lama lima menit masih tertinggal di XML"
        );
    }

    #[test]
    fn job_rollback_punya_script_path_dan_parameter() {
        let xml = render_rollback_job_xml("https://github.com/x/y.git", "main");
        assert!(xml.contains("<scriptPath>Jenkinsfile.rollback</scriptPath>"));
        for nama in ROLLBACK_PARAMS {
            assert!(
                xml.contains(&format!("<name>{nama}</name>")),
                "parameter {nama} hilang dari XML job"
            );
        }
        // Tanpa pemicu SCM: rollback hanya dipicu API, bukan tiap lima menit.
        assert!(!xml.contains("SCMTrigger"));
    }

    #[test]
    fn url_encode_mengunci_pemisah_query() {
        assert_eq!(
            url_encode("sha256:abc/def+ghi=jkl"),
            "sha256:abc%2Fdef%2Bghi%3Djkl"
        );
    }

    #[test]
    fn author_dari_dashboard_dipakai_di_commit() {
        let (_tmp, repo) = repo_uji("audit-uji");
        let author = validasi_author(Some("Alif Fadlan"), Some("alif@example.com")).unwrap();

        ensure_git_committed_and_remote(&repo, "", Some(&author)).unwrap();

        assert_eq!(
            git(&repo, &["log", "-1", "--format=%an <%ae>"]),
            "Alif Fadlan <alif@example.com>"
        );
        // Config lokal ditulis supaya dashboard bisa membaca pembuatnya tanpa GitHub API.
        assert_eq!(git(&repo, &["config", "--get", "user.name"]), "Alif Fadlan");
        assert_eq!(
            git(&repo, &["config", "--get", "user.email"]),
            "alif@example.com"
        );
    }

    #[test]
    fn tanpa_author_identitas_bot_tetap_dipakai() {
        let (_tmp, repo) = repo_uji("tanpa-author");

        ensure_git_committed_and_remote(&repo, "", None).unwrap();

        assert_eq!(
            git(&repo, &["log", "-1", "--format=%an <%ae>"]),
            "Autore CLI <autore@tugu-re.com>"
        );
        // Config LOKAL tidak ditulis: identitas bot dipasang per-commit (`-c`),
        // jadi config global user tidak pernah tertimpa.
        assert!(!git(&repo, &["config", "--local", "--list"]).contains("user.name"));
    }

    #[test]
    fn rerun_repo_bersih_dengan_author_bikin_commit_kosong() {
        let (_tmp, repo) = repo_uji("ulang-author");
        let pembuat = validasi_author(Some("Pembuat"), Some("pembuat@example.com")).unwrap();
        ensure_git_committed_and_remote(&repo, "", Some(&pembuat)).unwrap();

        let pengulang = validasi_author(Some("Alif Fadlan"), Some("alif@example.com")).unwrap();
        ensure_git_committed_and_remote(&repo, "", Some(&pengulang)).unwrap();

        assert_eq!(git(&repo, &["rev-list", "--count", "HEAD"]), "2");
        assert_eq!(
            git(&repo, &["log", "-1", "--format=%an <%ae>"]),
            "Alif Fadlan <alif@example.com>"
        );
        assert_eq!(
            git(&repo, &["log", "-1", "--format=%s"]),
            "chore(deploy): dijalankan ulang oleh Alif Fadlan"
        );
        // Yang menempel di folder tetap PEMBUATNYA, bukan yang terakhir klik.
        assert_eq!(git(&repo, &["config", "--get", "user.name"]), "Pembuat");
    }

    #[test]
    fn rerun_repo_bersih_tanpa_author_tidak_bikin_commit() {
        let (_tmp, repo) = repo_uji("ulang-tanpa-author");
        ensure_git_committed_and_remote(&repo, "", None).unwrap();
        assert_eq!(git(&repo, &["rev-list", "--count", "HEAD"]), "1");

        ensure_git_committed_and_remote(&repo, "", None).unwrap();

        // CLI dipanggil langsung (tanpa sesi dashboard): perilaku lama tidak berubah.
        assert_eq!(git(&repo, &["rev-list", "--count", "HEAD"]), "1");
    }

    #[test]
    fn rerun_repo_kotor_tetap_satu_commit_scaffold() {
        let (_tmp, repo) = repo_uji("ulang-kotor");
        let author = validasi_author(Some("Alif Fadlan"), Some("alif@example.com")).unwrap();
        ensure_git_committed_and_remote(&repo, "", Some(&author)).unwrap();

        fs::write(repo.join("app.py"), "print('berubah')\n").unwrap();
        ensure_git_committed_and_remote(&repo, "", Some(&author)).unwrap();

        assert_eq!(git(&repo, &["rev-list", "--count", "HEAD"]), "2");
        assert_eq!(
            git(&repo, &["log", "-1", "--format=%s"]),
            PESAN_COMMIT_SCAFFOLD
        );
    }

    #[test]
    fn author_kotor_dibuang_bukan_digagalkan() {
        let kotor =
            validasi_author(Some("Alif\n[user]\nevil = 1"), Some("alif@example.com")).unwrap();
        assert_eq!(kotor.nama, "Alif [user] evil = 1");

        // Email tidak sah atau nama kosong = jatuh ke identitas bot, bukan error.
        assert!(validasi_author(Some("Alif"), Some("bukan-email")).is_none());
        assert!(validasi_author(Some("Alif"), Some("a@b c")).is_none());
        assert!(validasi_author(Some("Alif"), Some("a@@b.com")).is_none());
        assert!(validasi_author(None, Some("alif@example.com")).is_none());
        assert!(validasi_author(Some(""), Some("")).is_none());
    }

    #[test]
    fn nama_author_kepanjangan_dipotong() {
        let panjang = "x".repeat(300);
        let author = validasi_author(Some(&panjang), Some("alif@example.com")).unwrap();

        assert_eq!(author.nama.chars().count(), 100);
    }

    #[test]
    fn pesan_tolak_jenkins_menunjuk_token_bukan_username() {
        let cfg = JenkinsConfig {
            url: "http://192.168.0.89:8080/".into(),
            user: "admin".into(),
            token: "RAHASIA123".into(),
        };
        let pesan = pesan_tolak_jenkins(&cfg);
        assert!(
            pesan.contains("http://192.168.0.89:8080/user/admin/configure"),
            "pesan harus menunjuk halaman token: {pesan}"
        );
        assert!(
            pesan.contains("kedaluwarsa"),
            "sebut sebab tersering: {pesan}"
        );
        assert!(
            pesan.contains("jenkins.conf"),
            "sebut berkas simpan: {pesan}"
        );
        assert!(
            !pesan.contains("Periksa username/password"),
            "jangan salahkan username: {pesan}"
        );
        assert!(
            !pesan.contains("RAHASIA123"),
            "token tidak boleh ikut tercetak: {pesan}"
        );
    }

    #[test]
    fn saves_and_loads_jenkins_config_roundtrip() {
        let tmp = TempDir::new().unwrap();
        let conf_path = tmp.path().join("autore/jenkins.conf");
        let cfg = JenkinsConfig {
            url: "http://127.0.0.1:8080/".to_string(),
            user: "admin".to_string(),
            token: "tok-123".to_string(),
        };
        save_config_to(&conf_path, &cfg).unwrap();
        let loaded = load_config_from(&conf_path).unwrap();
        assert_eq!(loaded.url, "http://127.0.0.1:8080");
        assert_eq!(loaded.user, "admin");
        assert_eq!(loaded.token, "tok-123");

        assert!(normalize_jenkins_url("ftp://bad").is_err());
        assert!(save_config_to(
            &conf_path,
            &JenkinsConfig {
                url: "http://127.0.0.1:8080".to_string(),
                user: "".to_string(),
                token: "x".to_string(),
            }
        )
        .is_err());
    }

    #[test]
    fn renders_valid_pipeline_xml_and_escapes_special_chars() {
        let xml = render_pipeline_job_xml(
            "https://github.com/tugure-git-intern/klaim-api.git?a=1&b=2",
            "*/main",
        );
        assert!(xml.contains("https://github.com/tugure-git-intern/klaim-api.git?a=1&amp;b=2"));
        assert!(xml.contains("<name>*/main</name>"));
        assert!(xml.contains("<scriptPath>Jenkinsfile</scriptPath>"));
    }

    #[test]
    fn promote_xml_memakai_repo_autore_main_dengan_parameter_tanpa_trigger() {
        let xml = render_promote_job_xml();
        assert!(xml.contains("<scriptPath>Jenkinsfile.promote</scriptPath>"));
        assert!(xml.contains("https://github.com/tugure-git-intern/Autore.git"));
        assert!(xml.contains("<name>*/main</name>"));
        assert!(!xml.contains("SCMTrigger"));
        assert_eq!(xml.matches("<name>PROMOTE_").count(), PROMOTE_PARAMS.len());
        // Path health app wajib ikut sebagai parameter job promosi; tanpa itu
        // Jenkinsfile.promote hanya punya default dan app non-/health gagal.
        assert!(PROMOTE_PARAMS.contains(&"PROMOTE_HEALTH_PATH"));
        for nama in PROMOTE_PARAMS {
            assert!(
                xml.contains(&format!("<name>{nama}</name>")),
                "parameter {nama} hilang"
            );
        }
    }

    #[test]
    fn infers_job_name_from_jenkinsfile_or_directory() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path().join("folder-fallback");
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(infer_project_job_name(&dir), "folder-fallback");

        fs::write(
            dir.join("Jenkinsfile"),
            "@Library('autore') _\nautorePipeline(\n    appName: 'klaim-service',\n    appPort: 8000\n)\n",
        )
        .unwrap();
        assert_eq!(infer_project_job_name(&dir), "klaim-service");
    }

    #[test]
    fn extracts_csrf_crumb_and_initializes_git_remote() {
        let json = r#"{"_class":"hudson.security.csrf.DefaultCrumbIssuer","crumb":"abc123xyz","crumbRequestField":"Jenkins-Crumb"}"#;
        assert_eq!(
            extract_crumb_pair(json),
            Some(("Jenkins-Crumb".to_string(), "abc123xyz".to_string()))
        );
        assert!(extract_crumb_pair("{}").is_none());

        let tmp = TempDir::new().unwrap();
        fs::write(tmp.path().join("README.md"), "# test\n").unwrap();
        ensure_git_committed_and_remote(
            tmp.path(),
            "https://github.com/tugure-git-intern/test-app.git",
            None,
        )
        .unwrap();
        assert_eq!(
            read_git_remote_origin(tmp.path()).as_deref(),
            Some("https://github.com/tugure-git-intern/test-app.git")
        );
        // Update remote URL when already present
        ensure_git_committed_and_remote(
            tmp.path(),
            "https://github.com/tugure-git-intern/test-app-v2.git",
            None,
        )
        .unwrap();
        assert_eq!(
            read_git_remote_origin(tmp.path()).as_deref(),
            Some("https://github.com/tugure-git-intern/test-app-v2.git")
        );
        assert!(default_config_path().ends_with("jenkins.conf"));
    }

    #[test]
    fn registers_and_triggers_against_local_http_mock() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::thread;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            for i in 0..4 {
                if let Ok((mut stream, _)) = listener.accept() {
                    let mut buf = [0u8; 4096];
                    let _ = stream.read(&mut buf);
                    let resp = match i {
                        0 => "HTTP/1.1 200 OK\r\nContent-Length: 62\r\n\r\n{\"crumb\":\"c123\",\"crumbRequestField\":\"Jenkins-Crumb\"}          ",
                        1 => "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n",
                        2 => "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK",
                        _ => "HTTP/1.1 201 Created\r\nContent-Length: 0\r\n\r\n",
                    };
                    let _ = stream.write_all(resp.as_bytes());
                }
            }
        });

        let cfg = JenkinsConfig {
            url: format!("http://{addr}"),
            user: "admin".to_string(),
            token: "tok".to_string(),
        };
        let job_url = register_jenkins(
            &cfg,
            "klaim-api",
            "https://github.com/tugure-git-intern/klaim-api.git",
            "main",
            true,
        )
        .unwrap();
        assert_eq!(job_url, format!("http://{addr}/job/klaim-api/"));
        let _ = handle.join();
    }

    #[test]
    fn registrasi_tanpa_picu_tidak_menembak_build() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::{Arc, Mutex};
        use std::thread;
        use std::time::{Duration, Instant};

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let paths: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let paths_mock = Arc::clone(&paths);
        let handle = thread::spawn(move || {
            listener.set_nonblocking(true).unwrap();
            let batas = Instant::now();
            while batas.elapsed() < Duration::from_millis(1500) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let mut buf = [0u8; 8192];
                        let n = stream.read(&mut buf).unwrap_or(0);
                        let req = String::from_utf8_lossy(&buf[..n]).to_string();
                        let baris = req.lines().next().unwrap_or("").to_string();
                        paths_mock.lock().unwrap().push(baris.clone());
                        let resp = if baris.contains("/crumbIssuer") {
                            "HTTP/1.1 200 OK\r\nContent-Length: 62\r\n\r\n{\"crumb\":\"c123\",\"crumbRequestField\":\"Jenkins-Crumb\"}          "
                        } else if baris.starts_with("GET") {
                            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"
                        } else {
                            "HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK"
                        };
                        let _ = stream.write_all(resp.as_bytes());
                    }
                    Err(_) => thread::sleep(Duration::from_millis(10)),
                }
            }
        });

        let cfg = JenkinsConfig {
            url: format!("http://{addr}"),
            user: "admin".to_string(),
            token: "tok".to_string(),
        };
        let job_url = register_jenkins(
            &cfg,
            "app-baru",
            "https://github.com/tugure-git-intern/app-baru.git",
            "main",
            false,
        )
        .unwrap();
        assert_eq!(job_url, format!("http://{addr}/job/app-baru/"));
        let _ = handle.join();

        let tercatat = paths.lock().unwrap().clone();
        assert!(
            tercatat.iter().all(|p| !p.contains("/build")),
            "picu=false tidak boleh memicu build, tetapi terlihat: {tercatat:?}"
        );
    }

    #[test]
    fn kode_hapus_job_menerjemahkan_kode_http() {
        assert_eq!(kode_hapus_job(302), Ok(true));
        assert_eq!(kode_hapus_job(200), Ok(true));
        assert_eq!(kode_hapus_job(404), Ok(false));
        assert!(kode_hapus_job(401).is_err());
        assert!(kode_hapus_job(403).is_err());
        assert!(kode_hapus_job(401).unwrap_err().contains("Autentikasi"));
        assert!(kode_hapus_job(500).unwrap_err().contains("500"));
    }

    #[test]
    fn hapus_job_menolak_nama_tidak_sah_tanpa_jaringan() {
        // Guard nama harus berjalan sebelum curl apa pun: URL valid tetapi tidak
        // ada server di 127.0.0.1:1 — bila guard bocor, tes gagal lewat pesan curl.
        let cfg = JenkinsConfig {
            url: "http://127.0.0.1:1".to_string(),
            user: "admin".to_string(),
            token: "tok".to_string(),
        };
        let err = hapus_job(&cfg, "../lain").unwrap_err();
        assert!(err.contains("tidak sah"), "pesan: {err}");
    }

    /// Server Jenkins palsu: menjawab tiap permintaan sesuai urutan `jawaban`
    /// (crumb, cek job, simpan, ...) dan mencatat baris permintaan + apakah
    /// badan POST membawa sumber kanonik.
    fn jenkins_palsu(
        jawaban: Vec<(u16, &'static str)>,
    ) -> (JenkinsConfig, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        use std::io::{Read, Write};
        use std::net::{TcpListener, TcpStream};
        use std::sync::{Arc, Mutex};
        use std::time::{Duration, Instant};

        fn cari(jarum: &[u8], pola: &[u8]) -> Option<usize> {
            jarum
                .windows(pola.len())
                .position(|jendela| jendela == pola)
        }

        fn baca(stream: &mut TcpStream) -> String {
            let mut buf: Vec<u8> = Vec::new();
            let mut potong = [0u8; 8192];
            let mut sudah_100 = false;
            loop {
                let n = match stream.read(&mut potong) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => n,
                };
                buf.extend_from_slice(&potong[..n]);
                let Some(pos) = cari(&buf, b"\r\n\r\n") else {
                    continue;
                };
                let kepala = String::from_utf8_lossy(&buf[..pos]).to_string();
                // curl menahan badan POST sampai server setuju (Expect: 100-continue).
                if !sudah_100 && kepala.to_ascii_lowercase().contains("expect: 100-continue") {
                    let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
                    sudah_100 = true;
                }
                let panjang = kepala
                    .lines()
                    .find_map(|baris| {
                        let (nama, nilai) = baris.split_once(':')?;
                        nama.eq_ignore_ascii_case("content-length")
                            .then(|| nilai.trim().parse::<usize>().ok())?
                    })
                    .unwrap_or(0);
                if buf.len() >= pos + 4 + panjang {
                    break;
                }
            }
            String::from_utf8_lossy(&buf).to_string()
        }

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let addr = listener.local_addr().unwrap();
        let catatan = Arc::new(Mutex::new(Vec::new()));
        let simpan = catatan.clone();
        std::thread::spawn(move || {
            // Batas waktu: tes yang gagal lebih awal tidak boleh menggantung.
            let batas = Instant::now() + Duration::from_secs(5);
            let mut ke = 0;
            while ke < jawaban.len() && Instant::now() < batas {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        stream.set_nonblocking(false).ok();
                        stream.set_read_timeout(Some(Duration::from_secs(2))).ok();
                        let mentah = baca(&mut stream);
                        let (kode, isi) = jawaban[ke];
                        ke += 1;
                        let baris = mentah.lines().next().unwrap_or("").to_string();
                        simpan.lock().unwrap().push(format!(
                            "{baris} kanonik={}",
                            mentah.contains("https://github.com/tugure-git-intern/Autore.git")
                        ));
                        let respon = format!(
                            "HTTP/1.1 {kode} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{isi}",
                            isi.len()
                        );
                        let _ = stream.write_all(respon.as_bytes());
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    Err(_) => break,
                }
            }
        });
        (
            JenkinsConfig {
                url: format!("http://{addr}"),
                user: "admin".to_string(),
                token: "tok".to_string(),
            },
            catatan,
        )
    }

    #[test]
    fn promote_job_ada_diperbarui_dari_sumber_kanonik_lalu_trigger() {
        let (cfg, catatan) = jenkins_palsu(vec![
            (
                200,
                "{\"crumb\":\"c1\",\"crumbRequestField\":\"Jenkins-Crumb\"}",
            ),
            (200, "{}"),
            (200, ""),
            (
                200,
                "{\"crumb\":\"c2\",\"crumbRequestField\":\"Jenkins-Crumb\"}",
            ),
            (201, ""),
        ]);
        register_promote_job(&cfg, "tes-promote").unwrap();
        trigger_parameterized(&cfg, "tes-promote", &[("PROMOTE_APP", "tes-testing")]).unwrap();

        let rekaman = catatan.lock().unwrap().clone();
        assert_eq!(rekaman.len(), 5, "{rekaman:?}");
        assert!(
            rekaman[1].contains("/job/tes-promote/api/json"),
            "{rekaman:?}"
        );
        assert!(
            rekaman[2].starts_with("POST /job/tes-promote/config.xml"),
            "job lama harus ditimpa, bukan dibuat ulang: {rekaman:?}"
        );
        assert!(
            rekaman[2].contains("kanonik=true"),
            "XML harus dari repo Autore"
        );
        assert!(
            rekaman[4].contains("/buildWithParameters?PROMOTE_APP=tes-testing"),
            "{rekaman:?}"
        );
    }

    #[test]
    fn promote_job_absen_dibuat_lalu_trigger() {
        let (cfg, catatan) = jenkins_palsu(vec![
            (
                200,
                "{\"crumb\":\"c1\",\"crumbRequestField\":\"Jenkins-Crumb\"}",
            ),
            (404, ""),
            (200, ""),
            (
                200,
                "{\"crumb\":\"c2\",\"crumbRequestField\":\"Jenkins-Crumb\"}",
            ),
            (201, ""),
        ]);
        register_promote_job(&cfg, "tes-baru").unwrap();
        trigger_parameterized(&cfg, "tes-baru", &[("PROMOTE_APP", "tes-testing")]).unwrap();

        let rekaman = catatan.lock().unwrap().clone();
        assert_eq!(rekaman.len(), 5, "{rekaman:?}");
        assert!(
            rekaman[2].starts_with("POST /createItem?name=tes-baru"),
            "{rekaman:?}"
        );
        assert!(
            rekaman[2].contains("kanonik=true"),
            "XML harus dari repo Autore"
        );
        assert!(rekaman[4].contains("/buildWithParameters?"), "{rekaman:?}");
    }

    #[test]
    fn promote_registrasi_gagal_tidak_menyentuh_trigger() {
        let (cfg, catatan) = jenkins_palsu(vec![
            (
                200,
                "{\"crumb\":\"c1\",\"crumbRequestField\":\"Jenkins-Crumb\"}",
            ),
            (200, "{}"),
            (500, "boom"),
        ]);
        let err = register_promote_job(&cfg, "tes-promote").unwrap_err();
        assert!(err.contains("Gagal mendaftarkan"), "{err}");

        let rekaman = catatan.lock().unwrap().clone();
        assert_eq!(
            rekaman.len(),
            3,
            "tidak boleh ada permintaan lain: {rekaman:?}"
        );
        assert!(
            !rekaman
                .iter()
                .any(|baris| baris.contains("buildWithParameters")),
            "registrasi gagal tidak boleh memicu build: {rekaman:?}"
        );
    }

    #[test]
    fn cek_job_status_aneh_gagal_tanpa_menimpa_config() {
        let (cfg, catatan) = jenkins_palsu(vec![
            (
                200,
                "{\"crumb\":\"c1\",\"crumbRequestField\":\"Jenkins-Crumb\"}",
            ),
            (500, "rusak"),
        ]);
        let err = register_promote_job(&cfg, "tes-promote").unwrap_err();
        assert!(err.contains("Gagal memeriksa job"), "{err}");

        let rekaman = catatan.lock().unwrap().clone();
        assert_eq!(
            rekaman.len(),
            2,
            "cek gagal tidak boleh lanjut POST: {rekaman:?}"
        );
        assert!(
            !rekaman.iter().any(|baris| baris.starts_with("POST")),
            "{rekaman:?}"
        );
    }
}

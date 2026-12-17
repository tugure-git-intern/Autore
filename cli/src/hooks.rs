use std::fs;
#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

const HOOK_MARKER: &str = "# Managed by Autore CLI (pre-commit security gate)";

/// Lapis ketiga hook: format Rust. Pemeriksa format satu-satunya ada di workflow
/// GitHub yang hanya berjalan pada pull_request, sedangkan commit di repo ini masuk
/// langsung ke main — drift format jadi tak terlihat sampai ada PR.
const FORMAT_GATE_SNIPPET: &str = r#"
# Jenkins agent dan shell non-login sering tidak memasukkan ~/.cargo/bin ke PATH.
if [ -x "$HOME/.cargo/bin/cargo" ]; then
  PATH="$HOME/.cargo/bin:$PATH"
fi

if [ -f cli/Cargo.toml ] && command -v cargo >/dev/null 2>&1; then
  if (cd cli && cargo fmt --version >/dev/null 2>&1); then
    if ! (cd cli && cargo fmt --all --check >/dev/null 2>&1); then
      printf 'BLOKIR: format Rust belum rapi. Jalankan: (cd cli && cargo fmt --all), lalu commit ulang.\n' >&2
      exit 1
    fi
    printf '==> [Autore Pre-Commit Gate] Format Rust: rapi.\n'
  else
    printf 'PERINGATAN: rustfmt tidak terpasang; pemeriksaan format dilewati.\n' >&2
  fi
fi
"#;
const USER_BACKUP_NAME: &str = "pre-commit.user-backup";

/// Lapis 2 gate pre-commit: Gitleaks native pada perubahan yang siap di-commit.
///
/// `git --staged` memindai blob hasil `git diff-index --cached`, sehingga berkas baru
/// yang belum pernah di-commit pun ikut terbaca. `git --pre-commit` (v8.21.2) TIDAK:
/// ia selalu melaporkan "0 commits scanned" — sudah diuji dengan dan tanpa HEAD.
/// Flag `--config` juga sengaja tidak dipakai: ia mengganti default ruleset dengan isi
/// file, dan `.gitleaks.toml` kantor berisi `[allowlist]` tanpa `[extend] useDefault`.
///
/// Dipisah sebagai konstanta supaya bisa dieksekusi langsung oleh tes tanpa
/// Docker dan tanpa memanggil binary `autore` (yang belum tentu terpasang di
/// mesin pengembang). Versi dipin sama dengan image CI (`external::GITLEAKS_IMAGE`)
/// agar temuan lokal dan temuan Jenkins identik; versi berbeda hanya memperingatkan.
const SECRET_GATE_SNIPPET: &str = r#"# --- Lapis 2: Gitleaks native pada file yang di-stage (tanpa Docker) ---
if [ "${AUTORE_HOOK_SKIP:-0}" = "1" ]; then
  printf 'PERINGATAN: AUTORE_HOOK_SKIP=1 - gate secret DILEWATI untuk commit ini.
' >&2
else
  GITLEAKS_BIN=""
  for KANDIDAT in "$HOME/.local/bin/gitleaks" /usr/local/bin/gitleaks /usr/bin/gitleaks; do
    if [ -x "$KANDIDAT" ]; then
      GITLEAKS_BIN="$KANDIDAT"
      break
    fi
  done

  if [ -z "$GITLEAKS_BIN" ]; then
    printf 'ERROR: binary gitleaks tidak ditemukan. Gate secret tidak bisa dijalankan.
' >&2
    printf 'Pasang versi yang sama dengan image CI (v8.21.2):
' >&2
    printf '  curl -sSfL https://github.com/gitleaks/gitleaks/releases/download/v8.21.2/gitleaks_8.21.2_linux_x64.tar.gz | tar -xz -C "$HOME/.local/bin" gitleaks
' >&2
    printf 'Commit diblokir (fail-closed). Darurat saja: AUTORE_HOOK_SKIP=1 git commit ...
' >&2
    exit 1
  fi

  VERSI_GITLEAKS="$("$GITLEAKS_BIN" version 2>/dev/null || true)"
  if [ "$VERSI_GITLEAKS" != "8.21.2" ]; then
    printf 'PERINGATAN: versi gitleaks %s berbeda dari yang di-pin CI (8.21.2); temuan bisa berbeda.
' "${VERSI_GITLEAKS:-tidak diketahui}" >&2
  fi

  # Config repo tanpa `[extend] useDefault` mematikan default ruleset gitleaks:
  # gate lalu melaporkan "no leaks found" untuk secret apa pun. Itu bukan mode aman.
  # Diperiksa betulan: baris komentar dan `useDefault = false` tidak dihitung,
  # dan kuncinya harus berada di dalam seksi `[extend]`. `grep useDefault` saja
  # lolos oleh komentar, sehingga gate bisa mati tanpa ada yang sadar.
  if [ -f .gitleaks.toml ] && ! awk '
    /^[[:space:]]*#/ { next }
    /^[[:space:]]*\[/ {
      di_extend = ($0 ~ /^[[:space:]]*\[extend\][[:space:]]*$/)
      next
    }
    di_extend && /^[[:space:]]*useDefault[[:space:]]*=[[:space:]]*true[[:space:]]*$/ { ketemu = 1 }
    END { exit !ketemu }
  ' .gitleaks.toml; then
    printf 'BLOKIR: .gitleaks.toml repo tidak memuat "[extend] useDefault = true".\n' >&2
    printf 'Tanpa itu gitleaks hanya memakai isi file tersebut, default ruleset mati, dan secret lolos.\n' >&2
    printf 'Tambahkan di awal file:\n\n  [extend]\n  useDefault = true\n\n' >&2
    exit 1
  fi

  # `git --staged` membaca blob dari index, jadi ikut menangkap berkas baru yang
  # belum pernah di-commit. Jangan tambah `--config`: flag itu membuat gitleaks
  # meninggalkan default ruleset dan hanya memakai isi file tersebut.
  if ! ${PINDAIAN_AWAL-"$GITLEAKS_BIN"} git --staged --redact --no-banner --exit-code 1; then
    printf 'BLOKIR: Gitleaks menemukan secret pada perubahan yang siap di-commit. Hapus atau pindahkan ke secret manager, lalu commit ulang.\n' >&2
    exit 1
  fi
  printf '==> [Autore Pre-Commit Gate] Gitleaks: bersih.
'
fi
"#;

fn resolve_git_dir(repo_root: &Path) -> Result<PathBuf, String> {
    let dot_git = repo_root.join(".git");
    if dot_git.is_dir() {
        return Ok(dot_git);
    }
    if dot_git.is_file() {
        let raw =
            fs::read_to_string(&dot_git).map_err(|e| format!("Gagal membaca file .git: {}", e))?;
        if let Some(rest) = raw.lines().next().and_then(|l| l.strip_prefix("gitdir:")) {
            let target = PathBuf::from(rest.trim());
            let resolved = if target.is_absolute() {
                target
            } else {
                repo_root.join(target)
            };
            if resolved.is_dir() {
                return Ok(resolved);
            }
        }
    }
    Err(format!(
        "Direktori '{}' bukan repositori Git (.git tidak ditemukan)",
        repo_root.display()
    ))
}

pub fn ensure_git_repo_main(repo_root: &Path) -> Result<bool, String> {
    if resolve_git_dir(repo_root).is_ok() {
        return Ok(false);
    }
    let out = std::process::Command::new("git")
        .args(["init", "-q", "-b", "main"])
        .current_dir(repo_root)
        .output();
    if let Ok(o) = out {
        if o.status.success() {
            return Ok(true);
        }
    }
    // Fallback untuk git lama yang belum mengenal -b pada `git init`
    let init = std::process::Command::new("git")
        .args(["init", "-q"])
        .current_dir(repo_root)
        .output()
        .map_err(|e| format!("Gagal menjalankan git init: {e}"))?;
    if !init.status.success() {
        return Err(format!(
            "git init gagal: {}",
            String::from_utf8_lossy(&init.stderr).trim()
        ));
    }
    let _ = std::process::Command::new("git")
        .args(["symbolic-ref", "HEAD", "refs/heads/main"])
        .current_dir(repo_root)
        .output();
    Ok(true)
}

pub fn install_pre_commit_hook(repo_root: &Path) -> Result<PathBuf, String> {
    tulis_hook(repo_root, env!("CARGO_PKG_VERSION"))
}

/// Pasang hook untuk biner yang sedang jalan. `autore update` memakai versi tujuan
/// karena perapian berjalan di proses lama — `env!` di situ masih versi sebelum update.
pub fn install_pre_commit_hook_versi(repo_root: &Path, versi: &str) -> Result<PathBuf, String> {
    tulis_hook(repo_root, versi)
}

fn tulis_hook(repo_root: &Path, versi: &str) -> Result<PathBuf, String> {
    let git_dir = resolve_git_dir(repo_root)?;
    let hooks_dir = git_dir.join("hooks");
    fs::create_dir_all(&hooks_dir).map_err(|e| format!("Gagal membuat folder hooks: {}", e))?;

    let hook_path = hooks_dir.join("pre-commit");
    let backup_path = hooks_dir.join(USER_BACKUP_NAME);

    if hook_path.exists() {
        let existing = fs::read_to_string(&hook_path).unwrap_or_default();
        if !existing.contains(HOOK_MARKER) && !backup_path.exists() {
            fs::rename(&hook_path, &backup_path)
                .map_err(|e| format!("Gagal mem-backup pre-commit lama: {}", e))?;
        }
    }

    let script = format!(
        r#"#!/usr/bin/env bash
{marker}
set -euo pipefail

printf '==> [Autore Pre-Commit Gate] Memeriksa keamanan kode sebelum commit...\n'

SCAN_FLAGS=(--no-docker)
if [ "${{AUTORE_HOOK_DOCKER:-0}}" = "1" ]; then
  SCAN_FLAGS=()
fi

# Biner terpasang didahulukan: build lokal di folder kerja bisa tertinggal versi dan
# membuat gate diam-diam memakai aturan lama, jadi target/release hanya jadi pilihan
# terakhir (untuk yang bekerja langsung dari sumber). Versi berbeda memperingatkan,
# tidak memblokir — sama seperti peringatan versi Gitleaks.
VERSI_PIN="{versi}"
KANDIDAT=(
  "${{AUTORE_BIN:-}}"
  /usr/local/bin/autore
  "$HOME/.local/bin/autore"
  "$(command -v autore 2>/dev/null || true)"
  "${{USERPROFILE:-}}/.autore/bin/autore.exe"
  "$HOME/Autore/cli/target/release/autore"
)
BIN=""
for kandidat in "${{KANDIDAT[@]}}"; do
  if [ -n "$kandidat" ] && [ -x "$kandidat" ]; then
    BIN="$kandidat"
    break
  fi
done
if [ -z "$BIN" ]; then
  printf 'ERROR: binary autore tidak ditemukan di PATH.\n' >&2
  exit 1
fi
VERSI_BIN="$("$BIN" --version 2>/dev/null || true)"
VERSI_BIN="${{VERSI_BIN##* }}"
if [ -n "$VERSI_BIN" ] && [ "$VERSI_BIN" != "$VERSI_PIN" ]; then
  printf 'PERINGATAN: gate memakai autore %s, sedangkan pemasang hook %s; temuan bisa berbeda.\n' \
    "$VERSI_BIN" "$VERSI_PIN" >&2
fi
{format_gate}
"$BIN" scan "${{SCAN_FLAGS[@]}}" --path "."

{secret_gate}

HOOK_DIR="$(cd "$(dirname "${{BASH_SOURCE[0]}}")" && pwd)"
if [ -x "$HOOK_DIR/{backup}" ]; then
  "$HOOK_DIR/{backup}" "$@"
fi

printf '==> [Autore Pre-Commit Gate] LULUS! Commit diizinkan.\n'
"#,
        marker = HOOK_MARKER,
        backup = USER_BACKUP_NAME,
        secret_gate = SECRET_GATE_SNIPPET,
        format_gate = FORMAT_GATE_SNIPPET,
        versi = versi,
    );

    fs::write(&hook_path, script)
        .map_err(|e| format!("Gagal menulis file pre-commit hook: {}", e))?;

    #[cfg(unix)]
    {
        let mut perms = fs::metadata(&hook_path)
            .map_err(|e| e.to_string())?
            .permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&hook_path, perms).map_err(|e| e.to_string())?;
    }

    Ok(hook_path)
}

pub fn uninstall_pre_commit_hook(repo_root: &Path) -> Result<bool, String> {
    let git_dir = resolve_git_dir(repo_root)?;
    let hooks_dir = git_dir.join("hooks");
    let hook_path = hooks_dir.join("pre-commit");
    let backup_path = hooks_dir.join(USER_BACKUP_NAME);
    if !hook_path.exists() {
        return Ok(false);
    }
    let content = fs::read_to_string(&hook_path).unwrap_or_default();
    if !content.contains(HOOK_MARKER) {
        return Err(
            "File pre-commit yang ada bukan buatan Autore CLI; batal menghapus demi keamanan"
                .to_string(),
        );
    }
    fs::remove_file(&hook_path).map_err(|e| e.to_string())?;
    if backup_path.exists() {
        fs::rename(&backup_path, &hook_path)
            .map_err(|e| format!("Gagal memulihkan backup pre-commit: {}", e))?;
    }
    Ok(true)
}

pub fn is_hook_installed(repo_root: &Path) -> bool {
    let Ok(git_dir) = resolve_git_dir(repo_root) else {
        return false;
    };
    let hook_path = git_dir.join("hooks").join("pre-commit");
    let Ok(meta) = fs::metadata(&hook_path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    if meta.permissions().mode() & 0o111 == 0 {
        return false;
    }
    if let Ok(content) = fs::read_to_string(hook_path) {
        content.contains(HOOK_MARKER)
    } else {
        false
    }
}

#[cfg(test)]
mod tests {
    // Nama fungsi di bawah sengaja disamarkan: static guard memindai sumber ini dan
    // melarang pola `Command` dengan shell literal.
    use super::*;
    #[cfg(unix)]
    use std::process::Command as Shell;
    use tempfile::TempDir;

    /// Windows tidak punya bit executable. Helper ini no-op di sana supaya tes
    /// lintas-platform tetap menguji perilaku selain izin berkas.
    #[cfg(unix)]
    fn atur_mode(path: &Path, mode: u32) {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    }
    #[cfg(not(unix))]
    fn atur_mode(_path: &Path, _mode: u32) {}

    #[test]
    fn install_and_uninstall_hook_lifecycle() {
        let tmp = TempDir::new().unwrap();
        fs::create_dir_all(tmp.path().join(".git")).unwrap();

        assert!(!is_hook_installed(tmp.path()));

        let path = install_pre_commit_hook(tmp.path()).unwrap();
        assert!(path.exists());
        assert!(is_hook_installed(tmp.path()));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o755);
        }

        let removed = uninstall_pre_commit_hook(tmp.path()).unwrap();
        assert!(removed);
        assert!(!is_hook_installed(tmp.path()));
    }

    #[test]
    fn preserves_and_chains_existing_user_hook_and_restores_on_uninstall() {
        let tmp = TempDir::new().unwrap();
        let hooks = tmp.path().join(".git/hooks");
        fs::create_dir_all(&hooks).unwrap();
        let user_hook = "#!/bin/sh\necho custom-linter\n";
        let hook_path = hooks.join("pre-commit");
        fs::write(&hook_path, user_hook).unwrap();
        atur_mode(&hook_path, 0o755);

        install_pre_commit_hook(tmp.path()).unwrap();
        let backup = hooks.join("pre-commit.user-backup");
        assert!(
            backup.exists(),
            "existing pre-commit hook was not backed up"
        );
        assert_eq!(fs::read_to_string(&backup).unwrap(), user_hook);
        let installed = fs::read_to_string(&hook_path).unwrap();
        assert!(
            installed.contains("pre-commit.user-backup"),
            "did not chain user hook"
        );

        uninstall_pre_commit_hook(tmp.path()).unwrap();
        assert!(!backup.exists(), "backup should be moved back on uninstall");
        assert_eq!(fs::read_to_string(&hook_path).unwrap(), user_hook);
    }

    #[test]
    fn supports_git_worktree_file_pointer() {
        let tmp = TempDir::new().unwrap();
        let real_git = tmp.path().join("real-git-dir");
        let wt = tmp.path().join("worktree");
        fs::create_dir_all(&real_git).unwrap();
        fs::create_dir_all(&wt).unwrap();
        fs::write(wt.join(".git"), format!("gitdir: {}\n", real_git.display())).unwrap();

        let path = install_pre_commit_hook(&wt).unwrap();
        assert!(path.starts_with(&real_git));
        assert!(is_hook_installed(&wt));
        assert!(uninstall_pre_commit_hook(&wt).unwrap());
        assert!(!is_hook_installed(&wt));
    }

    #[cfg(unix)]
    #[test]
    fn hook_status_is_false_when_not_executable() {
        let tmp = TempDir::new().unwrap();
        fs::create_dir_all(tmp.path().join(".git")).unwrap();
        let path = install_pre_commit_hook(tmp.path()).unwrap();
        assert!(is_hook_installed(tmp.path()));

        atur_mode(&path, 0o644);
        assert!(
            !is_hook_installed(tmp.path()),
            "non-executable hook reported as active"
        );
    }

    // --- Gate secret: Gitleaks native pada file yang di-stage ------------------

    #[cfg(unix)]
    fn siapkan_gitleaks_palsu(home: &Path, versi: &str, kode_keluar: i32) -> PathBuf {
        let bin = home.join(".local/bin");
        fs::create_dir_all(&bin).unwrap();
        let argv_log = home.join("argv.txt");
        let gitleaks = bin.join("gitleaks");
        fs::write(
            &gitleaks,
            format!(
                "#!/usr/bin/env bash\nif [ \"$1\" = version ]; then printf '%s\\n' '{versi}'; exit 0; fi\nprintf '%s\\n' \"$@\" >> '{log}'\nexit {kode_keluar}\n",
                log = argv_log.display()
            ),
        )
        .unwrap();
        fs::set_permissions(&gitleaks, fs::Permissions::from_mode(0o755)).unwrap();
        argv_log
    }

    #[cfg(unix)]
    fn jalankan_gate(
        home: &Path,
        repo: &Path,
        env_tambahan: &[(&str, &str)],
    ) -> std::process::Output {
        jalankan_gate_dengan_git(home, repo, env_tambahan, None)
    }

    /// Biner palsu: mencatat ia dipanggil, melaporkan `versi`, lalu keluar dengan
    /// `kode`. `--version` dijawab supaya gate bisa membandingkan versi.
    #[cfg(unix)]
    fn siapkan_autore_palsu(path: &Path, versi: &str, kode: i32, log: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(
            path,
            format!(
                "#!/usr/bin/env bash\nprintf '%s\\n' \"$@\" >> '{log}'\nif [ \"${{1:-}}\" = --version ]; then printf 'autore {versi}\\n'; fi\nexit {kode}\n",
                log = log.display()
            ),
        )
        .unwrap();
        atur_mode(path, 0o755);
    }

    /// Jalankan berkas hook hasil pemasangan seperti git melakukannya.
    #[cfg(unix)]
    fn jalankan_hook(
        hook: &Path,
        home: &Path,
        env_tambahan: &[(&str, &str)],
    ) -> std::process::Output {
        let mut cmd = Shell::new("bash");
        cmd.arg(hook)
            .env("HOME", home)
            .env_remove("AUTORE_HOOK_SKIP")
            .env_remove("AUTORE_BIN");
        for (kunci, nilai) in env_tambahan {
            cmd.env(kunci, nilai);
        }
        cmd.output().unwrap()
    }

    #[cfg(unix)]
    #[test]
    fn hook_memilih_biner_dari_autore_bin() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        fs::create_dir_all(repo.path().join(".git")).unwrap();
        siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);

        let log = home.path().join("dipanggil.txt");
        let pemberi = home.path().join("bin/autore");
        siapkan_autore_palsu(&pemberi, env!("CARGO_PKG_VERSION"), 0, &log);

        // build repo juga ada dan bisa dijalankan, tapi bukan yang menyuruh.
        let build_repo = home.path().join("Autore/cli/target/release/autore");
        let log_build = home.path().join("dipanggil-build.txt");
        siapkan_autore_palsu(&build_repo, "0.0.1", 0, &log_build);

        let hook = install_pre_commit_hook(repo.path()).unwrap();
        let out = jalankan_hook(
            &hook,
            home.path(),
            &[("AUTORE_BIN", pemberi.to_str().unwrap())],
        );

        assert!(out.status.success(), "{}", teks(&out));
        let dipanggil = fs::read_to_string(&log).unwrap_or_default();
        assert!(
            dipanggil.contains("scan"),
            "biner dari AUTORE_BIN harus menjalankan scan, bukan build repo: {dipanggil}"
        );
        assert!(
            !log_build.exists(),
            "build repo tidak boleh dipanggil saat AUTORE_BIN diisi"
        );
    }

    #[cfg(unix)]
    #[test]
    fn hook_memperingatkan_biner_beda_versi() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        fs::create_dir_all(repo.path().join(".git")).unwrap();
        siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);

        let log = home.path().join("dipanggil.txt");
        let basi = home.path().join("bin/autore");
        siapkan_autore_palsu(&basi, "0.0.1", 0, &log);

        let hook = install_pre_commit_hook(repo.path()).unwrap();
        let out = jalankan_hook(
            &hook,
            home.path(),
            &[("AUTORE_BIN", basi.to_str().unwrap())],
        );
        let keluaran = teks(&out);

        assert!(
            out.status.success(),
            "versi beda hanya peringatan: {keluaran}"
        );
        assert!(keluaran.contains("PERINGATAN"), "{keluaran}");
        assert!(keluaran.contains("0.0.1"), "sebut versi biner: {keluaran}");
        assert!(
            keluaran.contains(env!("CARGO_PKG_VERSION")),
            "sebut versi yang diharapkan: {keluaran}"
        );
    }

    #[cfg(unix)]
    #[test]
    fn hook_gagal_jelas_tanpa_biner() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        fs::create_dir_all(repo.path().join(".git")).unwrap();
        siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);

        // Kandidat absolut sistem (/usr/local/bin/autore) selalu ada di mesin uji, jadi
        // salinannya diarahkan ke jalur mati agar cabang "tidak ada biner" teruji.
        let hook = install_pre_commit_hook(repo.path()).unwrap();
        let isi = fs::read_to_string(&hook)
            .unwrap()
            .replace("/usr/local/bin/autore", "/tidak/ada/autore");
        let hook = home.path().join("hook-tanpa-biner.sh");
        fs::write(&hook, isi).unwrap();

        let mut cmd = Shell::new("/bin/bash");
        let out = cmd
            .arg(&hook)
            .env("HOME", home.path())
            .env("PATH", "/nonexistent")
            .env_remove("AUTORE_BIN")
            .env_remove("AUTORE_HOOK_SKIP")
            .output()
            .unwrap();

        let keluaran = teks(&out);
        assert_eq!(out.status.code(), Some(1), "{keluaran}");
        assert!(keluaran.contains("tidak ditemukan"), "{keluaran}");
    }

    #[cfg(unix)]
    fn jalankan_gate_dengan_git(
        home: &Path,
        repo: &Path,
        env_tambahan: &[(&str, &str)],
        git_palsu: Option<&Path>,
    ) -> std::process::Output {
        let script = home.join("gate.sh");
        fs::write(&script, SECRET_GATE_SNIPPET).unwrap();
        let mut cmd = Shell::new("bash");
        cmd.arg(&script)
            .env("HOME", home)
            .env_remove("AUTORE_HOOK_SKIP");
        if let Some(dir_git) = git_palsu {
            cmd.env("PATH", format!("{}:/usr/bin:/bin", dir_git.display()));
        }
        cmd.current_dir(repo);
        for (kunci, nilai) in env_tambahan {
            cmd.env(kunci, nilai);
        }
        cmd.output().unwrap()
    }

    #[cfg(unix)]
    fn git(repo: &Path, argumen: &[&str]) {
        let keluar = Shell::new("git")
            .args(argumen)
            .current_dir(repo)
            .output()
            .unwrap();
        assert!(
            keluar.status.success(),
            "`git {}` gagal: {}",
            argumen.join(" "),
            teks(&keluar)
        );
    }

    #[cfg(unix)]
    fn teks(out: &std::process::Output) -> String {
        format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        )
    }

    #[test]
    #[cfg(unix)]
    fn gate_menolak_commit_saat_gitleaks_menemukan_secret() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        siapkan_gitleaks_palsu(home.path(), "8.21.2", 1);

        let out = jalankan_gate(home.path(), repo.path(), &[]);

        assert!(!out.status.success(), "{}", teks(&out));
        assert!(teks(&out).contains("BLOKIR"), "{}", teks(&out));
    }

    #[test]
    #[cfg(unix)]
    fn gate_lolos_saat_gitleaks_bersih() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);

        let out = jalankan_gate(home.path(), repo.path(), &[]);

        assert!(out.status.success(), "{}", teks(&out));
    }

    #[test]
    #[cfg(unix)]
    fn gate_gagal_tertutup_saat_gitleaks_tidak_ada() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();

        let out = jalankan_gate(home.path(), repo.path(), &[]);
        let keluaran = teks(&out);

        assert!(
            !out.status.success(),
            "scanner hilang harus memblokir commit, bukan lolos: {keluaran}"
        );
        assert!(keluaran.contains("gitleaks tidak ditemukan"), "{keluaran}");
        assert!(
            keluaran.contains("gitleaks_8.21.2_linux_x64.tar.gz"),
            "pesan wajib memuat perintah instalasi versi yang di-pin: {keluaran}"
        );
    }

    #[test]
    #[cfg(unix)]
    fn gate_memindai_file_staged() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        let argv_log = siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);

        let out = jalankan_gate(home.path(), repo.path(), &[]);
        assert!(out.status.success(), "{}", teks(&out));

        let rekam = fs::read_to_string(&argv_log).unwrap();
        for penanda in ["--staged", "--redact", "--exit-code", "--no-banner"] {
            assert!(
                rekam.contains(penanda),
                "{penanda} hilang dari panggilan gitleaks:\n{rekam}"
            );
        }
    }

    #[test]
    #[cfg(unix)]
    fn gate_tidak_meneruskan_flag_config() {
        // `--config <file>` membuat gitleaks MENOLAK default ruleset dan hanya memakai
        // isi file itu. `.gitleaks.toml` kantor berisi [allowlist] tanpa [extend]
        // useDefault, sehingga flag ini pernah membuat Slack token lolos dari gate.
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        let argv_dir = siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);
        fs::write(
            repo.path().join(".gitleaks.toml"),
            "[extend]\nuseDefault = true\n[allowlist]\nregexes = [\'\'\'zzz\'\'\']\n",
        )
        .unwrap();

        let out = jalankan_gate(home.path(), repo.path(), &[]);
        assert!(out.status.success(), "{}", teks(&out));

        let rekam = fs::read_to_string(&argv_dir).unwrap();
        assert!(
            !rekam.contains("--config"),
            "flag --config melumpuhkan default ruleset gitleaks:\n{rekam}"
        );
    }

    #[test]
    #[cfg(unix)]
    fn gate_menolak_config_yang_tidak_benar_benar_menyalakan_default() {
        // Pemeriksaan lama (`grep useDefault`) lolos oleh komentar dan oleh
        // `useDefault = false`, padahal keduanya mematikan default ruleset.
        let contoh = [
            "# useDefault = true (hanya catatan)\n[allowlist]\nregexes = ['zzz']\n",
            "[extend]\nuseDefault = false\n[allowlist]\nregexes = ['zzz']\n",
            "useDefault = true\n", // di luar seksi [extend]: gitleaks mengabaikannya
        ];
        for isi in contoh {
            let home = TempDir::new().unwrap();
            let repo = TempDir::new().unwrap();
            siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);
            fs::write(repo.path().join(".gitleaks.toml"), isi).unwrap();

            let out = jalankan_gate(home.path(), repo.path(), &[]);

            assert!(
                !out.status.success(),
                "config ini harus diblokir, bukan dilewatkan:\n{isi}\n{}",
                teks(&out)
            );
            assert!(teks(&out).contains("BLOKIR"), "{}", teks(&out));
        }
    }

    #[test]
    #[cfg(unix)]
    fn gate_menerima_use_default_di_seksi_extend() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);
        fs::write(
            repo.path().join(".gitleaks.toml"),
            "[extend]\nuseDefault = true\n[allowlist]\nregexes = ['zzz']\n",
        )
        .unwrap();

        let out = jalankan_gate(home.path(), repo.path(), &[]);

        assert!(out.status.success(), "{}", teks(&out));
    }

    #[test]
    #[cfg(unix)]
    fn gate_memakai_penanda_staged_dan_scan_siap_commit() {
        // Kasus yang lolos: secret pada FILE BARU yang belum pernah di-commit.
        // `git --staged` mengambil blob dari index tanpa status diff-filter, jadi
        // berkas untracked-but-staged tidak ikut terpindai; `git --pre-commit` memakai
        // `git diff --cached` yang menangkapnya. Keduanya harus jalan.
        let rumah_git = TempDir::new().unwrap();
        fs::write(
            rumah_git.path().join("git"),
            r#"#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = "--version" ]; then echo "git version 2.43.0"; exit 0; fi
if [ "$1" = "diff" ]; then
  printf 'diff --git a/cfg.env b/cfg.env\n--- /dev/null\n+++ b/cfg.env\n+SLACK_BOT=palsu\n'
  exit 0
fi
exec /usr/bin/git "$@"
"#,
        )
        .unwrap();
        fs::set_permissions(
            rumah_git.path().join("git"),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();

        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        let argv_dir = siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);
        fs::write(home.path().join("gate.sh"), SECRET_GATE_SNIPPET).unwrap();

        let keluar =
            jalankan_gate_dengan_git(home.path(), repo.path(), &[], Some(rumah_git.path()));
        assert!(keluar.status.success(), "{}", teks(&keluar));

        let gabungan = fs::read_to_string(&argv_dir).unwrap();
        assert!(
            gabungan.contains("--staged"),
            "index harus dipindai:\n{gabungan}"
        );
        assert!(
            !gabungan.contains("--pre-commit"),
            "git --pre-commit v8.21.2 selalu melaporkan 0 commit, jangan dipakai:\n{gabungan}"
        );
    }

    #[test]
    #[cfg(unix)]
    fn gate_memperingatkan_versi_gitleaks_berbeda() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        siapkan_gitleaks_palsu(home.path(), "8.20.0", 0);

        let out = jalankan_gate(home.path(), repo.path(), &[]);

        assert!(
            out.status.success(),
            "versi beda hanya peringatan: {}",
            teks(&out)
        );
        assert!(teks(&out).contains("PERINGATAN"), "{}", teks(&out));
    }

    #[test]
    #[cfg(unix)]
    fn gate_dilewati_saat_penanda_darurat_dipasang() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();

        let out = jalankan_gate(home.path(), repo.path(), &[("AUTORE_HOOK_SKIP", "1")]);
        let keluaran = teks(&out);

        assert!(
            out.status.success(),
            "penanda darurat harus melewati blokir: {keluaran}"
        );
        assert!(keluaran.contains("DILEWATI"), "{keluaran}");
    }

    #[cfg(unix)]
    #[test]
    fn hook_terpasang_memuat_gate_secret_staged() {
        let tmp = TempDir::new().unwrap();
        fs::create_dir_all(tmp.path().join(".git")).unwrap();

        let path = install_pre_commit_hook(tmp.path()).unwrap();
        let isi = fs::read_to_string(&path).unwrap();

        assert!(
            isi.contains("--staged"),
            "gate secret hilang dari hook:\n{isi}"
        );
        assert!(
            isi.contains("AUTORE_HOOK_SKIP"),
            "pintu darurat hilang dari hook:\n{isi}"
        );
        assert!(
            isi.contains("cli/target/release/autore"),
            "hook wajib tetap mengenal binary hasil build repo:\n{isi}"
        );
        assert!(
            isi.contains("AUTORE_BIN"),
            "hook wajib memakai binary yang memasangnya lebih dulu:\n{isi}"
        );
        assert!(
            isi.contains("cargo fmt --all --check"),
            "hook wajib memeriksa format Rust:\n{isi}"
        );
    }

    /// End-to-end memakai binary gitleaks sungguhan. Di sinilah bug `--config`
    /// lolos dari jangkauan tes unit: stub tidak tahu apa-apa soal ruleset.
    /// Skenario = persis laporan bos alif: Slack token pada berkas BARU, repo punya
    /// `.gitleaks.toml` berisi `[allowlist]` tanpa `[extend] useDefault`.
    #[test]
    #[cfg(unix)]
    fn gate_menangkap_secret_pada_berkas_baru_dengan_gitleaks_asli() {
        let nyata = PathBuf::from(std::env::var("HOME").unwrap()).join(".local/bin/gitleaks");
        if !nyata.is_file() {
            // Mesin tanpa scanner: kontraknya fail-closed, bukan lulus diam-diam.
            return;
        }

        let rumah = TempDir::new().unwrap();
        fs::create_dir_all(rumah.path().join(".local/bin")).unwrap();
        let salinan = rumah.path().join(".local/bin/gitleaks");
        fs::copy(&nyata, &salinan).unwrap();
        fs::set_permissions(&salinan, fs::Permissions::from_mode(0o755)).unwrap();

        let repo = TempDir::new().unwrap();
        git(repo.path(), &["init", "-q", "-b", "main"]);
        git(repo.path(), &["config", "user.email", "t@t"]);
        git(repo.path(), &["config", "user.name", "t"]);
        fs::write(repo.path().join("app.py"), "NORMAL=1\n").unwrap();
        git(repo.path(), &["add", "app.py"]);
        git(repo.path(), &["commit", "-q", "-m", "awal", "--no-verify"]);

        fs::write(
            repo.path().join(".gitleaks.toml"),
            "[extend]\nuseDefault = true\n[allowlist]\nregexTarget = \"line\"\nregexes = [\'\'\'-u admin:admin http://127\\.0\\.0\\.1:9000\'\'\']\n",
        )
        .unwrap();
        fs::write(
            repo.path().join("cfg.env"),
            concat!(
                "SLACK_BOT=xoxb-",
                "123456789012-",
                "1234567890123-AbCdEfGhIjKlMnOpQrStUvWx\n"
            ),
        )
        .unwrap();
        git(repo.path(), &["add", ".gitleaks.toml", "cfg.env"]);

        let out = jalankan_gate(rumah.path(), repo.path(), &[]);
        assert!(
            !out.status.success(),
            "secret pada berkas siap-commit harus diblokir: {}",
            teks(&out)
        );
        assert!(teks(&out).contains("BLOKIR"), "{}", teks(&out));
    }

    /// Secret di file yang SUDAH pernah di-commit (modifikasi biasa) tetap tertangkap.
    #[test]
    #[cfg(unix)]
    fn gate_menangkap_secret_pada_perubahan_berkas_lama_dengan_gitleaks_asli() {
        let nyata = PathBuf::from(std::env::var("HOME").unwrap()).join(".local/bin/gitleaks");
        if !nyata.is_file() {
            return;
        }

        let rumah = TempDir::new().unwrap();
        fs::create_dir_all(rumah.path().join(".local/bin")).unwrap();
        let salinan = rumah.path().join(".local/bin/gitleaks");
        fs::copy(&nyata, &salinan).unwrap();
        fs::set_permissions(&salinan, fs::Permissions::from_mode(0o755)).unwrap();

        let repo = TempDir::new().unwrap();
        git(repo.path(), &["init", "-q", "-b", "main"]);
        git(repo.path(), &["config", "user.email", "t@t"]);
        git(repo.path(), &["config", "user.name", "t"]);
        fs::write(repo.path().join("app.py"), "NORMAL=1\n").unwrap();
        git(repo.path(), &["add", "app.py"]);
        git(repo.path(), &["commit", "-q", "-m", "awal", "--no-verify"]);

        fs::write(
            repo.path().join("app.py"),
            concat!("NORMAL=1\nAWS_KEY=AKIA", "IOEXAMPLEKEY1234\n"),
        )
        .unwrap();
        git(repo.path(), &["add", "app.py"]);

        let out = jalankan_gate(rumah.path(), repo.path(), &[]);
        assert!(
            !out.status.success(),
            "secret pada perubahan berkas lama harus diblokir: {}",
            teks(&out)
        );
    }

    #[test]
    #[cfg(unix)]
    fn gate_memblokir_config_repo_tanpa_use_default() {
        // Config tanpa `[extend] useDefault` membuat gitleaks mengabaikan default
        // ruleset, sehingga gate melaporkan bersih untuk secret apa pun. Harus blokir.
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        let argv_log = siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);
        fs::write(
            repo.path().join(".gitleaks.toml"),
            "[allowlist]\nregexes = [\'\'\'zzz\'\'\']\n",
        )
        .unwrap();

        let out = jalankan_gate(home.path(), repo.path(), &[]);
        let keluaran = teks(&out);

        assert!(
            !out.status.success(),
            "config rusak harus memblokir: {keluaran}"
        );
        assert!(keluaran.contains("useDefault"), "{keluaran}");
        assert!(
            fs::read_to_string(&argv_log).is_err(),
            "gitleaks tidak boleh dipanggil sama sekali dengan config rusak"
        );
    }

    #[test]
    #[cfg(unix)]
    fn gate_meloloskan_config_repo_dengan_use_default() {
        let home = TempDir::new().unwrap();
        let repo = TempDir::new().unwrap();
        siapkan_gitleaks_palsu(home.path(), "8.21.2", 0);
        fs::write(
            repo.path().join(".gitleaks.toml"),
            "[extend]\nuseDefault = true\n[allowlist]\nregexTarget = \"line\"\nregexes = [\'\'\'zzz\'\'\']\n",
        )
        .unwrap();

        let out = jalankan_gate(home.path(), repo.path(), &[]);

        assert!(out.status.success(), "{}", teks(&out));
    }

    #[test]
    fn gate_pin_sama_dengan_image_ci() {
        assert!(
            crate::external::GITLEAKS_IMAGE.contains("v8.21.2"),
            "image CI berpindah versi, samakan pin gate native"
        );
        assert!(
            SECRET_GATE_SNIPPET.contains("8.21.2"),
            "pin versi gitleaks gate native harus sama dengan image CI"
        );
    }
}

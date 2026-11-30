# `autore dev` — `--no-watch` dan Pesan Compose Berhenti Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Saat `autore dev` gagal build/tes atau Compose berhenti sendiri, developer melihat sebab dan langkah berikutnya tanpa menebak; tersedia `--no-watch` untuk Compose < 2.23.0 atau saat Watch bermasalah.

**Architecture:** Satu flag CLI `--no-watch` yang mengubah daftar argumen `up` dan melewati pemeriksaan versi, plus satu fungsi murni `ringkasan_keluar()` yang mencetak status akhir ke stderr. Tanpa dependency baru, tanpa capture stdout/stderr (TTY dan hotkey `d`/`w` Compose utuh), tanpa menyentuh Dockerfile/YAML pengguna.

**Tech Stack:** Rust (clap 4), Docker Compose Watch, tes unit `cli/src/dev.rs` + tes integrasi `cli/tests/dev_cli.rs`.

**Spec:** `docs/superpowers/specs/2026-11-23-autore-dev-watch-design.md` (watch tetap default; `--no-watch` opt-out eksplisit).

## Global Constraints

- Tanpa dependency Rust baru; tanpa perubahan streaming/TTY Compose.
- Dockerfile, `.dockerignore`, Compose YAML repo pengguna tidak ditulis ulang.
- Pesan bahasa Indonesia: satu baris status + maksimal tiga saran.
- Exit code tidak berubah (`130` Ctrl+C, kode Compose lain diteruskan); cleanup `down` tetap hanya pada Ctrl+C.
- Tanpa `--no-watch`, perilaku lama tidak berubah dan tes lama lulus.

## Review Focus

- Compose exit non-zero karena tes repo → sebut tahap tes + perintah tes lokal stack itu.
- Compose exit non-zero karena port/daemon → jangan menuduh tes.
- Compose exit `0` (mis. detach) → beri tahu container mungkin masih hidup + cara cek/stop.
- Ctrl+C (`130`) → tanpa ringkasan tambahan; `down` tetap.
- `--no-watch` di Compose 2.22 → tidak boleh menyebut error versi.

---

## File Structure

| File | Tanggung jawab |
|---|---|
| `cli/src/main.rs` | flag `--no-watch` di `Commands::Dev` + penerusan |
| `cli/src/dev.rs` | `no_watch` pada `DevArgs`/`ComposeWatchOptions`, argumen `up`, `ringkasan_keluar()` |
- `cli/tests/dev_cli.rs` | kontrak `--no-watch` dengan `docker` tiruan (unix), kontrak pesan exit + code passthrough |
- `cli/src/dev.rs` tests | argumen Compose, YAML per mode, cleanup file sementara, formatter exit |
- `README.md`, `docs/site/content/reference/cli.md`, `cli.id.md` | dokumentasi flag |
- `~/.hermes/skills/autore-cicd/references/dev-troubleshooting.md` | koreksi langkah 5 yang salah + alur baru

---

### Task 1: Flag `--no-watch`

**Files:**
- Modify: `cli/src/main.rs:868-890` (`Commands::Dev`), `cli/src/main.rs:1560-1572`
- Modify: `cli/src/dev.rs:22-28` (`DevArgs`), `:566-572` (`ComposeWatchOptions`), `:714-750` (`run_compose_watch_with`)
- Test: modul tes `cli/src/dev.rs` (6 literal `ComposeWatchOptions` di baris 842, 924, 957, 985, 1014, 1507) + `cli/tests/dev_cli.rs`

**Interfaces:**
- Produces: `DevArgs.no_watch: bool`, `ComposeWatchOptions.no_watch: bool`
- Produces: `compose_watch_yaml(dir, stack, watch: bool, sync_enabled, host_port, app_port)`; `watch = false` menghasilkan YAML tanpa blok `develop:` (Compose 2.22 menolak key yang belum dikenal).
- Produces: `up` tanpa `--watch` saat `no_watch`; pemeriksaan versi dilewati.

- [ ] **Step 1: Tulis tes unit yang gagal** di modul tes `dev.rs`

`compose_watch_args_no_watch_omits_watch_flag`: `compose_watch_args("p", &dir, &file, &["up", "--build", "--remove-orphans"])`; assert `args[7..] == ["up", "--build", "--remove-orphans"]`.

`compose_watch_yaml_no_watch_has_no_develop_block`: `compose_watch_yaml(dir, TechStack::Python, false, true, 8300, 8000)`; assert output tidak memuat `develop:` dan memuat `"8300:8000"`.

`run_compose_watch_with_no_watch_skips_version_gate`: harness baris 840 dengan `ComposeWatchOptions { no_watch: true, .. }`, `check_version = || panic!("version gate harus dilewati")`; assert `up[8..] == ["--build", "--remove-orphans"]` dan sukses.

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `cd cli && cargo test --locked no_watch`
Expected: FAIL — field `no_watch` belum ada.

- [ ] **Step 3: Implementasi**

`main.rs` variant `Dev`:

```rust
/// Jalankan tanpa Compose Watch (build + up biasa); berguna di Compose < 2.23.0
#[arg(long)]
no_watch: bool,
```

teruskan ke `dev::DevArgs`. Di `dev.rs`: field `no_watch: bool` di `DevArgs` + `ComposeWatchOptions`, destructure, lalu:

```rust
if !no_watch { check_version()?; }
...
let up: &[&str] = if no_watch {
    &["up", "--build", "--remove-orphans"]
} else {
    &["up", "--build", "--watch", "--remove-orphans"]
};
let up_args = compose_watch_args(&project_id, project_dir, compose_file.path(), up);
```

Biarkan struktur `compose_watch_yaml` tetap satu fungsi; tambah argumen `watch: bool`. Saat `false`, kembalikan YAML services/build/ports tanpa `develop:` sama sekali karena Compose 2.22 tidak mengenali key `develop`. Saat `true`, pertahankan hasil lama persis. Perbarui keenam literal tes `ComposeWatchOptions` dengan `no_watch: false` (baris 842, 924, 957, 985, 1014, 1507). Perbarui doc comment `Commands::Dev`.

- [ ] **Step 4: Tes integrasi** `cli/tests/dev_cli.rs`: `dev_no_watch_skips_version_probe_and_watch_arg`. Salin pola tes baris 75 (proyek `project`, `app.py`, `docker` tiruan yang mencatat `"$@"`); `docker` menjawab `compose version --short` dengan `2.22.9` bila dipanggil dan `exit 7` untuk `compose`. Jalankan `dev --no-watch --stack python --port 8391`. Assert: exit `7`, log tanpa `version --short`, baris `up` tanpa `--watch`.

- [ ] **Step 5: Jalankan tes, pastikan lulus**

Run: `cd cli && cargo test --locked dev`
Expected: PASS, termasuk `dev_named_projects_fail_before_docker_or_files_and_show_upgrade_guidance`.

- [ ] **Step 6: Commit**

```bash
git add cli/src/main.rs cli/src/dev.rs cli/tests/dev_cli.rs
git commit -m "feat(dev): tambah --no-watch untuk melewati Compose Watch"
```

---

### Task 2: Ringkasan saat Compose berhenti

**Files:**
- Modify: `cli/src/dev.rs:751-755` (cabang `Exited`), tambah `ringkasan_keluar` dekat `run_compose_watch_with`
- Test: modul tes `cli/src/dev.rs`

**Interfaces:**
- Produces: `fn ringkasan_keluar(stack: TechStack, project_id: &str, code: i32, no_watch: bool) -> Option<String>` — `None` hanya untuk `130`.
- Consumes: `ComposeWatchOptions.no_watch` (Task 1).

- [ ] **Step 1: Tulis tes unit yang gagal**

```rust
#[test]
fn ringkasan_keluar_membedakan_sukses_gagal_ctrl_c_dan_mode() {
    assert!(ringkasan_keluar(TechStack::Python, "autore-dev-a-1", 130, false).is_none());
    let gagal = ringkasan_keluar(TechStack::Python, "autore-dev-a-1", 1, false).unwrap();
    assert!(gagal.contains("kode 1"));
    assert!(gagal.contains("python -m unittest discover -v"));
    assert!(gagal.contains("--no-watch"));
    let tanpa_watch = ringkasan_keluar(TechStack::Python, "p", 1, true).unwrap();
    assert!(!tanpa_watch.contains("autore dev --no-watch"), "{tanpa_watch}");
    let berhenti = ringkasan_keluar(TechStack::NodeJs, "autore-dev-a-1", 0, false).unwrap();
    assert!(berhenti.contains("autore-dev-a-1"));
    assert!(berhenti.contains("docker ps -a --filter label=com.docker.compose.project={project_id}"));
    assert!(berhenti.contains("docker rm -f <nama-container-dari-daftar-itu>"));
    assert!(!berhenti.contains(" down"));
    let java = ringkasan_keluar(TechStack::Java, "p", 1, false).unwrap();
    assert!(java.contains("mvn test (pom.xml)"));
    assert!(java.contains("./gradlew test (gradlew)"));
    assert!(ringkasan_keluar(TechStack::Go, "p", 1, false).unwrap().contains("go test ./..."));
}
```

- [ ] **Step 2: Jalankan, pastikan gagal**

Run: `cd cli && cargo test --locked ringkasan_keluar_membedakan_sukses_gagal_ctrl_c_dan_mode`
Expected: FAIL — fungsi belum ada.

- [ ] **Step 3: Implementasi**

```rust
fn ringkasan_keluar(stack: TechStack, project_id: &str, code: i32, no_watch: bool) -> Option<String> {
    if code == 130 { return None; }
    if code == 0 {
        return Some(format!(
            "autore dev: docker compose selesai (kode 0); container mungkin masih ada atau berjalan (detach).\n  • cek: docker ps -a --filter label=com.docker.compose.project={project_id}\n  • stop: docker rm -f <nama-container-dari-daftar-itu> (atau hentikan dari Docker Desktop)"
        ));
    }
    let tes = match stack {
        TechStack::Python => "python -m unittest discover -v",
        TechStack::NodeJs => "npm test",
        TechStack::Java => "mvn test (pom.xml) atau ./gradlew test (gradlew)",
        TechStack::Go => "go test ./...",
    };
    let saran_watch = if no_watch { "" } else { "\n  • tanpa watch: autore dev --no-watch" };
    Some(format!(
        "autore dev: docker compose berhenti dengan kode {code}; penyebab ada di baris ERROR/FAIL di atas.\n  • bila build berhenti di tahap tes: perbarui tes repo agar sesuai perilaku app\n  • tes lokal: {tes}{saran_watch}"
    ))
}
```

Di cabang `Exited(code)` (`dev.rs:752`): setelah `compose_file.cleanup()?`, `if let Some(pesan) = ringkasan_keluar(stack, &project_id, code, no_watch) { eprintln!("{pesan}"); }` lalu `Ok(code)`.

- [ ] **Step 4: Jalankan tes, pastikan lulus**

Run: `cd cli && cargo test --locked ringkasan_keluar_membedakan_sukses_gagal_ctrl_c_dan_mode`
Expected: PASS.

- [ ] **Step 5: Tes regresi alur** — pada tes `compose_watch_startup_failure_removes_temporary_config` (baris 980), kumpulkan `calls`; assert hanya **satu** panggilan (`up`, tanpa `down`) saat `Exited`, sehingga auto-down tidak pernah masuk.

- [ ] **Step 6: Commit**

```bash
git add cli/src/dev.rs
git commit -m "feat(dev): jelaskan status saat compose berhenti"
```

---

### Task 3: Dokumentasi + koreksi referensi lama

**Files:**
- Modify: `README.md:229`, `docs/site/content/reference/cli.md:17`, `cli.id.md:17`
- Modify: `~/.hermes/skills/autore-cicd/references/dev-troubleshooting.md:27-29`

- [ ] **Step 1: README** — akhir deskripsi `autore dev`: `--no-watch` melewati Compose Watch dan pemeriksaan versi 2.23.0 (build + up biasa; tanpa hot reload).
- [ ] **Step 2: Referensi CLI EN** — baris 17 jadi `autore dev       [--app-name NAME] [--stack STACK] [--app-port PORT] [--port PORT] [--no-watch]`; tambah satu kalimat arti flag setelah blok kode.
- [ ] **Step 3: Referensi CLI ID** — sama, pakai kalimat Indonesia.
- [ ] **Step 4: Koreksi skill reference** — langkah 5 salah: ia menyatakan `autore dev` menjalankan `down` saat child Compose berhenti. Kode hanya `down` pada `Interrupted` (`dev.rs:756`); `Exited` hanya membersihkan file sementara. Ganti dengan: exit non-zero → baca pesan ringkasan lalu baris ERROR/FAIL; exit 0 → container mungkin masih hidup (detach); auto-down tidak ada.
- [ ] **Step 5: Commit**

```bash
git add README.md docs/site/content/reference/cli.md docs/site/content/reference/cli.id.md
git commit -m "docs(dev): jelaskan --no-watch dan arti compose berhenti"
```

---

### Task 4: Verifikasi nyata

- [ ] `cd cli && cargo test --locked` → PASS.
- [ ] `cd cli && cargo clippy --all-targets -- -D warnings` → bersih.
- [ ] `cd cli && cargo build --release --locked` → sukses.
- [ ] Smoke Linux: `cd sandbox/dummy-app && cargo run --manifest-path ../../cli/Cargo.toml -- dev --no-watch --port 8399`; buka `http://localhost:8399`; `Ctrl+C`; `docker ps` tanpa sisa project `autore-dev-*`.
- [ ] Smoke watch: ulangi tanpa `--no-watch`; edit `app.py`; lihat sync/restart.
- [ ] Windows (manual, user): `autore dev --no-watch` di `C:\Users\Magang.Alif\halo-python`.

## Self-review

- Spec watch: default watch; `--no-watch` eksplisit; versi dicek hanya saat watch.
- Tidak ada klaim memperbaiki `context canceled`; hanya status yang jujur.
- Exit code, cleanup Ctrl+C, TTY tidak berubah.
- Nama konsisten: `no_watch`, `ringkasan_keluar`, `compose_watch_args`.

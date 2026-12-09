# Perbaikan Audit Autore (Paket A) — Implementation Plan

**Goal:** menutup 4 cacat hasil audit — `init` mencatat port yang salah, gerbang "pohon bersih"
`deploy-web.sh` bocor, nama job tak divalidasi di jalur trigger/register Jenkins, dan
`security-check.sh` gagal karena memindai berkas biner — tanpa mengubah perilaku lain.

**Architecture:** satu tugas = satu commit; tiap tugas menulis tes pengunci dulu (merah) lalu
implementasi. Tidak menyentuh dashboard/API, jadi tidak perlu deploy web.

**Tech Stack:** Rust (clap, `cli/`), Bash (`scripts/`).

**Spec:** hasil audit sesi 2026-12-09 (temuan #3, #4, #5, #7).

## Global Constraints

- Kerja di VPS: `ssh vps`, repo `/home/tugure/Autore`, branch `main`. Laptop hanya untuk membaca.
- Commit: `git -c user.name=tugure-git-intern -c user.email=tugure.gitintern@tugu-re.com commit`,
  Conventional Commits, tanpa emoji, badan commit + baris `TESTS=<path>`.
- `export PATH=$HOME/.cargo/bin:$PATH` sebelum `cargo`; **jangan** jalankan `cargo fmt`.
- Jangan jalankan `autore rilis`, `autore deploy`, promote/rollback, atau `docker prune`.
- Urutan tiap tugas: tes merah lalu implementasi lalu tes hijau lalu commit. Push + CI di akhir.
- Paket A tidak menyentuh berkas runtime web, jadi tidak perlu `scripts/deploy-web.sh`.
- Kalau nanti ada tugas yang menyentuh web: commit dulu (deploy-web menolak pohon kotor) baru deploy.

## Review Focus

1. `autore init` di workspace baru: `registry.tsv` kolom 3 dan port staging `environments.json`
   harus menunjuk angka yang sama.
2. `autore init` di app yang sudah ada (idempoten): baris registry diperbarui, tidak digandakan,
   dan entri `environments.json` lama tidak diubah.
3. `deploy-web.sh` saat ada perubahan *staged* atau berkas *untracked*: harus menolak.
4. Nama job jahat (`../../x`, `x?y=1`, `x#`, `x/y`, kosong) ke jalur trigger/register: ditolak
   sebelum menyentuh jaringan.
5. `security-check.sh` saat pohon memuat `__pycache__/*.pyc`: lolos; saat kode sumber benar-benar
   memuat pola berbahaya: tetap memblokir.

---

### Task 1: `init` mencatat port staging, bukan port workspace

**Files:**
- Modify: `cli/src/main.rs:1765`, `cli/src/main.rs:1821`, `cli/src/main.rs:2544`
- Test: `cli/tests/init_cli.rs`

**Interfaces:**
- Consumes: `lingkungan::pastikan_entri` lalu `lingkungan::port_tercatat(&Path, &str)`,
  `workspace::catat_port(&Path, &str, app_port: u16, deploy_port: u16)`.
- Produces: tak ada API baru. Kontrak: kolom ke-3 `registry.tsv` sama dengan port staging
  `environments.json`, seperti `cli/src/connect.rs:512`.

**Konteks:** `connect.rs:512` sudah benar dan memuat komentar eksplisit bahwa yang dicatat HARUS
port staging ledger; tiga situs di `main.rs` (jalur init otomatis 1765, jalur generate 1821, jalur
interaktif 2544) masih mengirim `cfg.deploy_port`, padahal Jenkinsfile dirender dengan
`staging_port` (`main.rs:1804`, `main.rs:2520`). Akibatnya registry menyebut port yang tidak
pernah dipakai container dan dashboard menautkan alamat mati.

- [ ] **Step 1: Tulis tes yang gagal** di `cli/tests/init_cli.rs`

```rust
#[test]
fn init_mencatat_port_staging_di_registry() {
    let tmp = TempDir::new().unwrap();
    let ws = tmp.path().join("ws");
    fs::create_dir_all(&ws).unwrap();
    let out = init(
        &ws,
        tmp.path(),
        &["--app-name", "uji", "--stack", "python", "--output-dir", "out"],
    );
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );

    let kolom: Vec<String> = isi(&ws.join("registry.tsv"))
        .lines()
        .find(|b| b.starts_with("uji\t"))
        .expect("baris uji ada di registry")
        .split('\t')
        .map(str::to_string)
        .collect();
    let env: serde_json::Value =
        serde_json::from_str(&isi(&ws.join("environments.json"))).expect("environments.json JSON");
    let staging = env["uji"]["staging"]["deploy_port"]
        .as_u64()
        .expect("port staging ada") as u16;

    assert_eq!(
        kolom[2].parse::<u16>().unwrap(),
        staging,
        "registry harus mencatat port staging"
    );
}
```

Catatan: samakan bentuk pembacaan `environments.json` dengan `cli/src/lingkungan.rs` (kunci
`staging.deploy_port`) sebelum menjalankan; kalau struktur JSON-nya beda, perbaiki tes ini dulu.

- [ ] **Step 2: Jalankan tes, pastikan merah**

Run: `cd /home/tugure/Autore/cli && export PATH=$HOME/.cargo/bin:$PATH && cargo test --test init_cli init_mencatat_port_staging_di_registry`
Expected: FAIL karena angka registry tidak sama dengan port staging.

- [ ] **Step 3: Implementasi**

Di tiga situs ganti argumen ke-4 `cfg.deploy_port` menjadi `staging_port`. Di situs 1765
`staging_port` baru diambil sesudahnya lewat `port_tercatat`; ambil dulu (kalau `None` pakai
`pastikan_entri`) lalu pakai untuk `catat_port` dan `println`.

- [ ] **Step 4: Jalankan tes, pastikan hijau**

Run: `cargo test --test init_cli` — Expected: semua lulus.

- [ ] **Step 5: Commit**

`fix(cli): catat port staging, bukan port workspace, saat init`

---

### Task 2: gerbang "pohon bersih" `deploy-web.sh` juga menolak staged dan untracked

**Files:**
- Modify: `scripts/deploy-web.sh:62`
- Test: `scripts/test-deploy-web.sh` (blok sekitar baris 50)

**Interfaces:** skrip uji memanggil `deploy-web.sh` lewat env `AUTORE_REPO` dan `AUTORE_WEB_LOCK`;
pesan tolak harus tetap memuat kata `kotor`.

- [ ] **Step 1: Tulis tes yang gagal** — setelah kasus unstaged yang sudah ada, tambah:

```bash
: >"${REPO}/berkas-staged.txt" && git -C "${REPO}" add berkas-staged.txt
tolak "pohon dengan perubahan staged ditolak" "kotor" -
git -C "${REPO}" rm --cached -q berkas-staged.txt && rm -f "${REPO}/berkas-staged.txt"

: >"${REPO}/berkas-baru.txt"
tolak "pohon dengan berkas untracked ditolak" "kotor" -
rm -f "${REPO}/berkas-baru.txt"
```

- [ ] **Step 2: Jalankan, pastikan merah**

Run: `bash /home/tugure/Autore/scripts/test-deploy-web.sh` — Expected: FAIL ("skrip keluar 0").

- [ ] **Step 3: Implementasi** — ganti baris 62 jadi:

```bash
[ -z "$(git -C "$REPO" status --porcelain --ignore-submodules)" ] || bail "pohon $REPO kotor; commit atau stash dulu"
```

- [ ] **Step 4: Jalankan, pastikan hijau**

Run: `bash scripts/test-deploy-web.sh` — Expected: semua kasus lulus.

- [ ] **Step 5: Commit**

`fix(scripts): gerbang pohon bersih deploy ikut menolak staged dan untracked`

---

### Task 3: validasi nama job di jalur trigger dan register Jenkins

**Files:**
- Modify: `cli/src/jenkins.rs:264` (`trigger_parameterized`), `:788` (`register_rollback_job`),
  `:802` (`register_promote_job`)
- Test: `cli/src/jenkins.rs` (`mod tests`, baris 1005)

**Interfaces:**
- Consumes: `crate::connect::nama_sah(&str) -> bool` (sudah dipakai `hapus_job` di baris 945).
- Produces: ketiga fungsi mengembalikan `Err("Nama job tidak sah")` untuk nama tak sah, tanpa
  memanggil jaringan.

- [ ] **Step 1: Tulis tes yang gagal** di `mod tests`:

```rust
#[test]
fn jalur_job_menolak_nama_tidak_sah() {
    let cfg = JenkinsConfig {
        url: "http://127.0.0.1:1".into(),
        user: "u".into(),
        token: "t".into(),
    };
    for nama in ["", "../../x", "x?y=1", "x#", "x/y", "."] {
        assert!(trigger_parameterized(&cfg, nama, &[]).is_err(), "{nama}");
        assert!(register_rollback_job(&cfg, nama).is_err(), "{nama}");
        assert!(register_promote_job(&cfg, nama).is_err(), "{nama}");
    }
}
```

Samakan nama field `JenkinsConfig` dengan definisi nyatanya sebelum menjalankan.

- [ ] **Step 2: Jalankan, pastikan merah**

Run: `cargo test jalur_job_menolak_nama_tidak_sah` — Expected: FAIL (fungsi menyentuh jaringan
atau gagal karena sebab lain, bukan karena nama).

- [ ] **Step 3: Implementasi** — sisipkan di awal ketiga fungsi, meniru `hapus_job`:

```rust
    // Nama masuk URL ber-kredensial: `../`, `?`, `#` bisa membelokkan sasaran POST.
    if !crate::connect::nama_sah(job_name) {
        return Err("Nama job tidak sah".to_string());
    }
```

- [ ] **Step 4: Jalankan, pastikan hijau** — `cargo test` (unit) lulus.

- [ ] **Step 5: Commit**

`fix(cli): tolak nama job tidak sah di jalur trigger dan register Jenkins`

---

### Task 4: `security-check.sh` berhenti memindai berkas biner

**Files:**
- Modify: `scripts/security-check.sh:62-64` (daftar `case` yang di-skip) dan baris 79 (`grep`)
- Test: `scripts/test-security-check.sh` (baru)

**Interfaces:** gate menghormati `WORKSPACE` dan `APP_DIR` dari env dan menulis
`.security-gate-reason` saat gagal (sudah ada). Tes memakai TARGET_DIR temp sendiri.

- [ ] **Step 1: Tulis tes yang gagal** `scripts/test-security-check.sh` (pola sama dengan
  `scripts/test-*.sh` lain: helper `ok`/`fail`, fixture di `mktemp -d`):
  - fixture A: `app.py` bersih + `__pycache__/x.cpython-312.pyc` (bytes tiruan memuat
    `os.system(`) lalu gate harus **lulus**;
  - fixture B: `app.py` memuat `os.system("rm -rf /")` lalu gate harus **gagal** dengan pesan
    `Terdeteksi fungsi berbahaya`.

- [ ] **Step 2: Jalankan, pastikan merah**

Run: `bash scripts/test-security-check.sh` — Expected: fixture A terblokir (bug yang direproduksi:
`EXIT=1` di HEAD).

- [ ] **Step 3: Implementasi** — perluas daftar skip pada `case` baris 62-64 (`.pyc`, `.pyo`, `.so`,
  `.o`, `.a`, `.class`, `.jar`, `.zip`, `.gz`, `.tar`, `.woff`, `.woff2`, `.ttf`, `.ico`, `.pdf`,
  `.png`, `.jpg`, `.gif`) dan tambahkan `-I` pada `grep -anEm` di baris 79 supaya berkas biner
  tak pernah dicocokkan.

- [ ] **Step 4: Jalankan, pastikan hijau** — tes lulus, lalu di repo:
  `cd /home/tugure/Autore && bash scripts/security-check.sh; echo EXIT=$?` harus `EXIT=0`.

- [ ] **Step 5: Commit**

`fix(scripts): security-check lewati berkas biner, jangan blokir palsu`

---

### Task 5: pasang binary CLI hasil perbaikan di VPS

**Files:** tidak ada perubahan repo; hanya memasang biner.

- [ ] **Step 1: Build** — `cd cli && cargo build --release` (atau jalur musl yang dipakai sekarang).
- [ ] **Step 2: Pasang dengan backup** — backup `.bak-<ts>` dulu, lalu
  `sudo -n install -m0755 <bin> /usr/local/lib/autore-ci/autore` dan `/usr/local/bin/autore`.
- [ ] **Step 3: Verifikasi hidup** — `autore version`, lalu smoke di workspace temp:
  `AUTORE_WORKSPACE=$(mktemp -d) autore init --app-name uji --stack python --output-dir out`,
  bandingkan kolom 3 `registry.tsv` dengan port staging `environments.json` (harus sama).

---

## Di luar lingkup (butuh keputusan Anda)

- **Paket B:** limiter `/api/releases` (`web/apps/api/src/index.ts:268` vs `:287`) dan cache
  `releases.ts:16`; plafon body JSON (`index.ts:80`, `:179`, `release-rollback.ts:260`); FOUC tema
  "Ikuti Sistem" (`layout.tsx:33`); mode `web/allowed-users.json` 0644 menjadi 0640.
- **Paket C (four-eyes):** agen CI `jenkins` anggota grup `tugure` sehingga bisa membaca
  `/etc/autore/approval.key` dan menulis `autore-workspace/release-state`; perlu arah desain
  (grup hak akses terpisah vs tanda tangan dipindah ke API).

## Verifikasi akhir

`cargo test` (unit dan integrasi) hijau; `bash scripts/test-deploy-web.sh`,
`bash scripts/test-security-check.sh`, dan `bash scripts/security-check.sh` (EXIT=0) hijau;
commit ter-push; job Jenkins `autore-e2e` hijau (sebut nomor build di laporan).

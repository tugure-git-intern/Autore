# Mulai Cepat

Satu aplikasi dari nol sampai pipeline pertama hijau. Perkiraan 10 menit setelah
prasyarat terpasang.

## Prasyarat

| Kebutuhan | Keterangan |
|---|---|
| OS | Linux x86_64, Windows 10/11 x86_64, **atau** macOS arm64 (Apple Silicon) — setiap rilis menyediakan binary ketiganya |
| Docker Engine | v24 atau lebih baru, daemon harus hidup. Di Windows: Docker Desktop (backend WSL2) atau Docker CLI yang dapat dijangkau |
| Java | untuk Jenkins agent lokal (`autore doctor` memeriksa); di Windows, JDK harus ada di `PATH` |
| Git | repo harus punya `origin` yang menunjuk GitHub |
| Akses | token GitHub + kredensial Jenkins kantor |

Belum punya akses Jenkins atau token GitHub? Minta ke admin lebih dulu — `doctor`
akan gagal di langkah kredensial, bukan di langkah ini.

## 1. Pasang CLI

=== "Linux"

    ```bash
    curl -fsSL https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.sh | bash
    ```

=== "macOS (Apple Silicon)"

    ```bash
    curl -fsSL https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.sh | bash
    ```

=== "Windows (PowerShell)"

    ```powershell
    irm https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.ps1 | iex
    ```

    Installer menaruh `autore.exe` di `%USERPROFILE%\.autore\bin` dan menambahkan
    folder itu ke `PATH` **pengguna**. Buka jendela PowerShell baru setelahnya —
    jendela yang sedang terbuka masih memakai `PATH` lama.

Semua installer mengunduh binary rilis beserta `SHA256SUMS` dan menolak instalasi
jika hash tidak cocok. Untuk memakai versi rilis tertentu lewat installer Windows,
set variabel versi **sebelum** menjalankannya:

```powershell
$env:AUTORE_VERSION = "v0.6.11"
irm https://raw.githubusercontent.com/tugure-git-intern/Autore/main/install.ps1 | iex
```

`install.sh` Linux dan macOS selalu memakai rilis terbaru; untuk versi tertentu, unduh
`autore-linux-x86_64-musl` atau `autore-macos-aarch64` dari halaman rilis lalu `chmod +x` dan taruh di `PATH`.

Verifikasi manual di Windows (bandingkan hash dengan `SHA256SUMS` pada halaman
rilis):

```powershell
autore --version
Get-FileHash "$env:USERPROFILE\.autore\bin\autore.exe" -Algorithm SHA256
```

!!! warning "Jika Windows memblokir unduhan"
    Binary rilis belum ditandatangani. **Jangan** mematikan Smart App Control,
    WDAC, atau AppLocker. Minta bantuan admin, atau build dari source
    (`cargo build --release --manifest-path cli\Cargo.toml`).


## 2. Periksa mesin

```bash
autore doctor
```

Perintah ini memeriksa Runner, Docker, Java, dan Jenkins. Perbaiki apa pun yang
merah sebelum lanjut — sisa langkah bergantung pada keempatnya.

## 3. Buat aplikasi

Untuk folder yang sudah berisi kode:

```bash
cd ~/project-saya
autore quick-start --stack python --app-port 8000
```

Untuk folder kosong yang ingin diisi kode contoh:

```bash
autore quick-start --app-name demo-api --stack python --kode contoh
```

`quick-start` melakukan empat hal berurutan: menulis `Dockerfile` + `Jenkinsfile`
standar, membuat repo GitHub, push, lalu mendaftarkan project ke Jenkins. Sampai
di situ saja — **build tidak dipicu**. Build pertama jalan otomatis setelah
push berikutnya (Jenkins memeriksa repo tiap menit), atau langsung saat
Anda menjalankan `autore deploy`.

Ini disengaja: aplikasi yang baru dibuat belum punya kode sendiri, jadi tidak
boleh menghasilkan rilis yang meminta persetujuan production. Bahkan saat
Jenkins memeriksa repo dan menemukan commit scaffold, pipeline melewati build
sampai ada commit dari manusia.

### Flag yang sering dipakai

| Flag | Arti | Default |
|---|---|---|
| `--stack` | `python`, `nodejs`, `java`, `go`, `dotnet`, `php` | ditebak dari isi folder |
| `--app-port` | port aplikasi **di dalam** container | port standar stack |
| `--deploy-port` | port host untuk container hasil deploy | port bebas mulai 8081 |
| `--kode` | `contoh` atau `kosong` | `kosong` |
| `--org` | organisasi GitHub tujuan | akun pemilik token |
| `--kunci` | `ringan` (anti force-push) atau `penuh` (PR wajib) | dari `~/.config/autore/kebijakan.conf` |
| `--wajib-review` | jumlah review wajib di mode `penuh`, 0–6 | dari kebijakan, biasanya 1 |

!!! tip "Repo kantor vs repo pribadi"
    Tanpa `--kunci`, kebijakan yang memutuskan: repo di organisasi kantor dapat
    kunci `penuh`, repo pribadi `ringan`. Jangan menurunkan kunci repo kantor
    hanya untuk mempercepat satu PR.

## 4. Push kode, lalu tunggu gate hijau

Setelah push pertama, build menjalankan 10 gate berurutan — lihat
[Tahap pipeline](concepts/pipeline.md) untuk arti tiap gate. Build pertama
biasanya paling lama karena image dasar belum ada di cache registry.

Kalau ada gate merah, jangan menambal pipeline-nya. Hampir semua kegagalan
pertama berasal dari salah satu ini:

- port aplikasi salah (`--app-port` tidak cocok dengan yang listen di container)
- tidak ada endpoint health — lihat [Health check](concepts/health.md)
- file yang seharusnya tidak masuk repo (`.env`, kunci) ditangkap Gitleaks

## 5. Lihat hasilnya

```bash
autore status        # ringkasan app yang terdaftar
autore runs          # riwayat build
autore logs --lines 100
```

Dashboard: `autore start` lalu buka `http://<host>:9120`.

## Langkah berikutnya

- Repo sudah ada sebelumnya? Pakai [Menyambungkan repo yang ada](howto/connect.md).
- Sudah hijau di staging dan mau naik? [Promosi ke production](runbooks/RUNBOOK-PROMOTE.md).
- Build merah dan tidak jelas sebabnya? [Pemecahan Masalah](troubleshooting.md).

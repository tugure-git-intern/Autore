# Task 3 report — runbook akses pengguna, audit, dan credential

Status: **Selesai** (lokal; belum di-push, belum di-merge, belum di-deploy)
Worktree: `/home/mectov/Autore/.worktrees/dokumentasi-operasional-tim`
Branch: `docs/dokumentasi-operasional-tim`
Base: `bddf97a8951b6b9f3225167894f41c55a16846bf`

## Hasil

- Runbook kanonik Indonesia: `docs/RUNBOOK-ACCESS.md`, `docs/RUNBOOK-CREDENTIALS.md`.
- Empat halaman situs: `RUNBOOK-ACCESS.md`/`.id.md`, `RUNBOOK-CREDENTIALS.md`/`.id.md` di `docs/site/content/runbooks/`.
- Halaman ID menyisipkan runbook kanonik lewat `--8<--`, pola sama dengan `RUNBOOK-PROMOTE.id.md`; halaman EN berupa ringkasan yang menautkan route `/id/runbooks/<NAME>/`, pola sama dengan `RUNBOOK-PROMOTE.md`.
- `docs/site/mkdocs.yml`: entri nav EN untuk kedua runbook plus `nav_translations` ID (`Akses pengguna dan audit`, `Rotasi credential dan secret`).
- Manifest `docs/site/scripts/test-check-content.py`: `runbooks/RUNBOOK-ACCESS` dan `runbooks/RUNBOOK-CREDENTIALS` ditambahkan ke `REQUIRED_PAGES` (pasangan bahasa + nav).
- Laporan ini: `.superpowers/sdd/2026-12-01-dokumentasi-operasional-tim/task-3-report.md`.

## TDD

1. RED (sebelum konten): `python3 docs/site/scripts/test-check-content.py` → exit 1, `Ran 11 tests`, `FAILED (failures=2)`.
   - `halaman wajib belum ada: ['runbooks/RUNBOOK-ACCESS.md', 'runbooks/RUNBOOK-ACCESS.id.md', 'runbooks/RUNBOOK-CREDENTIALS.md', 'runbooks/RUNBOOK-CREDENTIALS.id.md']`
   - `nav belum memuat: ['runbooks/RUNBOOK-ACCESS', 'runbooks/RUNBOOK-CREDENTIALS']`
2. GREEN (setelah konten + nav): `python3 docs/site/scripts/test-check-content.py` → `Ran 11 tests ... OK`.
3. `python3 docs/site/scripts/check-content.py docs/site` → `check-content: OK`.
4. `cd docs/site && bash ./deploy.sh --build` → exit 0; EN dan ID dibangun; `Translated 19 navigation elements to 'id'`; `build selesai: .../docs/site/build`.
   - Build hanya `--build`; tidak men-deploy dan tidak mengubah server.
   - Info absolut link `/id/runbooks/...` muncul juga untuk halaman PROMOTE/ROLLBACK yang sudah ada; itu pola situs yang berlaku, bukan error.

## Verifikasi terhadap source (HEAD `bddf97a`)

Akses dan audit:
- `web/apps/dashboard/src/app/settings/page.tsx`: route **Pengaturan → Pengguna & Role**, aksi **Tambah**, **Simpan**, **Hapus**, **Muat ulang**, select role per baris, banner read-only, toast nama cadangan `allowed-users.json.bak-*`, halaman diblokir untuk non-admin.
- `web/apps/api/src/settings-users.ts`: GET/PUT `/api/settings/users` wajib role `admin`; `AUTORE_ALLOWED_USERS` override + PUT `409`; revisi basi `409` `Daftar berubah sejak dibuka`; nol admin `400` `Minimal satu admin harus tersisa`; backup dibuat saat tulis; audit action `settings-users`.
- `web/apps/api/src/index.ts` (komentar baris 237–246): role dibaca ulang dari allowlist tiap request API → pencabutan berlaku pada request berikutnya, tanpa relogin; runbook menyatakan data aplikasi tidak dihapus dan credential GitHub tidak dicabut seluruhnya.
- `web/apps/api/src/audit.ts`: JSONL `$XDG_STATE_HOME/autore/audit.log` (default `~/.local/state/autore/audit.log`), override `AUTORE_AUDIT_LOG`, append satu baris, mode `0600`, field `ts`/`login`/`email`/`action`/`target`/`exit`, best-effort dan bukan tamper-proof, ringkasan ke `journalctl --user -u autore-web-api`.
- `web/apps/dashboard/src/app/audit/page.tsx` + `components/audit/audit-timeline.tsx`: halaman **Audit Log**, filter aksi dan status; `GET /api/audit/log` role `dev`, 100 baris terbaru (`BATAS_AUDIT = 100`).

Credential (semua nama dicek dengan grep source; tanpa nilai secret):
- `GITHUB_ID`, `GITHUB_SECRET`, alias `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` — `web/apps/dashboard/src/auth.ts`.
- `AUTH_SECRET` fallback `NEXTAUTH_SECRET` — `web/apps/dashboard/src/lib/auth-secret.ts`.
- `AUTORE_GITHUB_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN`; file `~/.config/autore/github.token` mode `0600`; fallback `~/.git-credentials` — `cli/src/github.rs`.
- `~/.config/autore/jenkins.conf` field `url`/`user`/`token`, mode `0600`; `autore deploy --reconfigure` — `cli/src/jenkins.rs`, `cli/src/main.rs`.
- Jenkins credential ID `nexus-credentials` → `NEXUS_USER`/`NEXUS_PASS`; `sonarqube-token` → `SONAR_TOKEN`; `telegram-bot-token` → `TELEGRAM_BOT_TOKEN`; `TELEGRAM_CHAT_ID` — `vars/autorePipeline.groovy`, `Jenkinsfile.promote`, `Jenkinsfile.rollback`, `sandbox/dummy-app/Jenkinsfile`.
- Runbook credential ditandai **Draft — belum diuji live; admin infrastruktur wajib meninjau sebelum eksekusi**. Tidak ada prosedur rotasi yang dieksekusi dan tidak ada permintaan rotasi.

### Nama yang diminta brief tetapi TIDAK ditemukan di implementasi (sengaja dihilangkan)

- `JENKINS_USERNAME`, `JENKINS_TOKEN` — tidak ada; CLI memakai field `user`/`token` di `jenkins.conf`.
- `NEXUS_USERNAME`, `NEXUS_PASSWORD` — tidak ada; yang dipakai `NEXUS_USER`/`NEXUS_PASS`.
- `SONARQUBE_TOKEN` — tidak ada sebagai env; yang dipakai credential ID `sonarqube-token` → env `SONAR_TOKEN`.

Runbook menyebut secara eksplisit bahwa nama-nama itu tidak ditemukan agar pembaca tidak memakai nama karangan.

## Perubahan file

Baru:
- `docs/RUNBOOK-ACCESS.md`
- `docs/RUNBOOK-CREDENTIALS.md`
- `docs/site/content/runbooks/RUNBOOK-ACCESS.md`
- `docs/site/content/runbooks/RUNBOOK-ACCESS.id.md`
- `docs/site/content/runbooks/RUNBOOK-CREDENTIALS.md`
- `docs/site/content/runbooks/RUNBOOK-CREDENTIALS.id.md`
- `.superpowers/sdd/2026-12-01-dokumentasi-operasional-tim/task-3-report.md`

Diubah:
- `docs/site/mkdocs.yml` (nav + nav_translations)
- `docs/site/scripts/test-check-content.py` (manifest `REQUIRED_PAGES`)

Tidak disentuh: `docs/site/scripts/check-content.py` dan `docs/site/scripts/test-review-regressions.py` yang sudah modified/untracked sebelum task ini; plan `docs/superpowers/plans/2026-12-01-dokumentasi-operasional-tim.md` tetap untracked.

## Concerns

- Runbook credential tetap Draft: belum ada uji live pada secret store/Jenkins Credentials; urutan rotasi sengaja tidak menyebut perintah restart atau perintah Jenkins spesifik.
- Audit best-effort dan bukan tamper-proof — didokumentasikan sebagai batas bukti, bukan jaminan.
- Halaman EN adalah ringkasan yang menautkan halaman ID kanonik, mengikuti pola PROMOTE/ROLLBACK yang ada; isi prosedur lengkap hanya di halaman ID untuk mencegah duplikasi yang menyimpang.
- Belum ada push/merge/deploy.

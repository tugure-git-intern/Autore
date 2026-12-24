# Autore

Autore adalah platform DevSecOps internal: satu CLI yang membuat pipeline CI/CD
standar kantor untuk aplikasi apa pun, lalu menjalankannya di Jenkins sampai
image yang sudah lolos security gate naik ke staging dan production.

```text
laptop dev  →  GitHub  →  Jenkins (10 gate)  →  registry Nexus  →  staging → production
```

## Kenapa ada

Tanpa Autore, setiap tim menulis Dockerfile dan Jenkinsfile sendiri, dan setiap
pipeline punya definisi "lolos" yang berbeda. Autore menyamakan itu:

- **Satu definisi gate.** Static guard, Gitleaks, Trivy, Clippy/SonarQube, web
  quality, E2E, SBOM, sampai verifikasi digest — urutan dan ambangnya sama untuk
  semua aplikasi.
- **Deploy berdasarkan digest, bukan tag.** Yang dipromosikan ke production
  adalah image yang *sudah terbukti sehat di staging*, dibuktikan lewat digest
  yang tercatat di ledger.
- **Bukti, bukan klaim.** Kalau scanner tidak benar-benar berjalan, gate gagal.
  Tidak ada "dianggap lolos".

## Mulai dari mana

<div class="grid cards" markdown>

- **Baru pertama kali** → [Mulai Cepat](get-started.md) — satu aplikasi sampai
  pipeline pertama hijau, sekitar 10 menit.
- **Sudah punya repo** → [Menyambungkan repo yang ada](howto/connect.md).
- **Sedang mengerjakan aplikasi?** → [Alur kerja harian](howto/daily-workflow.md) — akses, pemeriksaan lokal, gate staging, serah-terima QA.
- **Butuh bukti rilis?** → [Bukti rilis](concepts/release-evidence.md) — ledger, digest, persetujuan, deployment, dan sumber audit.
- **Audit menanyakan siapa yang boleh approve atau promote?** → [Peran & izin](concepts/separation-of-duties.md) — urutan peran, celah kuasa ganda, dan cara mengunduh dokumen peran (PDF atau Word).
- **Sedang ada masalah** → [Pemecahan Masalah](troubleshooting.md) atau
  [Runbook](runbooks/RUNBOOK-PROMOTE.md).
- **Butuh daftar perintah** → [Perintah CLI](reference/cli.md).
- **Ingin lihat peta sistem?** → [Arsitektur](concepts/architecture.md) — hubungan dashboard, API, CLI, dan job rilis.

</div>

## Cakupan saat ini

| Bagian | Status |
|---|---|
| Tech stack | Python, Node.js, Java, Go, .NET, PHP |
| Registry | Nexus (`:8081`, host `:8082`) |
| Deploy target | Docker host staging + production di VPS kantor |
| Dashboard | Next.js, port 9120 |
| API | Hono, port 9121 |
| Auth | GitHub OAuth + allowlist, peran `dev` < `qa` < `admin` |

Dokumen arsip sumber internal dikecualikan dari situs terbit. Sumber runbook operasional kanonik `docs/RUNBOOK-*.md` bukan arsip: halaman terbit menyisipkannya lewat snippet pada bagian yang merujuknya. Arsip lain tidak dipublikasikan.

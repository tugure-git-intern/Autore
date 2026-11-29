# Tahap pipeline

Setiap build menjalankan gate yang sama, dengan urutan yang sama. Satu gate gagal
= build berhenti. Tidak ada gate yang bisa dilewati lewat flag.

| # | Gate | Yang dibuktikan |
|---|---|---|
| 1 | Checkout & Audit Metadata | commit, author, dan repo sesuai yang tercatat |
| 2 | Autore Static Guard & Gitleaks | tidak ada secret atau pola terlarang di source |
| 3 | Trivy Source & Config Scan | tidak ada CVE `HIGH`/`CRITICAL` di dependency dan config |
| 4 | Clippy & SonarQube SAST Gate | lint bersih, tidak ada temuan SAST di atas ambang |
| 5 | Web Quality Gate | `vitest`, `tsc`, dan `build` hijau (kalau ada frontend) |
| 5.5 | E2E Regression Gate | skenario Playwright lolos |
| 6 | Build Image & Static musl Binary | image dan binary berhasil dibangun |
| 7 | Trivy Final Image Scan & SBOM | image akhir bersih, SBOM CycloneDX dihasilkan |
| 8 | Verify Checksums | artefak cocok dengan checksum yang tercatat |
| 9 | Push to Nexus & Verify Remote Digest | image benar-benar ada di registry, digest cocok |
| 10 | Deploy by Verified Digest | container jalan dengan **digest** itu, bukan tag |

## Kenapa urutannya begitu

Gate murah dan cepat jalan lebih dulu. Gagal di gate 2 menghemat waktu yang
sebelumnya akan habis di build image. Gate 9 dan 10 ada di akhir karena
keduanya bersandar pada bukti yang dibuat gate sebelumnya: digest yang diverifikasi
di gate 9 adalah satu-satunya hal yang boleh dipakai gate 10.

## Arti "hijau"

Hijau berarti **gate-nya benar-benar berjalan dan lolos**, bukan "tidak
menghalangi". Kalau scanner tidak bisa jalan (Docker mati, registry tidak
terjangkau), gate gagal — itu disengaja. `autore scan --no-docker` ada untuk
pre-commit lokal dan ditandai non-authoritative: jangan dipakai di CI.

## Stage 5 dan 5.5 hanya kalau relevan

Aplikasi tanpa frontend melewati gate web dan E2E. Aplikasi tanpa Rust tetap
melewati Clippy dalam arti "tidak ada yang perlu dilint" — gate tidak berubah
menjadi hijau otomatis karena file tidak ada tanpa alasan yang tercatat.

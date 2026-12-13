# Tahap pipeline

Setiap build menjalankan gate yang sama, dengan urutan yang sama. Satu gate gagal
= build berhenti. Tidak ada gate yang bisa dilewati lewat flag.

| # | Gate | Yang dibuktikan |
|---|---|---|
| 1 | Checkout & Audit Metadata | commit, author, dan repo sesuai yang tercatat |
| 1b | Gerbang versi aplikasi | berkas versi aplikasi dibaca dan dibandingkan dengan build sukses terakhir |
| 2 | Autore Static Guard & Gitleaks | tidak ada secret atau pola terlarang di source |
| 3 | Trivy Source & Config Scan | tidak ada CVE `HIGH`/`CRITICAL` di dependency dan config |
| 4 | Clippy & SonarQube SAST Gate | lint bersih, tidak ada temuan SAST di atas ambang (repo Rust) |
| 4b | SonarQube SAST (aplikasi) | kode aplikasi dipindai: tanpa bug atau vulnerability, duplikasi di bawah ambang |
| 5 | Web Quality Gate | `vitest`, `tsc`, dan `build` hijau (kalau ada frontend) |
| 5.5 | E2E Regression Gate | skenario Playwright lolos |
| 6 | Build Image & Static musl Binary | image dan binary berhasil dibangun |
| 7 | Trivy Final Image Scan & SBOM | image akhir bersih, SBOM CycloneDX dihasilkan |
| 8 | Verify Checksums | artefak cocok dengan checksum yang tercatat |
| 9 | Push to Nexus & Verify Remote Digest | image benar-benar ada di registry, digest cocok |
| 10 | Deploy by Verified Digest | container jalan dengan **digest** itu, bukan tag |

## Gerbang versi aplikasi (stage 1b)

Pipeline membaca versi aplikasi dari satu sumber versi milik repo itu sendiri —
`package.json`, `pom.xml`, `pyproject.toml`, `Cargo.toml`, `*.csproj`, atau berkas
`VERSION` — lalu membandingkannya dengan versi yang dicatat build **sukses** terakhir
app yang sama (build gagal tidak pernah mencatat versi).

| Keadaan versi | Yang dilakukan build |
|---|---|
| Naik, atau versi pertama yang pernah terlihat | build penuh, tag rilis `v<versi>` didorong bersama tag build, deploy ke staging; promosi ke production tetap butuh persetujuannya sendiri |
| Sama | build dan deploy tetap jalan supaya perubahannya bisa diuji, tapi tidak ada tag rilis dan promosinya tetap diblokir |
| Tanpa berkas versi, atau manifest tanpa versi | dilaporkan `VERSI_STATUS=tiada` dan ditandai `.versi-skip`: dilewati dengan terang, tidak pernah dianggap lolos diam-diam |

Versi ikut tersimpan bersama bukti rilis, jadi `autore status` dan dashboard bisa
menjawab "staging sekarang versi berapa" tanpa membuka ledger.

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

## Stage 4b, 5, dan 5.5 hanya kalau relevan

Gerbang 4 khusus Rust (Clippy + job SAST Autore); gerbang 4b memindai aplikasinya
sendiri dan jalan setiap kali repo bukan repo Rust. Stack yang dicakup: .NET, Go,
Python, Node. Java belum dicakup dan mengatakannya, bukan berpura-pura lulus.

Aplikasi tanpa frontend melewati gerbang web dan E2E. Ringkasan build hanya menghitung
gerbang yang benar-benar jalan: gerbang yang di-skip disebut namanya (`dilewati: ...`),
tidak lagi dilipat ke angka `9/9` yang hardcode. Coverage sengaja belum ditegakkan di
gerbang 4b — aplikasi belum mengirim data coverage, dan gerbang yang merah karena alat
ukurnya belum dipasang adalah gerbang yang orang pelajari untuk diabaikan.

//! tanda tangan approval promosi production.
//!
//! Masalah yang ditutup: `PROMOTE_ACTOR` datang dari parameter job Jenkins, jadi
//! siapa pun yang bisa memicu job `<app>-promote` bisa mengaku sebagai orang lain
//! dan melewati gerbang empat mata. Sekarang API/CLI menandatangani
//! (release, pelaku, digest, port, path health) dengan kunci yang hanya dibaca
//! proses tepercaya; Jenkins memverifikasi tanda tangan itu sebelum deploy.
//!
//! Tanpa dependensi tambahan: SHA-256 dan HMAC diimplementasikan di sini, dengan
//! vektor uji dari FIPS 180-4 dan RFC 4231.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

const VERSI: &str = "v1";
/// Toleransi jam antara penanda tangan dan pemeriksa (detik).
const GESER_JAM: u64 = 120;
/// Umur maksimum token yang masih diterima (detik) — token kedaluwarsa tidak
/// bisa dipakai ulang untuk promosi lain di kemudian hari.
const UMUR_MAKS: u64 = 3600;

const K0: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/// SHA-256 atas byte apa pun.
pub fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let mut pesan = data.to_vec();
    let bit = (data.len() as u64).wrapping_mul(8);
    pesan.push(0x80);
    while pesan.len() % 64 != 56 {
        pesan.push(0);
    }
    pesan.extend_from_slice(&bit.to_be_bytes());

    for blok in pesan.chunks(64) {
        let mut w = [0u32; 64];
        for (i, potongan) in blok.chunks(4).enumerate() {
            w[i] = u32::from_be_bytes([potongan[0], potongan[1], potongan[2], potongan[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d) = (h[0], h[1], h[2], h[3]);
        let (mut e, mut f, mut g, mut hh) = (h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K0[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut hasil = [0u8; 32];
    for (i, nilai) in h.iter().enumerate() {
        hasil[i * 4..i * 4 + 4].copy_from_slice(&nilai.to_be_bytes());
    }
    hasil
}

/// HMAC-SHA256 (RFC 2104).
pub fn hmac_sha256(kunci: &[u8], pesan: &[u8]) -> [u8; 32] {
    let mut blok = [0u8; 64];
    if kunci.len() > 64 {
        blok[..32].copy_from_slice(&sha256(kunci));
    } else {
        blok[..kunci.len()].copy_from_slice(kunci);
    }
    let mut dalam = Vec::with_capacity(64 + pesan.len());
    let mut luar = Vec::with_capacity(64 + 32);
    for b in blok {
        dalam.push(b ^ 0x36);
        luar.push(b ^ 0x5c);
    }
    dalam.extend_from_slice(pesan);
    luar.extend_from_slice(&sha256(&dalam));
    sha256(&luar)
}

/// Hex huruf kecil.
pub fn hex(data: &[u8]) -> String {
    let mut teks = String::with_capacity(data.len() * 2);
    for b in data {
        teks.push_str(&format!("{b:02x}"));
    }
    teks
}

/// Muatan yang ditandatangani. Satu baris per field, urutan tetap, tanpa spasi
/// tambahan — Jenkins menyusunnya dari parameter job yang sudah divalidasi.
pub fn muatan(
    release_id: &str,
    actor: &str,
    digest: &str,
    container_port: u16,
    deploy_port: u16,
    health_path: &str,
) -> String {
    format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        release_id.trim(),
        actor.trim().to_lowercase(),
        digest.trim(),
        container_port,
        deploy_port,
        health_path.trim()
    )
}

/// Muatan rollback. Berbeda dari promosi: environment dan deployment target ikut
/// ditandatangani, dan ada penanda `rollback` di depan supaya token promosi tidak
/// bisa dipakai ulang untuk rollback (dan sebaliknya).
pub fn muatan_rollback(
    release_id: &str,
    actor: &str,
    environment: &str,
    deployment_id: &str,
    digest: &str,
    deploy_port: u16,
    health_path: &str,
) -> String {
    format!(
        "rollback\n{}\n{}\n{}\n{}\n{}\n{}\n{}",
        release_id.trim(),
        actor.trim().to_lowercase(),
        environment.trim(),
        deployment_id.trim(),
        digest.trim(),
        deploy_port,
        health_path.trim()
    )
}

/// Token = `v1:<kedaluwarsa>:<mac>`. MAC menutup versi, masa berlaku, dan muatan,
/// jadi token tidak bisa dipakai untuk release/digest/port lain.
pub fn buat_token(kunci: &[u8], muatan: &str, kedaluwarsa: u64) -> String {
    let isi = format!("{VERSI}\n{kedaluwarsa}\n{muatan}");
    format!(
        "{VERSI}:{kedaluwarsa}:{}",
        hex(&hmac_sha256(kunci, isi.as_bytes()))
    )
}

/// Periksa token terhadap muatan yang diharapkan. Menolak token kedaluwarsa,
/// token terlalu jauh di masa depan, versi asing, dan MAC yang tidak cocok.
pub fn periksa_token(kunci: &[u8], muatan: &str, token: &str, sekarang: u64) -> Result<(), String> {
    let bagian: Vec<&str> = token.trim().split(':').collect();
    if bagian.len() != 3 || bagian[0] != VERSI {
        return Err("token approval tidak dikenali (harus v1:<kedaluwarsa>:<mac>)".into());
    }
    let kedaluwarsa: u64 = bagian[1]
        .parse()
        .map_err(|_| "masa berlaku token approval bukan angka".to_string())?;
    if kedaluwarsa + GESER_JAM < sekarang {
        return Err("token approval sudah kedaluwarsa".into());
    }
    if kedaluwarsa > sekarang + UMUR_MAKS + GESER_JAM {
        return Err("token approval berlaku terlalu lama; buat ulang".into());
    }
    let diharap = buat_token(kunci, muatan, kedaluwarsa);
    let (a, b) = (diharap.as_bytes(), token.trim().as_bytes());
    if a.len() != b.len() {
        return Err("tanda tangan approval tidak cocok".into());
    }
    let mut beda = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        beda |= x ^ y;
    }
    if beda != 0 {
        return Err("tanda tangan approval tidak cocok".into());
    }
    Ok(())
}

/// Detik sejak epoch.
pub fn sekarang() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Baca kunci HMAC dari berkas (mis. `/etc/autore/approval.key`).
/// Minimal 32 byte supaya kunci pendek tidak lolos tanpa disadari.
pub fn baca_kunci(path: &Path) -> Result<Vec<u8>, String> {
    let isi = std::fs::read(path).map_err(|e| {
        format!(
            "kunci approval tidak bisa dibaca di {}: {e}",
            path.display()
        )
    })?;
    let kunci: Vec<u8> = isi
        .into_iter()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if kunci.len() < 32 {
        return Err(format!(
            "kunci approval di {} terlalu pendek ({} byte, minimal 32)",
            path.display(),
            kunci.len()
        ));
    }
    Ok(kunci)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KUNCI: &[u8] = b"kunci-uji-yang-panjangnya-lebih-dari-32-byte";

    fn muatan_uji() -> String {
        muatan(
            "tes-initt:0123456789abcdef0123456789abcdef01234567:7",
            "Admin.Dua",
            "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            8080,
            8154,
            "/health",
        )
    }

    #[test]
    fn sha256_cocok_vektor_fips() {
        assert_eq!(
            hex(&sha256(b"")),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            hex(&sha256(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            hex(&sha256(
                b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"
            )),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
    }

    #[test]
    fn hmac_cocok_vektor_rfc4231() {
        assert_eq!(
            hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
        let kunci_panjang = [0xaa_u8; 131];
        assert_eq!(
            hex(&hmac_sha256(
                &kunci_panjang,
                b"Test Using Larger Than Block-Size Key - Hash Key First"
            )),
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
    }

    #[test]
    fn token_bulat_bolak_balik() {
        let m = muatan_uji();
        let t = buat_token(KUNCI, &m, sekarang() + 300);
        assert!(periksa_token(KUNCI, &m, &t, sekarang()).is_ok());
    }

    #[test]
    fn token_menolak_pelaku_berbeda() {
        let m = muatan_uji();
        let t = buat_token(KUNCI, &m, sekarang() + 300);
        let lain = muatan(
            "tes-initt:0123456789abcdef0123456789abcdef01234567:7",
            "orang-lain",
            "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            8080,
            8154,
            "/health",
        );
        let err = periksa_token(KUNCI, &lain, &t, sekarang()).unwrap_err();
        assert!(err.contains("tidak cocok"), "{err}");
    }

    #[test]
    fn token_menolak_digest_atau_port_berbeda() {
        let m = muatan_uji();
        let t = buat_token(KUNCI, &m, sekarang() + 300);
        let digest_lain = muatan(
            "tes-initt:0123456789abcdef0123456789abcdef01234567:7",
            "Admin.Dua",
            "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
            8080,
            8154,
            "/health",
        );
        assert!(periksa_token(KUNCI, &digest_lain, &t, sekarang()).is_err());
        let port_lain = muatan(
            "tes-initt:0123456789abcdef0123456789abcdef01234567:7",
            "Admin.Dua",
            "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            8080,
            9999,
            "/health",
        );
        assert!(periksa_token(KUNCI, &port_lain, &t, sekarang()).is_err());
    }

    #[test]
    fn token_kedaluwarsa_ditolak() {
        let m = muatan_uji();
        let t = buat_token(KUNCI, &m, 1_000);
        let err = periksa_token(KUNCI, &m, &t, 100_000).unwrap_err();
        assert!(err.contains("kedaluwarsa"), "{err}");
    }

    #[test]
    fn token_berlaku_terlalu_lama_ditolak() {
        let m = muatan_uji();
        let t = buat_token(KUNCI, &m, sekarang() + 86_400);
        let err = periksa_token(KUNCI, &m, &t, sekarang()).unwrap_err();
        assert!(err.contains("terlalu lama"), "{err}");
    }

    #[test]
    fn token_rusak_ditolak() {
        let m = muatan_uji();
        let t = buat_token(KUNCI, &m, sekarang() + 300);
        // Karakter terakhir WAJIB diganti dengan yang berbeda: menempelkan "0"
        // apa adanya membuat tes lulus secara kebetulan setiap kali tanda tangan
        // memang berakhir dengan "0" (1 dari 16 percobaan), dan CI jadi merah
        // acak tanpa ada perilaku yang berubah.
        let akhir = t.chars().last().expect("token tidak kosong");
        let pengganti = if akhir == '0' { '1' } else { '0' };
        let rusak = format!("{}{}", &t[..t.len() - akhir.len_utf8()], pengganti);
        assert_ne!(rusak, t);
        assert!(periksa_token(KUNCI, &m, &rusak, sekarang()).is_err());
        assert!(periksa_token(KUNCI, &m, "bukan-token", sekarang()).is_err());
        assert!(periksa_token(
            b"kunci-lain-yang-juga-panjangnya-32byte",
            &m,
            &t,
            sekarang()
        )
        .is_err());
    }

    #[test]
    fn kunci_pendek_ditolak() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("approval.key");
        std::fs::write(&path, b"pendek\n").unwrap();
        let err = baca_kunci(&path).unwrap_err();
        assert!(err.contains("terlalu pendek"), "{err}");
    }

    #[test]
    fn kunci_dibaca_dari_berkas_dengan_spasi() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("approval.key");
        std::fs::write(&path, b"0123456789abcdef0123456789abcdef\n").unwrap();
        assert_eq!(baca_kunci(&path).unwrap().len(), 32);
    }
}

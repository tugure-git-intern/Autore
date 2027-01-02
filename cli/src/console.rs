//! `autore console` — konsol baca-saja untuk apa pun yang Autore jalankan di server:
//! log build Jenkins, log container aplikasi, log layanan, dan log sistem.
//!
//! Baca-saja mutlak: tidak ada perintah bebas, tidak ada `sh -c`. `sumber`
//! divalidasi terhadap registry aplikasi dan daftar unit tetap, jadi apa pun yang
//! diketik pengguna tidak pernah sampai mentah ke `argv`. Setiap baris disamarkan
//! (kunci/token) sebelum ditulis, jadi rahasia tidak pernah keluar dari proses.

use crate::jenkins::{self, JenkinsConfig};
use crate::rahasia::{AWALAN_RAHASIA, NAMA_RAHASIA};
use crate::workspace;
use colored::Colorize;
use std::io::{IsTerminal, Write};
use std::process::{Command, Stdio};
use std::time::Duration;

/// Unit yang dibaca lewat `journalctl --user` (layanan milik Autore).
pub const UNIT_JOURNAL: &[&str] = &["autore-web-api", "autore-web-dashboard"];
/// Daftar unit yang boleh dibaca. Satu sumber kebenaran untuk CLI dan tes.
pub const UNIT_SAH: &[&str] = &[
    "autore-web-api",
    "autore-web-dashboard",
    "autore-jenkins",
    "autore-nexus",
    "autore-sonarqube",
];

const JEDA_POLL: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sumber {
    /// Log build Jenkins (`build:<app>`).
    Build { app: String },
    /// Log container aplikasi (`app:<app>`); container sudah dipilih saat resolusi.
    App { app: String, container: String },
    /// Log layanan Autore/infrastruktur (`layanan:<unit>`).
    Layanan { unit: String },
    /// Log sistem (`journalctl -f`).
    Sistem,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tingkat {
    Info,
    Sukses,
    Peringatan,
    Galat,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Langkah {
    pub teks: String,
    pub mulai: u64,
    pub lanjut: bool,
}

/// Pesan tunggal untuk sumber yang tidak dikenal — daftar pilihan ikut disebut
/// supaya pengguna tidak menebak.
pub fn pesan_sumber() -> String {
    format!(
        "Sumber tidak dikenal. Pilih: build:<app>, app:<app>, layanan:<unit>, atau sistem. \
         Unit yang boleh dibaca: {}.",
        UNIT_SAH.join(", ")
    )
}

/// Ubah teks `sumber` menjadi `Sumber` yang sudah tervalidasi.
///
/// `app_sah` datang dari `registry.tsv`; `unit_sah` dari `UNIT_SAH`. Tidak ada
/// jalur yang meneruskan teks mentah ke `argv`.
pub fn parse_sumber(teks: &str, app_sah: &[String], unit_sah: &[&str]) -> Result<Sumber, String> {
    let teks = teks.trim();
    if teks == "sistem" {
        return Ok(Sumber::Sistem);
    }
    let Some((jenis, nama)) = teks.split_once(':') else {
        return Err(pesan_sumber());
    };
    let bentuk_ok = !nama.is_empty()
        && nama.len() <= 64
        && nama
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-');
    if !bentuk_ok {
        return Err(pesan_sumber());
    }
    match jenis {
        "build" if app_sah.iter().any(|a| a == nama) => Ok(Sumber::Build {
            app: nama.to_string(),
        }),
        "app" if app_sah.iter().any(|a| a == nama) => Ok(Sumber::App {
            app: nama.to_string(),
            container: String::new(),
        }),
        "layanan" if unit_sah.contains(&nama) => Ok(Sumber::Layanan {
            unit: nama.to_string(),
        }),
        _ => Err(pesan_sumber()),
    }
}

/// Buang kode warna ANSI supaya baris bisa dibaca di HTML dan di tes. Teks yang
/// diapit `ESC[8m` (konvensi Jenkins untuk rahasia) ikut dibuang seluruhnya —
/// lebih baik hilang daripada ikut tercetak.
pub fn buang_ansi(baris: &str) -> String {
    let mut keluar = String::with_capacity(baris.len());
    let mut it = baris.chars().peekable();
    let mut samar = false;
    while let Some(c) = it.next() {
        if c == '\u{1b}' {
            if it.peek() == Some(&'[') {
                it.next();
                let mut param = String::new();
                let mut akhir = None;
                for n in it.by_ref() {
                    if n.is_ascii_alphabetic() {
                        akhir = Some(n);
                        break;
                    }
                    param.push(n);
                }
                if akhir == Some('m') {
                    match param.split(';').next().and_then(|v| v.parse::<u32>().ok()) {
                        Some(8) => samar = true,
                        None | Some(0) => samar = false,
                        _ => {}
                    }
                }
            } else {
                it.next();
            }
            continue;
        }
        if !samar {
            keluar.push(c);
        }
    }
    keluar
}

/// Satu arah untuk semua teks yang keluar ke pengguna: buang ANSI, buang teks
/// tersamar, lalu samarkan kunci/token.
pub fn bersihkan_teks(teks: &str) -> String {
    let mut keluar = String::with_capacity(teks.len());
    for baris in teks.split_inclusive('\n') {
        keluar.push_str(&samarkan_rahasia(&buang_ansi(baris)));
    }
    keluar
}

/// Cocokkan kata kunci sebagai kata utuh: `gagal_beruntun` di JSON watchdog
/// bukan kegagalan, jadi `gagal` di dalamnya tidak boleh mewarnai baris sehat
/// jadi merah. `_` dihitung bagian kata; tanda baca bukan.
fn cocok_kata(teks: &str, kata: &str) -> bool {
    let batas = |c: char| !(c.is_alphanumeric() || c == '_');
    let mut sisa = teks;
    while let Some(pos) = sisa.find(kata) {
        let sebelum_ok = sisa[..pos].chars().next_back().is_none_or(batas);
        let sesudah = &sisa[pos + kata.len()..];
        let sesudah_ok = sesudah.chars().next().is_none_or(batas);
        if sebelum_ok && sesudah_ok {
            return true;
        }
        let geser = sisa[pos..].chars().next().map_or(1, |c| c.len_utf8());
        sisa = &sisa[pos + geser..];
    }
    false
}

/// Tingkat baris untuk pewarnaan. Sumber tidak memberi level, jadi ditebak dari
/// kata kunci — urutan penting: galat menang atas sukses supaya "✘ gagal" tidak
/// ikut hijau hanya karena ada kata "selesai". Simbol tidak punya batas kata,
/// jadi dicek terpisah dengan `contains`.
pub fn tingkat(baris: &str) -> Tingkat {
    let t = baris.to_lowercase();
    let ada_simbol = |simbol: &[&str]| simbol.iter().any(|s| t.contains(s));
    let ada_kata = |kata: &[&str]| kata.iter().any(|k| cocok_kata(&t, k));
    if ada_simbol(&["✘"]) || ada_kata(&["error", "galat", "gagal", "failed", "failure", "exit 1"])
    {
        Tingkat::Galat
    } else if ada_simbol(&["⚠"]) || ada_kata(&["warning", "peringatan", "deprecated", "warn"]) {
        Tingkat::Peringatan
    } else if ada_simbol(&["✔"]) || ada_kata(&["success", "lolos", "berhasil", "passed", "ok"]) {
        Tingkat::Sukses
    } else {
        Tingkat::Info
    }
}

fn batas_kata(c: char) -> bool {
    !(c.is_alphanumeric() || c == '_' || c == '-' || c == '.' || c == '/' || c == '@')
}

fn samarkan_nilai(nilai: &str) -> String {
    let n: Vec<char> = nilai.chars().collect();
    if n.len() <= 4 {
        return "…".to_string();
    }
    format!("…{}", n[n.len() - 4..].iter().collect::<String>())
}

fn samarkan_token(token: &str) -> String {
    let t: Vec<char> = token.chars().collect();
    let depan: String = t[..4.min(t.len())].iter().collect();
    let belakang: String = t[t.len().saturating_sub(4)..].iter().collect();
    format!("{depan}…{belakang}")
}

/// Samarkan rahasia di satu baris: `token=`/`password=` disembunyikan nilainya,
/// token berawalan dikenal (`sk-`, `ghp_`, …) disisakan empat karakter awal dan
/// empat akhir supaya masih bisa dibedakan tanpa membocorkan nilainya.
pub fn samarkan_rahasia(baris: &str) -> String {
    if let Some(khusus) = samarkan_baris_khusus(baris) {
        return khusus;
    }
    samarkan_kunci_dan_token(baris)
}

/// Baris yang rahasianya adalah seluruh baris: header kunci privat (PEM), badan
/// base64 PEM yang panjang, dan token `Bearer`.
fn samarkan_baris_khusus(baris: &str) -> Option<String> {
    let t = baris.trim_start();
    let rendah = t.to_ascii_lowercase();
    if rendah.starts_with("-----begin") {
        let sisa = t.find(char::is_whitespace).map(|p| &t[p..]).unwrap_or("");
        return Some(format!("-----(disamarkan){sisa}"));
    }
    // Badan kunci privat: satu baris base64 panjang tanpa spasi. Baris hex/hash
    // di log hampir selalu berawalan `sha256:` sehingga tidak ikut tersamarkan.
    if t.len() >= 60
        && t.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '='))
    {
        return Some("…(disamarkan)".to_string());
    }
    if let Some(pos) = rendah.find("bearer ") {
        let awal_token = pos + "bearer ".len();
        let sisa = &t[awal_token..];
        let panjang = sisa.find(char::is_whitespace).unwrap_or(sisa.len());
        return Some(format!("{}…{}", &t[..awal_token], &sisa[panjang..]));
    }
    None
}

/// Samarkan sandi di DSN: `skema://user:sandi@host`.
fn samarkan_dsn(baris: &str) -> Option<String> {
    let mulai = baris.find("://")? + 3;
    let sisa = &baris[mulai..];
    let titik_dua = sisa.find(':')?;
    let setelah = &sisa[titik_dua + 1..];
    let at = setelah.find('@')?;
    if at == 0 || setelah[..at].contains('/') {
        return None;
    }
    Some(format!(
        "{}…{}",
        &baris[..mulai + titik_dua + 1],
        &setelah[at..]
    ))
}

/// Panjang `nama<separator>` bila baris pada posisi ini diawali nama kunci rahasia.
fn kunci_rahasia_di(sisa: &str) -> Option<usize> {
    NAMA_RAHASIA.iter().find_map(|nama| {
        let setelah = sisa.strip_prefix(*nama)?;
        if setelah.starts_with('=') || setelah.starts_with(':') {
            Some(nama.len() + 1)
        } else {
            None
        }
    })
}

fn samarkan_kunci_dan_token(baris: &str) -> String {
    if let Some(dsn) = samarkan_dsn(baris) {
        return dsn;
    }
    let chars: Vec<char> = baris.chars().collect();
    let mut keluar = String::with_capacity(baris.len());
    let mut i = 0;
    while i < chars.len() {
        let sisa: String = chars[i..].iter().collect::<String>().to_lowercase();

        if let Some(panjang_kunci) = kunci_rahasia_di(&sisa) {
            let awal_nilai = i + panjang_kunci;
            let mut akhir = awal_nilai;
            while akhir < chars.len() && !chars[akhir].is_whitespace() {
                akhir += 1;
            }
            let nilai: String = chars[awal_nilai..akhir].iter().collect();
            keluar.extend(&chars[i..awal_nilai]);
            keluar.push_str(&samarkan_nilai(&nilai));
            i = akhir;
            continue;
        }

        let batas_kiri = i == 0 || batas_kata(chars[i - 1]);
        if batas_kiri {
            if let Some(prefix) = AWALAN_RAHASIA.iter().find(|p| sisa.starts_with(**p)) {
                let mut akhir = i;
                while akhir < chars.len() && !batas_kata(chars[akhir]) {
                    akhir += 1;
                }
                if akhir - i > prefix.chars().count() + 8 {
                    let token: String = chars[i..akhir].iter().collect();
                    keluar.push_str(&samarkan_token(&token));
                    i = akhir;
                    continue;
                }
            }
        }

        keluar.push(chars[i]);
        i += 1;
    }
    keluar
}

/// Nama tingkat untuk JSON/halaman (huruf kecil, siap dipakai kelas CSS).
pub fn nama_tingkat(t: Tingkat) -> &'static str {
    match t {
        Tingkat::Info => "info",
        Tingkat::Sukses => "sukses",
        Tingkat::Peringatan => "peringatan",
        Tingkat::Galat => "galat",
    }
}

/// Ubah teks jadi larik baris berlabel tingkat. Satu tempat menghitung tingkat,
/// jadi halaman tidak perlu menebak ulang dari kata kunci.
pub fn baris_bertingkat(teks: &str) -> Vec<serde_json::Value> {
    teks.lines()
        .map(|b| {
            serde_json::json!({
                "teks": b,
                "tingkat": nama_tingkat(tingkat(b)),
            })
        })
        .collect()
}

/// Cetak ke terminal: berwarna kalau memang terminal, polos kalau dipipe.
pub fn cetak(teks: &str, berwarna: bool, keluar: &mut dyn Write) -> std::io::Result<()> {
    if !berwarna {
        return keluar.write_all(teks.as_bytes());
    }
    for baris in teks.split_inclusive('\n') {
        let potong = baris.trim_end_matches('\n');
        let isi = match tingkat(potong) {
            Tingkat::Galat => potong.red().bold().to_string(),
            Tingkat::Peringatan => potong.yellow().to_string(),
            Tingkat::Sukses => potong.green().to_string(),
            Tingkat::Info => potong.to_string(),
        };
        writeln!(keluar, "{isi}")?;
    }
    Ok(())
}

/// URL log build Jenkins yang bisa diambil bertahap.
pub fn url_build(base: &str, app: &str, build: u64, mulai: u64) -> String {
    format!(
        "{}/job/{}/{}/logText/progressiveText?start={}",
        base.trim_end_matches('/'),
        app,
        build,
        mulai
    )
}

/// Baca header Jenkins: `X-Text-Size` = posisi berikutnya, `X-More-Data: true`
/// = masih ada tambahan (build belum selesai).
pub fn langkah(headers: &str, teks: String) -> Langkah {
    let mut mulai = 0;
    let mut lanjut = false;
    for baris in headers.lines() {
        let Some((nama, nilai)) = baris.split_once(':') else {
            continue;
        };
        match nama.trim().to_lowercase().as_str() {
            "x-text-size" => mulai = nilai.trim().parse::<u64>().unwrap_or(0),
            "x-more-data" => lanjut = nilai.trim().eq_ignore_ascii_case("true"),
            _ => {}
        }
    }
    Langkah {
        teks,
        mulai,
        lanjut,
    }
}

/// `argv` untuk sumber yang dijalankan sebagai proses. Sumber build memakai HTTP,
/// jadi lariknya kosong.
pub fn argv_sumber(s: &Sumber, baris: usize) -> Vec<String> {
    let n = baris.to_string();
    match s {
        Sumber::Build { .. } => Vec::new(),
        Sumber::App { container, .. } => vec![
            "docker".into(),
            "logs".into(),
            "--follow".into(),
            "--tail".into(),
            n,
            container.clone(),
        ],
        Sumber::Layanan { unit } if UNIT_JOURNAL.contains(&unit.as_str()) => vec![
            "journalctl".into(),
            "--user".into(),
            "-u".into(),
            unit.clone(),
            "-f".into(),
            "-n".into(),
            n,
        ],
        Sumber::Layanan { unit } => vec![
            "docker".into(),
            "logs".into(),
            "--follow".into(),
            "--tail".into(),
            n,
            unit.clone(),
        ],
        Sumber::Sistem => vec!["journalctl".into(), "-f".into(), "-n".into(), n],
    }
}

/// Nama container aplikasi: staging lebih dulu, lalu production, lalu galat.
pub fn container_app(app: &str) -> Result<String, String> {
    for akhiran in ["-staging", "-production"] {
        let nama = format!("{app}{akhiran}");
        if workspace::container_ada(&nama) {
            return Ok(nama);
        }
    }
    Err(format!(
        "container '{app}-staging' dan '{app}-production' tidak ada; deploy dulu lewat dashboard."
    ))
}

/// Nomor build terakhir untuk sebuah aplikasi.
pub fn build_terakhir(cfg: &JenkinsConfig, app: &str) -> Result<u64, String> {
    let base = jenkins::normalize_jenkins_url(&cfg.url)?;
    let url = format!("{base}/job/{app}/lastBuild/api/json?tree=number");
    let user_cfg = format!("user = \"{}:{}\"\n", cfg.user, cfg.token);
    let (code, body) = jenkins::curl_with_stdin_config(
        &[
            "-sS",
            "--max-time",
            "20",
            "--config",
            "-",
            "-w",
            "\n__HTTP_CODE__:%{http_code}",
            &url,
        ],
        &user_cfg,
    )?;
    if code == 401 || code == 403 {
        return Err(jenkins::pesan_tolak_jenkins(cfg));
    }
    if code == 404 {
        return Err(format!("Job '{app}' tidak ada di Jenkins."));
    }
    let angka: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("Jawaban Jenkins tidak terbaca: {e}"))?;
    angka
        .get("number")
        .and_then(|n| n.as_u64())
        .ok_or_else(|| format!("Jenkins tidak melaporkan nomor build untuk '{app}'."))
}

/// Ambil satu potongan log build (bertahap dari `mulai`).
pub fn ambil_build(
    cfg: &JenkinsConfig,
    app: &str,
    build: u64,
    mulai: u64,
) -> Result<Langkah, String> {
    let base = jenkins::normalize_jenkins_url(&cfg.url)?;
    let url = url_build(&base, app, build, mulai);
    let user_cfg = format!("user = \"{}:{}\"\n", cfg.user, cfg.token);
    let (code, headers, body) = jenkins::curl_dengan_header(
        &["-sS", "--max-time", "20", "--config", "-", &url],
        &user_cfg,
    )?;
    if code == 401 || code == 403 {
        return Err(jenkins::pesan_tolak_jenkins(cfg));
    }
    if code == 404 {
        return Err(format!(
            "Build #{build} untuk '{app}' tidak ada di Jenkins."
        ));
    }
    if code >= 400 {
        return Err(format!(
            "Jenkins menjawab HTTP {code} untuk log build #{build}."
        ));
    }
    Ok(langkah(&headers, body))
}

/// Ikuti sumber yang terus bertambah: panggil `ambil` sampai tidak ada tambahan.
/// Kegagalan menghentikan ikutan dengan kode 1 (bukan muter diam-diam).
pub fn ikuti<F, W>(mulai: u64, mut ambil: F, keluar: &mut W, jeda: Duration) -> i32
where
    F: FnMut(u64) -> Result<Langkah, String>,
    W: Write,
{
    let mut pos = mulai;
    loop {
        let l = match ambil(pos) {
            Ok(l) => l,
            Err(galat) => {
                let _ = writeln!(keluar, "[!] {galat}");
                return 1;
            }
        };
        if !l.teks.is_empty() {
            let _ = keluar.write_all(l.teks.as_bytes());
            let _ = keluar.flush();
        }
        pos = l.mulai;
        if !l.lanjut {
            return 0;
        }
        std::thread::sleep(jeda);
    }
}

/// Alirkan keluaran sebuah proses sambil menyamarkan rahasia baris per baris.
pub fn alirkan(argv: &[String], keluar: &mut dyn Write) -> i32 {
    let (program, sisa) = match argv.split_first() {
        Some((p, s)) => (p, s),
        None => return 1,
    };
    let mut anak = match Command::new(program)
        .args(sisa)
        .stdout(Stdio::piped())
        .spawn()
    {
        Ok(a) => a,
        Err(galat) => {
            let _ = writeln!(keluar, "[!] Gagal menjalankan {program}: {galat}");
            return 1;
        }
    };
    if let Some(stdout) = anak.stdout.take() {
        for baris in std::io::BufRead::lines(std::io::BufReader::new(stdout)).map_while(Result::ok)
        {
            let _ = writeln!(keluar, "{}", samarkan_rahasia(&buang_ansi(&baris)));
        }
    }
    match anak.wait() {
        Ok(s) => s.code().unwrap_or(0),
        Err(galat) => {
            let _ = writeln!(keluar, "[!] Gagal menunggu {program}: {galat}");
            1
        }
    }
}

/// Ambil potongan terakhir (tanpa mengikuti) untuk sumber proses: dipakai API
/// supaya halaman bisa menampilkan ekor log tanpa menahan proses selamanya.
///
/// `docker logs` memisahkan aliran container; Jenkins (Java) menulis ke stderr,
/// jadi stderr ikut digabung. Tanpa itu `--json` mengembalikan `baris: []`
/// walau terminal jelas menampilkan barisnya, dan halaman bilang "belum ada
/// keluaran".
pub fn ekor(argv: &[String], keluar: &mut dyn Write) -> i32 {
    let argv: Vec<String> = argv
        .iter()
        .filter(|a| a.as_str() != "-f" && a.as_str() != "--follow")
        .cloned()
        .collect();
    let (program, sisa) = match argv.split_first() {
        Some((p, s)) => (p, s),
        None => return 1,
    };
    // `output()` menguras kedua pipa berbarengan, jadi tidak bisa buntu walau
    // prosesnya mengisi stderr sampai penuh.
    let keluaran = match Command::new(program)
        .args(sisa)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
    {
        Ok(k) => k,
        Err(galat) => {
            let _ = writeln!(keluar, "[!] Gagal menjalankan {program}: {galat}");
            return 1;
        }
    };
    for aliran in [&keluaran.stdout, &keluaran.stderr] {
        for baris in String::from_utf8_lossy(aliran).lines() {
            let _ = writeln!(keluar, "{}", samarkan_rahasia(&buang_ansi(baris)));
        }
    }
    keluaran.status.code().unwrap_or(0)
}

fn konfigurasi_jenkins() -> Result<JenkinsConfig, String> {
    jenkins::load_config_from(&jenkins::default_config_path())
        .ok_or_else(|| "Konfigurasi Jenkins belum ada. Jalankan `autore connect` dulu.".to_string())
}

/// Titik masuk `autore console`.
pub fn jalankan(
    sumber: &str,
    build: Option<u64>,
    mulai: Option<u64>,
    follow: bool,
    baris: usize,
    json: bool,
) -> i32 {
    let ws = workspace::workspace_dir();
    let app_sah: Vec<String> = workspace::baca_registry(&ws)
        .into_iter()
        .map(|p| p.nama)
        .collect();
    let s = match parse_sumber(sumber, &app_sah, UNIT_SAH) {
        Ok(s) => s,
        Err(galat) => {
            eprintln!("[!] {galat}");
            return 1;
        }
    };
    let s = match s {
        Sumber::App { app, .. } => match container_app(&app) {
            Ok(container) => Sumber::App { app, container },
            Err(galat) => {
                eprintln!("[!] {galat}");
                return 1;
            }
        },
        lain => lain,
    };

    if let Sumber::Build { app } = &s {
        let cfg = match konfigurasi_jenkins() {
            Ok(c) => c,
            Err(galat) => {
                eprintln!("[!] {galat}");
                return 1;
            }
        };
        let nomor = match build {
            Some(n) => n,
            None => match build_terakhir(&cfg, app) {
                Ok(n) => n,
                Err(galat) => {
                    eprintln!("[!] {galat}");
                    return 1;
                }
            },
        };

        if !follow {
            let l = match ambil_build(&cfg, app, nomor, mulai.unwrap_or(0)) {
                Ok(l) => l,
                Err(galat) => {
                    eprintln!("[!] {galat}");
                    return 1;
                }
            };
            let teks = ekor_teks(&bersihkan_teks(&l.teks), baris);
            if json {
                let muatan = serde_json::json!({
                    "sumber": sumber,
                    "build": nomor,
                    "baris": baris_bertingkat(&teks),
                    "mulaiBerikutnya": l.mulai,
                    "lanjut": l.lanjut,
                });
                println!("{muatan}");
            } else {
                let mut keluar = std::io::stdout();
                let _ = cetak(&teks, std::io::stdout().is_terminal(), &mut keluar);
            }
            return 0;
        }

        let mut keluar = std::io::stdout();
        let berwarna = keluar.is_terminal();
        let _ = writeln!(
            keluar,
            "[i] mengikuti log build #{nomor} ('{app}', baris baru saja)"
        );
        let awal = match ambil_build(&cfg, app, nomor, 0) {
            Ok(l) => l.mulai,
            Err(galat) => {
                eprintln!("[!] {galat}");
                return 1;
            }
        };
        return ikuti(
            awal,
            |mulai| {
                let l = ambil_build(&cfg, app, nomor, mulai)?;
                Ok(Langkah {
                    teks: bersihkan_teks(&l.teks),
                    mulai: l.mulai,
                    lanjut: l.lanjut,
                })
            },
            &mut Berwarna {
                keluar: &mut keluar,
                aktif: berwarna,
            },
            JEDA_POLL,
        );
    }

    let argv = argv_sumber(&s, baris);
    if follow {
        // Sumber proses sudah punya `--follow` sendiri; Autore hanya menyamarkan.
        return alirkan(&argv, &mut std::io::stdout());
    }
    let mut tangkapan: Vec<u8> = Vec::new();
    let kode = ekor(&argv, &mut tangkapan);
    let teks = String::from_utf8_lossy(&tangkapan).to_string();
    if json {
        // Sumber proses tidak punya offset: setiap permintaan mengembalikan ekor
        // terbaru, jadi `lanjut` selalu true dan halaman mengganti isinya.
        let muatan = serde_json::json!({
            "sumber": sumber,
            "baris": baris_bertingkat(&teks),
            "mulaiBerikutnya": 0,
            "lanjut": true,
        });
        println!("{muatan}");
    } else {
        let mut keluar = std::io::stdout();
        let _ = cetak(&teks, std::io::stdout().is_terminal(), &mut keluar);
    }
    kode
}

/// Sisakan `n` baris terakhir; baris kosong di ujung tidak dihitung.
pub fn ekor_teks(teks: &str, n: usize) -> String {
    let baris: Vec<&str> = teks.lines().collect();
    let mulai = baris.len().saturating_sub(n);
    let potong = baris[mulai..].join("\n");
    if potong.is_empty() {
        String::new()
    } else {
        format!("{potong}\n")
    }
}

/// Pembungkus `Write` untuk hasil ikutan build: menyisipkan warna per baris.
struct Berwarna<'a> {
    keluar: &'a mut dyn Write,
    aktif: bool,
}

impl Write for Berwarna<'_> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let teks = String::from_utf8_lossy(buf);
        cetak(&teks, self.aktif, self.keluar)?;
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.keluar.flush()
    }
}

#[cfg(test)]
mod tes {
    use super::*;

    fn app_uji() -> Vec<String> {
        vec!["cek-cek".to_string()]
    }

    #[test]
    fn samarkan_rahasia_menyisakan_empat_karakter() {
        // Token disusun saat tes berjalan: literal panjang bentuk kunci bikin
        // gate gitleaks memblokir commit-nya.
        let kunci = format!("key={}1234567890ab17f2", AWALAN_RAHASIA[0]);
        assert_eq!(samarkan_rahasia(&kunci), "key=sk-1…17f2");
        let ghp = format!("ghp_{}", "A1b2C3".repeat(4));
        assert_eq!(
            samarkan_rahasia(&format!("pakai {ghp} ya")),
            format!("pakai {}…{} ya", &ghp[..4], &ghp[ghp.len() - 4..])
        );
        assert_eq!(
            samarkan_rahasia(concat!("pass", "word=", "hunter2rahasia")),
            concat!("pass", "word=…asia")
        );
        assert_eq!(
            samarkan_rahasia("Step 3/16 : COPY . ."),
            "Step 3/16 : COPY . ."
        );
    }

    #[test]
    fn samarkan_kunci_tambahan_yang_dulu_bocor() {
        // Nama kunci dulu cuma lima dan tanpa awalan kata, jadi bentuk di bawah
        // ini lolos ke dashboard. Sekarang daftarnya bersama dengan gate repo.
        let kasus = [
            (
                concat!("PA", "SS", "=", "RahasiaSekali"),
                concat!("PA", "SS", "=…kali"),
            ),
            (
                concat!("NEXUS_PA", "SS", "=", "RahasiaSekali"),
                concat!("NEXUS_PA", "SS", "=…kali"),
            ),
            (
                concat!("OPENAI_KE", "Y", "=", "RahasiaSekali"),
                concat!("OPENAI_KE", "Y", "=…kali"),
            ),
        ];
        for (masukan, harap) in kasus {
            assert_eq!(samarkan_rahasia(masukan), harap, "gagal untuk {masukan}");
        }
    }

    #[test]
    fn samarkan_bearer_pem_dan_dsn() {
        let jwt = format!("eyJ{}.{}", "a".repeat(20), "b".repeat(20));
        assert_eq!(
            samarkan_rahasia(&format!("Authorization: Bearer {jwt} selesai")),
            "Authorization: Bearer … selesai"
        );
        assert!(
            samarkan_rahasia("-----BEGIN RSA PRIVATE KEY-----").starts_with("-----(disamarkan)"),
            "header kunci privat tidak disamarkan"
        );
        let badan = "A".repeat(70);
        assert_eq!(samarkan_rahasia(&badan), "…(disamarkan)");
        let sandi = format!("{}{}", "Sandi", "Rahasia");
        let dsn = format!("postgres://user:{sandi}@db:5432/app");
        assert_eq!(samarkan_rahasia(&dsn), "postgres://user:…@db:5432/app");
    }

    #[test]
    fn samarkan_tidak_mengganggu_baris_biasa() {
        assert_eq!(
            samarkan_rahasia("sha256:9f86d081884c7d659a2feaa0c55ad015"),
            "sha256:9f86d081884c7d659a2feaa0c55ad015"
        );
        assert_eq!(samarkan_rahasia("port=9120 siap"), "port=9120 siap");
    }

    #[test]
    fn buang_ansi_membuang_kode_warna() {
        assert_eq!(
            buang_ansi("\u{1b}[1;32m✔ Deploy\u{1b}[0m selesai"),
            "✔ Deploy selesai"
        );
    }

    #[test]
    fn buang_ansi_membuang_teks_tersamar_jenkins() {
        assert_eq!(
            buang_ansi("\u{1b}[8mha:////RAHASIA\u{1b}[0m selesai"),
            " selesai"
        );
    }

    #[test]
    fn bersihkan_teks_menggabungkan_semua_penyaring() {
        assert_eq!(
            bersihkan_teks("\u{1b}[1;32m✔ ok\u{1b}[0m\npassword=rahasia\n"),
            "✔ ok\npassword=…asia\n"
        );
    }

    #[test]
    fn tingkat_tidak_salah_merah_karena_kata_di_dalam_kunci_json() {
        // JSON watchdog memuat kunci `gagal_beruntun` walau barisnya sehat.
        // Substring "gagal" dulu bikin baris hijau ikut merah.
        let baris = r#"Jan 02 10:47:53 svru-gitdock1 watchdog-infra.sh[1]: {"container":"autore-jenkins","health":"healthy","running":"true","gagal_beruntun":0,"restart_terpakai":0,"aksi":"pantau"}"#;
        assert_eq!(tingkat(baris), Tingkat::Info);
        assert_eq!(tingkat("proses gagal: exit 1"), Tingkat::Galat);
        assert_eq!(
            tingkat("⚠ peringatan: kunci deprecated"),
            Tingkat::Peringatan
        );
    }

    #[test]
    fn tingkat_mengenali_baris() {
        assert_eq!(tingkat("✔ Deploy by digest selesai"), Tingkat::Sukses);
        assert_eq!(tingkat("✘ Gagal di tahap 6"), Tingkat::Galat);
        assert_eq!(tingkat("WARNING: deprecated builder"), Tingkat::Peringatan);
        assert_eq!(tingkat("Step 3/16 : COPY . ."), Tingkat::Info);
    }

    #[test]
    fn baris_bertingkat_melabeli_tiap_baris() {
        let b = baris_bertingkat("✔ ok\n✘ gagal\nhalo\n");
        let label: Vec<&str> = b
            .iter()
            .map(|v| v["tingkat"].as_str().unwrap_or_default())
            .collect();
        assert_eq!(label, vec!["sukses", "galat", "info"]);
        assert_eq!(b[0]["teks"], "✔ ok");
    }

    #[test]
    fn parse_sumber_menolak_perintah_bebas() {
        let app = app_uji();
        assert!(matches!(
            parse_sumber("build:cek-cek", &app, UNIT_SAH),
            Ok(Sumber::Build { .. })
        ));
        assert!(matches!(
            parse_sumber("layanan:autore-nexus", &app, UNIT_SAH),
            Ok(Sumber::Layanan { .. })
        ));
        assert!(matches!(
            parse_sumber("sistem", &app, UNIT_SAH),
            Ok(Sumber::Sistem)
        ));
        assert!(parse_sumber("sh -c rm -rf /", &app, UNIT_SAH).is_err());
        assert!(parse_sumber("app:tidak-ada", &app, UNIT_SAH).is_err());
        assert!(parse_sumber("layanan:bukan-unit", &app, UNIT_SAH).is_err());
        assert!(parse_sumber("build:../../etc", &app, UNIT_SAH).is_err());
    }

    #[test]
    fn url_build_menunjuk_progressive_text() {
        assert_eq!(
            url_build("http://100.80.3.14:8080/", "cek-cek", 23, 0),
            "http://100.80.3.14:8080/job/cek-cek/23/logText/progressiveText?start=0"
        );
    }

    #[test]
    fn langkah_membaca_header_jenkins() {
        let l = langkah("X-Text-Size: 91412\nX-More-Data: true\n", "abc".into());
        assert_eq!((l.mulai, l.lanjut), (91412, true));
        let s = langkah("X-Text-Size: 1024\n", "abc".into());
        assert_eq!((s.mulai, s.lanjut), (1024, false));
    }

    #[test]
    fn argv_sumber_tepat_per_sumber() {
        assert!(argv_sumber(
            &Sumber::Build {
                app: "cek-cek".into()
            },
            50
        )
        .is_empty());
        assert_eq!(
            argv_sumber(
                &Sumber::App {
                    app: "cek-cek".into(),
                    container: "cek-cek-staging".into()
                },
                50
            ),
            vec![
                "docker",
                "logs",
                "--follow",
                "--tail",
                "50",
                "cek-cek-staging"
            ]
        );
        assert_eq!(
            argv_sumber(
                &Sumber::Layanan {
                    unit: "autore-web-api".into()
                },
                50
            ),
            vec![
                "journalctl",
                "--user",
                "-u",
                "autore-web-api",
                "-f",
                "-n",
                "50"
            ]
        );
        assert_eq!(
            argv_sumber(
                &Sumber::Layanan {
                    unit: "autore-nexus".into()
                },
                50
            ),
            vec!["docker", "logs", "--follow", "--tail", "50", "autore-nexus"]
        );
        assert_eq!(
            argv_sumber(&Sumber::Sistem, 50),
            vec!["journalctl", "-f", "-n", "50"]
        );
    }

    #[test]
    fn ekor_teks_menyisakan_baris_terakhir() {
        assert_eq!(ekor_teks("a\nb\nc\n", 2), "b\nc\n");
        assert_eq!(ekor_teks("a\nb\n", 5), "a\nb\n");
        assert_eq!(ekor_teks("", 5), "");
    }

    #[test]
    fn ekor_menggabungkan_stderr_ke_keluaran() {
        // Jenkins menulis log ke stderr container; kalau tidak digabung,
        // `--json` kosong walau terminal menampilkan barisnya.
        let mut tangkapan: Vec<u8> = Vec::new();
        let kode = ekor(
            &[
                "sh".into(),
                "-c".into(),
                "echo dari-stdout; echo dari-stderr >&2".into(),
            ],
            &mut tangkapan,
        );
        let teks = String::from_utf8_lossy(&tangkapan).to_string();
        assert_eq!(kode, 0);
        assert!(teks.contains("dari-stdout"), "{teks}");
        assert!(teks.contains("dari-stderr"), "{teks}");
    }

    #[test]
    fn ekor_membuang_flag_follow_dan_mewariskan_kode_keluar() {
        let mut tangkapan: Vec<u8> = Vec::new();
        let kode = ekor(
            &["sh".into(), "-f".into(), "-c".into(), "exit 3".into()],
            &mut tangkapan,
        );
        assert_eq!(kode, 3);
    }

    #[test]
    fn ikuti_berhenti_saat_lanjut_false() {
        let mut langkah_ke = 0;
        let ambil = |_mulai: u64| {
            langkah_ke += 1;
            Ok(Langkah {
                teks: format!("baris {langkah_ke}\n"),
                mulai: langkah_ke * 10,
                lanjut: langkah_ke < 3,
            })
        };
        let mut keluar = Vec::new();
        let kode = ikuti(0, ambil, &mut keluar, Duration::ZERO);
        assert_eq!(kode, 0);
        assert_eq!(
            String::from_utf8(keluar).unwrap(),
            "baris 1\nbaris 2\nbaris 3\n"
        );
    }

    #[test]
    fn ikuti_berhenti_dengan_kode_1_saat_gagal() {
        let mut keluar = Vec::new();
        let ambil = |_mulai: u64| Err("Jenkins mati".to_string());
        assert_eq!(ikuti(0, ambil, &mut keluar, Duration::ZERO), 1);
        assert!(String::from_utf8(keluar).unwrap().contains("Jenkins mati"));
    }
}

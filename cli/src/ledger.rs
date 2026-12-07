//! Penyimpanan ledger rilis sebagai segmen JSONL per bulan.
//!
//! Satu event = satu baris di `release-state/YYYY-MM.jsonl`. Menambah event hanya
//! menambahkan satu baris di ujung segmen bulan berjalan, jadi biaya tulis tidak
//! bergantung pada besar riwayat. Tidak ada pemangkasan otomatis: riwayat hanya
//! boleh dipangkas lewat perintah manual yang disengaja.
//!
//! Modul ini belum dipakai jalur produksi (deploy/approve) — masih alat periksa
//! dan ekspor. Penyambungan ke `release.rs` dan API dilakukan pada fase berikutnya.

// Sementara sampai fase penyambungan: sebagian fungsi baru belum dipanggil jalur
// produksi, jadi peringatan dead_code dimatikan di modul ini saja.
#![allow(dead_code)]

use crate::workspace;
use clap::Subcommand;
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};

/// Nama direktori segmen di dalam workspace.
pub const DIR: &str = "release-state";
/// Akhiran berkas segmen.
const AKHIRAN: &str = ".jsonl";
/// Nama ledger format lama; hanya dibaca untuk laporan, tidak pernah ditulis.
const LEDGER_LAMA: &str = "release-state.json";

#[derive(Subcommand)]
pub enum Aksi {
    /// Periksa isi ledger: jumlah event, segmen, baris rusak, rentang tanggal
    Periksa {
        /// Cetak laporan sebagai satu objek JSON
        #[arg(long)]
        json: bool,
    },
    /// Gabungkan semua segmen menjadi satu objek JSON (opsional ke berkas)
    Ekspor {
        /// Tulis ke berkas ini, bukan ke stdout
        #[arg(long)]
        keluaran: Option<PathBuf>,
    },
    /// Salin event dari ledger lama (release-state.json) ke segmen bulanan.
    /// Tanpa --terapkan hanya melapor (dry-run); ledger lama tidak pernah diubah.
    Migrasi {
        /// Benar-benar menulis segmen; tanpa ini hanya laporan
        #[arg(long)]
        terapkan: bool,
    },
}

pub fn dir_segmen(ws: &Path) -> PathBuf {
    ws.join(DIR)
}

/// Ubah stempel waktu ISO-8601 (`2026-12-07T07:07:49Z`) menjadi nama segmen bulanan.
///
/// Segmen dipisah per bulan supaya pembacaan harian hanya menyentuh satu berkas
/// kecil, dan berkas bulan yang sudah lewat tidak pernah ditulis ulang.
pub fn nama_segmen(ts: &str) -> Result<String, String> {
    let bulan = ts
        .get(0..7)
        .ok_or_else(|| format!("stempel waktu terlalu pendek: {ts}"))?;
    let b = bulan.as_bytes();
    let angka = |bagian: &[u8]| bagian.iter().all(u8::is_ascii_digit);
    let sah = b.len() == 7 && b[4] == b'-' && angka(&b[..4]) && angka(&b[5..]);
    if !sah {
        return Err(format!("stempel waktu tidak dikenali: {ts}"));
    }
    Ok(format!("{bulan}{AKHIRAN}"))
}

/// Tambahkan satu event ke segmen bulan sesuai `ts`-nya.
///
/// Ditulis dengan mode append (`O_APPEND`) lalu `sync_all`, supaya satu baris
/// tidak pernah setengah tertulis dan event lama tidak ikut ditulis ulang.
pub fn tambah(ws: &Path, event: &Value) -> Result<PathBuf, String> {
    let ts = event
        .get("ts")
        .and_then(Value::as_str)
        .ok_or_else(|| "event tanpa field ts".to_string())?;
    let nama = nama_segmen(ts)?;
    let dir = dir_segmen(ws);
    fs::create_dir_all(&dir).map_err(|e| format!("gagal buat {}: {e}", dir.display()))?;
    let jalur = dir.join(&nama);

    let mut baris = serde_json::to_string(event).map_err(|e| format!("gagal serialisasi event: {e}"))?;
    baris.push('\n');

    let mut berkas = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&jalur)
        .map_err(|e| format!("gagal buka {}: {e}", jalur.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Jenkins (grup tugure) dan API web (tugure) bergantian menulis segmen:
        // mode 0664 menjaga keduanya tetap bisa menambah baris.
        let _ = fs::set_permissions(&jalur, fs::Permissions::from_mode(0o664));
    }
    berkas
        .write_all(baris.as_bytes())
        .map_err(|e| format!("gagal tulis {}: {e}", jalur.display()))?;
    berkas
        .sync_all()
        .map_err(|e| format!("gagal sync {}: {e}", jalur.display()))?;
    Ok(jalur)
}

/// Daftar segmen, urut naik menurut nama bulan. Direktori yang belum ada = kosong.
pub fn daftar(ws: &Path) -> Result<Vec<PathBuf>, String> {
    let dir = dir_segmen(ws);
    let isi = match fs::read_dir(&dir) {
        Ok(isi) => isi,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("gagal baca {}: {e}", dir.display())),
    };
    let mut hasil = Vec::new();
    for entri in isi {
        let entri = entri.map_err(|e| format!("gagal baca entri {}: {e}", dir.display()))?;
        let jalur = entri.path();
        if jalur.extension().and_then(|e| e.to_str()) == Some("jsonl") {
            hasil.push(jalur);
        }
    }
    hasil.sort();
    Ok(hasil)
}

/// Baca semua segmen. Baris rusak dilewati dan dihitung, bukan menggagalkan
/// seluruh pembacaan: satu baris rusak tidak boleh menyembunyikan riwayat lain.
pub fn baca_semua(ws: &Path) -> Result<(Vec<Value>, usize), String> {
    let mut events = Vec::new();
    let mut rusak = 0usize;
    for jalur in daftar(ws)? {
        let berkas =
            fs::File::open(&jalur).map_err(|e| format!("gagal buka {}: {e}", jalur.display()))?;
        for baris in BufReader::new(berkas).lines() {
            let baris = baris.map_err(|e| format!("gagal baca {}: {e}", jalur.display()))?;
            if baris.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<Value>(&baris) {
                Ok(event) => events.push(event),
                Err(_) => rusak += 1,
            }
        }
    }
    Ok((events, rusak))
}

fn hitung_berkas(jalur: &Path) -> Result<usize, String> {
    let berkas =
        fs::File::open(jalur).map_err(|e| format!("gagal buka {}: {e}", jalur.display()))?;
    let mut n = 0usize;
    for baris in BufReader::new(berkas).lines() {
        let baris = baris.map_err(|e| format!("gagal baca {}: {e}", jalur.display()))?;
        if !baris.trim().is_empty() {
            n += 1;
        }
    }
    Ok(n)
}

fn jumlah_ledger_lama(ws: &Path) -> Option<usize> {
    let jalur = ws.join(LEDGER_LAMA);
    let mentah = fs::read_to_string(jalur).ok()?;
    let nilai: Value = serde_json::from_str(&mentah).ok()?;
    nilai.get("events")?.as_array().map(Vec::len)
}

/// Baca larik `events` dari ledger format lama tanpa mengubah berkasnya.
fn baca_ledger_lama(ws: &Path) -> Result<Vec<Value>, String> {
    let jalur = ws.join(LEDGER_LAMA);
    let mentah =
        fs::read_to_string(&jalur).map_err(|e| format!("gagal baca {}: {e}", jalur.display()))?;
    let nilai: Value =
        serde_json::from_str(&mentah).map_err(|e| format!("ledger lama rusak: {e}"))?;
    nilai
        .get("events")
        .and_then(Value::as_array)
        .cloned()
        .ok_or_else(|| "ledger lama tanpa larik events".to_string())
}

fn id_event(nilai: &Value) -> String {
    nilai
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

/// Salin event dari ledger lama ke segmen bulanan.
///
/// Idempoten: event yang id-nya sudah ada di segmen tidak ditulis dua kali, jadi
/// perintah ini aman diulang. Ledger lama **tidak** diubah atau dipindahkan —
/// pemindahan baru dilakukan setelah pembaca dan penulis pindah ke segmen.
pub fn migrasi(ws: &Path, terapkan: bool) -> Result<Value, String> {
    let lama = baca_ledger_lama(ws)?;
    let mut urut = lama.clone();
    urut.sort_by_key(|e| {
        e.get("ts")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    });

    let mut per_bulan: std::collections::BTreeMap<String, usize> = Default::default();
    for event in &urut {
        let ts = event
            .get("ts")
            .and_then(Value::as_str)
            .ok_or_else(|| format!("event {} tanpa ts", id_event(event)))?;
        *per_bulan.entry(nama_segmen(ts)?).or_default() += 1;
    }

    let (sudah, _) = baca_semua(ws)?;
    let id_sudah: std::collections::HashSet<String> = sudah.iter().map(id_event).collect();
    let belum: Vec<&Value> = urut
        .iter()
        .filter(|e| !id_sudah.contains(&id_event(e)))
        .collect();

    if terapkan {
        for event in &belum {
            tambah(ws, event)?;
        }
    }

    let (sesudah, rusak) = baca_semua(ws)?;
    let id_sesudah: std::collections::HashSet<String> = sesudah.iter().map(id_event).collect();
    let id_lama: std::collections::HashSet<String> = lama.iter().map(id_event).collect();
    let hilang = id_lama.difference(&id_sesudah).count();

    Ok(json!({
        "terapkan": terapkan,
        "event_lama": lama.len(),
        "event_segmen_sebelum": sudah.len(),
        "event_ditulis": if terapkan { belum.len() } else { 0 },
        "event_segmen_sesudah": sesudah.len(),
        "per_bulan": per_bulan,
        "id_hilang": hilang,
        "baris_rusak": rusak,
        "ledger_lama_utuh": ws.join(LEDGER_LAMA).exists(),
    }))
}

fn laporan(ws: &Path) -> Result<Value, String> {
    let (events, rusak) = baca_semua(ws)?;
    let mut segmen = Vec::new();
    for jalur in daftar(ws)? {
        let byte = fs::metadata(&jalur).map(|m| m.len()).unwrap_or(0);
        segmen.push(json!({
            "nama": jalur.file_name().and_then(|n| n.to_str()).unwrap_or(""),
            "event": hitung_berkas(&jalur)?,
            "byte": byte,
        }));
    }
    let ts = |v: Option<&Value>| {
        v.and_then(|e| e.get("ts"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    Ok(json!({
        "jumlah": events.len(),
        "baris_rusak": rusak,
        "segmen": segmen,
        "pertama": ts(events.first()),
        "terakhir": ts(events.last()),
        "ledger_lama": jumlah_ledger_lama(ws),
    }))
}

fn cetak_manusia(l: &Value) {
    let angka = |kunci: &str| l.get(kunci).and_then(Value::as_u64).unwrap_or(0);
    println!(
        "Ledger: {} event, {} segmen, {} baris rusak",
        angka("jumlah"),
        l.get("segmen").and_then(Value::as_array).map(Vec::len).unwrap_or(0),
        angka("baris_rusak")
    );
    let kosong = String::new();
    let teks = |kunci: &str| l.get(kunci).and_then(Value::as_str).unwrap_or(&kosong).to_string();
    if !teks("pertama").is_empty() {
        println!("Rentang: {} s/d {}", teks("pertama"), teks("terakhir"));
    }
    if let Some(segmen) = l.get("segmen").and_then(Value::as_array) {
        if !segmen.is_empty() {
            println!("Segmen:");
            for s in segmen {
                println!(
                    "  {}  {} event  {} KB",
                    s.get("nama").and_then(Value::as_str).unwrap_or(""),
                    s.get("event").and_then(Value::as_u64).unwrap_or(0),
                    s.get("byte").and_then(Value::as_u64).unwrap_or(0) / 1024
                );
            }
        }
    }
    if let Some(lama) = l.get("ledger_lama").and_then(Value::as_u64) {
        println!("Ledger lama (release-state.json): {lama} event (tidak dipakai)");
    }
}

pub fn jalankan(aksi: Aksi) -> i32 {
    let ws = workspace::workspace_dir();
    match aksi {
        Aksi::Periksa { json: keluaran_json } => match laporan(&ws) {
            Ok(l) => {
                if keluaran_json {
                    println!("{l}");
                } else {
                    cetak_manusia(&l);
                }
                0
            }
            Err(e) => {
                eprintln!("{e}");
                1
            }
        },
        Aksi::Migrasi { terapkan } => match migrasi(&ws, terapkan) {
            Ok(l) => {
                let angka = |kunci: &str| l.get(kunci).and_then(Value::as_u64).unwrap_or(0);
                let judul = if terapkan { "Migrasi" } else { "Migrasi (dry-run)" };
                println!(
                    "{judul}: {} event lama, {} sudah ada di segmen, {} ditulis",
                    angka("event_lama"),
                    angka("event_segmen_sebelum"),
                    angka("event_ditulis")
                );
                if let Some(bulan) = l.get("per_bulan").and_then(Value::as_object) {
                    for (nama, n) in bulan {
                        println!("  {nama}: {} event", n.as_u64().unwrap_or(0));
                    }
                }
                println!(
                    "  event di segmen sekarang: {} | id hilang: {} | baris rusak: {}",
                    angka("event_segmen_sesudah"),
                    angka("id_hilang"),
                    angka("baris_rusak")
                );
                println!(
                    "  ledger lama tetap utuh: {}",
                    if l.get("ledger_lama_utuh").and_then(Value::as_bool).unwrap_or(false) {
                        "ya"
                    } else {
                        "TIDAK"
                    }
                );
                // Dry-run memang belum menulis apa pun, jadi `id_hilang` baru
                // bermakna sebagai kegagalan setelah --terapkan dijalankan.
                if terapkan && angka("id_hilang") > 0 {
                    eprintln!("GAGAL: ada event lama yang tidak masuk segmen");
                    return 1;
                }
                0
            }
            Err(e) => {
                eprintln!("{e}");
                1
            }
        },
        Aksi::Ekspor { keluaran } => match baca_semua(&ws) {
            Ok((events, rusak)) => {
                if rusak > 0 {
                    eprintln!("peringatan: {rusak} baris rusak dilewati");
                }
                let isi = serde_json::to_string_pretty(&json!({
                    "version": 1,
                    "events": events,
                }))
                .unwrap_or_else(|_| "{\"version\":1,\"events\":[]}".to_string());
                match keluaran {
                    Some(jalur) => {
                        if let Err(e) = fs::write(&jalur, format!("{isi}\n")) {
                            eprintln!("gagal tulis {}: {e}", jalur.display());
                            return 1;
                        }
                        println!("{} event ditulis ke {}", events.len(), jalur.display());
                    }
                    None => println!("{isi}"),
                }
                0
            }
            Err(e) => {
                eprintln!("{e}");
                1
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn event(ts: &str, id: &str) -> Value {
        json!({"id": id, "ts": ts, "kind": "deploy_result", "app": "cek-cek"})
    }

    #[test]
    fn nama_segmen_mengikuti_bulan() {
        assert_eq!(nama_segmen("2026-12-07T07:07:49Z").unwrap(), "2026-12.jsonl");
        assert_eq!(nama_segmen("2026-11-26T06:57:21.278Z").unwrap(), "2026-11.jsonl");
    }

    #[test]
    fn nama_segmen_menolak_stempel_rusak() {
        assert!(nama_segmen("2026/12/07").is_err());
        assert!(nama_segmen("2026-1").is_err());
        assert!(nama_segmen("").is_err());
    }

    #[test]
    fn tambah_menulis_ke_segmen_bulan_yang_benar() {
        let tmp = tempfile::tempdir().unwrap();
        tambah(tmp.path(), &event("2026-11-30T23:59:59Z", "a")).unwrap();
        tambah(tmp.path(), &event("2026-12-01T00:00:01Z", "b")).unwrap();
        let segmen = daftar(tmp.path()).unwrap();
        assert_eq!(segmen.len(), 2);
        assert!(segmen[0].ends_with("2026-11.jsonl"));
        assert!(segmen[1].ends_with("2026-12.jsonl"));
        let (events, rusak) = baca_semua(tmp.path()).unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(rusak, 0);
    }

    #[test]
    fn tambah_tidak_menghapus_event_lama() {
        let tmp = tempfile::tempdir().unwrap();
        for i in 0..3 {
            tambah(tmp.path(), &event("2026-12-07T00:00:00Z", &format!("e{i}"))).unwrap();
        }
        let (events, _) = baca_semua(tmp.path()).unwrap();
        assert_eq!(events.len(), 3);
        let isi = fs::read_to_string(tmp.path().join(DIR).join("2026-12.jsonl")).unwrap();
        assert_eq!(isi.lines().count(), 3);
    }

    #[test]
    fn baris_rusak_dilewati_dan_dihitung() {
        let tmp = tempfile::tempdir().unwrap();
        tambah(tmp.path(), &event("2026-12-07T00:00:00Z", "a")).unwrap();
        let jalur = tmp.path().join(DIR).join("2026-12.jsonl");
        let mut f = OpenOptions::new().append(true).open(&jalur).unwrap();
        writeln!(f, "{{ bukan json").unwrap();
        let (events, rusak) = baca_semua(tmp.path()).unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(rusak, 1);
    }

    #[test]
    fn direktori_belum_ada_dibaca_sebagai_kosong() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(daftar(tmp.path()).unwrap().is_empty());
        let (events, rusak) = baca_semua(tmp.path()).unwrap();
        assert!(events.is_empty());
        assert_eq!(rusak, 0);
    }

    fn tulis_ledger_lama(ws: &Path, events: &[Value]) {
        let isi = json!({"version": 1, "events": events});
        fs::write(ws.join(LEDGER_LAMA), serde_json::to_string_pretty(&isi).unwrap()).unwrap();
    }

    #[test]
    fn migrasi_dry_run_tidak_menulis_segmen() {
        let tmp = tempfile::tempdir().unwrap();
        tulis_ledger_lama(tmp.path(), &[event("2026-12-07T00:00:00Z", "a")]);
        let l = migrasi(tmp.path(), false).unwrap();
        assert_eq!(l["event_lama"], 1);
        assert_eq!(l["event_ditulis"], 0);
        assert_eq!(l["event_segmen_sesudah"], 0);
        assert!(daftar(tmp.path()).unwrap().is_empty());
    }

    #[test]
    fn migrasi_menyalin_semua_event_dan_menjaga_ledger_lama() {
        let tmp = tempfile::tempdir().unwrap();
        let events = [
            event("2026-11-26T06:57:21Z", "a"),
            event("2026-11-30T10:00:00Z", "b"),
            event("2026-12-07T07:07:49Z", "c"),
        ];
        tulis_ledger_lama(tmp.path(), &events);
        let l = migrasi(tmp.path(), true).unwrap();
        assert_eq!(l["event_ditulis"], 3);
        assert_eq!(l["event_segmen_sesudah"], 3);
        assert_eq!(l["id_hilang"], 0);
        assert_eq!(l["ledger_lama_utuh"], true);
        assert_eq!(daftar(tmp.path()).unwrap().len(), 2);
        assert!(tmp.path().join(LEDGER_LAMA).exists());
    }

    #[test]
    fn migrasi_diulang_tidak_menggandakan_event() {
        let tmp = tempfile::tempdir().unwrap();
        tulis_ledger_lama(tmp.path(), &[event("2026-12-07T00:00:00Z", "a")]);
        migrasi(tmp.path(), true).unwrap();
        let l = migrasi(tmp.path(), true).unwrap();
        assert_eq!(l["event_ditulis"], 0);
        assert_eq!(l["event_segmen_sesudah"], 1);
    }

    #[test]
    fn laporan_menghitung_segmen_dan_rentang() {
        let tmp = tempfile::tempdir().unwrap();
        tambah(tmp.path(), &event("2026-11-26T06:57:21Z", "a")).unwrap();
        tambah(tmp.path(), &event("2026-12-07T07:07:49Z", "b")).unwrap();
        let l = laporan(tmp.path()).unwrap();
        assert_eq!(l["jumlah"], 2);
        assert_eq!(l["baris_rusak"], 0);
        assert_eq!(l["segmen"].as_array().unwrap().len(), 2);
        assert_eq!(l["pertama"], "2026-11-26T06:57:21Z");
        assert_eq!(l["terakhir"], "2026-12-07T07:07:49Z");
        assert!(l["ledger_lama"].is_null());
    }
}

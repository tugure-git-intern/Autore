use std::collections::BTreeSet;
use std::fs;
use std::process::Command;
use tempfile::TempDir;

fn autore() -> Command {
    Command::new(env!("CARGO_BIN_EXE_autore"))
}

/// Jalankan `autore env init --all` di workspace sementara, lalu kembalikan isi
/// `environments.json`.
fn init_all(tmp: &TempDir) -> serde_json::Value {
    let out = autore()
        .args(["env", "init", "--all"])
        .env("AUTORE_WORKSPACE", tmp.path())
        .output()
        .expect("autore env init --all harus bisa dijalankan");
    assert!(
        out.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    serde_json::from_str(&fs::read_to_string(tmp.path().join("environments.json")).unwrap())
        .unwrap()
}

fn port(doc: &serde_json::Value, app: &str, env: &str) -> u16 {
    let nilai = doc[app][env]["deploy_port"]
        .as_u64()
        .unwrap_or_else(|| panic!("{app}/{env} tanpa deploy_port"));
    u16::try_from(nilai).expect("deploy_port di luar jangkauan u16")
}

#[test]
fn env_init_tanpa_all_ditolak() {
    let out = autore()
        .args(["env", "init"])
        .output()
        .expect("autore env init harus bisa dijalankan");
    assert!(!out.status.success());
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(
        stderr.contains("--all"),
        "pesan harus menyebut --all, dapat: {stderr}"
    );
}

/// Port yang dipilih bergantung pada port host yang sedang dipakai container
/// nyata, jadi angka mati seperti `8303` hanya lulus di mesin kosong. Yang diuji
/// di sini adalah kontraknya: setiap app dapat dua port di rentang 8300-8399,
/// keempatnya unik, dan tiap entri konsisten dengan port container-nya.
#[test]
fn env_init_all_mengisi_workspace_salinan() {
    let tmp = TempDir::new().unwrap();
    fs::write(
        tmp.path().join("registry.tsv"),
        "app-a\t8000\t8101\napp-b\t8080\t8102\n",
    )
    .unwrap();

    let doc = init_all(&tmp);

    assert_eq!(doc["app-a"]["staging"]["target"], "vps-staging");
    assert_eq!(doc["app-b"]["staging"]["target"], "vps-staging");
    // Port di dalam container mengikuti registry, bukan ditebak ulang. Hanya
    // entri production yang membawa `container_port` (lihat `entri_json`).
    assert_eq!(doc["app-a"]["production"]["container_port"], 8000);
    assert_eq!(doc["app-b"]["production"]["container_port"], 8080);

    let pasangan = [
        ("app-a", "staging"),
        ("app-a", "production"),
        ("app-b", "staging"),
        ("app-b", "production"),
    ];
    let semua_port: Vec<u16> = pasangan
        .iter()
        .map(|(app, env)| {
            let p = port(&doc, app, env);
            assert!(
                (8300..=8399).contains(&p),
                "{app}/{env} dapat port {p} di luar rentang 8300-8399"
            );
            p
        })
        .collect();

    let unik: BTreeSet<u16> = semua_port.iter().copied().collect();
    assert_eq!(
        unik.len(),
        pasangan.len(),
        "port tidak unik: {semua_port:?}"
    );

    // Target production harus menunjuk port production-nya sendiri.
    let produksi = port(&doc, "app-a", "production");
    assert_eq!(
        doc["app-a"]["production"]["target"],
        format!("127.0.0.1:{produksi}")
    );
}

/// `env init --all` tidak boleh menimpa entri yang sudah ada: port aplikasi yang
/// sudah berjalan harus tetap sama walau perintahnya dijalankan ulang.
#[test]
fn env_init_all_idempoten() {
    let tmp = TempDir::new().unwrap();
    fs::write(
        tmp.path().join("registry.tsv"),
        "app-a\t8000\t8101\napp-b\t8080\t8102\n",
    )
    .unwrap();

    let pertama = init_all(&tmp);
    let kedua = init_all(&tmp);

    assert_eq!(pertama, kedua, "entri lama berubah saat init diulang");
}

//! Penjaga statis untuk pipeline bersama (`vars/autorePipeline.groovy`).
//!
//! Aplikasi yang baru dibuat hanya berisi commit scaffold Autore. Build seperti
//! itu dulu tetap jalan, menghasilkan image + staging + calon rilis yang meminta
//! persetujuan padahal developer belum menulis kode apa pun. Tes ini menjaga
//! supaya seluruh gerbang tetap dilewati selama repo masih hanya berisi commit
//! scaffold.

use std::fs;
use std::path::Path;

fn baca(relatif: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(relatif);
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("gagal baca {}: {e}", path.display()))
}

fn groovy() -> String {
    baca("../vars/autorePipeline.groovy")
}

#[test]
fn pipeline_melewati_build_selama_repo_masih_scaffold() {
    let isi = groovy();

    assert!(
        isi.contains("git rev-list --count HEAD"),
        "penjaga harus menghitung commit di repo, bukan menebak dari nama aplikasi"
    );
    assert!(
        isi.contains("env.AUTORE_SCAFFOLD_ONLY = 'true'"),
        "penjaga harus menandai build scaffold supaya gerbang lain bisa dilewati"
    );
    assert!(
        isi.contains("currentBuild.result = 'NOT_BUILT'"),
        "build scaffold harus berakhir NOT_BUILT (bukan FAILURE): aplikasi baru bukan kegagalan"
    );
    assert!(
        isi.contains("if (env.AUTORE_SCAFFOLD_ONLY == 'true')"),
        "blok post harus memisahkan build scaffold dari build biasa, supaya status \
         lulus/gagal tidak pernah ditulis untuk aplikasi yang belum berkode"
    );
}

#[test]
fn semua_gerbang_kecuali_checkout_dijaga_penanda_scaffold() {
    let isi = groovy();
    let jumlah_stage = isi.matches("stage('").count();
    // Dicocokkan sebagai awalan, bukan kalimat utuh: penjaga boleh bertambah syarat
    // (mis. `&& !buildCabang` untuk build cabang) tanpa membuat hitungannya salah —
    // yang dijaga tes ini "tiap stage punya penjaga", bukan "penjaganya berbunyi persis begini".
    let jumlah_penjaga = isi
        .matches("when { expression { env.AUTORE_SCAFFOLD_ONLY != 'true'")
        .count();

    assert!(
        jumlah_stage >= 2,
        "pipeline harus punya lebih dari satu stage, ketemu {jumlah_stage}"
    );
    assert_eq!(
        jumlah_penjaga,
        jumlah_stage - 1,
        "semua stage kecuali '1. Checkout & Audit Metadata' harus punya penjaga scaffold \
         (stage {jumlah_stage}, penjaga {jumlah_penjaga})"
    );
}

#[test]
fn pesan_commit_scaffold_sama_dengan_yang_ditulis_cli() {
    let isi_groovy = groovy();
    let isi_cli = baca("src/jenkins.rs");

    let pesan = "chore: setup project for Jenkins CI/CD via Autore";
    assert!(
        isi_cli.contains(pesan),
        "CLI harus tetap memakai pesan commit scaffold yang sama"
    );
    assert!(
        isi_groovy.contains(pesan),
        "penjaga pipeline harus mengenali pesan commit scaffold yang ditulis CLI"
    );
}

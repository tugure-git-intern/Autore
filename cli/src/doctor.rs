use colored::Colorize;
use std::process::Command;

pub struct CheckResult {
    pub name: &'static str,
    pub ok: bool,
    pub detail: String,
}

fn run_cmd(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let e = String::from_utf8_lossy(&out.stderr).trim().to_string();
    let combined = if !s.is_empty() { s } else { e };
    combined.lines().next().map(|l| l.to_string())
}

fn run_cmd_all(program: &str, args: &[&str]) -> Option<String> {
    let out = Command::new(program).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).to_string())
}

fn check_cmd(name: &'static str, prog: &str, args: &[&str], missing_msg: &str) -> CheckResult {
    match run_cmd(prog, args) {
        Some(v) => CheckResult {
            name,
            ok: true,
            detail: v,
        },
        None => CheckResult {
            name,
            ok: false,
            detail: missing_msg.to_string(),
        },
    }
}

fn check_container(name: &'static str, container: &str) -> CheckResult {
    let filter = format!("name={container}");
    match run_cmd(
        "docker",
        &["ps", "--filter", &filter, "--format", "{{.Status}}"],
    ) {
        Some(v) if !v.is_empty() => CheckResult {
            name,
            ok: true,
            detail: format!("{container} ({v})"),
        },
        _ => CheckResult {
            name,
            ok: false,
            detail: format!("container {container} tidak berjalan"),
        },
    }
}

/// Port di ledger harus tidak ganda, dan port kandidat (port + 100) tidak boleh
/// dipakai app lain: keduanya membuat deploy gagal jauh di ujung pipeline.
fn cek_port_ledger() -> CheckResult {
    let ws = crate::workspace::workspace_dir();
    let doc = match crate::port::baca_ledger(&ws.join("environments.json")) {
        Ok(doc) => doc,
        Err(e) => {
            return CheckResult {
                name: "Port Ledger",
                ok: false,
                detail: format!("environments.json tidak bisa dibaca: {e}"),
            }
        }
    };
    let registry = crate::workspace::entri_registry(&ws);
    let masalah = crate::port::periksa_ledger(&doc, &registry);
    if masalah.is_empty() {
        CheckResult {
            name: "Port Ledger",
            ok: true,
            detail: format!("{} app tercatat, tanpa port ganda", doc.len()),
        }
    } else {
        CheckResult {
            name: "Port Ledger",
            ok: false,
            detail: format!("{} masalah: {}", masalah.len(), masalah[0].pesan),
        }
    }
}

/// `deployPort` di `Jenkinsfile` tiap app harus sama dengan ledger. Perbedaan
/// di sini adalah persis penyebab deploy "pindah port sendiri".
fn cek_port_jenkinsfile() -> CheckResult {
    let ws = crate::workspace::workspace_dir();
    let doc = match crate::port::baca_ledger(&ws.join("environments.json")) {
        Ok(doc) => doc,
        Err(_) => {
            return CheckResult {
                name: "Port vs Jenkinsfile",
                ok: true,
                detail: "dilewati (environments.json belum ada)".to_string(),
            }
        }
    };
    let mut diperiksa = 0usize;
    let mut beda: Vec<String> = Vec::new();
    for (nama, entri) in &doc {
        let Some(port) = entri
            .get("staging")
            .and_then(|v| v.get("deploy_port"))
            .and_then(serde_json::Value::as_u64)
            .and_then(|p| u16::try_from(p).ok())
        else {
            continue;
        };
        let path = ws.join(nama).join("Jenkinsfile");
        let Ok(isi) = std::fs::read_to_string(&path) else {
            continue;
        };
        diperiksa += 1;
        if let Some(m) = crate::port::periksa_jenkinsfile(&isi, nama, port) {
            beda.push(m.pesan);
        }
    }
    if beda.is_empty() {
        CheckResult {
            name: "Port vs Jenkinsfile",
            ok: true,
            detail: format!("{diperiksa} Jenkinsfile cocok dengan ledger"),
        }
    } else {
        CheckResult {
            name: "Port vs Jenkinsfile",
            ok: false,
            detail: format!("{} app beda: {}", beda.len(), beda[0]),
        }
    }
}

/// Kenyataan di server: container yang memegang port ledger harus milik app itu.
fn cek_port_nyata() -> CheckResult {
    let ws = crate::workspace::workspace_dir();
    let doc = match crate::port::baca_ledger(&ws.join("environments.json")) {
        Ok(doc) => doc,
        Err(e) => {
            return CheckResult {
                name: "Port Nyata (Docker)",
                ok: false,
                detail: format!("environments.json tidak bisa dibaca: {e}"),
            }
        }
    };
    let Some(ps) = run_cmd_all("docker", &["ps", "--format", "{{.Names}} {{.Ports}}"]) else {
        return CheckResult {
            name: "Port Nyata (Docker)",
            ok: false,
            detail: "docker ps tidak bisa dijalankan".to_string(),
        };
    };
    let masalah = crate::port::periksa_nyata(&ps, &doc);
    if masalah.is_empty() {
        CheckResult {
            name: "Port Nyata (Docker)",
            ok: true,
            detail: "port ledger dipegang container app yang benar".to_string(),
        }
    } else {
        CheckResult {
            name: "Port Nyata (Docker)",
            ok: false,
            detail: format!("{} masalah: {}", masalah.len(), masalah[0].pesan),
        }
    }
}

pub fn collect_checks() -> Vec<CheckResult> {
    let mut results = vec![
        check_cmd(
            "Git SCM",
            "git",
            &["--version"],
            "git tidak ditemukan di PATH",
        ),
        check_cmd(
            "Java Runtime (Agent)",
            "java",
            &["-version"],
            "java tidak ditemukan (jalankan runner/setup-agent.sh)",
        ),
        check_cmd(
            "Docker Engine",
            "docker",
            &["--version"],
            "docker tidak ditemukan",
        ),
        check_cmd(
            "Docker Compose",
            "docker",
            &["compose", "version"],
            "docker compose v2 tidak ditemukan",
        ),
        cek_port_ledger(),
        cek_port_jenkinsfile(),
        cek_port_nyata(),
    ];

    let agent_active = run_cmd("systemctl", &["is-active", "jenkins-agent"])
        .map(|v| v == "active")
        .unwrap_or(false);
    results.push(CheckResult {
        name: "Jenkins Runner Service",
        ok: agent_active,
        detail: if agent_active {
            "jenkins-agent.service (active / online)"
        } else {
            "jenkins-agent.service tidak aktif"
        }
        .to_string(),
    });

    for (label, cname) in [
        ("Jenkins Controller (Sandbox)", "autore-jenkins"),
        ("SonarQube SAST Server", "autore-sonarqube"),
        ("Sonatype Nexus Registry", "autore-nexus"),
    ] {
        results.push(check_container(label, cname));
    }

    let bin_ok = std::path::Path::new("/usr/local/bin/autore").exists();
    results.push(CheckResult {
        name: "Autore Global CLI (/usr/local/bin)",
        ok: bin_ok,
        detail: if bin_ok {
            "/usr/local/bin/autore (tersedia untuk runner)"
        } else {
            "/usr/local/bin/autore belum ada (butuh sudo install)"
        }
        .to_string(),
    });

    let disk_avail = Command::new("df")
        .args(["-h", "--output=pcent,avail", "/"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .nth(1)
                .map(|s| s.trim().to_string())
        });
    results.push(match disk_avail {
        Some(avail) => CheckResult {
            name: "Disk Storage (/)",
            ok: true,
            detail: format!("Terpakai / Sisa: {avail}"),
        },
        None => CheckResult {
            name: "Disk Storage (/)",
            ok: false,
            detail: "gagal mengecek disk".to_string(),
        },
    });

    results
}

pub fn print_doctor_report() -> bool {
    println!(
        "\n{}",
        "=== AUTORE DOCTOR — Diagnostik Kesiapan Platform CI/CD ==="
            .bold()
            .cyan()
    );
    let checks = collect_checks();
    let all_ok = checks.iter().all(|c| c.ok);

    for item in &checks {
        let icon = if item.ok {
            "✔".green().bold()
        } else {
            "✘".red().bold()
        };
        let detail = if item.ok {
            item.detail.dimmed()
        } else {
            item.detail.yellow()
        };
        println!("  {icon} {:<30} {detail}", item.name.bold());
    }

    println!();
    let summary = if all_ok {
        "Status Sistem: SEHAT 100% — Runner & Pipeline siap digunakan!"
            .green()
            .bold()
    } else {
        "Status Sistem: Beberapa komponen belum aktif (lihat tanda ✘ di atas)."
            .yellow()
            .bold()
    };
    println!("{summary}");
    all_ok
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collect_checks_includes_sonarqube_and_nexus() {
        let names: Vec<&str> = collect_checks().into_iter().map(|c| c.name).collect();
        assert!(names.contains(&"Jenkins Controller (Sandbox)"));
        assert!(names.contains(&"SonarQube SAST Server"));
        assert!(names.contains(&"Sonatype Nexus Registry"));
    }

    #[test]
    fn doctor_memeriksa_port() {
        let names: Vec<&str> = collect_checks().into_iter().map(|c| c.name).collect();
        assert!(names.contains(&"Port Ledger"));
        assert!(names.contains(&"Port vs Jenkinsfile"));
        assert!(names.contains(&"Port Nyata (Docker)"));
    }
}

import { spawn as spawnProses } from "node:child_process";
import {
  digantikanDiStaging,
  type Deployment,
  type Environment,
  foldReleaseEvents,
  type Release,
  isReleaseEvent,
  type ReleaseEvent,
} from "@autore/contracts";
import { catatAudit, type PencatatAudit } from "./audit";
import { ambilKunci } from "./kunci";
import { bacaLingkungan, type KonfigLingkungan } from "./lingkungan";
import { appDariId, bacaLedgerMentah, jalurLedger } from "./release-approval";
import type { Identitas } from "./session";

export type HasilPromote =
  | {
      ok: true;
      status: 202;
      job: string;
      environment: "production";
      release_id: string;
      digest: string;
    }
  | { ok: false; status: 400 | 403 | 404 | 409 | 502; error: string };

export type PromoteDeps = {
  ledger?: string | (() => string);
  bin?: string;
  job?: (app: string) => string | undefined;
  spawn?: (
    bin: string,
    args: string[],
  ) => Promise<{ code: number; stderr: string }>;
  /** Konfigurasi environment per app; default membaca `environments.json`. */
  lingkungan?: (app: string) => KonfigLingkungan;
  /** Pencatat jejak audit; default menulis ke `audit.log` yang sama dengan CLI. */
  audit?: PencatatAudit;
};

export type PromoteHandler = {
  promote(id: string, aktor: Identitas): Promise<HasilPromote>;
};

async function jalankanAutore(
  bin: string,
  args: string[],
): Promise<{ code: number; stderr: string }> {
  return await new Promise((resolve) => {
    const anak = spawnProses(bin, args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    anak.stderr?.on("data", (potongan: Buffer) => {
      if (stderr.length < 4000) stderr += potongan.toString();
    });
    anak.on("error", (error) => resolve({ code: 127, stderr: error.message }));
    anak.on("close", (code) =>
      resolve({ code: code ?? 1, stderr: stderr.trim() }),
    );
  });
}

export function jobPromote(app: string): string {
  return `${app}-promote`;
}

export const PATH_HEALTH_BAWAAN = "/health";

/** Path health dari satu URL health deployment; null kalau tidak bisa dipakai. */
export function pathHealthDariUrl(healthUrl: string | undefined): string | null {
  if (!healthUrl) return null;
  let alamat: URL;
  try {
    alamat = new URL(healthUrl);
  } catch {
    return null;
  }
  if (alamat.protocol !== "http:" && alamat.protocol !== "https:") return null;
  const jalur = alamat.pathname;
  // "/" adalah smoke fallback staging, bukan bukti app sehat: jangan pernah
  // dipakai sebagai gerbang production.
  if (jalur === "/") return null;
  // Aturan sama dengan `validasi_path_health` di CLI: path absolut sederhana.
  if (!jalur.startsWith("/") || jalur.length > 64) return null;
  return /^[A-Za-z0-9/_.-]+$/.test(jalur) ? jalur : null;
}

/**
 * Path health yang dipakai promosi: diambil dari deployment staging rilis itu.
 * Deployment lama tanpa health_url memakai default `/health` (kontrak lama).
 */
/** Path health sebuah deployment; deployment tanpa health_url memakai kontrak lama. */
export function pathHealthDeployment(deployment: Deployment): string | null {
  if (!deployment.health_check_url) return PATH_HEALTH_BAWAAN;
  return pathHealthDariUrl(deployment.health_check_url);
}

export function pathHealthPromosi(
  releaseId: string,
  deployments: Deployment[],
): string | null {
  const deployment = deployments.find(
    (item) => item.release_id === releaseId && item.health_check_url,
  );
  if (!deployment) return PATH_HEALTH_BAWAAN;
  return pathHealthDariUrl(deployment.health_check_url);
}

/**
 * Versi aplikasi yang sedang aktif di production, dibaca dari release pemilik
 * deployment aktif. `null` kalau production belum pernah menerima deploy atau
 * release-nya tidak merekam versi (event lama).
 */
function versiProduction(
  production: Environment | null,
  deployments: Deployment[],
  releases: Release[],
): string | null {
  if (!production?.active_deployment_id) return null;
  const aktif = deployments.find(
    (item) => item.id === production.active_deployment_id,
  );
  if (!aktif) return null;
  const pemilik = releases.find((item) => item.id === aktif.release_id);
  return pemilik?.versi ?? null;
}

/** Production aktif sudah memakai digest ini: promosi tidak boleh mengulang. */
function sudahDiProduction(
  production: Environment | null,
  deployments: Deployment[],
  digest: string,
): boolean {
  if (!production?.active_deployment_id) return false;
  const aktif = deployments.find(
    (item) => item.id === production.active_deployment_id,
  );
  return aktif?.image_digest === digest;
}

export function hatchPromote(deps: PromoteDeps = {}): PromoteHandler {
  const jalur =
    typeof deps.ledger === "function" ? deps.ledger() : (deps.ledger ?? jalurLedger());
  const bin = deps.bin ?? process.env.AUTORE_BIN ?? "autore";
  const job =
    deps.job ??
    ((app: string) => process.env.AUTORE_PROMOTE_JOB ?? jobPromote(app));
  const spawn = deps.spawn ?? jalankanAutore;
  const konfig = deps.lingkungan ?? bacaLingkungan;
  const audit = deps.audit ?? catatAudit;

  return {
    async promote(id, aktor) {
      const app = appDariId(id);
      if (!app) {
        return { ok: false, status: 400, error: "id release tidak sah" };
      }
      // Satu promosi per aplikasi sekaligus: job production tidak boleh bertarung
      // menulis container aktif yang sama.
      const lepas = ambilKunci(app, "promote");
      if (!lepas) {
        return {
          ok: false,
          status: 409,
          error: `promosi ${app} sedang berjalan`,
        };
      }
      try {
        const events: ReleaseEvent[] = [];
        for (const baris of bacaLedgerMentah(jalur).events ?? []) {
          if (isReleaseEvent(baris) && baris.app === app) events.push(baris);
        }
        let hasilFold;
        try {
          hasilFold = foldReleaseEvents(events, konfig(app).productionTarget);
        } catch {
          return {
            ok: false,
            status: 409,
            error: "ledger release tidak konsisten",
          };
        }
        const release =
          hasilFold.releases.find((item) => item.id === id) ?? null;
        if (!release) {
          return {
            ok: false,
            status: 404,
            error: `release ${id} tidak ditemukan`,
          };
        }
        // Hanya rilis yang sudah lolos gerbang manual qa yang boleh jalan ke production.
        if (release.status !== "disetujui") {
          return {
            ok: false,
            status: 409,
            error: `promosi production hanya untuk release disetujui (status ${release.status})`,
          };
        }
        // Dua orang untuk production: penyetuju tidak boleh menekan tombol promosi.
        if (
          release.approved_by &&
          release.approved_by.toLowerCase() === aktor.login.toLowerCase()
        ) {
          return {
            ok: false,
            status: 403,
            error: `promosi production harus oleh orang berbeda dari penyetuju (${release.approved_by})`,
          };
        }
        // Production hanya menerima build yang benar-benar sedang jalan di staging:
        // rilis lama yang pointer staging-nya sudah pindah tidak dipromosikan.
        const pengganti = digantikanDiStaging(
          release.id,
          hasilFold.environments,
          hasilFold.deployments,
        );
        if (pengganti) {
          return {
            ok: false,
            status: 409,
            error: `rilis ${id} sudah digantikan ${pengganti} di staging; promosikan rilis yang sedang aktif`,
          };
        }
        const digest = release.image_digest;
        if (!digest) {
          return {
            ok: false,
            status: 409,
            error: `release ${id} belum punya digest`,
          };
        }
        const staging =
          hasilFold.environments.find((item) => item.nama === "staging") ??
          null;
        const production =
          hasilFold.environments.find((item) => item.nama === "production") ??
          null;
        if (!staging || staging.status_konfigurasi !== "terkonfigurasi") {
          return {
            ok: false,
            status: 409,
            error: `environment staging belum dikonfigurasi untuk ${app}`,
          };
        }
        const aktifStaging = staging.active_deployment_id
          ? hasilFold.deployments.find(
              (item) => item.id === staging.active_deployment_id,
            )
          : undefined;
        // Production memakai gambar yang sudah lolos staging, bukan hasil build lain.
        if (!aktifStaging || aktifStaging.image_digest !== digest) {
          return {
            ok: false,
            status: 409,
            error: `digest ${digest} bukan deployment staging aktif ${app}`,
          };
        }
        if (!production || production.status_konfigurasi !== "terkonfigurasi") {
          return {
            ok: false,
            status: 409,
            error: `environment production belum dikonfigurasi untuk ${app}`,
          };
        }
        if (sudahDiProduction(production, hasilFold.deployments, digest)) {
          return {
            ok: false,
            status: 409,
            error: `production ${app} sudah memakai digest ${digest}`,
          };
        }
        // Versi yang sama dengan production berarti tidak ada yang berubah bagi
        // pengguna: promosi ditolak, bukan diam-diam di-deploy ulang. Gerbang ini
        // hanya berlaku kalau kedua sisi punya angka — app tanpa berkas versi atau
        // production yang belum pernah menerima release berversi tetap boleh promosi.
        const versiAktif = versiProduction(
          production,
          hasilFold.deployments,
          hasilFold.releases,
        );
        if (versiAktif && release.versi && versiAktif === release.versi) {
          return {
            ok: false,
            status: 409,
            error: `versi ${release.versi} sudah aktif di production ${app}; naikkan versi sebelum promosi`,
          };
        }
        const konfigProd = konfig(app);
        const containerPort =
          process.env.AUTORE_PROMOTE_CONTAINER_PORT ??
          (konfigProd.productionContainerPort === null
            ? ""
            : String(konfigProd.productionContainerPort));
        const deployPort =
          process.env.AUTORE_PROMOTE_DEPLOY_PORT ??
          (konfigProd.productionDeployPort === null
            ? ""
            : String(konfigProd.productionDeployPort));
        // Port wajib eksplisit: default diam-diam 8080 pernah memetakan container
        // production ke port yang salah, health kandidat gagal, dan rilis tercatat
        // gagal tanpa sebab yang kelihatan di dashboard.
        if (!containerPort || !deployPort) {
          return {
            ok: false,
            status: 409,
            error: `port production ${app} belum dikonfigurasi (deploy_port/container_port)`,
          };
        }
        const jalurHealth =
          process.env.AUTORE_PROMOTE_HEALTH_PATH ??
          pathHealthPromosi(release.id, hasilFold.deployments);
        if (!jalurHealth) {
          return {
            ok: false,
            status: 409,
            error: `path health rilis ${release.id} tidak sah; perbaiki deployment staging-nya dulu`,
          };
        }
        const namaJob = job(app) || jobPromote(app);
        const args = [
          "release",
          "trigger-promote",
          "--job",
          namaJob,
          "--app",
          app,
          "--digest",
          digest,
          "--release-id",
          release.id,
          "--build",
          release.id.split(":")[2] ?? "",
          "--actor",
          aktor.login,
          // Port production bisa diarahkan lewat env (uji memakai port bebas);
          // tanpa konfigurasi eksplisit promosi ditolak, bukan ditebak.
          "--container-port",
          containerPort,
          "--deploy-port",
          deployPort,
          // Path health dipaku eksplisit: jalur promote production fail-closed.
          "--health-path",
          jalurHealth,
        ];
        const keluaran = await spawn(bin, args);
        if (keluaran.code !== 0) {
          // Kegagalan memicu job tetap dicatat: tanpa baris ini, promote yang
          // ditolak Jenkins tidak meninggalkan jejak siapa yang menekannya.
          // Tidak ditunggu: audit efek samping, bukan prasyarat promosi.
          void audit({
            login: aktor.login,
            email: aktor.email,
            action: "promote",
            target: app,
            lingkungan: "production",
            exit: keluaran.code,
            versi: release.versi ?? "",
            penyetuju: release.approved_by ?? "",
          });
          return {
            ok: false,
            status: 502,
            error: `gagal memicu job promosi: ${keluaran.stderr || `exit ${keluaran.code}`}`,
          };
        }
        void audit({
          login: aktor.login,
          email: aktor.email,
          action: "promote",
          target: app,
          lingkungan: "production",
          exit: 0,
          versi: release.versi ?? "",
          penyetuju: release.approved_by ?? "",
        });
        return {
          ok: true,
          status: 202,
          job: namaJob,
          environment: "production",
          release_id: release.id,
          digest,
        };
      } finally {
        lepas();
      }
    },
  };
}

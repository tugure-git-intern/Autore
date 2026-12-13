import { hasKeys, isCount, isString } from "./guards";
import type { ReleaseEvent } from "./release-events";
import type { Release } from "./releases";

/**
 * Dokumen bukti satu rilis untuk audit: identitas rilis, commit dan build,
 * keputusan empat mata, deployment, dan timeline event rilis itu. Turunan murni
 * dari ledger dan catatan audit — tidak ada berkas yang disimpan di server dan
 * tidak ada baris audit yang ditulis (halaman pembacanya read-only).
 */

/** Timeline dipotong; jumlah aslinya tetap dibawa supaya pemotongan terlihat. */
export const BATAS_TIMELINE = 50;

/** Ditulis apa adanya, bukan ditebak dari nama atau waktu di luar jendela. */
export const PELAKU_TIDAK_TERCATAT = "tidak tercatat";

/** Jendela pencocokan pelaku antara event ledger dan baris audit. */
const JENDELA_AUDIT_MS = 10 * 60 * 1000;

export type PejabatBukti = {
  aksi: string;
  pelaku: string;
  pada: string;
  catatan: string;
};

export type BarisTimelineBukti = {
  ts: string;
  kind: string;
  ringkas: string;
};

export type DeployBukti = {
  id: string;
  environment: string;
  status: string;
  digest: string;
  health: string;
  health_url: string;
  pada: string;
  error: string;
};

export type BuktiRilis = {
  app: string;
  release_id: string;
  versi: string;
  status: string;
  environment: string;
  commit: string;
  commit_subject: string;
  branch: string;
  repo_url: string;
  build_number: number;
  digest: string;
  dibuat_oleh: string;
  dibuat_pada: string;
  deploy: DeployBukti | null;
  pejabat: PejabatBukti[];
  timeline: BarisTimelineBukti[];
  timeline_total: number;
  catatan: string[];
  dicetak_oleh: string;
  cetak_pada: string;
};

export type SumberBuktiRilis = {
  release: Release;
  /** Semua event yang punya id rilis sama, urutan bebas (diurutkan di sini). */
  events: ReleaseEvent[];
  /** Baris audit yang relevan; hanya dipakai saat ledger tak merekam pelaku. */
  audit: BarisAuditBukti[];
  dicetak_oleh: string;
  cetak_pada?: string;
};

export type BarisAuditBukti = {
  ts: string;
  login: string;
  action: string;
  target: string;
  lingkungan: string;
};

const RINGKAS_OUTCOME: Record<string, string> = {
  success: "berhasil",
  rolled_back: "rollback",
  failed_no_active: "gagal (tidak ada deployment aktif)",
  rollback_failed: "gagal rollback",
};

function waktu(ts: string): number | null {
  if (/^\d+Z?$/.test(ts)) return Number(ts.replace(/Z$/, "")) * 1000;
  const nilai = Date.parse(ts);
  return Number.isNaN(nilai) ? null : nilai;
}

function ringkasDigest(digest: string): string {
  if (digest === "") return "—";
  const [algo, nilai] = digest.split(":", 2);
  return `${algo}:${(nilai ?? "").slice(0, 12)}`;
}

/** Aksi audit yang sepadan dengan sebuah event; `""` = tidak punya padanan. */
function aksiAudit(event: ReleaseEvent): string {
  if (event.kind === "approved") return "approve";
  if (event.kind === "rejected") return "reject";
  if (event.kind === "deploy_result") {
    if (event.outcome === "rolled_back") return "rollback";
    if (event.environment === "production" && event.outcome === "success") return "promote";
  }
  return "";
}

/**
 * Pelaku sebuah keputusan: ledger dulu (`actor`), baru catatan audit. Pencocokan
 * audit hanya lewat aksi yang sama, lingkungan yang sama bila tercatat, dan waktu
 * dalam jendela 10 menit — nama tidak pernah ditebak dari kemiripan atau urutan.
 */
function pelakuKeputusan(
  event: ReleaseEvent,
  audit: BarisAuditBukti[],
): string {
  const dariLedger = event.actor?.trim() ?? "";
  if (dariLedger !== "") return dariLedger;

  const aksi = aksiAudit(event);
  const waktuEvent = waktu(event.ts);
  if (aksi === "" || waktuEvent === null) return PELAKU_TIDAK_TERCATAT;

  const kandidat = audit.filter((baris) => {
    if (baris.action !== aksi || baris.login.trim() === "") return false;
    if (baris.target !== "" && baris.target !== event.app) return false;
    if (baris.lingkungan !== "" && baris.lingkungan !== event.environment) return false;
    const waktuBaris = waktu(baris.ts);
    return waktuBaris !== null && Math.abs(waktuBaris - waktuEvent) <= JENDELA_AUDIT_MS;
  });
  if (kandidat.length === 0) return PELAKU_TIDAK_TERCATAT;

  const terdekat = kandidat.reduce((pilih, baris) => {
    const jarak = Math.abs((waktu(baris.ts) ?? 0) - waktuEvent);
    return jarak < pilih.jarak ? { baris, jarak } : pilih;
  }, { baris: kandidat[0]!, jarak: Number.POSITIVE_INFINITY });
  return terdekat.baris.login.trim();
}

/** Kalimat ringkas satu event untuk timeline dokumen. */
export function ringkasEvent(event: ReleaseEvent, audit: BarisAuditBukti[] = []): string {
  switch (event.kind) {
    case "requested":
      return event.actor?.trim()
        ? `Permintaan rilis oleh ${event.actor.trim()}`
        : "Permintaan rilis dari pipeline";
    case "build_started":
      return `Build #${event.build_number} mulai`;
    case "digest_verified":
      return `Digest ${ringkasDigest(event.digest ?? "")} terverifikasi`;
    case "deploy_result": {
      const hasil = RINGKAS_OUTCOME[event.outcome ?? ""] ?? event.outcome ?? "tanpa hasil";
      const versi = event.versi?.trim() ? ` versi ${event.versi.trim()}` : "";
      const galat = event.error?.trim() ? ` — ${event.error.trim()}` : "";
      return `Deploy ${event.environment} ${hasil}${versi}${galat}`;
    }
    case "build_failed":
      return `Build #${event.build_number} gagal${event.error?.trim() ? `: ${event.error.trim()}` : ""}`;
    case "approved":
      return `Disetujui oleh ${pelakuKeputusan(event, audit)}`;
    case "rejected":
      return `Ditolak: ${event.error?.trim() || "tanpa alasan tercatat"}`;
    default:
      return event.kind;
  }
}

function pejabatDari(event: ReleaseEvent, audit: BarisAuditBukti[]): PejabatBukti | null {
  if (event.kind === "approved") {
    return { aksi: "approve", pelaku: pelakuKeputusan(event, audit), pada: event.ts, catatan: "" };
  }
  if (event.kind === "rejected") {
    return {
      aksi: "reject",
      pelaku: pelakuKeputusan(event, audit),
      pada: event.ts,
      catatan: event.error?.trim() ?? "",
    };
  }
  if (event.kind === "deploy_result" && event.outcome === "rolled_back") {
    return {
      aksi: "rollback",
      pelaku: pelakuKeputusan(event, audit),
      pada: event.ts,
      catatan: event.error?.trim() ?? "",
    };
  }
  if (event.kind === "deploy_result" && event.environment === "production" && event.outcome === "success") {
    return { aksi: "promote", pelaku: pelakuKeputusan(event, audit), pada: event.ts, catatan: "" };
  }
  return null;
}

/**
 * Dokumen bukti satu rilis. `cetak_pada` bisa dipatok pemanggil supaya tes
 * deterministik; tanpa itu dipakai waktu sekarang.
 */
export function susunBuktiRilis(sumber: SumberBuktiRilis): BuktiRilis {
  const { release, events, audit, dicetak_oleh } = sumber;
  const urut = [...events].sort((kiri, kanan) => {
    const a = waktu(kiri.ts);
    const b = waktu(kanan.ts);
    if (a === null || b === null) return 0;
    return a - b;
  });

  const versi = [...urut].reverse().find((event) => event.versi?.trim())?.versi?.trim() ?? "";
  const deployTerakhir = [...urut].reverse().find((event) => event.kind === "deploy_result") ?? null;
  const pejabat = urut
    .map((event) => pejabatDari(event, audit))
    .filter((item): item is PejabatBukti => item !== null);

  const timelineSemua = urut.map((event) => ({
    ts: event.ts,
    kind: event.kind,
    ringkas: ringkasEvent(event, audit),
  }));
  const timeline = timelineSemua.slice(-BATAS_TIMELINE);

  const catatan: string[] = [];
  const tanpaPelaku = pejabat.filter((item) => item.pelaku === PELAKU_TIDAK_TERCATAT).length;
  if (tanpaPelaku > 0) {
    catatan.push(`${tanpaPelaku} keputusan tidak merekam pelaku di ledger maupun catatan audit.`);
  }
  if (timelineSemua.length > timeline.length) {
    catatan.push(
      `Timeline dipotong ke ${BATAS_TIMELINE} kejadian terakhir dari ${timelineSemua.length}.`,
    );
  }
  if (deployTerakhir === null) {
    catatan.push("Rilis ini belum punya event deploy.");
  }

  return {
    app: release.application_id,
    release_id: release.id,
    versi,
    status: release.status,
    environment: deployTerakhir?.environment ?? "",
    commit: release.commit_sha,
    commit_subject: release.commit_subject ?? "",
    branch: release.branch ?? "",
    repo_url: release.repo_url ?? "",
    build_number: Number(release.id.slice(release.id.lastIndexOf(":") + 1)) || 0,
    digest: release.image_digest ?? deployTerakhir?.digest ?? "",
    dibuat_oleh: release.dibuat_oleh,
    dibuat_pada: release.dibuat_pada,
    deploy:
      deployTerakhir === null
        ? null
        : {
            id: deployTerakhir.deployment_id ?? "",
            environment: deployTerakhir.environment,
            status: RINGKAS_OUTCOME[deployTerakhir.outcome ?? ""] ?? deployTerakhir.outcome ?? "",
            digest: deployTerakhir.digest ?? "",
            health: deployTerakhir.health ?? "",
            health_url: deployTerakhir.health_url ?? "",
            pada: deployTerakhir.ts,
            error: deployTerakhir.error?.trim() ?? "",
          },
    pejabat,
    timeline,
    timeline_total: timelineSemua.length,
    catatan,
    dicetak_oleh,
    cetak_pada: sumber.cetak_pada ?? new Date().toISOString(),
  };
}

function isDeployBukti(value: unknown): value is DeployBukti {
  return (
    hasKeys(value, [
      "id",
      "environment",
      "status",
      "digest",
      "health",
      "health_url",
      "pada",
      "error",
    ]) && Object.values(value).every(isString)
  );
}

function isPejabat(value: unknown): value is PejabatBukti {
  return hasKeys(value, ["aksi", "pelaku", "pada", "catatan"]) && Object.values(value).every(isString);
}

function isBarisTimeline(value: unknown): value is BarisTimelineBukti {
  return hasKeys(value, ["ts", "kind", "ringkas"]) && Object.values(value).every(isString);
}

export function isBuktiRilis(value: unknown): value is BuktiRilis {
  return (
    hasKeys(value, [
      "app",
      "release_id",
      "versi",
      "status",
      "environment",
      "commit",
      "commit_subject",
      "branch",
      "repo_url",
      "build_number",
      "digest",
      "dibuat_oleh",
      "dibuat_pada",
      "deploy",
      "pejabat",
      "timeline",
      "timeline_total",
      "catatan",
      "dicetak_oleh",
      "cetak_pada",
    ]) &&
    [
      "app",
      "release_id",
      "versi",
      "status",
      "environment",
      "commit",
      "commit_subject",
      "branch",
      "repo_url",
      "digest",
      "dibuat_oleh",
      "dibuat_pada",
      "dicetak_oleh",
      "cetak_pada",
    ].every((kunci) => isString(value[kunci])) &&
    isCount(value.build_number) &&
    isCount(value.timeline_total) &&
    (value.deploy === null || isDeployBukti(value.deploy)) &&
    Array.isArray(value.pejabat) &&
    value.pejabat.every(isPejabat) &&
    Array.isArray(value.timeline) &&
    value.timeline.every(isBarisTimeline) &&
    Array.isArray(value.catatan) &&
    value.catatan.every(isString)
  );
}

export function validateBuktiRilis(raw: unknown): BuktiRilis {
  if (!isBuktiRilis(raw)) throw new Error("invalid Autore bukti rilis payload");
  return raw;
}

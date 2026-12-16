import { hasExactKeys, hasKeys, isAbsentOr, isCount } from "./guards";

/** Status build cabang; sama dengan status run lain, plus "belum_dibangun". */
export type CabangStatus = "passed" | "failed" | "running" | "dilewati" | "belum_dibangun";

/** PR yang membuka cabang ini — dipakai QA untuk tahu apa yang sedang dikerjakan. */
export type PullRequestCabang = {
  nomor: number;
  judul: string;
  penulis: string;
  url: string;
};

export type CabangBuild = {
  nama: string;
  /** 0 = cabang sudah terpindai tapi buildnya belum jalan. */
  build: number;
  status: CabangStatus;
  mulai: string;
  durasi_ms: number;
  url: string;
  /** Tidak ada kalau cabangnya tidak punya PR (atau GitHub tidak terbaca). */
  pull_request?: PullRequestCabang;
};

/** Mirrors `autore cabang daftar --app <app> --json`. */
export type CabangPayload = {
  app: string;
  job: string;
  /** `false` = aplikasi ini belum punya job cabang (bukan kegagalan). */
  ada_job: boolean;
  generated_at: string;
  /** Satu baris per cabang (build terbaru), terbaru dulu. */
  cabang: CabangBuild[];
};

const cabangStatuses = new Set<string>(["passed", "failed", "running", "dilewati", "belum_dibangun"]);
const CABANG_KEYS = ["nama", "build", "status", "mulai", "durasi_ms", "url"];
const PR_KEYS = ["nomor", "judul", "penulis", "url"];
const PAYLOAD_KEYS = ["app", "job", "ada_job", "generated_at", "cabang"];

export function isPullRequestCabang(value: unknown): value is PullRequestCabang {
  return (
    hasExactKeys(value, PR_KEYS) &&
    isCount(value.nomor) &&
    typeof value.judul === "string" &&
    typeof value.penulis === "string" &&
    typeof value.url === "string"
  );
}

export function isCabangBuild(value: unknown): value is CabangBuild {
  return (
    hasKeys(value, CABANG_KEYS, ["pull_request"]) &&
    typeof value.nama === "string" &&
    isCount(value.build) &&
    typeof value.status === "string" &&
    cabangStatuses.has(value.status) &&
    typeof value.mulai === "string" &&
    isCount(value.durasi_ms) &&
    typeof value.url === "string" &&
    isAbsentOr(value.pull_request, isPullRequestCabang)
  );
}

export function isCabangPayload(raw: unknown): raw is CabangPayload {
  return (
    hasExactKeys(raw, PAYLOAD_KEYS) &&
    typeof raw.app === "string" &&
    typeof raw.job === "string" &&
    typeof raw.ada_job === "boolean" &&
    typeof raw.generated_at === "string" &&
    Array.isArray(raw.cabang) &&
    raw.cabang.every(isCabangBuild)
  );
}

export function validateCabang(raw: unknown): CabangPayload {
  if (!isCabangPayload(raw)) throw new Error("invalid cabang payload");
  return raw;
}

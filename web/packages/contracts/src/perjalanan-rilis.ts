import { hasKeys, isAbsentOr, isCount, isString } from "./guards";
import { BATAS_TIMELINE } from "./batas";
import {
  aksiAudit,
  isBarisAuditBukti,
  pelakuKeputusan,
  waktu,
  type BarisAuditBukti,
} from "./pelaku-audit";
import type { ReleaseEvent } from "./release-events";

/**
 * Perjalanan satu VERSI, bukan satu build. Ledger menyimpan satu event per build,
 * jadi versi yang sama bisa tercatat beberapa kali (`cek-cek` build 1–4 dan 49–50
 * semuanya commit yang sama) dan dokumen bukti per build tidak bisa menjawab
 * "versi ini sudah sampai mana".
 *
 * Turunan murni dari ledger + catatan audit: tidak ada berkas yang ditulis.
 */

/** Hanya kejadian yang membawa bukti; `requested`/`build_started`/`digest_verified` cuma kebisingan. */
const JENIS_LANGKAH: ReadonlyArray<ReleaseEvent["kind"]> = [
  "deploy_result",
  "approved",
  "rejected",
  "build_failed",
];

export type LangkahRilis = {
  ts: string;
  lingkungan: "staging" | "production";
  kind: ReleaseEvent["kind"];
  /** `success`/`rolled_back`/... dari ledger; string kosong untuk approve/reject. */
  outcome: string;
  build_number: number;
  digest: string;
  /** Login pelaku untuk keputusan; string kosong untuk langkah yang bukan keputusan. */
  pelaku: string;
  /** Alasan tolak / pesan galat, apa adanya. */
  catatan: string;
  /**
   * Ada di langkah yang berhasil SETELAH build sebelumnya gagal pada versi/commit
   * yang sama. Auditor selalu bertanya "kok gagal 14 Des tapi sukses 16 Des?" —
   * jawabannya direkam di sini, bukan disimpulkan pembaca.
   */
  ulangan?: { build_number: number; tahap: string };
};

export type PerjalananRilis = {
  app: string;
  versi: string;
  commit: string;
  branch: string;
  langkah: LangkahRilis[];
  langkah_total: number;
};

export type KunciPerjalanan = {
  /** Kosong untuk rilis lama yang dibangun sebelum gerbang versi ada. */
  versi?: string | null;
  commit?: string | null;
};

export type SumberPerjalanan = {
  app: string;
  kunci: KunciPerjalanan;
  events: ReleaseEvent[];
  audit: BarisAuditBukti[];
};

/**
 * Versi dulu; commit ikut dihitung karena event approve/reject ditulis sebelum
 * gerbang versi ada sehingga sering tidak punya `versi` — tanpa commit, langkah
 * persetujuan hilang dari perjalanan.
 */
function cocok(event: ReleaseEvent, app: string, versi: string, commit: string): boolean {
  if (event.app !== app) return false;
  if (versi !== "" && event.versi?.trim() === versi) return true;
  return commit !== "" && event.commit === commit;
}

function keLangkah(event: ReleaseEvent, audit: BarisAuditBukti[]): LangkahRilis {
  const keputusan = aksiAudit(event) !== "";
  return {
    ts: event.ts,
    lingkungan: event.environment,
    kind: event.kind,
    outcome: event.outcome ?? "",
    build_number: event.build_number,
    digest: event.digest ?? "",
    pelaku: keputusan ? pelakuKeputusan(event, audit) : "",
    // `rejected` memakai `error` sebagai alasan penolakan, `approved` memakai
    // `catatan`: satu kolom tampilan untuk dua-duanya.
    catatan: (event.error ?? event.catatan ?? "").trim(),
  };
}

/** `null` = tidak ada event yang bisa dipasangkan dengan kunci itu. */
export function susunPerjalananRilis(sumber: SumberPerjalanan): PerjalananRilis | null {
  const { app, kunci, events, audit } = sumber;
  const versi = kunci.versi?.trim() ?? "";
  const commit = kunci.commit?.trim() ?? "";
  if (versi === "" && commit === "") return null;

  const cocokSemua = events
    .filter((event) => JENIS_LANGKAH.includes(event.kind))
    .filter((event) => cocok(event, app, versi, commit))
    .sort((kiri, kanan) => (waktu(kiri.ts) ?? 0) - (waktu(kanan.ts) ?? 0));

  // Perjalanan itu daftar TAHAP, bukan riwayat build: satu commit bisa dideploy
  // puluhan kali ke staging dan itu tetap satu tahap, jadi deploy diringkas per
  // (lingkungan, hasil) dengan build terakhir menang. `outcome` ikut jadi kunci
  // supaya rollback tidak menghapus langkah sukses sebelumnya. Keputusan
  // (approve/reject) dijaga per event karena dua penyetuju bisa menandatangani
  // build yang sama dan keduanya harus terlihat.
  const unik = new Map<string, ReleaseEvent>();
  for (const event of cocokSemua) {
    const kunci =
      event.kind === "deploy_result"
        ? `${event.environment}|${event.outcome ?? ""}`
        : `keputusan|${event.id}`;
    unik.set(kunci, event);
  }
  const semua = [...unik.values()]
    .sort((kiri, kanan) => (waktu(kiri.ts) ?? 0) - (waktu(kanan.ts) ?? 0))
    .map((event) => keLangkah(event, audit));

  // Percobaan ulang: build yang gagal pada tahap mana, lalu build berikutnya sukses.
  // Hanya kegagalan SEBELUM langkah itu yang dihitung; kalau build terakhir gagal,
  // tidak ada langkah sukses untuk ditempeli catatan.
  const gagal = cocokSemua
    .filter((event) => event.kind === "build_failed")
    .map((event) => ({ build_number: event.build_number, tahap: event.error?.trim() ?? "" }));

  for (const langkah of semua) {
    if (langkah.kind !== "deploy_result" || langkah.outcome !== "success") continue;
    const sebelumnya = gagal
      .filter((g) => g.build_number < langkah.build_number)
      .sort((kiri, kanan) => kanan.build_number - kiri.build_number)[0];
    if (sebelumnya) langkah.ulangan = sebelumnya;
  }

  const terakhir = [...cocokSemua].reverse();
  return {
    app,
    versi: versi !== "" ? versi : (terakhir.find((event) => event.versi?.trim())?.versi?.trim() ?? ""),
    commit: commit !== "" ? commit : (terakhir[0]?.commit ?? ""),
    branch: terakhir.find((event) => event.branch?.trim())?.branch?.trim() ?? "",
    langkah: semua.slice(-BATAS_TIMELINE),
    langkah_total: semua.length,
  };
}

function isUlangan(value: unknown): value is { build_number: number; tahap: string } {
  return hasKeys(value, ["build_number", "tahap"]) && isCount(value.build_number) && isString(value.tahap);
}

function isLangkah(value: unknown): value is LangkahRilis {
  return (
    hasKeys(
      value,
      ["ts", "lingkungan", "kind", "outcome", "build_number", "digest", "pelaku", "catatan"],
      ["ulangan"],
    ) &&
    isAbsentOr(value.ulangan, isUlangan) &&
    isString(value.ts) &&
    (value.lingkungan === "staging" || value.lingkungan === "production") &&
    isString(value.kind) &&
    isString(value.outcome) &&
    isCount(value.build_number) &&
    isString(value.digest) &&
    isString(value.pelaku) &&
    isString(value.catatan)
  );
}

export function isPerjalananRilis(value: unknown): value is PerjalananRilis {
  return (
    hasKeys(value, ["app", "versi", "commit", "branch", "langkah", "langkah_total"]) &&
    ["app", "versi", "commit", "branch"].every((kunci) => isString(value[kunci])) &&
    isCount(value.langkah_total) &&
    Array.isArray(value.langkah) &&
    value.langkah.every(isLangkah)
  );
}

export { isBarisAuditBukti };
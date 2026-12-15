import { hasKeys, isString } from "./guards";
import type { ReleaseEvent } from "./release-events";

/**
 * Aturan "siapa yang melakukan ini" untuk event rilis. Dipakai dokumen bukti
 * satu rilis DAN perjalanan satu versi, supaya kedua tampilan tidak pernah
 * menebak pelaku dengan cara yang berbeda.
 */

/** Ditulis apa adanya, bukan ditebak dari nama atau waktu di luar jendela. */
export const PELAKU_TIDAK_TERCATAT = "tidak tercatat";

/** Jendela pencocokan pelaku antara event ledger dan baris audit. */
export const JENDELA_AUDIT_MS = 10 * 60 * 1000;

export type BarisAuditBukti = {
  ts: string;
  login: string;
  action: string;
  target: string;
  lingkungan: string;
};

export function waktu(ts: string): number | null {
  if (/^\d+Z?$/.test(ts)) return Number(ts.replace(/Z$/, "")) * 1000;
  const nilai = Date.parse(ts);
  return Number.isNaN(nilai) ? null : nilai;
}

/** Aksi audit yang sepadan dengan sebuah event; `""` = tidak punya padanan. */
export function aksiAudit(event: ReleaseEvent): string {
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
export function pelakuKeputusan(event: ReleaseEvent, audit: BarisAuditBukti[]): string {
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

export function isBarisAuditBukti(value: unknown): value is BarisAuditBukti {
  return hasKeys(value, ["ts", "login", "action", "target", "lingkungan"]) && Object.values(value).every(isString);
}
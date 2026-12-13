import {
  BATAS_AUDIT_PERAN,
  susunDokumenPeran,
  type BarisAuditPeran,
  type DokumenPeran,
} from "@autore/contracts";

import { bacaAudit, type BarisAuditLengkap } from "./audit";
import { bacaAllowlist, type SumberAllowlist } from "./session";

/**
 * Dokumen pemisahan peran untuk audit. Turunan dari allowlist yang SEDANG
 * berlaku (dibaca ulang tiap request, sama seperti gerbang otorisasi) dan
 * catatan audit yang sudah ada: tidak ada berkas yang ditulis, tidak ada baris
 * audit baru, dan tidak ada cache — dokumen lama bisa menyesatkan audit.
 */

export type BacaAuditPeran = () => Promise<BarisAuditLengkap[]>;

export async function getDokumenPeran(
  dicetakOleh: string,
  allowlist: SumberAllowlist = bacaAllowlist,
  audit: BacaAuditPeran = () => bacaAudit(BATAS_AUDIT_PERAN),
  now: () => number = Date.now,
): Promise<DokumenPeran> {
  const baris = (await audit()).map(
    (item): BarisAuditPeran => ({
      ts: item.ts,
      login: item.login,
      action: item.action,
      target: item.target,
      lingkungan: item.lingkungan,
      exit: item.exit,
    }),
  );

  return susunDokumenPeran({
    akun: allowlist(),
    audit: baris,
    dicetak_oleh: dicetakOleh,
    cetak_pada: new Date(now()).toISOString(),
  });
}

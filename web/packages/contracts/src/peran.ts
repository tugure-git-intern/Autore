import { hasKeys, isCount, isString } from "./guards";
import { ROLE_ORDER, roleAtLeast, type Role } from "./roles";

/**
 * Dokumen pemisahan peran untuk audit tahunan: siapa memegang peran apa, siapa
 * menyetujui dan mempromosikan rilis, serta perubahan pengguna & role. Semua
 * turunan dari allowlist yang sedang berlaku dan catatan audit yang sudah ada —
 * dokumen ini tidak menyimpan berkas dan tidak menulis baris audit baru.
 */

/** Jendela jejak: satu siklus audit tahunan, dibulatkan ke 90 hari. */
export const JENDELA_PERAN_HARI = 90;

const JENDELA_PERAN_MS = JENDELA_PERAN_HARI * 24 * 60 * 60 * 1000;

/** Baris audit yang dibaca, paling baru dulu; selebihnya dipotong. */
export const BATAS_AUDIT_PERAN = 500;

/** Aksi audit yang dihitung sebagai keputusan rilis. */
export const AKSI_KEPUTUSAN_PERAN = ["approve", "reject", "promote", "rollback"] as const;

/** Aksi audit halaman Pengaturan → Pengguna & Role (lihat `settings-users.ts`). */
export const AKSI_PENGGUNA_PERAN = "settings-users";

export type AkunPeran = {
  login: string;
  peran: Role;
  /** Dihitung dengan `roleAtLeast`, bukan daftar terpisah: urutan peran berubah pun ikut. */
  dapat_approve: boolean;
  dapat_promote: boolean;
  /**
   * Bisa menyetujui DAN mempromosikan rilis yang sama. Peran admin superset dari
   * `qa`, jadi setiap akun admin bernilai true — artinya pemisahan empat mata di
   * sini bergantung pada orang yang berbeda memegang peran, bukan pada sistem.
   */
  kuasa_ganda: boolean;
};

export type KeputusanPeran = {
  ts: string;
  pelaku: string;
  aksi: string;
  target: string;
  lingkungan: string;
  exit: number | null;
};

export type PerubahanAkunPeran = {
  ts: string;
  pelaku: string;
  target: string;
  exit: number | null;
};

export type RekapKeputusanPeran = { aksi: string; jumlah: number };

export type DokumenPeran = {
  jendela_hari: number;
  ringkasan: { admin: number; qa: number; dev: number; total: number };
  akun: AkunPeran[];
  /** Satu baris per aksi keputusan, termasuk yang jumlahnya nol. */
  rekap_keputusan: RekapKeputusanPeran[];
  keputusan: KeputusanPeran[];
  perubahan_akun: PerubahanAkunPeran[];
  /** Berapa baris audit yang benar-benar dibaca; dipotong `BATAS_AUDIT_PERAN`. */
  baris_dibaca: number;
  catatan: string[];
  dicetak_oleh: string;
  cetak_pada: string;
};

export type BarisAuditPeran = {
  ts: string;
  login: string;
  action: string;
  target: string;
  lingkungan: string;
  exit: number | null;
};

export type SumberDokumenPeran = {
  akun: ReadonlyMap<string, Role>;
  /** Baris audit apa adanya; penyaringan jendela dilakukan di sini. */
  audit: BarisAuditPeran[];
  dicetak_oleh: string;
  /** Bisa dipatok pemanggil supaya tes deterministik. */
  cetak_pada?: string;
};

/** Stempel waktu dalam milidetik; epoch detik dan ISO dua-duanya diterima. */
function waktu(ts: string): number | null {
  if (/^\d+Z?$/.test(ts)) return Number(ts.replace(/Z$/, "")) * 1000;
  const nilai = Date.parse(ts);
  return Number.isNaN(nilai) ? null : nilai;
}

/**
 * Waktu WIB untuk dokumen. Dipakai halaman dashboard dan dokumen Word sekaligus
 * supaya keduanya menampilkan jam yang sama.
 */
export function waktuWib(ts: string): string {
  const nilai = waktu(ts);
  if (nilai === null) return ts || "—";
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "short",
    timeStyle: "medium",
    timeZone: "Asia/Jakarta",
  }).format(nilai);
}

/**
 * Susun dokumen pemisahan peran dari allowlist + baris audit. `cetak_pada`
 * menjadi dasar jendela 90 hari (bukan `Date.now()` langsung) supaya dokumen
 * dan tesnya melihat rentang yang sama.
 */
export function susunDokumenPeran(sumber: SumberDokumenPeran): DokumenPeran {
  const cetak_pada = sumber.cetak_pada ?? new Date().toISOString();
  const batas = waktu(cetak_pada);

  const akun = [...sumber.akun.entries()]
    .map(([login, peran]): AkunPeran => {
      const dapat_approve = roleAtLeast(peran, "qa");
      const dapat_promote = roleAtLeast(peran, "admin");
      return {
        login,
        peran,
        dapat_approve,
        dapat_promote,
        kuasa_ganda: dapat_approve && dapat_promote,
      };
    })
    .sort(
      (kiri, kanan) =>
        ROLE_ORDER.indexOf(kanan.peran) - ROLE_ORDER.indexOf(kiri.peran) ||
        kiri.login.localeCompare(kanan.login),
    );

  const ringkasan = ROLE_ORDER.reduce(
    (jumlah, peran) => ({
      ...jumlah,
      [peran]: akun.filter((item) => item.peran === peran).length,
    }),
    { admin: 0, qa: 0, dev: 0, total: akun.length } as DokumenPeran["ringkasan"],
  );

  const baruDulu = (kiri: { ts: string }, kanan: { ts: string }) =>
    (waktu(kanan.ts) ?? 0) - (waktu(kiri.ts) ?? 0);

  const dalamJendela =
    batas === null
      ? sumber.audit
      : sumber.audit.filter((baris) => {
          const jam = waktu(baris.ts);
          return jam !== null && batas - jam <= JENDELA_PERAN_MS;
        });

  const keputusan = dalamJendela
    .filter((baris) => (AKSI_KEPUTUSAN_PERAN as readonly string[]).includes(baris.action))
    .map(
      (baris): KeputusanPeran => ({
        ts: baris.ts,
        pelaku: baris.login,
        aksi: baris.action,
        target: baris.target,
        lingkungan: baris.lingkungan,
        exit: baris.exit,
      }),
    )
    .sort(baruDulu);

  const perubahan_akun = dalamJendela
    .filter((baris) => baris.action === AKSI_PENGGUNA_PERAN)
    .map(
      (baris): PerubahanAkunPeran => ({
        ts: baris.ts,
        pelaku: baris.login,
        target: baris.target,
        exit: baris.exit,
      }),
    )
    .sort(baruDulu);

  const catatan: string[] = [];
  const ganda = akun.filter((item) => item.kuasa_ganda).length;
  if (ganda > 0) {
    catatan.push(
      `${ganda} akun berperan admin bisa menyetujui DAN mempromosikan rilis yang sama (peran admin mencakup qa). Pemisahan empat mata bergantung pada orang yang berbeda memegang peran, bukan pada sistem.`,
    );
  }
  if (sumber.audit.length >= BATAS_AUDIT_PERAN) {
    catatan.push(
      `Jejak dibaca dari ${BATAS_AUDIT_PERAN} baris audit terbaru saja; aksi yang lebih lama dari itu tidak terlihat di dokumen ini.`,
    );
  }
  const lebihTua = sumber.audit.length - dalamJendela.length;
  if (lebihTua > 0) {
    catatan.push(`${lebihTua} baris audit lebih tua dari ${JENDELA_PERAN_HARI} hari tidak ditampilkan.`);
  }
  if (keputusan.length === 0) {
    catatan.push(`Belum ada keputusan rilis dalam ${JENDELA_PERAN_HARI} hari terakhir.`);
  }
  if (keputusan.length > 0) {
    // Audit menanyakan ini: tabel peran = keadaan HARI INI, jejak = pelaku apa
    // adanya saat aksi terjadi. Tanpa catatan ini, akun yang perannya berubah
    // terbaca seperti pelanggaran izin padahal urutannya memang begitu.
    catatan.push(
      "Tabel peran menunjukkan peran yang berlaku saat dokumen dibuat; baris jejak menampilkan pelaku apa adanya seperti tercatat di audit, jadi akun yang perannya berubah bisa muncul sebagai pelaku aksi yang hari ini bukan haknya.",
    );
  }
  if (perubahan_akun.length === 0) {
    catatan.push(`Belum ada perubahan pengguna & role dalam ${JENDELA_PERAN_HARI} hari terakhir.`);
  }

  return {
    jendela_hari: JENDELA_PERAN_HARI,
    ringkasan,
    akun,
    rekap_keputusan: AKSI_KEPUTUSAN_PERAN.map((aksi) => ({
      aksi,
      jumlah: keputusan.filter((item) => item.aksi === aksi).length,
    })),
    keputusan,
    perubahan_akun,
    baris_dibaca: sumber.audit.length,
    catatan,
    dicetak_oleh: sumber.dicetak_oleh,
    cetak_pada,
  };
}

function isAkunPeran(value: unknown): value is AkunPeran {
  return (
    hasKeys(value, ["login", "peran", "dapat_approve", "dapat_promote", "kuasa_ganda"]) &&
    isString(value.login) &&
    isString(value.peran) &&
    typeof value.dapat_approve === "boolean" &&
    typeof value.dapat_promote === "boolean" &&
    typeof value.kuasa_ganda === "boolean"
  );
}

function isRekapKeputusan(value: unknown): value is RekapKeputusanPeran {
  return hasKeys(value, ["aksi", "jumlah"]) && isString(value.aksi) && isCount(value.jumlah);
}

function isKeputusanPeran(value: unknown): value is KeputusanPeran {
  return (
    hasKeys(value, ["ts", "pelaku", "aksi", "target", "lingkungan", "exit"]) &&
    isString(value.ts) &&
    isString(value.pelaku) &&
    isString(value.aksi) &&
    isString(value.target) &&
    isString(value.lingkungan) &&
    (value.exit === null || isCount(value.exit))
  );
}

function isPerubahanAkun(value: unknown): value is PerubahanAkunPeran {
  return (
    hasKeys(value, ["ts", "pelaku", "target", "exit"]) &&
    isString(value.ts) &&
    isString(value.pelaku) &&
    isString(value.target) &&
    (value.exit === null || isCount(value.exit))
  );
}

function isRingkasan(value: unknown): value is DokumenPeran["ringkasan"] {
  return (
    hasKeys(value, ["admin", "qa", "dev", "total"]) &&
    isCount(value.admin) &&
    isCount(value.qa) &&
    isCount(value.dev) &&
    isCount(value.total)
  );
}

export function isDokumenPeran(value: unknown): value is DokumenPeran {
  return (
    hasKeys(value, [
      "jendela_hari",
      "ringkasan",
      "akun",
      "rekap_keputusan",
      "keputusan",
      "perubahan_akun",
      "baris_dibaca",
      "catatan",
      "dicetak_oleh",
      "cetak_pada",
    ]) &&
    isCount(value.jendela_hari) &&
    isRingkasan(value.ringkasan) &&
    Array.isArray(value.akun) &&
    value.akun.every(isAkunPeran) &&
    Array.isArray(value.rekap_keputusan) &&
    value.rekap_keputusan.every(isRekapKeputusan) &&
    Array.isArray(value.keputusan) &&
    value.keputusan.every(isKeputusanPeran) &&
    Array.isArray(value.perubahan_akun) &&
    value.perubahan_akun.every(isPerubahanAkun) &&
    isCount(value.baris_dibaca) &&
    Array.isArray(value.catatan) &&
    value.catatan.every(isString) &&
    isString(value.dicetak_oleh) &&
    isString(value.cetak_pada)
  );
}

export function validateDokumenPeran(raw: unknown): DokumenPeran {
  if (!isDokumenPeran(raw)) throw new Error("invalid Autore dokumen peran payload");
  return raw;
}

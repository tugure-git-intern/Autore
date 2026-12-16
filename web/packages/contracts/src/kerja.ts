import { hasKeys, isCount, isString } from "./guards";
import type { RunRecord, RunStatus } from "./runs";

/**
 * Rekap kerja per developer: siapa mengerjakan build apa. Semua turunan dari
 * riwayat build Jenkins + catatan rilis yang sudah ada — halaman ini tidak
 * menyimpan berkas dan tidak menulis apa pun.
 *
 * Peringatan yang wajib tampil di UI: `penulis` adalah penulis commit terakhir
 * (`git log -1 --pretty=%an <%ae>`), bukan akun login dashboard. Ini bukan absensi.
 */

/** Satu build milik satu penulis commit. Dipakai di dalam; bukan bentuk wire. */
type Baris = {
  app: string;
  nomor: number;
  status: RunStatus;
  ts: string;
  commit_sha: string;
  /** Subjek commit; kosong bila build itu belum punya catatan rilis. */
  detail: string;
  versi: string;
  tautan: string;
};

/** Satu berkas yang berubah di dalam satu commit, ala halaman commit GitHub. */
export type PerubahanBerkas = {
  status: "ditambah" | "diubah" | "dihapus" | "dinamai";
  berkas: string;
  /** Baris ditambah menurut git; `null` kalau git tak menghitungnya (berkas biner). */
  tambah: number | null;
  /** Baris dihapus menurut git; `null` kalau git tak menghitungnya (berkas biner). */
  hapus: number | null;
};

/** Daftar perubahan per SHA commit; SHA yang tidak ada di peta berarti tidak terbaca. */
export type PetaPerubahan = ReadonlyMap<string, readonly PerubahanBerkas[]>;

/**
 * Satu pekerjaan = satu commit di satu aplikasi, walau buildnya berkali-kali.
 * Dua commit berbeda tetap dua pekerjaan walau subjeknya sama; satu commit yang
 * menyentuh dua app tetap dua pekerjaan. Itu sebabnya kuncinya SHA + app.
 */
export type PekerjaanCommit = {
  kunci: string;
  sha: string;
  app: string;
  /** Subjek commit terbaru yang punya catatan; kosong bila tak ada catatan. */
  judul: string;
  versi: string;
  /** Build terbaru di kelompok ini yang menentukan nomor, tautan, dan status. */
  ts: string;
  nomor: number;
  tautan: string;
  status: RunStatus;
  jumlah_build: number;
  jumlah_gagal: number;
  /** Perubahan berkas di commit ini; kosong kalau salinan repo tak terbaca. */
  perubahan: PerubahanBerkas[];
};

export type VersiAplikasi = { app: string; versi: string };

export type KerjaDeveloper = {
  /** Apa adanya dari Jenkins, mis. "Alif <alif@tugu-re.com>". */
  penulis: string;
  jumlah_build: number;
  jumlah_aplikasi: number;
  jumlah_gagal: number;
  /** Versi terakhir yang terlihat per aplikasi, urut nama app. */
  versi: VersiAplikasi[];
  /** Terbaru dulu. */
  pekerjaan: PekerjaanCommit[];
};

/** Satu PR terbuka dari GitHub, dipetakan ke aplikasi lewat `repo_url` di ledger. */
export type PullRequestRingkas = {
  app: string;
  nomor: number;
  judul: string;
  penulis: string;
  url: string;
  dibuat_pada: string;
  draft: boolean;
  /** Nama cabang asal PR (`head.ref`); dipakai mencocokkan build cabang. */
  cabang: string;
};

/**
 * Hasil pembacaan GitHub. Tiga nilai sengaja dibedakan supaya halaman bisa
 * membedakan "tidak ada PR" dari "tidak bisa membaca GitHub" — dua hal berbeda.
 */
export type StatusPullRequest = "ok" | "belum_dikonfigurasi" | "gagal";

export type KerjaPayload = {
  generated_at: string;
  /** PR terbuka per aplikasi; kosong kalau `pull_request_status` bukan "ok". */
  pull_requests: PullRequestRingkas[];
  pull_request_status: StatusPullRequest;
  /**
   * Rentang tanggal yang benar-benar ada di data — bukan angka jarak yang
   * dipatok. Kalau retensi Jenkins berubah, halaman ikut sendiri.
   */
  rentang: { dari: string; sampai: string };
  developers: KerjaDeveloper[];
  /** Build yang tidak bisa diatribusikan (penulis kosong). */
  tanpa_penulis: number;
  total_build: number;
};

/** Tanda strip untuk rentang kosong — bukan tanggal karangan. */
export const TANPA_TANGGAL = "—";

/** Waktu terbaru per aplikasi yang punya versi; versi kosong tidak menimpa. */
function versiPerAplikasi(baris: readonly Baris[]): VersiAplikasi[] {
  const peta = new Map<string, { ts: string; versi: string }>();
  for (const item of baris) {
    if (!item.versi) continue;
    const lama = peta.get(item.app);
    if (!lama || item.ts > lama.ts) peta.set(item.app, { ts: item.ts, versi: item.versi });
  }
  return [...peta.entries()]
    .map(([app, isi]) => ({ app, versi: isi.versi }))
    .sort((kiri, kanan) => kiri.app.localeCompare(kanan.app));
}

/**
 * Identitas kelompok. Build yang belum punya catatan commit (SHA kosong) tidak
 * boleh bergabung — kalau tidak, semua build tanpa keterangan menumpuk jadi satu
 * baris raksasa yang bukan satu pekerjaan.
 */
function kunciPekerjaan(baris: Baris): string {
  return baris.commit_sha
    ? `${baris.app}\u0000${baris.commit_sha}`
    : `${baris.app}\u0000tanpa-sha#${baris.nomor}`;
}

/**
 * Build dari commit yang sama jadi satu pekerjaan. Judul, versi, dan tautan
 * diambil dari build terbaru yang memilikinya — build ulang tanpa catatan rilis
 * tidak menghapus keterangan yang sudah diketahui.
 */
export function kelompokkanPekerjaan(
  baris: readonly Baris[],
  perubahan: PetaPerubahan = new Map(),
): PekerjaanCommit[] {
  const kelompok = new Map<string, Baris[]>();
  for (const item of baris) {
    const kunci = kunciPekerjaan(item);
    const daftar = kelompok.get(kunci);
    if (daftar) daftar.push(item);
    else kelompok.set(kunci, [item]);
  }

  return [...kelompok.entries()]
    .map(([kunci, isi]): PekerjaanCommit => {
      const urut = [...isi].sort(
        (kiri, kanan) => kanan.ts.localeCompare(kiri.ts) || kanan.nomor - kiri.nomor,
      );
      const terbaru = urut[0];
      return {
        kunci,
        sha: terbaru.commit_sha,
        app: terbaru.app,
        judul: urut.find((item) => item.detail !== "")?.detail ?? "",
        versi: urut.find((item) => item.versi !== "")?.versi ?? "",
        ts: terbaru.ts,
        nomor: terbaru.nomor,
        tautan: urut.find((item) => item.tautan !== "")?.tautan ?? "",
        status: terbaru.status,
        jumlah_build: urut.length,
        jumlah_gagal: urut.filter((item) => item.status === "failed").length,
        perubahan: [...(perubahan.get(terbaru.commit_sha) ?? [])],
      };
    })
    .sort(
      (kiri, kanan) =>
        kanan.ts.localeCompare(kiri.ts) ||
        kiri.app.localeCompare(kanan.app) ||
        kanan.nomor - kiri.nomor,
    );
}

/**
 * Kelompokkan build per penulis commit. Penulis kosong tidak dibuatkan kartu —
 * ia hanya dihitung di `tanpa_penulis`, supaya halaman tidak menampilkan
 * developer tanpa nama.
 */
export function susunKerja(
  runs: readonly RunRecord[],
  sekarang: string = new Date().toISOString(),
  pullRequests: readonly PullRequestRingkas[] = [],
  statusPullRequest: StatusPullRequest = "ok",
  perubahan: PetaPerubahan = new Map(),
): KerjaPayload {
  // Kunci = penulis huruf kecil: `MAliffadlan` dan `maliffadlan` (email sama)
  // pernah terhitung sebagai dua developer. `tampil` menyimpan ejaan dari run
  // terbaru orang itu, jadi namanya tidak berubah-ubah sendiri.
  const kelompok = new Map<string, { tampil: string; ts: string; baris: Baris[] }>();
  let tanpaPenulis = 0;

  for (const run of runs) {
    const penulis = (run.author ?? "").trim();
    if (penulis === "") {
      tanpaPenulis += 1;
      continue;
    }
    const baris: Baris = {
      app: run.app,
      nomor: run.number,
      status: run.status,
      ts: run.started_at,
      commit_sha: run.commit_sha ?? "",
      detail: (run.commit_subject ?? "").trim(),
      versi: (run.versi ?? "").trim(),
      tautan: run.url ?? "",
    };
    const kunciOrang = penulis.toLowerCase();
    const daftar = kelompok.get(kunciOrang);
    if (daftar) {
      daftar.baris.push(baris);
      if (run.started_at > daftar.ts) {
        daftar.tampil = penulis;
        daftar.ts = run.started_at;
      }
    } else {
      kelompok.set(kunciOrang, { tampil: penulis, ts: run.started_at, baris: [baris] });
    }
  }

  const developers = [...kelompok.values()]
    .map(({ tampil, baris }): KerjaDeveloper => {
      const urut = [...baris].sort((kiri, kanan) => kanan.ts.localeCompare(kiri.ts));
      return {
        penulis: tampil,
        jumlah_build: urut.length,
        jumlah_aplikasi: new Set(urut.map((item) => item.app)).size,
        jumlah_gagal: urut.filter((item) => item.status === "failed").length,
        versi: versiPerAplikasi(urut),
        pekerjaan: kelompokkanPekerjaan(urut, perubahan),
      };
    })
    .sort(
      (kiri, kanan) =>
        kanan.jumlah_build - kiri.jumlah_build || kiri.penulis.localeCompare(kanan.penulis),
    );

  const waktu = runs.map((run) => run.started_at).filter((ts) => ts !== "");
  return {
    generated_at: sekarang,
    pull_requests: [...pullRequests].sort(
      (kiri, kanan) =>
        kiri.app.localeCompare(kanan.app) || kanan.nomor - kiri.nomor,
    ),
    pull_request_status: statusPullRequest,
    rentang: {
      dari: waktu.length > 0 ? waktu.reduce((a, b) => (a < b ? a : b)) : TANPA_TANGGAL,
      sampai: waktu.length > 0 ? waktu.reduce((a, b) => (a > b ? a : b)) : TANPA_TANGGAL,
    },
    developers,
    tanpa_penulis: tanpaPenulis,
    total_build: runs.length,
  };
}

/** Tanggal WIB tanpa jam — rentang dibaca "10 Des 2026 – 14 Des 2026". */
export function tanggalWib(ts: string): string {
  if (ts === TANPA_TANGGAL) return TANPA_TANGGAL;
  const nilai = Date.parse(ts);
  if (Number.isNaN(nilai)) return ts || TANPA_TANGGAL;
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeZone: "Asia/Jakarta",
  }).format(nilai);
}

const STATUS_PERUBAHAN: readonly PerubahanBerkas["status"][] = [
  "ditambah",
  "diubah",
  "dihapus",
  "dinamai",
];

function isVersiAplikasi(value: unknown): value is VersiAplikasi {
  return hasKeys(value, ["app", "versi"]) && isString(value.app) && isString(value.versi);
}

/** Baris hitungan git: angka, atau `null` untuk berkas biner. */
function isBaris(value: unknown): value is number | null {
  return value === null || isCount(value);
}

function isPerubahanBerkas(value: unknown): value is PerubahanBerkas {
  return (
    hasKeys(value, ["status", "berkas", "tambah", "hapus"]) &&
    isString(value.status) &&
    (STATUS_PERUBAHAN as readonly string[]).includes(value.status) &&
    isString(value.berkas) &&
    isBaris(value.tambah) &&
    isBaris(value.hapus)
  );
}

function isPekerjaanCommit(value: unknown): value is PekerjaanCommit {
  return (
    hasKeys(value, [
      "kunci",
      "sha",
      "app",
      "judul",
      "versi",
      "ts",
      "nomor",
      "tautan",
      "status",
      "jumlah_build",
      "jumlah_gagal",
      "perubahan",
    ]) &&
    isString(value.kunci) &&
    isString(value.sha) &&
    isString(value.app) &&
    isString(value.judul) &&
    isString(value.versi) &&
    isString(value.ts) &&
    isCount(value.nomor) &&
    isString(value.tautan) &&
    isString(value.status) &&
    isCount(value.jumlah_build) &&
    isCount(value.jumlah_gagal) &&
    Array.isArray(value.perubahan) &&
    value.perubahan.every(isPerubahanBerkas)
  );
}

function isKerjaDeveloper(value: unknown): value is KerjaDeveloper {
  return (
    hasKeys(value, [
      "penulis",
      "jumlah_build",
      "jumlah_aplikasi",
      "jumlah_gagal",
      "versi",
      "pekerjaan",
    ]) &&
    isString(value.penulis) &&
    isCount(value.jumlah_build) &&
    isCount(value.jumlah_aplikasi) &&
    isCount(value.jumlah_gagal) &&
    Array.isArray(value.versi) &&
    value.versi.every(isVersiAplikasi) &&
    Array.isArray(value.pekerjaan) &&
    value.pekerjaan.every(isPekerjaanCommit)
  );
}

function isPullRequestRingkas(value: unknown): value is PullRequestRingkas {
  return (
    hasKeys(value, ["app", "nomor", "judul", "penulis", "url", "dibuat_pada", "draft", "cabang"]) &&
    isString(value.app) &&
    isCount(value.nomor) &&
    isString(value.judul) &&
    isString(value.penulis) &&
    isString(value.url) &&
    isString(value.dibuat_pada) &&
    typeof value.draft === "boolean" &&
    isString(value.cabang)
  );
}

const STATUS_PR: readonly StatusPullRequest[] = ["ok", "belum_dikonfigurasi", "gagal"];

function isStatusPullRequest(value: unknown): value is StatusPullRequest {
  return typeof value === "string" && (STATUS_PR as readonly string[]).includes(value);
}

function isRentang(value: unknown): value is KerjaPayload["rentang"] {
  return hasKeys(value, ["dari", "sampai"]) && isString(value.dari) && isString(value.sampai);
}

export function isKerjaPayload(value: unknown): value is KerjaPayload {
  return (
    hasKeys(value, [
      "generated_at",
      "rentang",
      "developers",
      "tanpa_penulis",
      "total_build",
      "pull_requests",
      "pull_request_status",
    ]) &&
    isString(value.generated_at) &&
    isRentang(value.rentang) &&
    Array.isArray(value.pull_requests) &&
    value.pull_requests.every(isPullRequestRingkas) &&
    isStatusPullRequest(value.pull_request_status) &&
    Array.isArray(value.developers) &&
    value.developers.every(isKerjaDeveloper) &&
    isCount(value.tanpa_penulis) &&
    isCount(value.total_build)
  );
}

export function validateKerjaPayload(raw: unknown): KerjaPayload {
  if (!isKerjaPayload(raw)) throw new Error("invalid Autore kerja payload");
  return raw;
}

/**
 * Isi perubahan satu commit: teks diff apa adanya dari salinan repo di
 * workspace. Dibaca per permintaan (bukan bagian dari KerjaPayload) supaya
 * halaman rekap tidak memikul diff seluruh riwayat sekaligus.
 */
export type IsiPerubahan = {
  sha: string;
  teks: string;
  /** Benar kalau commitnya lebih besar dari batas tampilan; teksnya dipotong. */
  dipotong: boolean;
};

function isIsiPerubahan(value: unknown): value is IsiPerubahan {
  return (
    hasKeys(value, ["sha", "teks", "dipotong"]) &&
    isString(value.sha) &&
    isString(value.teks) &&
    typeof value.dipotong === "boolean"
  );
}

export function validateIsiPerubahan(raw: unknown): IsiPerubahan {
  if (!isIsiPerubahan(raw)) throw new Error("invalid Autore change content payload");
  return raw;
}

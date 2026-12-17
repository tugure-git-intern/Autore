import { appendFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  digantikanDiStaging,
  foldReleaseEvents,
  isReleaseEvent,
  type FoldResult,
  type Release,
  type ReleaseEvent,
} from "@autore/contracts";
import { catatAudit, type PencatatAudit } from "./audit";
import { ambilKunci, pemegangKunci } from "./kunci";
import { bacaLingkungan, type KonfigLingkungan } from "./lingkungan";
import { bacaPenanda, kunciPenanda } from "./antrean";
import { jalurWorkspace } from "./workspace";
import type { Identitas } from "./session";

/**
 * Path ledger = workspace yang sama dengan CLI (`workspace.rs`:
 * `AUTORE_WORKSPACE`, atau `~/autore-workspace`). `autore release status --json`
 * — yang jadi sumber GET /api/releases — membaca berkas ini, jadi keputusan
 * approval harus mendarat di berkas yang sama; kalau tidak, keputusan akan
 * terlihat di dashboard tapi hilang di pipeline.
 *
 * Dibaca tiap panggilan, bukan sekali saat import: unit bisa pindah workspace
 * tanpa restart dan tes bisa mengarahkannya ke direktori sementara.
 */
export function jalurLedger(env: NodeJS.ProcessEnv = process.env): string {
  return join(jalurWorkspace(env), "release-state.json");
}

/** Nama direktori segmen, sama dengan CLI Rust (`ledger::DIR`). */
const DIR_SEGMEN = "release-state";

/** Segmen bulanan dari prefix `ts` (`2026-12-07T...` -> `2026-12.jsonl`). */
function namaSegmen(ts: string): string | null {
  const bulan = ts.slice(0, 7);
  return /^\d{4}-\d{2}$/.test(bulan) ? `${bulan}.jsonl` : null;
}

export type HasilKeputusan =
  | { ok: true; status: 200; release: Release }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string };

export type ApprovalHandler = {
  /** `catatan` wajib: persetujuan tanpa alasan tertulis tidak punya jejak audit. */
  approve(id: string, actor: Identitas, catatan: string): Promise<HasilKeputusan>;
  reject(id: string, actor: Identitas, alasan: string): Promise<HasilKeputusan>;
};

export type Ledger = { version: 1; events: unknown[] };

/**
 * Ledger mentah. Berkas hilang/rusak/versi lain dibaca sebagai KOSONG: tanpa
 * event, release tidak ditemukan dan keputusannya ditolak — tidak ada yang
 * ditulis ke berkas yang tidak kita pahami, apalagi ke path tebakan.
 */
/** Direktori segmen bulanan, sejajar dengan ledger lama (`<ws>/release-state/`). */
function dirSegmen(jalur: string): string {
  return join(dirname(jalur), DIR_SEGMEN);
}

/** Baca semua segmen `*.jsonl` berurutan; baris rusak dilewati, bukan menggagalkan. */
function bacaSegmen(jalur: string): unknown[] {
  const dir = dirSegmen(jalur);
  let nama: string[];
  try {
    nama = readdirSync(dir).filter((item) => item.endsWith(".jsonl")).sort();
  } catch {
    return [];
  }
  const hasil: unknown[] = [];
  for (const satu of nama) {
    let isi: string;
    try {
      isi = readFileSync(join(dir, satu), "utf8");
    } catch {
      continue;
    }
    for (const baris of isi.split("\n")) {
      if (!baris.trim()) continue;
      try {
        hasil.push(JSON.parse(baris));
      } catch {
        // Baris rusak (mis. tulisan terpotong) dilewati; sisanya tetap terbaca.
      }
    }
  }
  return hasil;
}

/**
 * Ledger mentah: gabungan ledger lama (`release-state.json`) dan segmen bulanan
 * (`release-state/YYYY-MM.jsonl`), dibuang duplikatnya per id. Ledger lama dibaca
 * lebih dulu supaya urutan event ber-`ts` sama mengikuti urutan penulisan asli.
 *
 * Berkas hilang/rusak/versi lain dibaca sebagai KOSONG: tanpa event, release
 * tidak ditemukan dan keputusannya ditolak — tidak ada yang ditulis ke berkas
 * yang tidak kita pahami, apalagi ke path tebakan.
 */
export function bacaLedgerMentah(jalur: string): Ledger {
  const kandidat: unknown[] = [];
  try {
    const record = JSON.parse(readFileSync(jalur, "utf8")) as { version?: unknown; events?: unknown };
    if (record.version === 1 && Array.isArray(record.events)) {
      kandidat.push(...record.events);
    }
  } catch {
    // Belum ada berkas / JSON rusak: diperlakukan sebagai ledger kosong.
  }
  kandidat.push(...bacaSegmen(jalur));

  const terlihat = new Set<string>();
  const events: unknown[] = [];
  for (const event of kandidat) {
    const id = (event as { id?: unknown } | null)?.id;
    if (typeof id === "string") {
      if (terlihat.has(id)) continue;
      terlihat.add(id);
    }
    events.push(event);
  }
  return { version: 1, events };
}

/** Id release = `<app>:<commit>:<build>`; yang dibutuhkan kunci hanya bagian app. */
export function appDariId(id: string): string | null {
  const pisah = id.indexOf(":");
  const app = pisah === -1 ? "" : id.slice(0, pisah).trim();
  return app ? app : null;
}

function bangunEvent(input: {
  kind: "approved" | "rejected";
  release: Release;
  build: number;
  actor: string;
  ts: string;
  alasan?: string;
  catatan?: string;
}): ReleaseEvent {
  const { kind, release, build, actor, ts } = input;
  const dasar = {
    id: `${release.application_id}-${build}-${kind}`,
    ts,
    kind,
    app: release.application_id,
    // Keputusan diambil pada tahap staging: produksi baru dibuka setelah disetujui.
    environment: "staging" as const,
    request_id: `web-${actor}`,
    commit: release.commit_sha,
    build_number: build,
    actor,
  };
  if (kind === "rejected") return { ...dasar, error: (input.alasan ?? "").trim() };
  // Catatan persetujuan ikut ke ledger: itu yang dibaca audit, bukan layar.
  const catatan = (input.catatan ?? "").trim();
  return catatan ? { ...dasar, catatan } : dasar;
}

/** Pesan fold kontrak → kode HTTP: keputusan yang ditolak fold selalu soal status (409). */
function terjemah(error: unknown): HasilKeputusan {
  const pesan = error instanceof Error ? error.message : String(error);
  return {
    ok: false,
    status: 409,
    error: `status release tidak mengizinkan keputusan ini: ${pesan}`,
  };
}

/**
 * Tulis atomik (tmp lalu rename) di dalam kunci aplikasi, idempoten per id event,
 * dan dipangkas pada 500 event seperti CLI Rust.
 *
 * Batas serialisasi: kunci di `kunci.ts` hanya berlaku DI DALAM proses API ini.
 * CLI Rust menulis ledger yang sama saat pipeline jalan dan memakai lock berkas
 * sendiri (`release-state.append.lock`); race lintas proses bisa terjadi dan itu
 * DITERIMA — keputusan approval diambil di luar jendela build, dan penulisan
 * atomik membuat berkas hasilnya tetap utuh (bukan setengah tertulis).
 */
function tulisEvent(jalur: string, event: ReleaseEvent): void {
  const mentah = bacaLedgerMentah(jalur);
  // Idempoten berdasarkan id event: approve/reject yang id-nya sudah ada tidak
  // menulis event kedua, karena event ganda merusak jejak keputusan.
  if (mentah.events.some((item) => (item as { id?: unknown }).id === event.id)) return;

  const nama = namaSegmen(event.ts);
  if (!nama) throw new Error(`stempel waktu event tidak sah: ${event.ts}`);
  const dir = dirSegmen(jalur);
  mkdirSync(dir, { recursive: true });
  // Append satu baris: tidak ada baca-ubah-tulis berkas besar, dan tidak ada
  // pemangkasan. Riwayat hanya hilang kalau manusia menghapusnya sendiri.
  appendFileSync(join(dir, nama), `${JSON.stringify(event)}\n`, { encoding: "utf8", mode: 0o664 });
}

export type ApprovalDeps = {
  /** Path ledger; default `jalurLedger()`. */
  ledger?: () => string;
  clock?: () => string;
  /** Konfigurasi environment per app; default membaca `environments.json`. */
  lingkungan?: (app: string) => KonfigLingkungan;
  /**
   * Pencatat jejak audit. Default menulis ke `audit.log` yang sama dengan aksi
   * CLI, supaya "siapa menyetujui/menolak" ikut terbaca di halaman Catatan Audit
   * tanpa harus membuka ledger. Gagal menulis audit tidak menggagalkan keputusan.
   */
  audit?: PencatatAudit;
  /**
   * Sudah dibukakah kartu rilis ini oleh orang itu? Gerbang audit: persetujuan
   * hanya sah kalau bukti rilisnya pernah dibuka. Default membaca penanda antrean
   * (`antrean-dibuka.json`) - sumber yang sama dengan lencana "dibuka" di kartu.
   */
  sudahDibuka?: (login: string, id: string) => Promise<boolean>;
};

/**
 * Approval release: `POST /api/releases/:id/{approve,reject}`. Handler ini tidak
 * menyentuh HTTP — gerbang role ada di middleware, jadi keputusan di sini hanya
 * soal status release dan kunci aplikasi.
 */
export function hatchApprovals(deps: ApprovalDeps = {}): ApprovalHandler {
  const jalur = deps.ledger ?? (() => jalurLedger());
  const jam = deps.clock ?? (() => new Date().toISOString());
  const konfig = deps.lingkungan ?? bacaLingkungan;
  const audit = deps.audit ?? catatAudit;
  const sudahDibuka =
    deps.sudahDibuka ??
    (async (login: string, id: string) => {
      const penanda = await bacaPenanda();
      return Boolean(penanda[kunciPenanda(login, id)]);
    });

  async function keputusan(
    kind: "approved" | "rejected",
    id: string,
    actor: Identitas,
    alasan?: string,
    catatan?: string,
  ): Promise<HasilKeputusan> {
    const dipangkasId = id.trim();
    const app = appDariId(dipangkasId);
    if (!app) return { ok: false, status: 404, error: `release "${id}" tidak dikenal` };
    if (kind === "rejected" && !(alasan ?? "").trim()) {
      return { ok: false, status: 400, error: "alasan penolakan wajib diisi" };
    }
    // Dua syarat jejak audit, dan keduanya di API - bukan cuma di layar:
    // 1) persetujuan wajib beralasan, 2) kartunya harus pernah dibuka.
    if (kind === "approved" && !(catatan ?? "").trim()) {
      return { ok: false, status: 400, error: "catatan persetujuan wajib diisi" };
    }
    if (kind === "approved" && !(await sudahDibuka(actor.login, dipangkasId))) {
      return {
        ok: false,
        status: 409,
        error:
          "kartu rilis ini belum kamu buka; buka bukti rilisnya dulu sebelum menyetujui",
      };
    }

    // Kunci aplikasi yang sama dengan deploy/scan/quick-start: keputusan tidak
    // boleh menulis ledger aplikasi yang sedang dibangun pipeline.
    const lepas = ambilKunci(app, "approval");
    if (!lepas) {
      return {
        ok: false,
        status: 409,
        error: `aksi ${pemegangKunci(app) ?? "approval"} masih berjalan, tunggu sampai selesai`,
      };
    }
    try {
      const berkas = jalur();
      const relevan = bacaLedgerMentah(berkas).events
        .filter(isReleaseEvent)
        .filter((event) => event.app === app);

      let sebelum: FoldResult;
      try {
        sebelum = foldReleaseEvents(relevan, konfig(app).productionTarget);
      } catch {
        // Ledger aplikasi ini sudah tidak konsisten sebelum kita menulis: keputusan
        // apa pun hanya menambah kekacauan, jadi ditolak.
        return { ok: false, status: 409, error: `ledger release ${app} tidak konsisten` };
      }
      const release = sebelum.releases.find((item) => item.id === dipangkasId);
      if (!release) return { ok: false, status: 404, error: `release "${dipangkasId}" tidak ada` };

      const build = Number(release.id.slice(release.id.lastIndexOf(":") + 1));
      if (!Number.isInteger(build)) {
        return { ok: false, status: 409, error: `id release "${release.id}" tanpa nomor build` };
      }

      // Idempoten: approve ulang pada release yang sudah disetujui tidak mengubah
      // apa pun (termasuk approved_by) dan tidak menulis event kedua.
      if (kind === "approved" && release.status === "disetujui") {
        return { ok: true, status: 200, release };
      }

      // Empat mata: pembuat release tidak boleh menyetujui rilisnya sendiri.
      if (kind === "approved" &&
        release.dibuat_oleh.trim().toLowerCase() === actor.login.trim().toLowerCase()) {
        return {
          ok: false,
          status: 403,
          error: "pembuat release tidak boleh menyetujui rilisnya sendiri",
        };
      }

      // Rilis yang sudah digantikan build lebih baru di staging tidak disetujui:
      // menyetujuinya hanya menumpuk rilis mati di dashboard. Menolak tetap boleh
      // supaya rilis lama bisa dibersihkan.
      if (kind === "approved") {
        const pengganti = digantikanDiStaging(release.id, sebelum.environments, sebelum.deployments);
        if (pengganti) {
          return {
            ok: false,
            status: 409,
            error: `rilis ${release.id} sudah digantikan ${pengganti} di staging; setujui rilis yang sedang aktif`,
          };
        }
      }

      const event = bangunEvent({
        kind,
        release,
        build,
        actor: actor.login,
        ts: jam(),
        alasan,
        catatan,
      });

      let sesudah: FoldResult;
      try {
        sesudah = foldReleaseEvents([...relevan, event], konfig(app).productionTarget);
      } catch (error) {
        // Fold adalah validatornya: status yang salah ditolak di sana, jadi tidak
        // ada jalur yang bisa menulis event tidak sah.
        return terjemah(error);
      }

      // Cek apakah event diabaikan (status salah, digest tidak cocok, dll)
      const diabaikan = sesudah.diabaikan.find(d => d.event_id === event.id);
      if (diabaikan) {
        return {
          ok: true,
          status: 200,
          release: sesudah.releases.find((item) => item.id === release.id) ?? release,
        };
      }

      tulisEvent(berkas, event);
      // Jejak audit ditulis SETELAH event mendarat di ledger: kalau penulisan
      // ledger gagal, tidak ada baris audit yang mengklaim keputusan terjadi.
      // Sengaja tidak ditunggu (`void`): audit efek samping, dan menunggunya
      // memperpanjang kunci aplikasi sampai dua approve bersamaan saling tolak.
      void audit({
        login: actor.login,
        email: actor.email,
        action: kind === "approved" ? "approve" : "reject",
        target: app,
        lingkungan: "staging",
        exit: 0,
      });
      return {
        ok: true,
        status: 200,
        release: sesudah.releases.find((item) => item.id === release.id) ?? release,
      };
    } finally {
      lepas();
    }
  }

  return {
    approve: (id, actor, catatan) => keputusan("approved", id, actor, undefined, catatan),
    reject: (id, actor, alasan) => keputusan("rejected", id, actor, alasan),
  };
}

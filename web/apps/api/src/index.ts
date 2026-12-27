import { rateLimit } from "./rate-limit";
import { serve } from "@hono/node-server";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { pathToFileURL } from "node:url";
import { hatchActions, spawnAutore, type ActionResult, type Actions } from "./actions";
import { loadDashboardStatus, runAutore, type RunAutore } from "./status";
import { loadVersiCli } from "./version";
import { roleAtLeast, roleFor, type ActivePayload, type BuktiRilis, type CabangPayload, type DokumenPeran, type IsiPerubahan, type KerjaPayload, type NotifikasiPayload, type RunsPayload, type SbomResult, type UsersSaveBody } from "@autore/contracts";
import { getRunsLengkap } from "./runs";
import { getActive } from "./active";
import { getCabang } from "./cabang";
import { bacaBodyQuickStart, type HasilBaca } from "./quick-start";
import { bacaBodyConnect, type HasilBacaConnect } from "./connect";
import { bacaBodyHapusApp, type HasilBacaHapus } from "./hapus-app";
import { hatchSbom } from "./sbom";
import { bacaAllowlist, requireSession, type AuthApi, type SesiVars } from "./session";
import { bacaAudit, type BarisAuditLengkap } from "./audit";
import { getNotifikasi } from "./notifikasi";
import { bacaPenandaDibaca, tandaiDibaca } from "./notifikasi-dibaca";
import { getBuktiRilis } from "./bukti-rilis";
import { getDokumenPeran } from "./peran";
import { getKerja } from "./kerja";
import { bacaIsiPerubahan } from "./perubahan-commit";
import { getAntrean, tandaiDibuka, type AntreanLoader, type TandaiAntreanDibuka } from "./antrean";
import { buatDocxPeran } from "./peran-docx";
import { loadReleases, type ReleaseLoader } from "./releases";
import { hatchApprovals, type ApprovalHandler, type HasilKeputusan } from "./release-approval";
import {
  bacaBodyRollback,
  hatchRollback,
  type RollbackHandler,
} from "./release-rollback";
import { hatchPromote, type PromoteHandler } from "./release-promote";
import { hatchSettings, type UsersHandler } from "./settings-users";
import { hatchLingkungan, type LingkunganHandler } from "./settings-lingkungan";
import { BARIS_BAWAAN, hatchConsole, type ConsoleLoader } from "./console";
import { isEnvironmentsSaveBody, isUsersSaveBody } from "@autore/contracts";

/** Konsol di-polling 2 detik oleh halaman, jadi kuotanya sendiri (bukan 10/menit). */
const BATAS_CONSOLE = 300;

/** MIME resmi WordprocessingML; dipakai unduhan .docx dokumen peran. */
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Batas per jenis kerja, bukan satu angka untuk semua endpoint.
 *
 * Sebelumnya sepuluh route berbagi satu ember 10/menit. Dashboard sendiri sudah
 * memakai ~11/menit hanya untuk menganggur (tiap tab menarik halaman + lencana),
 * jadi kuota habis oleh hal sepele lalu aksi tulis ikut terkunci - terbalik dari
 * maksud limiter, yang justru menjaga Jenkins dari deploy beruntun.
 *
 * Aksi tulis tetap ketat karena memerintahkan Jenkins jalan; pembacaan dilonggarkan
 * karena beban sebenarnya sudah ditahan cache 60 detik di server.
 */
/** Setelan uji: `AUTORE_RATE_LIMIT` menaikkan SEMUA ember sekaligus. Suite E2E
 * mengirim ratusan permintaan terautentikasi per menit dengan satu login, jadi
 * ember baca (30/menit) habis di tengah suite lalu halaman berikutnya - mis.
 * /audit - menerima 429 alih-alih data. Produksi tidak menyetel variabel ini,
 * jadi batas bawaan per jenis di bawah tetap berlaku di sana. */
const BATAS_UJI = (() => {
  const nilai = Number.parseInt(process.env.AUTORE_RATE_LIMIT ?? "", 10);
  return Number.isInteger(nilai) && nilai > 0 ? nilai : null;
})();

const BATAS_TULIS = BATAS_UJI ?? 10;
// Kuota baca per akun per menit. Nilai 30 terlampaui oleh dashboard itu sendiri:
// satu tab menarik status 12x/menit + active 12x/menit selama ada build jalan
// (interval 5 detik), dan satu putaran tinjauan QA menambah satu permintaan per
// kartu bukti yang dibuka. Pemakaian normal jangan pernah melihat 429; penjaga
// tetap ada untuk klien yang mengamuk.
const BATAS_BACA = BATAS_UJI ?? 120;
/** Scan SBOM memanggil Trivy: satu-satunya baca yang benar-benar mahal. */
const BATAS_SCAN = BATAS_UJI ?? 5;

export type RunsLoader = () => Promise<{ data: RunsPayload; stale: boolean }>;
export type ActiveLoader = () => Promise<{ data: ActivePayload; stale: boolean }>;
export type CabangLoader = (app: string) => Promise<{ data: CabangPayload; stale: boolean }>;
export type SbomLoader = (app: string) => Promise<SbomResult>;
export type AuditLoader = (max?: number) => Promise<BarisAuditLengkap[]>;
export type NotifikasiLoader = () => Promise<{ data: NotifikasiPayload; stale: boolean }>;
export type BuktiLoader = (
  app: string,
  id: string,
  dicetakOleh: string,
) => Promise<BuktiRilis | null>;

/** Dokumen pemisahan peran: dibaca ulang tiap request, tanpa cache. */
export type PeranLoader = (dicetakOleh: string) => Promise<DokumenPeran>;

/** Rekap kerja per developer: turunan riwayat build, tanpa berkas baru. */
export type KerjaLoader = () => Promise<{ data: KerjaPayload; stale: boolean }>;

/**
 * Isi perubahan satu commit, dibaca saat laci dibuka. `null` = commitnya tidak
 * ada di salinan repo, jadi halaman tidak boleh mengarang teks kosong.
 */
export type IsiKerjaLoader = (app: string, sha: string, path?: string) => Promise<IsiPerubahan | null>;

/**
 * Aksi (deploy/scan) membaca konfigurasi unit. Tanpa `AUTORE_WORKSPACE` aksi
 * ditolak 503 — menebak `~/.autore-workspace` akan menyentuh direktori yang salah.
 */
function configuredActions(run: RunAutore): Actions {
  return hatchActions({
    workspace: process.env.AUTORE_WORKSPACE ?? "",
    run,
    spawn: spawnAutore,
  });
}

/** Konsol juga butuh workspace: daftar aplikasi sah datang dari registry di sana. */
function configuredConsole(): ConsoleLoader {
  return hatchConsole({
    workspace: process.env.AUTORE_WORKSPACE ?? "",
    spawn: spawnAutore,
  });
}

/** Sama seperti aksi: workspace dibaca dari unit, bukan ditebak. */
function configuredSbom(run: RunAutore): SbomLoader {
  const sbom = hatchSbom({
    workspace: process.env.AUTORE_WORKSPACE ?? "",
    run,
    spawn: spawnAutore,
  });
  return (app) => sbom.get(app);
}

/** Body scan wajib `{"app":"<id>"}`: satu kunci, string tidak kosong, tidak ada tambahan. */
async function readAppBody(
  request: Request,
): Promise<{ ok: true; app: string } | { ok: false; error: string }> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return { ok: false, error: 'body harus JSON {"app":"<id aplikasi>"}' };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'body harus JSON {"app":"<id aplikasi>"}' };
  }
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).length !== 1 || !Object.hasOwn(record, "app")) {
    return { ok: false, error: "body hanya boleh memuat kunci app" };
  }
  const app = record.app;
  if (typeof app !== "string" || !app.trim()) {
    return { ok: false, error: "app harus id aplikasi berupa string yang tidak kosong" };
  }
  return { ok: true, app: app.trim() };
}

const MAX_BODY_AKSI = 4 * 1024;
/** Allowlist = daftar login; 200 entri masih jauh di bawah batas ini. */
const MAX_BODY_USERS = 64 * 1024;

/** Peta lingkungan sebesar registry; batasnya lebih longgar dari allowlist. */
const MAX_BODY_LINGKUNGAN = 256 * 1024;

const BENTUK_LINGKUNGAN =
  'body harus JSON {"revisi":"<sidik>","apps":[{"nama":"app","staging":{"target":"vps-staging","deploy_port":8300},"production":null}]}';

/** Nilai query angka: bukan bilangan bulat >= 0 = pakai bawaan, bukan 500. */
function bacaBilangan(nilai: string | undefined, bawaan: number): number {
  const angka = Number.parseInt(nilai ?? "", 10);
  return Number.isSafeInteger(angka) && angka >= 0 ? angka : bawaan;
}

/**
 * Ukuran body dibatasi dua kali (content-length lalu panjang teks) supaya body
 * raksasa tidak pernah sampai ke validator, apalagi ke spawn. Dipakai quick-start
 * dan connect — keduanya berujung pada proses yang menulis ke GitHub.
 */
async function bacaJsonTerbatas(
  request: Request,
  pesanBentuk: string,
  batas: number = MAX_BODY_AKSI,
): Promise<{ ok: true; parsed: unknown } | { ok: false; error: string }> {
  const panjang = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(panjang) && panjang > batas) {
    return { ok: false, error: `body terlalu besar (maks ${batas} byte)` };
  }

  let teks: string;
  try {
    teks = await request.text();
  } catch {
    return { ok: false, error: "body tidak bisa dibaca" };
  }
  if (teks.length > batas) {
    return { ok: false, error: `body terlalu besar (maks ${batas} byte)` };
  }

  try {
    return { ok: true, parsed: JSON.parse(teks) };
  } catch {
    return { ok: false, error: pesanBentuk };
  }
}

/** Body quick-start wajib `{"nama":"...","stack":"python|nodejs|java|go|dotnet","kode":"contoh|kosong"}`. */
async function readQuickStartBody(request: Request): Promise<HasilBaca> {
  const body = await bacaJsonTerbatas(
    request,
    'body harus JSON {"nama":"...","stack":"python|nodejs|java|go|dotnet"}',
  );
  return body.ok ? bacaBodyQuickStart(body.parsed) : body;
}

/** Body connect wajib `{"repo":"https://github.com/<owner>/<nama>"}`; nama/stack/branch opsional. */
async function readConnectBody(request: Request): Promise<HasilBacaConnect> {
  const body = await bacaJsonTerbatas(
    request,
    'body harus JSON {"repo":"https://github.com/<owner>/<nama>"}',
  );
  return body.ok ? bacaBodyConnect(body.parsed) : body;
}

/** Body hapus-app wajib `{"app":"<id aplikasi>","konfirmasi":"<nama aplikasi>"}`. */
async function readRemoveBody(request: Request): Promise<HasilBacaHapus> {
  const body = await bacaJsonTerbatas(
    request,
    'body harus JSON {"app":"<id aplikasi>","konfirmasi":"<nama aplikasi>"}',
  );
  return body.ok ? bacaBodyHapusApp(body.parsed) : body;
}

/** Body reject wajib `{"alasan":"..."}`: satu kunci, string tidak kosong. */
async function readAlasanBody(
  request: Request,
): Promise<{ ok: true; alasan: string } | { ok: false; error: string }> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return { ok: false, error: 'body harus JSON {"alasan":"<alasan penolakan>"}' };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'body harus JSON {"alasan":"<alasan penolakan>"}' };
  }
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).length !== 1 || !Object.hasOwn(record, "alasan")) {
    return { ok: false, error: "body hanya boleh memuat kunci alasan" };
  }
  const alasan = record.alasan;
  if (typeof alasan !== "string" || !alasan.trim()) {
    return { ok: false, error: "alasan harus string yang tidak kosong" };
  }
  return { ok: true, alasan: alasan.trim() };
}

/** Body approve wajib `{"catatan":"<alasan persetujuan>"}`: satu kunci, teks berisi. */
async function readCatatanBody(
  request: Request,
): Promise<{ ok: true; catatan: string } | { ok: false; error: string }> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return { ok: false, error: 'body harus JSON {"catatan":"<catatan persetujuan>"}' };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'body harus JSON {"catatan":"<catatan persetujuan>"}' };
  }
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).length !== 1 || !Object.hasOwn(record, "catatan")) {
    return { ok: false, error: "body hanya boleh memuat kunci catatan" };
  }
  const catatan = record.catatan;
  if (typeof catatan !== "string" || !catatan.trim()) {
    return { ok: false, error: "catatan harus string yang tidak kosong" };
  }
  return { ok: true, catatan: catatan.trim() };
}

/** Waktu ISO seperti yang dipakai feed (mis. `2026-12-17T00:29:16.266Z`). */
const POLA_WAKTU_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** Body catat dibaca wajib `{"ts":"<waktu ISO>"}`: satu kunci, waktu dari feed. */
async function readDibacaBody(
  request: Request,
): Promise<{ ok: true; ts: string } | { ok: false; error: string }> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return { ok: false, error: 'body harus JSON {"ts":"<waktu ISO>"}' };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'body harus JSON {"ts":"<waktu ISO>"}' };
  }
  const record = parsed as Record<string, unknown>;
  if (Object.keys(record).length !== 1 || !Object.hasOwn(record, "ts")) {
    return { ok: false, error: "body hanya boleh memuat kunci ts" };
  }
  const ts = record.ts;
  if (typeof ts !== "string" || !POLA_WAKTU_ISO.test(ts.trim())) {
    return { ok: false, error: "ts harus waktu ISO UTC, mis. 2026-12-17T00:29:16.266Z" };
  }
  return { ok: true, ts: ts.trim() };
}

/** HTTP status mengikuti hasil aksi; body-nya sama persis dengan hasil itu. */
function replyKeputusan(c: Context, hasil: HasilKeputusan) {
  c.header("Cache-Control", "no-store");
  return c.json(hasil, hasil.status);
}

/** HTTP status mengikuti hasil aksi; body-nya sama persis dengan hasil itu. */
function reply(c: Context, result: ActionResult) {
  c.header("Cache-Control", "no-store");
  return c.json(result, result.status);
}

export function createApp(
  run: RunAutore = runAutore,
  actions: Actions = configuredActions(run),
  runs: RunsLoader = () => getRunsLengkap(),
  auth: AuthApi = {},
  active: ActiveLoader = () => getActive(),
  sbom: SbomLoader = configuredSbom(run),
  clock: () => number = () => Date.now(),
  audit: AuditLoader = (max = 100) => bacaAudit(max),
  releases: ReleaseLoader = (app) => loadReleases(app),
  // Tiap jenis punya instance sendiri: `rateLimit` menyimpan riwayat per instance,
  // jadi satu instance bersama berarti satu ember untuk semua endpoint.
  /** Ember aksi tulis; bisa disuntik tes dengan jam palsu. */
  rateLimiter: MiddlewareHandler = rateLimit({ limit: BATAS_TULIS, windowMs: 60_000, now: clock }),
  approvals: ApprovalHandler = hatchApprovals(),
  rollback: RollbackHandler = hatchRollback(),
  promote: PromoteHandler = hatchPromote(),
  settings: UsersHandler = hatchSettings(),
  konsol: ConsoleLoader = configuredConsole(),
  lingkungan: LingkunganHandler = hatchLingkungan(),
  notifikasi: NotifikasiLoader = () => getNotifikasi(),
  bukti: BuktiLoader = (app, id, oleh) => getBuktiRilis(app, id, oleh),
  peran: PeranLoader = (oleh) => getDokumenPeran(oleh),
  kerja: KerjaLoader = () => getKerja(),
  cabang: CabangLoader = (app) => getCabang(app),
  /** Antrean QA: agregat rilis menunggu persetujuan lintas aplikasi (baca saja). */
  antrean: AntreanLoader = (terdaftar, login) =>
    getAntrean(undefined, undefined, undefined, terdaftar, login),
  /** Penanda "sudah dibuka" per akun; tidak mengubah rilis apa pun. */
  tandaiAntreanDibuka: TandaiAntreanDibuka = (login, id) => tandaiDibuka(login, id),
  /** Isi perubahan satu commit; dibaca dari salinan repo di workspace. */
  isiKerja: IsiKerjaLoader = (app, sha, path) => bacaIsiPerubahan(app, sha, path),
) {
  const app = new Hono<{ Variables: SesiVars }>();
  const limiterConsole = rateLimit({ limit: BATAS_CONSOLE, windowMs: 60_000, now: clock });
  // Ember terpisah per jenis kerja: `rateLimit` menyimpan riwayat per instance,
  // jadi satu instance bersama berarti satu kuota untuk semua endpoint.
  const pembatasBaca = rateLimit({ limit: BATAS_BACA, windowMs: 60_000, now: clock });
  const pembatasScan = rateLimit({ limit: BATAS_SCAN, windowMs: 60_000, now: clock });
  // Halaman setelan dibaca berulang oleh admin; dulu ikut ember aksi tulis
  // sehingga membuka/menyegarkan setelan menghabiskan kuota deploy.
  const pembatasSetelan = rateLimit({ limit: BATAS_BACA, windowMs: 60_000, now: clock });


  app.get("/healthz", (c) => c.json({ ok: true }));

  // Hanya aksi yang butuh identitas; halaman read-only tetap terbuka dan unit
  // ini hanya listen di 127.0.0.1. Semua aksi (deploy, scan, quick-start) minimum
  // role `dev`; approve/reject punya gerbang sendiri di bawah.
  //
  // Sejak Tahap 4 route baca ikut dijaga: unit ini memang listen di loopback,
  // tapi dashboard mem-proxy `/api/*` dari 0.0.0.0:9120, jadi siapa pun yang
  // bisa membuka halaman login tadinya bisa membaca riwayat build, data live,
  // dan daftar release lewat curl. `/healthz` sengaja tetap terbuka.
  app.use("/api/runs", requireSession(auth, "dev"));
  app.use("/api/active", requireSession(auth, "dev"));
  app.use("/api/releases", requireSession(auth, "dev"));
  app.use("/api/cabang/*", requireSession(auth, "dev"));
  app.use("/api/status", requireSession(auth, "dev"));
  app.use("/api/version", requireSession(auth, "dev"));

  app.use("/api/actions/*", requireSession(auth, "dev"));
  // Hapus app permanen mematikan job + container + folder: gerbang admin di sini,
  // sesudah gerbang `dev` supaya sesi berperan rendah tetap ditolak 403 (bukan 401).
  // Gerbang paling ketat didahulukan atas rate limiter: penolakan izin tidak boleh
  // memakan kuota, kalau tidak sesi berperan rendah malah dapat 429 bukan 403.
  app.use("/api/actions/remove", requireSession(auth, "admin"));
  // Semua aksi (deploy, scan, quick-start, connect) kerja developer. QA
  // menilai bukti lalu menyetujui/menolak/rollback staging, jadi QA tidak
  // boleh memicu aksi apa pun — gate di sini, bukan hanya di deploy.
  app.use("/api/actions/*", async (c, next) => {
    if (c.get("peran") === "qa") {
      return c.json(
        { ok: false, status: 403 as const, error: "Aksi hanya untuk role dev atau admin; role Anda qa." },
        403,
      );
    }
    await next();
  });
  app.use("/api/actions/*", rateLimiter);

  // Riwayat build: cache 60 detik di dalam `getRuns`; Jenkins diam tetap 200 + stale.
  app.get("/api/runs", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await runs());
  });

  // Data live untuk section "Active Pipelines": cache 5 detik di dalam `getActive`
  // supaya polling 10 detik dari klien tidak menambah beban Jenkins.
  app.get("/api/active", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await active());
  });

  // Build cabang (PR): cache 60 detik per aplikasi di dalam `getCabang`; Jenkins
  // diam tetap 200 + stale. Terpisah dari /api/runs supaya build cabang tidak
  // pernah tercampur dengan jalur rilis.
  app.get("/api/cabang/:app", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await cabang(c.req.param("app")));
  });

  app.get("/api/releases", async (c) => {
    const app = c.req.query("app")?.trim();
    if (!app) return c.json({ error: "app wajib diisi" }, 400);
    try {
      return c.json(await releases(app));
    } catch {
      return c.json({ error: "gagal membaca event release" }, 502);
    }
  });

  // Keputusan approval: minimum role `qa`, dan role dihitung ulang dari allowlist
  // tiap request (bukan dari token) — demosi langsung berlaku tanpa login ulang.
  app.use("/api/releases/:id/approve", requireSession(auth, "qa"));
  app.use("/api/releases/:id/reject", requireSession(auth, "qa"));
  // Rollback digerakkan environment dari BODY, jadi gerbang role dipasang di sini:
  // minimum `qa`, sama seperti approve/reject yang juga menggerakkan production.
  app.use("/api/releases/:id/rollback", requireSession(auth, "qa"));
  // Promosi ke production adalah gerbang manual terakhir: hanya admin.
  app.use("/api/releases/:id/promote", requireSession(auth, "admin"));
  // Bukti rilis: dokumen audit read-only — tidak menulis berkas dan tidak
  // menambah baris audit. Karena itu ia masuk ember BACA, bukan ember aksi:
  // satu halaman bukti plus beberapa tab sudah melewati 10/menit, dan audit
  // rilis jadi kena 429 padahal tidak ada satu pun tulisan terjadi. Gerbang
  // role sama dengan rilis lain; `:id` datang sebagai id rilis ter-encode
  // (`app:commit:build`).
  app.use("/api/releases/:id/bukti", requireSession(auth, "dev"));
  app.use("/api/releases/:id/bukti", pembatasBaca);
  app.get("/api/releases/:id/bukti", async (c) => {
    const app = c.req.query("app")?.trim();
    if (!app) return c.json({ error: "app wajib diisi" }, 400);
    // Membaca bukti = membuka bukti, tapi hanya kalau buktinya benar-benar
    // ada: penanda yang ditulis sebelum validasi bisa dibuat lewat id/app
    // sembarang dan meloloskan gerbang "harus dibuka dulu" tanpa melihat isi.
    try {
      const data = await bukti(app, c.req.param("id"), c.get("sesi").login);
      if (!data) return c.json({ error: "rilis tidak ditemukan" }, 404);
      await tandaiDibuka(c.get("sesi").login, c.req.param("id")).catch(() => {});
      return c.json({ data, stale: false });
    } catch {
      return c.json({ error: "gagal menyusun bukti rilis" }, 502);
    }
  });

  app.use("/api/releases/*", rateLimiter);

  // Rekap kerja per developer: read-only, cache 60 detik di loader karena
  // endpoint ini menembak Jenkins untuk seluruh riwayat yang masih disimpan.
  // Antrean QA: daftar rilis menunggu persetujuan, lintas aplikasi. Baca saja —
  // keputusan tetap di `/api/releases/:id/{approve,reject}` supaya QA tidak bisa
  // menyetujui tanpa membuka bukti. Gerbang role-nya sengaja sama (`qa`) dengan
  // gerbang approval: menu QA-ke-atas dan API tidak boleh berbeda pendapat.
  app.use("/api/antrean", requireSession(auth, "qa"));
  app.use("/api/antrean/*", requireSession(auth, "qa"));
  // Ember baca: membuka sepuluh kartu berturut-turut bukan aksi tulis, jadi
  // tidak boleh menghabiskan kuota aksi tulis (BATAS_TULIS per menit).
  app.use("/api/antrean", pembatasBaca);
  app.use("/api/antrean/*", pembatasBaca);

  app.get("/api/antrean", async (c) => {
    c.header("Cache-Control", "no-store");
    // Aplikasi yang sudah dihapus tetap punya jejak rilis di ledger, dan kartunya
    // cuma menautkan ke halaman yang menjawab "Aplikasi <x> tidak ditemukan".
    // Daftar aplikasi hidup diambil dari sumber yang sama dengan halaman Pipeline
    // & Log (`autore status`); loader-nya sudah ber-cache 5 detik, jadi tidak
    // menambah beban. Kalau daftar itu tak terbaca (CLI mati), antrean tetap
    // terbit apa adanya: lebih baik tautan mungkin mati daripada QA tidak bisa
    // melihat antreannya sama sekali.
    let terdaftar: ReadonlySet<string> | undefined;
    try {
      const { data } = await loadDashboardStatus(run, clock);
      terdaftar = new Set(data.applications.map((aplikasi) => aplikasi.name));
    } catch {
      terdaftar = undefined;
    }
    try {
      return c.json({ data: await antrean(terdaftar, c.get("sesi").login), stale: false });
    } catch {
      return c.json({ error: "gagal membaca antrean rilis" }, 502);
    }
  });

  // Tanda "sudah dibuka": petunjuk, bukan syarat. Server yang menentukan nama
  // dan waktunya supaya lencana tidak menebak pelaku dari luar.
  app.post("/api/antrean/:id/dibuka", async (c) => {
    const id = c.req.param("id");
    if (!id) return c.json({ error: "id rilis kosong" }, 400);
    const { login } = c.get("sesi");
    const tanda = await tandaiAntreanDibuka(login, id);
    return c.json({ ok: true, dibuka_oleh: login, dibuka_pada: tanda.dibuka_pada });
  });

  app.use("/api/kerja", requireSession(auth, "dev"));
  app.use("/api/kerja", pembatasBaca);

  app.get("/api/kerja", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await kerja());
  });

  // Isi perubahan satu commit (baris kodenya). Dipisah dari `/api/kerja`
  // karena satu commit bisa ratusan kilobita sementara rekap memuat seluruh
  // riwayat: payload diff ditahan sampai lacinya dibuka. Gerbang role-nya sama
  // dengan rekap (`dev` ke atas, jadi termasuk QA).
  app.use("/api/kerja/isi", requireSession(auth, "dev"));
  app.use("/api/kerja/isi", pembatasBaca);

  app.get("/api/kerja/isi", async (c) => {
    c.header("Cache-Control", "no-store");
    const aplikasi = c.req.query("app") ?? "";
    const sha = (c.req.query("sha") ?? "").trim();
    // Nama aplikasi dipakai menyusun jalur salinan repo, jadi ia wajib polos:
    // satu `/` atau `..` cukup untuk membaca direktori lain di mesin ini.
    if (
      aplikasi === "." ||
      aplikasi === ".." ||
      !/^[0-9a-zA-Z._-]+$/.test(aplikasi)
    ) {
      return c.json({ error: "app tidak sah" }, 400);
    }
    if (!/^[0-9a-fA-F]{7,40}$/.test(sha)) return c.json({ error: "sha tidak sah" }, 400);
    const berkas = (c.req.query("path") ?? "").trim();
    if (berkas && (berkas.length > 1024 || /[\0\r\n]/.test(berkas))) {
      return c.json({ error: "path tidak sah" }, 400);
    }

    // Lapis kedua: aplikasi yang tidak ada di daftar hidup tidak punya salinan
    // repo yang boleh dibaca. Kalau daftar itu sendiri tak terbaca, permintaan
    // ditolak (fail-closed) — bentuk nama yang polos saja tidak cukup.
    let terdaftar: ReadonlySet<string>;
    try {
      const { data } = await loadDashboardStatus(run, clock);
      terdaftar = new Set(data.applications.map((aplikasiHidup) => aplikasiHidup.name));
    } catch {
      return c.json({ error: "gagal memeriksa daftar aplikasi" }, 502);
    }
    if (!terdaftar.has(aplikasi)) {
      return c.json({ error: "aplikasi tidak dikenal" }, 404);
    }

    try {
      const isi = await isiKerja(aplikasi, sha, berkas || undefined);
      if (!isi) return c.json({ error: "commit tidak ada di salinan repo" }, 404);
      return c.json({ data: isi, stale: false });
    } catch {
      return c.json({ error: "gagal membaca isi perubahan" }, 502);
    }
  });

  // Dokumen pemisahan peran untuk audit: read-only, dibaca ulang tiap request
  // (allowlist dan catatan audit tidak di-cache), dan tidak menyimpan berkas.
  // Amplop `{ data, stale }` sama seperti endpoint dashboard lain.
  app.use("/api/peran", requireSession(auth, "dev"));
  app.use("/api/peran", pembatasBaca);
  app.get("/api/peran", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ data: await peran(c.get("sesi").login), stale: false });
  });

  // Berkas Word asli dari dokumen yang SAMA dengan halaman cetak; dibuat saat
  // diminta, tidak pernah disimpan. Cap tanggal di nama berkas supaya dua
  // unduhan di hari berbeda tidak saling menimpa di folder Unduhan.
  app.use("/api/peran.docx", requireSession(auth, "dev"));
  app.use("/api/peran.docx", pembatasBaca);
  app.get("/api/peran.docx", async (c) => {
    const dokumen = await peran(c.get("sesi").login);
    const stempel = new Date(clock()).toISOString().slice(0, 10);
    c.header("Content-Type", DOCX_MIME);
    c.header("Content-Disposition", `attachment; filename="dokumen-peran-audit-${stempel}.docx"`);
    c.header("Cache-Control", "no-store");
    return c.body(buatDocxPeran(dokumen), 200);
  });


  // Approve idempoten: release yang sudah disetujui tetap 200 tanpa event kedua.
  // Persetujuan wajib punya catatan: keputusan tanpa alasan tertulis tidak bisa
  // diperiksa orang lain saat audit.
  app.post("/api/releases/:id/approve", async (c) => {
    const body = await readCatatanBody(c.req.raw);
    c.header("Cache-Control", "no-store");
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    return replyKeputusan(
      c,
      await approvals.approve(c.req.param("id"), c.get("sesi"), body.catatan),
    );
  });

  // Reject wajib beralasan: alasan ditulis ke field `error` event rejected, jadi
  // tanpa alasan tidak ada yang bisa dicatat.
  app.post("/api/releases/:id/reject", async (c) => {
    const body = await readAlasanBody(c.req.raw);
    c.header("Cache-Control", "no-store");
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    return replyKeputusan(c, await approvals.reject(c.req.param("id"), c.get("sesi"), body.alasan));
  });

  // Rollback by digest: environment WAJIB eksplisit di body (tanpa default), dan
  // job Jenkins-nya dipicu lewat CLI supaya kredensial Jenkins tetap satu tempat.
  app.post("/api/releases/:id/rollback", async (c) => {
    const body = await bacaBodyRollback(c.req.raw);
    c.header("Cache-Control", "no-store");
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    // Rollback production mematikan layanan yang sedang dipakai: `qa` cukup untuk
    // staging, production hanya admin. Role dibaca ulang dari allowlist saat ini.
    if (body.environment === "production") {
      const role = roleFor(bacaAllowlist(), c.get("sesi").login);
      if (role === null || !roleAtLeast(role, "admin")) {
        return c.json(
          {
            ok: false,
            status: 403 as const,
            error: `Rollback production butuh role admin; role Anda ${role ?? "tidak terdaftar"}.`,
          },
          403,
        );
      }
    }
    const hasil = await rollback.rollback(c.req.param("id"), body.environment, c.get("sesi"));
    return c.json(hasil, hasil.status);
  });

  // Promosi production by digest: job Jenkins terpisah, tidak membangun ulang.
  app.post("/api/releases/:id/promote", async (c) => {
    c.header("Cache-Control", "no-store");
    const hasil = await promote.promote(c.req.param("id"), c.get("sesi"));
    return c.json(hasil, hasil.status);
  });

  app.get("/api/status", async (c) => {
    try {
      const status = await loadDashboardStatus(run, clock);
      c.header("Cache-Control", "no-store");
      return c.json(status);
    } catch {
      c.header("Cache-Control", "no-store");
      return c.json({ error: "Autore status unavailable" }, 503);
    }
  });

  // Versi CLI yang benar-benar terpasang, bukan angka yang dicetak saat dashboard
  // di-build. `autore update` mengganti biner tanpa menyentuh dashboard, jadi
  // angka build bisa basi; route ini yang membuat footer selalu jujur.
  app.get("/api/version", async (c) => {
    try {
      const hasil = await loadVersiCli();
      c.header("Cache-Control", "no-store");
      return c.json(hasil);
    } catch {
      c.header("Cache-Control", "no-store");
      return c.json({ error: "Autore version unavailable" }, 503);
    }
  });

  // SBOM memuat peta versi dependensi dan tiap request men-spawn `autore sbom`
  // (timeout 30 detik), jadi route ini butuh sesi + limiter seperti aksi. Dashboard
  // memanggilnya same-origin dengan cookie sesi, jadi alur UI tidak berubah.
  app.use("/api/sbom/*", requireSession(auth, "dev"));
  app.use("/api/sbom/*", pembatasScan);

  app.get("/api/sbom/:app", async (c) => {
    c.header("Cache-Control", "no-store");
    const hasil = await sbom(c.req.param("app"));
    return hasil.ok ? c.json(hasil.data, 200) : c.json({ error: hasil.error }, hasil.status);
  });

  // Pengaturan → Pengguna & Role: pintu masuk wewenang, jadi admin saja. GET
  // sekalipun butuh admin (daftar login + email = PII, dan halaman ini tidak
  // berguna bagi yang tidak bisa menyimpannya).
  app.use("/api/settings/users", requireSession(auth, "admin"));
  app.use("/api/settings/users", pembatasSetelan);

  app.get("/api/settings/users", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await settings.baca(c.get("sesi")));
  });

  app.put("/api/settings/users", async (c) => {
    c.header("Cache-Control", "no-store");
    const body = await bacaJsonTerbatas(
      c.req.raw,
      'body harus JSON {"revisi":"<sidik>","users":[{"login":"...","role":"dev|qa|admin"}]}',
      MAX_BODY_USERS,
    );
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    if (!isUsersSaveBody(body.parsed)) {
      return c.json(
        {
          ok: false,
          status: 400 as const,
          error: 'body harus JSON {"revisi":"<sidik>","users":[{"login":"...","role":"dev|qa|admin"}]}',
        },
        400,
      );
    }
    const hasil = await settings.simpan(c.get("sesi"), body.parsed as UsersSaveBody);
    return c.json(hasil, hasil.status);
  });

  // Pengaturan → Lingkungan: peta app → (staging|production) target + port
  // deploy. Sama seperti Pengguna & Role: isinya berkas di server, jadi admin
  // saja untuk baca maupun tulis.
  app.use("/api/settings/environments", requireSession(auth, "admin"));
  app.use("/api/settings/environments", pembatasSetelan);

  app.get("/api/settings/environments", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await lingkungan.baca(c.get("sesi")));
  });

  app.put("/api/settings/environments", async (c) => {
    c.header("Cache-Control", "no-store");
    const body = await bacaJsonTerbatas(c.req.raw, BENTUK_LINGKUNGAN, MAX_BODY_LINGKUNGAN);
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    if (!isEnvironmentsSaveBody(body.parsed)) {
      return c.json({ ok: false, status: 400 as const, error: BENTUK_LINGKUNGAN }, 400);
    }
    const hasil = await lingkungan.simpan(c.get("sesi"), body.parsed);
    return c.json(hasil, hasil.status);
  });

  // Jejak audit memuat login dan email (PII), jadi butuh sesi walau read-only.
  app.use("/api/audit/log", requireSession(auth, "dev"));
  app.use("/api/audit/log", pembatasBaca);

  app.get("/api/audit/log", async (c) => {
    c.header("Cache-Control", "no-store");
    const data = await audit(100);
    return c.json({ data, total: data.length });
  });

  // Feed notifikasi memuat login pelaku dan menembak Jenkins + ledger sekaligus:
  // Sesi wajib seperti riwayat lain. Halaman Notifikasi dan lencana sidebar menarik
  // endpoint yang sama hampir bersamaan; keduanya masuk ember baca.
  app.use("/api/notifikasi", requireSession(auth, "dev"));
  app.use("/api/notifikasi", pembatasBaca);
  app.use("/api/notifikasi/dibaca", requireSession(auth, "dev"));
  app.use("/api/notifikasi/dibaca", rateLimiter);

  app.get("/api/notifikasi", async (c) => {
    c.header("Cache-Control", "no-store");
    // Cap waktu baca diambil dari sesi, bukan dari feeder: catatannya milik akun
    // ini saja, dan satu request tetap satu request.
    const [amplop, penanda] = await Promise.all([notifikasi(), bacaPenandaDibaca()]);
    return c.json({
      ...amplop,
      data: { ...amplop.data, terakhir_dibaca: penanda[c.get("sesi").login] ?? "" },
    });
  });

  // Catatan "sudah dibaca" disimpan di API, bukan di peramban, supaya statusnya
  // ikut akun: dibaca di laptop, di ponsel pun sudah terbaca. Isinya hanya cap
  // waktu - tidak ada rilis yang berubah, jadi gerbangnya cukup `dev` seperti
  // feed-nya, bukan gerbang aksi.
  app.post("/api/notifikasi/dibaca", async (c) => {
    const body = await readDibacaBody(c.req.raw);
    c.header("Cache-Control", "no-store");
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    return c.json({
      ok: true,
      status: 200 as const,
      ...(await tandaiDibaca(c.get("sesi").login, body.ts)),
    });
  });

  // Konsol memuat keluaran mentah proses di server: log build, log container,
  // log journal. Terbuka untuk dev, tapi batas sumbernya ditegakkan di konsol
  // (admin semua, role lain hanya build/app), dan hanya GET — tidak ada tombol
  // aksi, tidak ada perintah bebas. Limiter-nya sendiri karena halaman melakukan
  // polling 2 detik, jauh di atas kuota 10/menit milik aksi.
  app.use("/api/console", requireSession(auth));
  app.use("/api/console", limiterConsole);

  app.get("/api/console", async (c) => {
    c.header("Cache-Control", "no-store");
    // Peran datang dari gerbang sesi (dihitung dari allowlist saat ini).
    const hasil = await konsol.ambil(
      c.req.query("sumber") ?? "",
      bacaBilangan(c.req.query("mulai"), 0),
      bacaBilangan(c.req.query("baris"), BARIS_BAWAAN),
      c.get("peran"),
    );
    return hasil.ok ? c.json(hasil.data, 200) : c.json({ error: hasil.error }, hasil.status);
  });

  // Target deploy datang dari body, sama seperti scan: tombol di dashboard selalu
  // menunjuk aplikasi yang sedang dibuka, jadi server tidak boleh memilih sendiri.
  // Identitas commit juga datang dari sesi, bukan body (audit trail).
  app.post("/api/actions/deploy", async (c) => {
    const body = await readAppBody(c.req.raw);
    c.header("Cache-Control", "no-store");
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    // Identitas author dari sesi (bukan body): commit deploy harus atas nama orang
    // yang menekan tombol, sama seperti quick-start.
    return reply(c, await actions.run("deploy", body.app, c.get("sesi")));
  });

  app.post("/api/actions/scan", async (c) => {
    const body = await readAppBody(c.req.raw);
    c.header("Cache-Control", "no-store");
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    // Sesi ikut diteruskan walau scan tidak menulis commit: audit log tetap butuh
    // tahu siapa yang menekan tombol.
    return reply(c, await actions.run("scan", body.app, c.get("sesi")));
  });

  // Aksi paling berat: repo GitHub PUBLIK + job Jenkins + push. Konfirmasi ganda ada
  // di UI; di sisi ini yang ditegakkan: sesi, validasi whitelist, lock `busy`, argv tetap.
  // Identitas author diambil dari sesi (bukan body) supaya audit trail menunjuk
  // orangnya, bukan bot.
  app.post("/api/actions/quick-start", async (c) => {
    const body = await readQuickStartBody(c.req.raw);
    c.header("Cache-Control", "no-store");
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    return reply(c, await actions.quickStart(body.nilai, c.get("sesi")));
  });

  // Repo dev yang sudah ada: clone + pipeline + push + job Jenkins. Perlindungan
  // sama dengan quick-start (sesi dev, rate limit, whitelist, lock per aplikasi).
  app.post("/api/actions/connect", async (c) => {
    const body = await readConnectBody(c.req.raw);
    c.header("Cache-Control", "no-store");
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    return reply(c, await actions.connect(body.nilai, c.get("sesi")));
  });

  // Hapus app: aksi paling merusak. Role admin (gerbang di atas), rate limit, dan
  // konfirmasi ketik-nama. Identitas dari sesi, bukan body (audit trail).
  app.post("/api/actions/remove", async (c) => {
    const body = await readRemoveBody(c.req.raw);
    c.header("Cache-Control", "no-store");
    if (!body.ok) return c.json({ ok: false, status: 400 as const, error: body.error }, 400);
    return reply(c, await actions.remove(body.nilai.app, body.nilai.konfirmasi, c.get("sesi")));
  });

  return app;
}

export const app = createApp(undefined, undefined, undefined, {
  // Rahasia dibaca saat start; unit di-restart kalau `.env` berubah. Allowlist
  // tidak diambil di sini: `bacaAllowlist` membacanya ULANG tiap request.
  secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // PORT override exists so a smoke test can run beside the deployed 9121 API.
  serve({ fetch: app.fetch, hostname: "127.0.0.1", port: Number(process.env.PORT ?? 9121) });
}

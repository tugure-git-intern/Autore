import { mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  foldReleaseEvents,
  parseReleaseEvents,
  type AntreanPayload,
  type ItemAntrean,
  type Release,
  type ReleaseEvent,
} from "@autore/contracts";
import { bacaLingkungan, type KonfigLingkungan } from "./lingkungan";
import { runReleaseStatus } from "./releases";
import { denganKunci, tulisAtomik } from "./tulis-berkas";
import { jalurWorkspace } from "./workspace";

export type AntreanLoader = (
  terdaftar?: ReadonlySet<string>,
  login?: string,
) => Promise<AntreanPayload>;
export type TandaiAntreanDibuka = (login: string, id: string) => Promise<{ dibuka_pada: string }>;

/** Peta `<login>:<id rilis>` -> waktu akun itu membukanya. */
type Penanda = Record<string, { login: string; pada: string }>;

/**
 * Penanda dikunci per akun: satu rilis bisa "sudah dibuka" bagi admin dan
 * "belum dibuka" bagi QA — kalau dikunci per rilis saja, rilis yang sudah
 * diintip satu orang langsung hilang dari antrean kerja orang lain.
 */
export function kunciPenanda(login: string, id: string): string {
  return `${login}:${id}`;
}

const NAMA_BERKAS = "antrean-dibuka.json";

export function jalurPenanda(workspace: string = jalurWorkspace()): string {
  return join(workspace, NAMA_BERKAS);
}

/**
 * Berkas penanda tidak pernah jadi alasan antrean gagal tampil: kalau belum ada
 * atau rusak, antrean tetap hidup dengan tanda kosong. Isi yang tidak berbentuk
 * benar dilewati satu per satu, bukan membuang berkasnya.
 */
export async function bacaPenanda(jalur: string = jalurPenanda()): Promise<Penanda> {
  let mentah: unknown;
  try {
    mentah = JSON.parse(await readFile(jalur, "utf8")) as unknown;
  } catch {
    return {};
  }
  if (typeof mentah !== "object" || mentah === null || Array.isArray(mentah)) return {};
  const hasil: Penanda = {};
  for (const [id, nilai] of Object.entries(mentah as Record<string, unknown>)) {
    if (typeof nilai !== "object" || nilai === null) continue;
    const { login, pada } = nilai as { login?: unknown; pada?: unknown };
    if (typeof login === "string" && login !== "" && typeof pada === "string" && pada !== "") {
      hasil[id] = { login, pada };
    }
  }
  return hasil;
}

/**
 * Menulis seluruh peta lalu menukarnya (rename) supaya pembaca tidak pernah
 * melihat berkas setengah jadi. Dua QA yang menekan bersamaan diantrekan per
 * berkas, jadi keduanya tercatat (dulu: nama temp sama -> ENOENT, atau tulisan
 * terakhir menang dan yang lain hilang).
 */
export async function tandaiDibuka(
  login: string,
  id: string,
  jalur: string = jalurPenanda(),
  sekarang: Date = new Date(),
): Promise<{ dibuka_pada: string }> {
  const pada = sekarang.toISOString();
  if (login.trim() === "" || id.trim() === "") return { dibuka_pada: pada };
  await denganKunci(jalur, async () => {
    const penanda = await bacaPenanda(jalur);
    penanda[kunciPenanda(login, id)] = { login, pada };
    await mkdir(dirname(jalur), { recursive: true });
    await tulisAtomik(jalur, `${JSON.stringify(penanda, null, 2)}\n`);
  });
  return { dibuka_pada: pada };
}

/** Aplikasi yang fold-nya sudah pernah dilaporkan; lihat `susunAntrean`. */
const sudahDiperingatkan = new Set<string>();

/** Id rilis = `<app>:<commit>:<build>`; nomor build dipakai di kartu. */
function nomorBuild(id: string): number | null {
  const bagian = Number(id.split(":")[2]);
  return Number.isSafeInteger(bagian) && bagian >= 0 ? bagian : null;
}

/**
 * Rilis yang benar-benar menunggu keputusan untuk satu aplikasi.
 *
 * Fold menandai SETIAP deploy staging sehat sebagai `menunggu_persetujuan`, jadi
 * aplikasi yang sering dibangun menumpuk ratusan baris — padahal yang menunggu di
 * meja hanya yang digest-nya sedang terpasang di staging. Yang lebih tua sudah
 * digantikan build berikutnya dan tidak bisa lagi dipromosikan, jadi menaruhnya di
 * antrean hanya menenggelamkan yang penting. Kalau pointer staging tidak ada
 * (deploy pertama belum pernah sehat), build menunggu terbaru tetap dipakai.
 */
function menungguUntuk(folded: {
  releases: Release[];
  deployments: { id: string; release_id: string }[];
  environments: { nama: string; active_deployment_id: string | null }[];
}): Release | null {
  const menunggu = folded.releases.filter((rilis) => rilis.status === "menunggu_persetujuan");
  if (menunggu.length === 0) return null;

  const pointer = folded.environments.find((lingkungan) => lingkungan.nama === "staging")
    ?.active_deployment_id;
  const terpasang = pointer
    ? folded.deployments.find((deployment) => deployment.id === pointer)
    : undefined;
  const cocok = terpasang
    ? menunggu.find((rilis) => rilis.id === terpasang.release_id)
    : undefined;
  if (cocok) return cocok;

  return [...menunggu].sort((a, b) => b.dibuat_pada.localeCompare(a.dibuat_pada))[0];
}

/**
 * Agregat lintas aplikasi. `menunggu_persetujuan` saja, satu baris per aplikasi:
 * karena penanda dikunci id rilis (yang memuat nomor build), tanda "dibuka" ikut
 * hilang sendiri begitu build berikutnya naik ke staging.
 *
 * `terdaftar` = nama aplikasi yang masih ada (dari `autore status`, sumber yang
 * sama dengan halaman Pipeline & Log). Aplikasi yang sudah dihapus tetap punya
 * jejak rilis di ledger, tapi kartunya cuma menautkan ke halaman yang menjawab
 * "Aplikasi <x> tidak ditemukan" — jadi tidak ada gunanya dipajang. Kalau daftar
 * itu tidak diberikan, tidak ada yang disaring (dipakai tes murni).
 */
export function susunAntrean(
  events: ReleaseEvent[],
  konfig: (app: string) => KonfigLingkungan,
  penanda: Penanda = {},
  sekarang: Date = new Date(),
  terdaftar?: ReadonlySet<string>,
  login = "",
): AntreanPayload {
  const perApp = new Map<string, ReleaseEvent[]>();
  for (const event of events) {
    const daftar = perApp.get(event.app);
    if (daftar) daftar.push(event);
    else perApp.set(event.app, [event]);
  }

  const items: ItemAntrean[] = [];
  for (const [app, daftar] of perApp) {
    if (terdaftar && !terdaftar.has(app)) continue;
    let folded;
    try {
      folded = foldReleaseEvents(daftar, konfig(app).productionTarget);
    } catch (err) {
      // Satu aplikasi cacat — mis. environment-nya sudah dihapus tapi event
      // promosi production lamanya masih tersimpan — tidak boleh menjatuhkan
      // seluruh antrean. Ditinggalkan juga tidak: jejaknya masuk jurnal unit API,
      // sekali per aplikasi per proses (bukan sekali per permintaan, yang akan
      // membanjiri jurnal begitu dashboard dibuka beberapa orang).
      if (!sudahDiperingatkan.has(app)) {
        sudahDiperingatkan.add(app);
        console.warn(`antrean: fold ${app} dilewati — ${(err as Error).message}`);
      }
      continue;
    }

    const rilis = menungguUntuk(folded);
    if (!rilis) continue;

    const tanda = penanda[kunciPenanda(login, rilis.id)];
    items.push({
      id: rilis.id,
      app,
      versi: rilis.versi,
      build: nomorBuild(rilis.id),
      commit_sha: rilis.commit_sha,
      commit_subject: rilis.commit_subject,
      dibuat_oleh: rilis.dibuat_oleh,
      dibuat_pada: rilis.dibuat_pada,
      menunggu_sejak: rilis.menunggu_sejak ?? rilis.dibuat_pada,
      dibuka_oleh: tanda?.login ?? null,
      dibuka_pada: tanda?.pada ?? null,
    });
  }

  // Terlama menunggu dulu: yang paling lama menahan orang lain adalah yang
  // paling mendesak. Nama aplikasi hanya pemecah seri supaya urutan stabil.
  items.sort(
    (a, b) => a.menunggu_sejak.localeCompare(b.menunggu_sejak) || a.app.localeCompare(b.app),
  );
  return { dibuat_pada: sekarang.toISOString(), items };
}

export async function getAntrean(
  run: () => Promise<string> = runReleaseStatus,
  konfig: (app: string) => KonfigLingkungan = bacaLingkungan,
  jalur: string = jalurPenanda(),
  terdaftar?: ReadonlySet<string>,
  login = "",
): Promise<AntreanPayload> {
  const payload = parseReleaseEvents(JSON.parse(await run()) as unknown);
  return susunAntrean(
    payload.events,
    konfig,
    await bacaPenanda(jalur),
    new Date(),
    terdaftar,
    login,
  );
}

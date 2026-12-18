"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink } from "lucide-react";
import { useBahasa } from "@/components/bahasa-provider";
import { StatusBadge, type AppStatus } from "@/components/status-badge";
import type { KunciTerjemah } from "@/lib/i18n";
import { type PekerjaanCommit, type PerubahanBerkas, type RunRecord } from "@/lib/contracts";
import { dash, formatDuration, relativeTime, shortSha } from "@/lib/format";
import { fetchIsiPerubahan, fetchKerja, type HasilIsi } from "@/lib/kerja-client";

const LABEL_STATUS: Record<PerubahanBerkas["status"], KunciTerjemah> = {
  ditambah: "laci.statusDitambah",
  diubah: "laci.statusDiubah",
  dihapus: "laci.statusDihapus",
  dinamai: "laci.statusDinamai",
};

/**
 * Batas baris daftar berkas sebelum sisanya disembunyikan di balik tombol.
 * Commit yang mengubah ratusan berkas membuat "Total baris" tenggelam di
 * bawah daftar — padahal itu yang dicari orang begitu laci dibuka.
 */
const BATAS_BERKAS = 10;

/**
 * Kepala rincian. Cukup untuk menggambar rincian walau pekerjaannya tidak
 * terbaca, dan cukup untuk halaman yang sudah punya pekerjaannya sendiri
 * (Rekap Kerja) tanpa perlu meminta ulang `/api/kerja`.
 */
export type RingkasCommit = {
  status: string;
  /** Perlu untuk meminta isi perubahannya: salinan repo dipilih per aplikasi. */
  app: string;
  sha: string;
  nomor: number;
  judul: string;
  penulis: string;
  versi: string;
  /** Kosong di halaman yang tidak punya catatan durasi. */
  durasiMs: number | null;
  ts: string;
  tautan: string;
};

/** Dari riwayat build: durasi dan tautan Jenkins ikut, versi belum tentu ada. */
export function ringkasDariRun(run: RunRecord): RingkasCommit {
  return {
    status: run.status,
    app: run.app,
    sha: run.commit_sha ?? "",
    nomor: run.number,
    judul: (run.commit_subject ?? "").trim(),
    penulis: run.author ?? "",
    versi: (run.versi ?? "").trim(),
    durasiMs: run.duration_ms,
    ts: run.started_at,
    tautan: run.url ?? "",
  };
}

/** Dari pekerjaan: versi dan tautannya sudah pasti, durasinya memang tak ada. */
export function ringkasDariPekerjaan(pekerjaan: PekerjaanCommit, penulis: string): RingkasCommit {
  return {
    status: pekerjaan.status,
    app: pekerjaan.app,
    sha: pekerjaan.sha,
    nomor: pekerjaan.nomor,
    judul: pekerjaan.judul.trim(),
    penulis,
    versi: pekerjaan.versi.trim(),
    durasiMs: null,
    ts: pekerjaan.ts,
    tautan: pekerjaan.tautan,
  };
}

/** "tolak" dan "gagal" dipisah: akun tanpa wewenang bukan server yang rusak. */
type Isi =
  | { jenis: "memuat" }
  | { jenis: "tolak" }
  | { jenis: "gagal"; pesan: string | null }
  | { jenis: "ada"; pekerjaan: PekerjaanCommit | null };

/**
 * Jejak promosi production untuk satu pekerjaan. `null` = versi ini belum pernah
 * naik lewat dashboard, jadi blok Rilis tidak ditampilkan sama sekali.
 */
export type RilisKerja = {
  versi: string;
  /** Login yang menekan tombol promosi (dari catatan audit). */
  dijalankan: string;
  /** Login penyetuju dari ledger rilis; kosong untuk rilis lama tanpa `approved_by`. */
  disetujui: string;
  ts: string;
};

/** Hanya sha bentuk ini yang bisa diminta ke server; sisanya tak ada gunanya. */
const SHA_SAH = /^[0-9a-fA-F]{7,40}$/;

/** Satu baris diff diwarnai menurut bentuk barisnya, seperti tampilan commit. */
function kelasBaris(baris: string): string {
  if (baris.startsWith("+++") || baris.startsWith("---")) return "text-muted";
  if (baris.startsWith("@@")) return "text-sky-700 dark:text-sky-300";
  if (baris.startsWith("+")) {
    return "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300";
  }
  if (baris.startsWith("-")) {
    return "bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300";
  }
  if (/^(diff --git|index |new file|deleted file|rename |similarity )/.test(baris)) {
    return "text-gray-500 dark:text-[var(--color-muted)]";
  }
  return "text-ink";
}

/**
 * Isi perubahan satu berkas. Baru diminta saat berkasnya diklik dan disimpan di
 * cache laci, jadi membuka-menutup berkas yang sama tidak memanggil server lagi.
 * Kegagalannya tidak menjatuhkan daftar berkas di atasnya.
 */
function IsiBerkas({
  app,
  sha,
  path,
  cache,
}: {
  app: string;
  sha: string;
  path: string;
  cache: { current: Map<string, HasilIsi> };
}) {
  const { t, tf } = useBahasa();
  const [isi, setIsi] = useState<HasilIsi | { jenis: "memuat" }>(
    () => cache.current.get(path) ?? { jenis: "memuat" },
  );

  useEffect(() => {
    if (!SHA_SAH.test(sha) || cache.current.has(path)) return;
    let hidup = true;
    const batal = new AbortController();
    void fetchIsiPerubahan(app, sha, batal.signal, path).then((hasil) => {
      if (!hidup) return;
      if (hasil.jenis !== "gagal") cache.current.set(path, hasil);
      setIsi(hasil);
    });
    return () => {
      hidup = false;
      batal.abort();
    };
  }, [app, sha, path, cache]);

  if (!SHA_SAH.test(sha)) return null;

  const baris = isi.jenis === "ada" ? isi.isi.teks.split("\n") : [];

  return (
    <div className="mt-2">
      {isi.jenis === "memuat" ? (
        <p className="text-sm text-muted">{t("laci.memuat")}</p>
      ) : null}
      {isi.jenis === "terlarang" ? (
        <p className="text-sm text-muted">{t("laci.terlarang")}</p>
      ) : null}
      {isi.jenis === "kosong" ? (
        <p className="text-sm text-muted">{t("laci.isiHilang")}</p>
      ) : null}
      {isi.jenis === "gagal" ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {isi.pesan ?? t("laci.gagal")}
        </p>
      ) : null}
      {isi.jenis === "ada" && isi.isi.teks.trim() === "" ? (
        <p className="text-sm text-muted">{t("laci.isiKosong")}</p>
      ) : null}
      {isi.jenis === "ada" && isi.isi.teks.trim() !== "" ? (
        <>
          <pre className="max-h-80 overflow-auto rounded-md border border-gray-200 bg-gray-50 p-3 text-xs leading-5 dark:border-[var(--color-line)] dark:bg-[var(--color-surface)]">
            {baris.map((satu, nomor) => (
              <div key={nomor} className={kelasBaris(satu)}>
                {satu === "" ? " " : satu}
              </div>
            ))}
          </pre>
          {isi.isi.dipotong ? (
            <p className="mt-2 text-xs text-gray-500 dark:text-[var(--color-muted)]">
              {tf("laci.isiDipotong", { n: String(baris.length) })}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * Isi rincian satu commit: apa yang dikerjakan, siapa yang mengerjakan, berkas
 * mana saja yang berubah beserta jumlah barisnya, isi perubahannya sendiri, dan
 * — kalau ada — siapa yang menaikkan versinya ke production.
 */
export function IsiRincian({
  ringkas,
  pekerjaan,
  rilis,
}: {
  ringkas: RingkasCommit;
  pekerjaan: PekerjaanCommit | null;
  rilis?: RilisKerja | null;
}) {
  const { bahasa, t } = useBahasa();
  const perubahan = pekerjaan?.perubahan ?? [];
  const total = perubahan.reduce(
    (jumlah, berkas) => ({
      tambah: jumlah.tambah + (berkas.tambah ?? 0),
      hapus: jumlah.hapus + (berkas.hapus ?? 0),
    }),
    { tambah: 0, hapus: 0 },
  );
  // Berkas biner tidak dihitung git: kalau semua berkasnya begitu, baris total
  // "+0 −0" cuma menyamar jadi informasi.
  const adaAngka = perubahan.some((berkas) => berkas.tambah !== null || berkas.hapus !== null);
  const [semuaBerkas, setSemuaBerkas] = useState(false);
  const [terbuka, setTerbuka] = useState<string | null>(null);
  const cache = useRef<Map<string, HasilIsi>>(new Map());
  const berkasTampil = semuaBerkas ? perubahan : perubahan.slice(0, BATAS_BERKAS);
  const sisaBerkas = perubahan.length - berkasTampil.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge status={ringkas.status as AppStatus} />
        <span className="font-mono text-xs text-muted">{shortSha(ringkas.sha)}</span>
        <span className="text-xs text-muted">{`#${ringkas.nomor}`}</span>
      </div>

      <p className="break-words text-sm text-ink">
        {ringkas.judul || t("laci.tanpaSubjek")}
      </p>

      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wide text-muted">{t("detail.penulis")}</dt>
          <dd className="mt-0.5 break-words text-ink">{dash(ringkas.penulis)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wide text-muted">{t("detail.versi")}</dt>
          <dd className="mt-0.5 break-words font-mono text-ink">{ringkas.versi || "—"}</dd>
        </div>
        {ringkas.durasiMs === null ? null : (
          <div className="min-w-0">
            <dt className="text-xs uppercase tracking-wide text-muted">{t("riwayat.kolomDurasi")}</dt>
            <dd className="mt-0.5 text-ink">{formatDuration(ringkas.durasiMs)}</dd>
          </div>
        )}
        <div className="min-w-0">
          <dt className="text-xs uppercase tracking-wide text-muted">{t("riwayat.kolomWaktu")}</dt>
          <dd className="mt-0.5 text-ink">{relativeTime(ringkas.ts, Date.now(), bahasa)}</dd>
        </div>
      </dl>

      <div>
        <p className="text-xs uppercase tracking-wide text-muted">
          {t("laci.jumlahBerkas").replace("{n}", String(perubahan.length))}
        </p>
        {perubahan.length > 0 ? (
          <p className="mt-1 text-xs text-muted">{t("laci.petunjukBerkas")}</p>
        ) : null}
        {perubahan.length === 0 ? (
          <p className="mt-2 text-sm text-muted">{t("laci.tanpaPerubahan")}</p>
        ) : (
          <ul className="mt-2 divide-y divide-gray-100 dark:divide-[var(--color-line)]">
            {berkasTampil.map((berkas) => {
              const aktif = terbuka === berkas.berkas;
              return (
                <li key={`${berkas.status}:${berkas.berkas}`}>
                  <button
                    type="button"
                    aria-expanded={aktif}
                    onClick={() => setTerbuka(aktif ? null : berkas.berkas)}
                    className={`flex w-full items-center gap-2 rounded-sm px-1 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                      aktif ? "bg-gray-50 dark:bg-[var(--color-surface)]" : ""
                    }`}
                  >
                    <span className="w-20 shrink-0 text-xs text-gray-500 dark:text-[var(--color-muted)]">
                      {t(LABEL_STATUS[berkas.status])}
                    </span>
                    <span className="min-w-0 flex-1 break-all font-mono text-xs text-ink">
                      {berkas.berkas}
                    </span>
                    {berkas.tambah !== null || berkas.hapus !== null ? (
                      <span className="shrink-0 text-xs tabular-nums">
                        <span className="text-emerald-600 dark:text-emerald-400">{`+${berkas.tambah ?? 0}`}</span>{" "}
                        <span className="text-rose-600 dark:text-rose-400">{`−${berkas.hapus ?? 0}`}</span>
                      </span>
                    ) : null}
                    {aktif ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                    )}
                  </button>
                  {aktif ? (
                    <IsiBerkas
                      key={berkas.berkas}
                      app={ringkas.app}
                      sha={ringkas.sha}
                      path={berkas.berkas}
                      cache={cache}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {sisaBerkas > 0 ? (
          <button
            type="button"
            onClick={() => setSemuaBerkas(true)}
            className="mt-2 w-full rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)] dark:text-[var(--color-ink)] dark:hover:bg-[var(--bg-sidebar)]"
          >
            {t("laci.tampilkanSemua").replace("{n}", String(sisaBerkas))}
          </button>
        ) : null}
        {adaAngka ? (
          <p className="mt-2 text-xs tabular-nums text-muted">
            {`${t("laci.total")}: `}
            <span className="text-emerald-600 dark:text-emerald-400">{`+${total.tambah}`}</span>{" "}
            <span className="text-rose-600 dark:text-rose-400">{`−${total.hapus}`}</span>
          </p>
        ) : null}
      </div>


      {rilis ? (
        <div className="border-t border-gray-200 pt-3 dark:border-[var(--color-line)]">
          <p className="text-xs uppercase tracking-wide text-muted">{t("laci.rilis")}</p>
          <p className="mt-1 break-words text-sm text-ink">
            {`${rilis.versi} → production`}
            {` · ${t("laci.dijalankan")} ${rilis.dijalankan}`}
            {rilis.disetujui ? ` · ${t("laci.disetujui")} ${rilis.disetujui}` : ""}
          </p>
        </div>
      ) : null}

      {ringkas.tautan ? (
        <a
          href={ringkas.tautan}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline dark:text-blue-300"
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          {t("detail.bukaJenkins")}
        </a>
      ) : null}
    </div>
  );
}

/**
 * Rincian satu commit untuk satu build di halaman Pipeline. Rekap kerja diminta
 * ulang di sini (bukan diturunkan lewat prop) supaya halaman pipeline tidak ikut
 * memikul payload itu saat lacinya belum dibuka.
 */
export function RincianCommit({ run }: { run: RunRecord }) {
  const { t } = useBahasa();
  const [isi, setIsi] = useState<Isi>({ jenis: "memuat" });

  useEffect(() => {
    let hidup = true;
    void fetchKerja().then((hasil) => {
      if (!hidup) return;
      if (hasil.jenis === "terlarang") {
        setIsi({ jenis: "tolak" });
        return;
      }
      if (hasil.jenis === "gagal") {
        setIsi({ jenis: "gagal", pesan: hasil.pesan });
        return;
      }
      const pekerjaan =
        hasil.kerja.developers
          .flatMap((dev) => dev.pekerjaan)
          .find((p) => p.app === run.app && p.sha === run.commit_sha) ?? null;
      setIsi({ jenis: "ada", pekerjaan });
    });
    return () => {
      hidup = false;
    };
  }, [run.app, run.commit_sha]);

  if (isi.jenis === "memuat") return <p className="text-sm text-muted">{t("laci.memuat")}</p>;
  if (isi.jenis === "tolak") return <p className="text-sm text-muted">{t("laci.terlarang")}</p>;
  if (isi.jenis === "gagal") {
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-300">
        {isi.pesan ?? t("laci.gagal")}
      </p>
    );
  }

  return (
    <IsiRincian key={`${run.app}:${run.number}`} ringkas={ringkasDariRun(run)} pekerjaan={isi.pekerjaan} />
  );
}

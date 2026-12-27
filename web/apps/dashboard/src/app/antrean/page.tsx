"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Inbox } from "lucide-react";
import { roleAtLeast, type ItemAntrean } from "@autore/contracts";
import { useCurrentUser, useSinkronHalaman } from "@/components/app-shell";
import { useBahasa } from "@/components/bahasa-provider";
import { IsiRincian, ringkasDariPekerjaan } from "@/components/pipeline/rincian-commit";
import { gayaTombol } from "@/components/ui/button";
import { Laci } from "@/components/ui/laci";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import { fetchAntrean, GalatAntrean, tandaiDibuka } from "@/lib/antrean-client";
import type { PekerjaanCommit } from "@/lib/contracts";
import { pecahPenulis, rapikanJam, relativeTime } from "@/lib/format";
import type { Bahasa } from "@/lib/i18n";
import { fetchKerja } from "@/lib/kerja-client";

type Saring = "belum" | "semua";

/** Jam absolut di samping waktu relatif: antrean harus bisa diurutkan tanpa hover. */
const jamAntrean: Record<Bahasa, Intl.DateTimeFormat> = {
  id: new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }),
  en: new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }),
};

/**
 * Kunci pencocokan kartu antrean dengan baris Rekap Kerja: aplikasi + tujuh
 * huruf pertama commit. Rekap Kerja memakai sha dari Jenkins, antrean memakai
 * sha dari ledger rilis — commit yang sama, panjang tulisannya bisa beda.
 */
function kunciKerja(app: string, sha: string): string {
  return `${app}:${sha.slice(0, 7)}`;
}

/** Satu baris Rekap Kerja beserta penulis commit-nya. */
type PekerjaanPenulis = { pekerjaan: PekerjaanCommit; penulis: string };

/**
 * Antrean QA: daftar rilis yang menunggu persetujuan, lintas aplikasi.
 *
 * SENGAJA tanpa tombol Setujui/Tolak. Keputusan tetap di halaman aplikasi
 * bersama bukti staging dan log build-nya; kalau tombolnya ada di sini, QA bisa
 * menyetujui tanpa membuka apa pun dan gerbang "harus ada yang memeriksa" hanya
 * jadi formalitas. Karena itu halaman ini bebas efek samping (selain penanda
 * "sudah dibuka") dan murah dimuat.
 */
export default function AntreanPage() {
  const { t, tf, bahasa } = useBahasa();
  const { role } = useCurrentUser();
  const [items, setItems] = useState<ItemAntrean[]>([]);
  const [loading, setLoading] = useState(true);
  const [ditolak, setDitolak] = useState(false);
  // Pesan server dipakai apa adanya; cadangan diterjemahkan saat render.
  const [error, setError] = useState<{ pesan: string } | null>(null);
  const [saring, setSaring] = useState<Saring>("belum");
  const [kerja, setKerja] = useState<Map<string, PekerjaanPenulis>>(new Map());
  const [rincian, setRincian] = useState<ItemAntrean | null>(null);

  const muat = useCallback(async () => {
    try {
      const payload = await fetchAntrean();
      setItems(payload.items);
      setDitolak(false);
      setError(null);
      return true;
    } catch (err) {
      if (err instanceof GalatAntrean && err.status === 403) {
        setDitolak(true);
        setError(null);
        return false;
      }
      setError({ pesan: err instanceof Error ? err.message : "" });
      return false;
    }
  }, []);

  /** Penarik Sinkronkan topbar: menyegarkan daftar tanpa mengosongkan layar. */
  const sinkron = useCallback(async () => {
    const hasil = await muat();
    setLoading(false);
    return hasil;
  }, [muat]);
  useSinkronHalaman(sinkron);

  useEffect(() => {
    let aktif = true;
    if (role != null && !roleAtLeast(role, "qa")) {
      setDitolak(true);
      setLoading(false);
      return;
    }
    void muat().finally(() => {
      if (aktif) setLoading(false);
    });
    return () => {
      aktif = false;
    };
  }, [role, muat]);

  /**
   * Rekap Kerja dibaca sekali: dari situ kartu tahu siapa penulis commit-nya dan
   * lacinya bisa menggambar rincian tanpa permintaan kedua. Gagal membaca bukan
   * alasan menahan antrean — kartu tetap terbit, cuma tanpa penulisnya.
   */
  useEffect(() => {
    if (role != null && !roleAtLeast(role, "qa")) return;
    let hidup = true;
    void fetchKerja().then((hasil) => {
      if (!hidup || hasil.jenis !== "ada") return;
      const peta = new Map<string, PekerjaanPenulis>();
      for (const dev of hasil.kerja.developers) {
        for (const pekerjaan of dev.pekerjaan) {
          peta.set(kunciKerja(pekerjaan.app, pekerjaan.sha), { pekerjaan, penulis: dev.penulis });
        }
      }
      setKerja(peta);
    });
    return () => {
      hidup = false;
    };
  }, [role]);

  const sekarang = Date.now();
  const tampil = useMemo(
    () =>
      (saring === "belum" ? items.filter((item) => item.dibuka_oleh === null) : items).map((item) => ({
        item,
        penulis: kerja.get(kunciKerja(item.app, item.commit_sha))?.penulis ?? null,
      })),
    [items, saring, kerja],
  );

  const rincianKerja =
    rincian === null ? null : kerja.get(kunciKerja(rincian.app, rincian.commit_sha)) ?? null;
  const buildMenunggu = rincian?.build ?? null;

  /** Menandai kartu dibuka saat salah satu tautan ditekan; respons server dipakai apa adanya. */
  const buka = useCallback((item: ItemAntrean) => {
    if (item.dibuka_oleh !== null) return;
    void tandaiDibuka(item.id).then((tanda) => {
      if (tanda === null) return;
      setItems((lama) => lama.map((baris) => (baris.id === item.id ? { ...baris, ...tanda } : baris)));
    });
  }, []);

  const jamAbsolut = (iso: string): string => {
    const waktu = Date.parse(iso);
    return Number.isNaN(waktu) ? "—" : rapikanJam(jamAntrean[bahasa].format(new Date(waktu)));
  };

  if (ditolak) {
    return (
      <div className="p-4 sm:p-6">
        <div className="rounded-2xl border border-gray-200 bg-white p-6 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]">
          <h1 className="text-lg font-semibold text-ink">{t("antrean.ditolakJudul")}</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-[var(--color-muted)]">
            {t("antrean.ditolakIsi")}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageTabHeader
        title={t("antrean.judul")}
        description={t("antrean.deskripsi")}
        icon={Inbox}
        action={
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-gray-500 dark:text-[var(--color-muted)]">
              {items.length === 1
                ? t("antrean.menungguSatu")
                : tf("antrean.menunggu", { n: String(items.length) })}
            </span>
            <div
              role="group"
              aria-label={t("antrean.judul")}
              className="inline-flex rounded-full border border-gray-200 p-0.5 dark:border-[var(--color-line)]"
            >
              {(["belum", "semua"] as const).map((nilai) => (
                <button
                  key={nilai}
                  type="button"
                  onClick={() => setSaring(nilai)}
                  aria-pressed={saring === nilai}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    saring === nilai
                      ? "bg-[#496cc3] text-white dark:bg-[#839cff] dark:text-[#041e49]"
                      : "text-gray-600 hover:bg-gray-100 dark:text-[var(--color-muted)] dark:hover:bg-[var(--bg-sidebar)]"
                  }`}
                >
                  {nilai === "belum" ? t("antrean.saringBelum") : t("antrean.saringSemua")}
                </button>
              ))}
            </div>
          </div>
        }
      />

      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300"
        >
          {t("antrean.gagal")} {error.pesan}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-gray-500 dark:text-[var(--color-muted)]">{t("antrean.memuat")}</p>
      ) : items.length === 0 ? (
        // Gagal memuat bukan berarti antreannya kosong: kalau error sudah tampil
        // di atas, jangan tambah kartu "tidak ada yang menunggu" yang membohongi QA.
        error ? null : (
          <div className="rounded-2xl border border-gray-200 bg-white p-6 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]">
            <h2 className="text-base font-semibold text-ink">{t("antrean.kosongJudul")}</h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-[var(--color-muted)]">
              {t("antrean.kosongIsi")}
            </p>
          </div>
        )
      ) : tampil.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-[var(--color-muted)]">
          {t("antrean.kosongSaring")}
        </p>
      ) : (
        <ul className="space-y-3">
          {tampil.map(({ item, penulis }) => (
            <li
              key={item.id}
              data-testid="kartu-antrean"
              className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-ink dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-ink)]">
                      {item.app}
                    </span>
                    <span className="text-sm font-semibold text-ink">
                      {[item.versi ? `v${item.versi}` : null, item.build !== null ? `build #${item.build}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  {item.commit_subject ? (
                    <button
                      type="button"
                      data-testid="buka-rincian"
                      onClick={() => setRincian(item)}
                      title={t("antrean.rincian")}
                      className="block max-w-full truncate text-left text-sm text-gray-600 underline-offset-2 hover:underline dark:text-[var(--color-muted)]"
                    >
                      {item.commit_subject}
                    </button>
                  ) : null}
                  {penulis === null ? null : (
                    <p className="text-xs text-gray-500 dark:text-[var(--color-muted)]">
                      {tf("antrean.kerjaPenulis", { nama: pecahPenulis(penulis).nama })}
                    </p>
                  )}
                  <p className="text-xs text-gray-500 dark:text-[var(--color-muted)]">
                    {item.dibuat_oleh.trim().toLowerCase() === "pipeline"
                      ? t("antrean.dariPipeline")
                      : tf("antrean.dimintaOleh", { nama: item.dibuat_oleh })}{" "}
                    · {relativeTime(item.dibuat_pada, sekarang, bahasa)} · {jamAbsolut(item.dibuat_pada)}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-[var(--color-muted)]">
                    {tf("antrean.menungguSejak", {
                      waktu: relativeTime(item.menunggu_sejak, sekarang, bahasa),
                    })}
                  </p>
                </div>
                <div className="flex flex-col items-start gap-3 sm:items-end">
                  {item.dibuka_oleh !== null && item.dibuka_pada !== null ? (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
                      {tf("antrean.dibukaOleh", {
                        nama: item.dibuka_oleh,
                        waktu: relativeTime(item.dibuka_pada, sekarang, bahasa),
                      })}
                    </span>
                  ) : (
                    <span className="rounded-full bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-600 dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-muted)]">
                      {t("antrean.belumDibuka")}
                    </span>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Link
                      href={`/pipeline?app=${encodeURIComponent(item.app)}`}
                      onClick={() => buka(item)}
                      className={gayaTombol("primary")}
                    >
                      {t("antrean.bukaPipeline")}
                    </Link>
                    <Link
                      href={`/console?sumber=${encodeURIComponent(`build:${item.app}`)}`}
                      onClick={() => buka(item)}
                      className={gayaTombol("secondary")}
                    >
                      {t("antrean.logBuild")}
                    </Link>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Laci
        buka={rincian !== null}
        judul={t("antrean.rincian")}
        labelTutup={t("laci.tutup")}
        onTutup={() => {
          // Menutup rincian = sudah ditengok. Ditandai saat TUTUP, bukan saat
          // buka: kalau ditandai saat buka, kartunya lenyap dari daftar sementara
          // lacinya masih terbuka.
          if (rincian !== null) buka(rincian);
          setRincian(null);
        }}
      >
        {rincianKerja === null ? (
          <p className="text-sm text-gray-500 dark:text-[var(--color-muted)]">{t("antrean.tanpaRincian")}</p>
        ) : (
          <div className="space-y-4">
            {/* Laci menggambar identitas COMMIT: build terakhirnya bisa lebih baru
                dari yang mengantre, jadi build yang menunggu ditulis sendiri. */}
            {buildMenunggu === null ? null : (
              <p className="text-xs text-gray-500 dark:text-[var(--color-muted)]">
                {tf("antrean.buildMenunggu", { n: String(buildMenunggu) })}
              </p>
            )}
            <IsiRincian
              key={rincianKerja.pekerjaan.sha}
              ringkas={ringkasDariPekerjaan(rincianKerja.pekerjaan, rincianKerja.penulis)}
              pekerjaan={rincianKerja.pekerjaan}
              rilis={null}
            />
            <p className="text-[11px] text-gray-500 dark:text-[var(--color-muted)]">{t("kerja.catatan")}</p>
            <Link
              href={`/kerja?dev=${encodeURIComponent(rincianKerja.penulis)}`}
              className="inline-flex text-sm text-blue-600 hover:underline dark:text-blue-300"
            >
              {tf("antrean.semuaKerja", { nama: pecahPenulis(rincianKerja.penulis).nama })}
            </Link>
          </div>
        )}
      </Laci>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Layers, ShieldCheck } from "lucide-react";
import type { LingkunganApp, LingkunganAppKirim } from "@autore/contracts";
import { useBahasa } from "@/components/bahasa-provider";
import { PengaturanTabs } from "@/components/pengaturan-tabs";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import { useSinkronHalaman } from "@/components/app-shell";
import { useKirimToast } from "@/components/toast";
import { GalatPengaturan } from "@/lib/settings-client";
import { fetchLingkungan, simpanLingkungan } from "@/lib/lingkungan-client";

/**
 * Halaman Pengaturan → Lingkungan. Satu baris per app: target + port deploy untuk
 * staging dan production. Port diketik sebagai teks supaya kosong berarti "belum
 * dikonfigurasi" (bukan 0), dan seluruh berkas ditolak server kalau ada port
 * kembar — jadi kesalahan ketik tidak menunggu container gagal start.
 *
 * Halaman ini menjaga dirinya sendiri seperti halaman Pengguna & Role: role
 * non-admin yang membuka langsung diblokir sebelum daftar dimuat.
 */

type Sel = { target: string; port: string };
type Baris = { nama: string; terdaftar: boolean; staging: Sel; production: Sel };

const LINGKUNGAN = ["staging", "production"] as const;

const kosong = (): Sel => ({ target: "", port: "" });

const keBaris = (apps: LingkunganApp[]): Baris[] =>
  apps.map((app) => ({
    nama: app.nama,
    terdaftar: app.terdaftar,
    staging: app.staging ? { target: app.staging.target, port: String(app.staging.deploy_port) } : kosong(),
    production: app.production
      ? { target: app.production.target, port: String(app.production.deploy_port) }
      : kosong(),
  }));

/** Bentuk yang dibandingkan untuk tahu ada suntingan; urutan kunci tetap. */
const sidik = (baris: Baris[]): string =>
  JSON.stringify(baris.map((b) => ({ nama: b.nama, staging: b.staging, production: b.production })));

export default function LingkunganPage() {
  const kirimToast = useKirimToast();
  const { t, tf } = useBahasa();
  const [baris, setBaris] = useState<Baris[]>([]);
  const [revisi, setRevisi] = useState("");
  const [awal, setAwal] = useState("");
  const [memuat, setMemuat] = useState(true);
  const [menyimpan, setMenyimpan] = useState(false);
  const [galat, setGalat] = useState<{ pesan: string } | null>(null);
  const [ditolak, setDitolak] = useState(false);
  const sinyalRef = useRef<AbortController | null>(null);

  /** `true` kalau daftar terbaru berhasil dipasang — dipakai penarik Sync topbar. */
  const muat = useCallback(async (): Promise<boolean> => {
    sinyalRef.current?.abort();
    const sinyal = new AbortController();
    sinyalRef.current = sinyal;
    setGalat(null);
    try {
      const payload = await fetchLingkungan(sinyal.signal);
      const baru = keBaris(payload.apps);
      setBaris(baru);
      setAwal(sidik(baru));
      setRevisi(payload.revisi);
      setDitolak(false);
      return true;
    } catch (err) {
      if (sinyal.signal.aborted) return false;
      if (err instanceof GalatPengaturan && err.status === 403) setDitolak(true);
      setGalat({ pesan: err instanceof Error ? err.message : "" });
      return false;
    } finally {
      setMemuat(false);
    }
  }, []);

  useEffect(() => {
    void muat();
    return () => sinyalRef.current?.abort();
  }, [muat]);

  const kotor = useMemo(() => sidik(baris) !== awal, [baris, awal]);

  // Suntingan belum disimpan tidak boleh hilang oleh tombol Sync topbar.
  useSinkronHalaman(async () => {
    if (kotor) return true;
    return muat();
  });

  const ubah = (nama: string, lingkungan: (typeof LINGKUNGAN)[number], bidang: keyof Sel, nilai: string) => {
    setBaris((dulu) =>
      dulu.map((b) =>
        b.nama === nama ? { ...b, [lingkungan]: { ...b[lingkungan], [bidang]: nilai } } : b,
      ),
    );
  };

  /** Satu tempat untuk aturan "kosong = belum dikonfigurasi" dan pasangan target+port. */
  const kumpulkan = (): LingkunganAppKirim[] | { pesan: string } => {
    const apps: LingkunganAppKirim[] = [];
    for (const b of baris) {
      const hasil: LingkunganAppKirim = { nama: b.nama, staging: null, production: null };
      for (const lingkungan of LINGKUNGAN) {
        const sel = b[lingkungan];
        const target = sel.target.trim();
        const port = sel.port.trim();
        if (target === "" && port === "") continue;
        if (target === "" || port === "") {
          return { pesan: tf("lingkungan.pasanganKurang", { app: b.nama, lingkungan }) };
        }
        const angka = Number(port);
        if (!Number.isInteger(angka) || angka < 1 || angka > 65535) {
          return { pesan: tf("lingkungan.portTidakSah", { app: b.nama, lingkungan, port }) };
        }
        hasil[lingkungan] = { target, deploy_port: angka };
      }
      apps.push(hasil);
    }
    return apps;
  };

  const simpan = async () => {
    const apps = kumpulkan();
    if (!Array.isArray(apps)) {
      kirimToast(apps.pesan, "gagal");
      return;
    }
    setMenyimpan(true);
    try {
      const { backup } = await simpanLingkungan({ revisi, apps });
      kirimToast(
        backup
          ? tf("lingkungan.tersimpanBackup", { berkas: backup.split("/").pop() ?? backup })
          : t("lingkungan.tersimpan"),
        "sukses",
      );
      await muat();
    } catch (err) {
      // 400 = isian salah (port kembar, pasangan target-port kurang): suntingan
      // dipertahankan supaya admin bisa membetulkan tanpa mengetik ulang.
      // 409 = berkas berubah di server; suntingan memang tak bisa dipakai, jadi
      // muat ulang keadaan sebenarnya. Galat lain juga dimuat ulang.
      kirimToast(err instanceof Error ? err.message : t("lingkungan.simpanGagal"), "gagal");
      if (!(err instanceof GalatPengaturan) || err.status !== 400) await muat();
    } finally {
      setMenyimpan(false);
    }
  };

  if (ditolak) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center px-4">
        <section className="w-full max-w-md rounded-lg border border-gray-200 bg-white p-6 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]">
          <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-ink">
            <ShieldCheck className="h-5 w-5 text-red-600 dark:text-red-300" aria-hidden="true" />
            {t("setelan.ditolakJudul")}
          </h1>
          <p className="mt-2 text-sm text-muted">{t("lingkungan.ditolakIsi")}</p>
        </section>
      </main>
    );
  }

  return (
    <div className="space-y-0">
      <PageTabHeader title={t("lingkungan.judul")} description={t("lingkungan.deskripsi")} icon={Layers} />
      <PengaturanTabs />

      <div className="space-y-4 rounded-b-xl bg-white p-5 pt-4 sm:rounded-b-2xl sm:p-6 dark:bg-[var(--bg-canvas)]">
        {galat ? (
          <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            <div>
              <p className="text-sm font-semibold">{t("lingkungan.gagalJudul")}</p>
              <p className="mt-1 text-xs">{galat.pesan || t("lingkungan.gagalUmum")}</p>
            </div>
            <button
              type="button"
              onClick={() => void muat()}
              className="ml-auto h-8 shrink-0 rounded-md border border-rose-300 px-3 text-xs font-medium hover:bg-rose-100 dark:border-rose-800 dark:hover:bg-rose-900/40"
            >
              {t("setelan.cobaLagi")}
            </button>
          </div>
        ) : null}

        <div className="overflow-x-auto rounded-lg border border-gray-100 dark:border-[var(--color-line)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-muted dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-muted)]">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  {t("lingkungan.kolomApp")}
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  {t("lingkungan.kolomStaging")}
                </th>
                <th scope="col" className="px-4 py-3 font-medium">
                  {t("lingkungan.kolomProduction")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-[var(--color-line)]">
              {baris.map((b) => (
                <tr key={b.nama} className="transition-colors hover:bg-gray-50 dark:hover:bg-[var(--bg-sidebar)]">
                  <td className="px-4 py-3 align-top">
                    <span className="font-mono text-xs">{b.nama}</span>
                    {b.terdaftar ? null : (
                      <span className="mt-0.5 block text-[11px] text-muted">
                        {t("lingkungan.belumTerdaftar")}
                      </span>
                    )}
                  </td>
                  {LINGKUNGAN.map((lingkungan) => (
                    <td key={lingkungan} className="px-4 py-3 align-top">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={b[lingkungan].target}
                          onChange={(e) => ubah(b.nama, lingkungan, "target", e.target.value)}
                          aria-label={tf("lingkungan.targetUntuk", { lingkungan, app: b.nama })}
                          placeholder={t("lingkungan.contohTarget")}
                          className="h-8 w-40 rounded-md border border-gray-200 bg-white px-2 text-xs dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)]"
                        />
                        <input
                          type="text"
                          inputMode="numeric"
                          value={b[lingkungan].port}
                          onChange={(e) => ubah(b.nama, lingkungan, "port", e.target.value)}
                          aria-label={tf("lingkungan.portUntuk", { lingkungan, app: b.nama })}
                          placeholder={t("lingkungan.contohPort")}
                          className="h-8 w-20 rounded-md border border-gray-200 bg-white px-2 font-mono text-xs dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)]"
                        />
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-2 border-t border-gray-100 pt-4 dark:border-[var(--color-line)]">
          <div>
            <button
              type="button"
              onClick={() => void simpan()}
              disabled={menyimpan || memuat || !kotor}
              className="inline-flex h-9 items-center rounded-md bg-[#273a52] px-4 text-sm font-medium text-[#eaedf3] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#c9d9f2] dark:text-[#282c32]"
            >
              {menyimpan ? t("lingkungan.menyimpan") : t("lingkungan.simpan")}
            </button>
          </div>
          <p className="max-w-[62ch] text-xs leading-relaxed text-muted">
            {tf("lingkungan.catatan", { berkas: "environments.json.bak-*" })}
          </p>
        </div>
      </div>
    </div>
  );
}

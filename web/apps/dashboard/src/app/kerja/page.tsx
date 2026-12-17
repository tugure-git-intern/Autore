"use client";

import { useEffect, useState } from "react";
import { useBahasa } from "@/components/bahasa-provider";
import { IsiRincian, ringkasDariPekerjaan, type RilisKerja } from "@/components/pipeline/rincian-commit";
import { StatusBadge, type AppStatus } from "@/components/status-badge";
import { Laci } from "@/components/ui/laci";
import { type KerjaPayload, type PekerjaanCommit } from "@/lib/contracts";
import { inisial, pecahPenulis, relativeTime, shortSha } from "@/lib/format";
import type { KunciTerjemah } from "@/lib/i18n";
import { fetchAuditLog, type AuditEntry } from "@/lib/audit-client";
import { fetchKerja } from "@/lib/kerja-client";

/** "tolak" dan "gagal" dipisah: akun tanpa wewenang bukan server yang rusak. */
type Isi =
  | { jenis: "memuat" }
  | { jenis: "tolak" }
  | { jenis: "gagal"; pesan: string | null }
  | { jenis: "ada"; kerja: KerjaPayload };

/**
 * Cari baris promosi yang cocok dengan pekerjaan ini: aplikasi sama, versi sama,
 * promosi sukses. Iterasi dari belakang karena retry menulis baris baru — yang
 * terbaru yang menang. Tidak ada baris = belum pernah naik lewat dashboard.
 */
function rilisPekerjaan(pekerjaan: PekerjaanCommit, entri: AuditEntry[]): RilisKerja | null {
  if (!pekerjaan.versi) return null;
  for (let i = entri.length - 1; i >= 0; i -= 1) {
    const baris = entri[i];
    if (
      baris.action === "promote" &&
      baris.target === pekerjaan.app &&
      // Wajib production: promosi staging untuk versi yang sama bukan bukti naik rilis.
      baris.lingkungan === "production" &&
      baris.exit === 0 &&
      baris.versi === pekerjaan.versi
    ) {
      return {
        versi: pekerjaan.versi,
        dijalankan: baris.login,
        disetujui: baris.penyetuju ?? "",
        ts: baris.ts,
      };
    }
  }
  return null;
}

function totalBaris(pekerjaan: PekerjaanCommit) {
  return pekerjaan.perubahan.reduce(
    (jumlah, berkas) => ({
      tambah: jumlah.tambah + (berkas.tambah ?? 0),
      hapus: jumlah.hapus + (berkas.hapus ?? 0),
      ada: jumlah.ada || berkas.tambah !== null || berkas.hapus !== null,
    }),
    { tambah: 0, hapus: 0, ada: false },
  );
}

/** Satu kolom per field, sama di header dan baris, supaya angkanya lurus ke bawah. */
const KOLOM =
  "grid grid-cols-1 gap-y-1 sm:grid-cols-[7rem_1fr_5.5rem_5.5rem] sm:items-baseline sm:gap-x-3";

/**
 * `?dev=` membuat halaman ini bisa dikirim ke orang tertentu (mis. dari laci
 * Antrean QA). Nama yang tidak dikenal jatuh ke orang pertama — alamat yang
 * salah ketik tidak boleh membuat halaman kosong.
 */
function pilihDariAlamat(kerja: KerjaPayload): string | null {
  const diminta = new URLSearchParams(window.location.search).get("dev");
  if (diminta === null || diminta === "") return null;
  return kerja.developers.some((dev) => dev.penulis === diminta) ? diminta : null;
}

/**
 * Rekap Kerja: siapa mengerjakan apa. Kiri daftar orang (dari penulis commit),
 * kanan pekerjaan orang itu; satu pekerjaan dibuka sebagai laci yang sama
 * dengan halaman Pipeline, jadi rinciannya cuma punya satu bentuk.
 *
 * Yang dikelompokkan adalah penulis commit dari git, BUKAN akun dashboard:
 * Jenkins di sini tidak mencatat siapa yang menekan build.
 */
export default function KerjaPage() {
  const { bahasa, t } = useBahasa();
  const [isi, setIsi] = useState<Isi>({ jenis: "memuat" });
  const [pilih, setPilih] = useState<string | null>(null);
  const [buka, setBuka] = useState<PekerjaanCommit | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);

  useEffect(() => {
    let hidup = true;
    void fetchKerja().then((hasil) => {
      if (!hidup) return;
      if (hasil.jenis !== "ada") {
        setIsi(hasil.jenis === "terlarang" ? { jenis: "tolak" } : { jenis: "gagal", pesan: hasil.pesan });
        return;
      }
      setIsi({ jenis: "ada", kerja: hasil.kerja });
      setPilih(pilihDariAlamat(hasil.kerja) ?? hasil.kerja.developers[0]?.penulis ?? null);
    });
    // Jejak promosi diambil terpisah: gagal membacanya tidak boleh menggagalkan
    // halaman — akibatnya cuma blok Rilis tidak muncul.
    void fetchAuditLog()
      .then((hasil) => {
        if (hidup) setAudit(hasil.data);
      })
      .catch(() => {
        if (hidup) setAudit([]);
      });
    return () => {
      hidup = false;
    };
  }, []);

  if (isi.jenis === "memuat") return <p className="text-sm text-muted">{t("laci.memuat")}</p>;
  if (isi.jenis === "tolak") {
    return (
      <p className="rounded-lg border border-gray-200 p-4 text-sm text-muted dark:border-[var(--color-line)]">
        {t("kerja.terlarang")}
      </p>
    );
  }
  if (isi.jenis === "gagal") {
    return (
      <div role="alert" className="rounded-lg border border-red-200 p-4 dark:border-red-900">
        <p className="text-sm font-semibold text-red-700 dark:text-red-300">{t("kerja.gagalJudul")}</p>
        <p className="mt-1 text-sm text-muted">{isi.pesan ?? t("kerja.gagalUmum")}</p>
      </div>
    );
  }

  const { kerja } = isi;
  const orang = kerja.developers.find((dev) => dev.penulis === pilih) ?? null;
  // "1 build" bukan "1 builds": angka satu punya kalimatnya sendiri.
  const angka = (n: number, kunci: KunciTerjemah, kunciSatu: KunciTerjemah) =>
    t(n === 1 ? kunciSatu : kunci).replace("{n}", String(n));
  const tanggal = (nilai: string) => (nilai === "—" ? nilai : nilai.slice(0, 10));

  const chip = (teks: string) => (
    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700 dark:bg-[var(--bg-canvas)] dark:text-[var(--color-muted)]">
      {teks}
    </span>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <header className="space-y-2">
        <div>
          <h1 className="text-lg font-semibold text-ink">{t("kerja.judul")}</h1>
          <p className="text-[11px] text-muted">{t("kerja.catatan")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {chip(angka(kerja.total_build, "kerja.jumlahBuild", "kerja.jumlahBuildSatu"))}
          {chip(angka(kerja.developers.length, "kerja.jumlahDeveloper", "kerja.jumlahDeveloperSatu"))}
          {kerja.tanpa_penulis > 0
            ? chip(angka(kerja.tanpa_penulis, "kerja.tanpaPenulis", "kerja.tanpaPenulisSatu"))
            : null}
          {chip(
            t("kerja.rentang")
              .replace("{dari}", tanggal(kerja.rentang.dari))
              .replace("{sampai}", tanggal(kerja.rentang.sampai)),
          )}
        </div>
      </header>

      {kerja.developers.length === 0 ? (
        <p className="rounded-lg border border-gray-200 p-4 text-sm text-muted dark:border-[var(--color-line)]">
          {t("kerja.kosong")}
        </p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[16rem_1fr]">
          <section
            aria-label={t("kerja.orang")}
            className="overflow-hidden rounded-lg border border-gray-200 dark:border-[var(--color-line)]"
          >
            <ul className="divide-y divide-gray-100 dark:divide-[var(--color-line)]">
              {kerja.developers.map((dev) => {
                const aktif = dev.penulis === pilih;
                const { nama, surel } = pecahPenulis(dev.penulis);
                return (
                  <li key={dev.penulis}>
                    <button
                      type="button"
                      onClick={() => setPilih(dev.penulis)}
                      aria-pressed={aktif}
                      className={`flex w-full items-start gap-2.5 px-3 py-2.5 text-left ${
                        aktif
                          ? "bg-blue-50 shadow-[inset_2px_0_0_#3b82f6] dark:bg-white/[0.06]"
                          : "hover:bg-gray-50 dark:hover:bg-white/[0.03]"
                      }`}
                    >
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-100 text-[11px] font-semibold text-gray-600 dark:bg-[var(--bg-canvas)] dark:text-[var(--color-muted)]">
                        {inisial(dev.penulis)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-medium text-ink">{nama}</span>
                        {surel === "" ? null : (
                          <span className="block truncate text-[11px] text-gray-600 dark:text-[var(--color-muted)]" title={surel}>
                            {surel}
                          </span>
                        )}
                        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-gray-600 dark:text-[var(--color-muted)]">
                          <span>{angka(dev.pekerjaan.length, "kerja.jumlahPekerjaan", "kerja.jumlahPekerjaanSatu")}</span>
                          <span aria-hidden="true">·</span>
                          <span>{angka(dev.jumlah_build, "kerja.jumlahBuild", "kerja.jumlahBuildSatu")}</span>
                          {dev.jumlah_gagal > 0 ? (
                            <span className="rounded-full bg-rose-100 px-1.5 py-px font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300">
                              {angka(dev.jumlah_gagal, "kerja.gagalBadge", "kerja.gagalBadgeSatu")}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section
            aria-label={t("kerja.kolomKerja")}
            className="overflow-hidden rounded-lg border border-gray-200 dark:border-[var(--color-line)]"
          >
            {orang === null ? (
              <p className="p-4 text-sm text-muted">{t("kerja.pilihOrang")}</p>
            ) : (
              <>
                <p className="border-b border-gray-200 px-3 py-1.5 text-[11px] text-gray-600 dark:border-[var(--color-line)] dark:text-[var(--color-muted)]">
                  {t("kerja.menampilkan").replace("{nama}", pecahPenulis(orang.penulis).nama)}
                </p>
                <div
                  aria-hidden="true"
                  className={`${KOLOM} hidden border-b border-gray-200 px-3 py-1.5 text-[11px] uppercase tracking-wide text-muted dark:border-[var(--color-line)] sm:grid`}
                >
                  <span>{t("kerja.kolomBuild")}</span>
                  <span>{t("kerja.kolomKerja")}</span>
                  <span className="text-right">{t("kerja.kolomBaris")}</span>
                  <span className="text-right">{t("kerja.kolomWaktu")}</span>
                </div>
                <ul
                  data-testid="kerja-pekerjaan"
                  className="divide-y divide-gray-100 dark:divide-[var(--color-line)]"
                >
                  {orang.pekerjaan.map((pekerjaan) => {
                    const baris = totalBaris(pekerjaan);
                    return (
                      <li key={pekerjaan.kunci}>
                        <button
                          type="button"
                          data-testid="kerja-baris"
                          onClick={() => setBuka(pekerjaan)}
                          className={`${KOLOM} w-full px-3 py-2.5 text-left hover:bg-gray-50 dark:hover:bg-[var(--bg-canvas)]`}
                        >
                          <span className="flex flex-col gap-1">
                            <StatusBadge status={pekerjaan.status as AppStatus} />
                            <span className="font-mono text-[11px] text-gray-600 dark:text-[var(--color-muted)]">
                              {`#${pekerjaan.nomor} ${shortSha(pekerjaan.sha)}`}
                            </span>
                          </span>

                          <span className="min-w-0">
                            <span
                              className="block truncate text-sm text-ink"
                              title={pekerjaan.judul || t("kerja.tanpaDetail")}
                            >
                              {pekerjaan.judul || t("kerja.tanpaDetail")}
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-600 dark:text-[var(--color-muted)]">
                              <span className="truncate font-mono text-ink">{pekerjaan.app}</span>
                              <span className="font-mono">{pekerjaan.versi || "—"}</span>
                              {pekerjaan.jumlah_build > 1 ? (
                                <span>{angka(pekerjaan.jumlah_build, "kerja.jumlahBuild", "kerja.jumlahBuildSatu")}</span>
                              ) : null}
                              <span>
                                {angka(pekerjaan.perubahan.length, "laci.jumlahBerkas", "laci.jumlahBerkasSatu")}
                              </span>
                            </span>
                          </span>

                          <span className="text-xs tabular-nums sm:text-right">
                            {baris.ada ? (
                              <>
                                <span className="text-emerald-600 dark:text-emerald-400">{`+${baris.tambah}`}</span>{" "}
                                <span className="text-rose-600 dark:text-rose-400">{`−${baris.hapus}`}</span>
                              </>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </span>

                          <span className="text-[11px] text-gray-600 dark:text-[var(--color-muted)] sm:text-right">
                            {relativeTime(pekerjaan.ts, Date.now(), bahasa)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        </div>
      )}

      <Laci
        buka={buka !== null}
        judul={t("kerja.rincian")}
        labelTutup={t("laci.tutup")}
        onTutup={() => setBuka(null)}
      >
        {buka === null ? null : (
          <IsiRincian
            key={buka.sha}
            ringkas={ringkasDariPekerjaan(buka, pilih ?? "")}
            pekerjaan={buka}
            rilis={rilisPekerjaan(buka, audit)}
          />
        )}
      </Laci>
    </div>
  );
}
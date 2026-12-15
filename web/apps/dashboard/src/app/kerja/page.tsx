"use client";

import { useEffect, useState } from "react";
import { useBahasa } from "@/components/bahasa-provider";
import {
  IsiRincian,
  ringkasDariPekerjaan,
} from "@/components/pipeline/rincian-commit";
import { StatusBadge, type AppStatus } from "@/components/status-badge";
import { Laci } from "@/components/ui/laci";
import { type KerjaPayload, type PekerjaanCommit } from "@/lib/contracts";
import { inisial, relativeTime, shortSha } from "@/lib/format";
import { fetchKerja } from "@/lib/kerja-client";

/** "tolak" dan "gagal" dipisah: akun tanpa wewenang bukan server yang rusak. */
type Isi =
  | { jenis: "memuat" }
  | { jenis: "tolak" }
  | { jenis: "gagal" }
  | { jenis: "ada"; kerja: KerjaPayload };

/** "Nama <email>" -> dua baris; email yang panjang tidak perlu membungkus di tengah kata. */
function pecahPenulis(penulis: string): { nama: string; surel: string } {
  const cocok = penulis.match(/^(.*?)\s*<(.+)>$/);
  if (cocok === null) return { nama: penulis, surel: "" };
  return { nama: cocok[1].trim() || cocok[2], surel: cocok[2] };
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

  useEffect(() => {
    let hidup = true;
    void fetchKerja().then((hasil) => {
      if (!hidup) return;
      if (hasil.jenis !== "ada") {
        setIsi({ jenis: hasil.jenis === "terlarang" ? "tolak" : "gagal" });
        return;
      }
      setIsi({ jenis: "ada", kerja: hasil.kerja });
      setPilih(hasil.kerja.developers[0]?.penulis ?? null);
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
        <p className="mt-1 text-sm text-muted">{t("kerja.gagalUmum")}</p>
      </div>
    );
  }

  const { kerja } = isi;
  const orang = kerja.developers.find((dev) => dev.penulis === pilih) ?? null;
  const angka = (n: number, kunci: "kerja.jumlahPekerjaan" | "kerja.jumlahBuild" | "kerja.gagalBadge" | "laci.jumlahBerkas") =>
    t(kunci).replace("{n}", String(n));
  const rentang = (nilai: string) => (nilai === "—" ? nilai : nilai.slice(0, 10));

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="text-lg font-semibold text-ink">{t("kerja.judul")}</h1>
        <p className="text-sm text-muted">{t("kerja.deskripsi")}</p>
        <p className="text-xs text-muted">
          {t("kerja.ringkas")
            .replace("{build}", String(kerja.total_build))
            .replace("{dev}", String(kerja.developers.length))
            .replace("{tanpa}", String(kerja.tanpa_penulis))}
          {" · "}
          {t("kerja.rentang")
            .replace("{dari}", rentang(kerja.rentang.dari))
            .replace("{sampai}", rentang(kerja.rentang.sampai))}
        </p>
        <p className="text-xs text-muted">{t("kerja.catatan")}</p>
      </header>

      {kerja.developers.length === 0 ? (
        <p className="rounded-lg border border-gray-200 p-4 text-sm text-muted dark:border-[var(--color-line)]">
          {t("kerja.kosong")}
        </p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[17rem_1fr]">
          <section
            aria-label={t("kerja.orang")}
            className="rounded-lg border border-gray-200 dark:border-[var(--color-line)]"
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
                      className={`flex w-full items-start gap-3 px-3 py-2.5 text-left ${
                        aktif
                          ? "bg-blue-50 dark:bg-[var(--bg-canvas)]"
                          : "hover:bg-gray-50 dark:hover:bg-[var(--bg-canvas)]"
                      }`}
                    >
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-semibold text-gray-600 dark:bg-[var(--bg-canvas)] dark:text-[var(--color-muted)]">
                        {inisial(dev.penulis)}
                      </span>
                      <span className="min-w-0">
                        <span className="block break-words text-sm text-ink">{nama}</span>
                        {surel === "" ? null : (
                          <span className="block truncate text-xs text-muted" title={surel}>
                            {surel}
                          </span>
                        )}
                        <span className="mt-0.5 block text-xs text-muted">
                          {angka(dev.pekerjaan.length, "kerja.jumlahPekerjaan")}
                          {" · "}
                          {angka(dev.jumlah_build, "kerja.jumlahBuild")}
                        </span>
                        {dev.jumlah_gagal > 0 ? (
                          <span className="mt-0.5 block text-xs text-rose-600 dark:text-rose-400">
                            {angka(dev.jumlah_gagal, "kerja.gagalBadge")}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section
            aria-label={t("kerja.kolomKerja")}
            className="rounded-lg border border-gray-200 dark:border-[var(--color-line)]"
          >
            {orang === null ? (
              <p className="p-4 text-sm text-muted">{t("kerja.pilihOrang")}</p>
            ) : (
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
                        className="w-full px-3 py-3 text-left hover:bg-gray-50 dark:hover:bg-[var(--bg-canvas)]"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <StatusBadge status={pekerjaan.status as AppStatus} />
                          <span className="font-mono text-xs text-muted">{shortSha(pekerjaan.sha)}</span>
                          <span className="text-xs text-muted">{`#${pekerjaan.nomor}`}</span>
                          <span className="ml-auto text-xs text-muted">
                            {relativeTime(pekerjaan.ts, Date.now(), bahasa)}
                          </span>
                        </div>
                        <p className="mt-1 break-words text-sm text-ink">
                          {pekerjaan.judul || t("kerja.tanpaDetail")}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                          <span className="font-mono">{pekerjaan.app}</span>
                          <span className="font-mono">{pekerjaan.versi || "—"}</span>
                          {pekerjaan.jumlah_build > 1
                            ? <span>{angka(pekerjaan.jumlah_build, "kerja.jumlahBuild")}</span>
                            : null}
                          <span>{angka(pekerjaan.perubahan.length, "laci.jumlahBerkas")}</span>
                          {baris.ada ? (
                            <span className="ml-auto tabular-nums">
                              <span className="text-emerald-600 dark:text-emerald-400">{`+${baris.tambah}`}</span>{" "}
                              <span className="text-rose-600 dark:text-rose-400">{`−${baris.hapus}`}</span>
                            </span>
                          ) : null}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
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
            ringkas={ringkasDariPekerjaan(buka, pilih ?? "")}
            pekerjaan={buka}
          />
        )}
      </Laci>
    </div>
  );
}

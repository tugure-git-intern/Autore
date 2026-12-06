"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, X } from "lucide-react";

export type JenisToast = "sukses" | "gagal";

/**
 * Satu pintu notifikasi untuk seluruh halaman. Default no-op (pola `UserContext`)
 * supaya komponen aksi tetap bisa dirender tanpa kerangka — tes satuan, halaman
 * auth — dengan pesan yang hilang alih-alih lempar.
 */
export const ToastSink = createContext<(pesan: string, jenis: JenisToast) => void>(() => {});

export function useKirimToast() {
  return useContext(ToastSink);
}

/** 4 detik: cukup dibaca, tidak menutupi topbar lebih lama dari perlu. */
export const DURASI_TOAST_MS = 4_000;

/** Harus sama dengan durasi `toast-naik`/`toast-turun` di `globals.css`. */
const ANIMASI_TOAST_MS = 240;

// Permukaan toast:
// - Mode Terang: Navy gelap (#273a52), label terang (#eaedf3), ikon tint hijau/merah terang.
// - Mode Gelap: Biru muda soft (#c9d9f2), teks gelap (#282c32), border #50638b,
//   dan ikon hijau/merah tua (dark:text-green-800 / dark:text-red-800) untuk memenuhi kontras WCAG AA/AAA.
const JENIS = {
  sukses: {
    Ikon: CheckCircle2,
    kelas: "border-green-400/40 dark:border-[#50638b]",
    ikon: "text-green-300 dark:text-green-800",
    peran: "status",
  },
  gagal: {
    Ikon: AlertTriangle,
    kelas: "border-red-400/40 dark:border-[#50638b]",
    ikon: "text-red-300 dark:text-red-800",
    peran: "alert",
  },
} as const;

/**
 * Notifikasi hasil aksi. `sukses` = role `status` (diumumkan santai), `gagal` =
 * role `alert` (langsung dipotong).
 *
 * Kegagalan TIDAK menutup sendiri: pesan gagal sering panjang (mis. sebab push
 * ditolak GitHub beserta langkah perbaikannya) dan 4 detik tidak cukup dibaca.
 * Toast gagal baru hilang setelah ditutup lewat tombol tutup atau Escape.
 * Pesan sukses tetap tayang 4 detik supaya tidak menutupi topbar.
 *
 * Timer ikut pesan, jadi pesan baru me-reset hitungan alih-alih mewarisi sisa
 * waktu pesan lama. Kursor yang berhenti di atas toast menjeda hitungan (sisa
 * waktunya disimpan, bukan diulang dari nol), dan Escape melewati sisa waktu
 * tayang. Semuanya tetap menempuh animasi turun supaya `onTutup` tidak dipanggil
 * mendadak.
 */
export function Toast({
  pesan,
  jenis,
  onTutup,
  durasiMs = DURASI_TOAST_MS,
}: {
  pesan: string;
  jenis: JenisToast;
  onTutup: () => void;
  durasiMs?: number;
}) {
  const { Ikon, kelas, ikon, peran } = JENIS[jenis];
  const [keluar, setKeluar] = useState(false);
  const [terjeda, setTerjeda] = useState(false);

  // 0 = tanpa batas: hanya ditutup user. Pesan gagal memakai ini.
  const durasi = jenis === "gagal" ? 0 : durasiMs;

  // Sisa waktu tayang disimpan supaya jeda melanjutkan dari titik berhenti,
  // bukan mengulang durasi penuh.
  const sisaMs = useRef(durasi);
  const mulaiTayang = useRef(0);

  // Pesan baru mengulang hitungan dari nol, termasuk saat sedang dijeda.
  useEffect(() => {
    sisaMs.current = durasi;
    mulaiTayang.current = Date.now();
    setKeluar(false);
  }, [durasi, pesan]);

  // Fase tayang. Dijeda = timer dilepas tanpa memakan sisa waktu.
  useEffect(() => {
    if (keluar) return;
    if (durasi <= 0) return;
    if (terjeda) {
      sisaMs.current = Math.max(0, sisaMs.current - (Date.now() - mulaiTayang.current));
      return;
    }
    mulaiTayang.current = Date.now();
    const t = setTimeout(() => setKeluar(true), sisaMs.current);
    return () => clearTimeout(t);
  }, [keluar, terjeda, pesan, durasi]);

  // Fase turun: animasi selalu diselesaikan dulu, termasuk saat ditutup Escape.
  useEffect(() => {
    if (!keluar) return;
    const t = setTimeout(onTutup, ANIMASI_TOAST_MS);
    return () => clearTimeout(t);
  }, [keluar, onTutup]);

  // Escape melewati sisa waktu tayang.
  useEffect(() => {
    const padaTombol = (e: KeyboardEvent) => {
      if (e.key === "Escape") setKeluar(true);
    };
    window.addEventListener("keydown", padaTombol);
    return () => window.removeEventListener("keydown", padaTombol);
  }, []);

  // Wajib sepasang dengan keyframes `globals.css`, termasuk easing-nya: naik
  // pakai cubic-bezier yang melambat di ujung, turun pakai ease-in.
  const animasi = keluar
    ? "motion-safe:animate-[toast-turun_240ms_ease-in_both]"
    : "motion-safe:animate-[toast-naik_240ms_cubic-bezier(.22,1,.36,1)_both]";

  return (
    <div
      role={peran}
      data-testid="toast"
      data-keluar={keluar}
      data-terjeda={terjeda}
      onMouseEnter={() => setTerjeda(true)}
      onMouseLeave={() => setTerjeda(false)}
      className={`fixed bottom-6 left-0 right-0 z-20 mx-auto w-fit flex items-center gap-2 rounded-lg border bg-[#273a52] px-3 py-2 text-sm text-[#eaedf3] dark:border-[#50638b] dark:bg-[#c9d9f2] dark:text-[#282c32] shadow-lg shadow-black/30 ${animasi} ${kelas}`}
    >
      <Ikon className={`h-4 w-4 ${ikon}`} aria-hidden="true" />
      <span>{pesan}</span>
      {durasi <= 0 ? (
        <button
          type="button"
          onClick={() => setKeluar(true)}
          aria-label="Tutup notifikasi"
          className="-mr-1 ml-1 rounded p-0.5 text-current/80 hover:text-current focus-visible:outline focus-visible:outline-2"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import {
  EVENT_DIBACA,
  fetchNotifikasi,
  hitungBelumDibaca,
} from "@/lib/notifikasi-client";

/**
 * Jumlah kejadian baru sejak kunjungan terakhir ke halaman Notifikasi.
 *
 * Satu sumber untuk lencana menu: dulu angka ini hidup di lonceng topbar, tapi
 * dua penanda untuk satu angka hanya menambah tempat yang bisa basi. Endpoint-nya
 * sama dengan halamannya.
 */
export function useBelumDibaca(intervalMs = 60_000, kunci = ""): number {
  const [belum, setBelum] = useState(0);

  useEffect(() => {
    let aktif = true;
    const tarik = async () => {
      try {
        const payload = await fetchNotifikasi();
        if (aktif) {
          // Cap waktu baca datang bersama feed-nya: satu request, tidak ada
          // sumber kedua yang bisa basi.
          setBelum(hitungBelumDibaca(payload.items, payload.terakhir_dibaca ?? ""));
        }
      } catch {
        // Endpoint diam saat Jenkins mati: angka dibiarkan apa adanya, bukan
        // dipaksa nol — angka lama lebih jujur daripada "tidak ada apa-apa".
      }
    };
    void tarik();
    const timer = setInterval(() => void tarik(), intervalMs);
    // Membuka Notifikasi mencatat kunjungannya di API lalu mengabarkan lewat
    // event: lencana ikut turun saat itu juga, bukan setelah poll berikutnya.
    const dengar = () => void tarik();
    window.addEventListener(EVENT_DIBACA, dengar);
    return () => {
      aktif = false;
      clearInterval(timer);
      window.removeEventListener(EVENT_DIBACA, dengar);
    };
    // `kunci` (pathname) memicu hitung ulang saat pindah halaman: membuka
    // Notifikasi menandai semuanya terbaca, dan lencana harus ikut turun saat itu
    // juga - bukan setelah poll berikutnya.
  }, [intervalMs, kunci]);

  return belum;
}

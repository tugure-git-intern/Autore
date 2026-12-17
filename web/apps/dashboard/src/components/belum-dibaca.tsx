"use client";

import { useEffect, useState } from "react";
import { bacaTerakhirDibaca, fetchNotifikasi, hitungBelumDibaca } from "@/lib/notifikasi-client";

/**
 * Jumlah kejadian baru sejak kunjungan terakhir ke halaman Notifikasi.
 *
 * Satu sumber untuk lencana menu: dulu angka ini hidup di lonceng topbar, tapi
 * dua penanda untuk satu angka hanya menambah tempat yang bisa basi. Endpoint-nya
 * sama dengan halamannya.
 */
export function useBelumDibaca(intervalMs = 60_000, kunci = "", login = ""): number {
  const [belum, setBelum] = useState(0);

  useEffect(() => {
    let aktif = true;
    const tarik = async () => {
      try {
        const payload = await fetchNotifikasi();
        if (aktif) setBelum(hitungBelumDibaca(payload.items, bacaTerakhirDibaca(login)));
      } catch {
        // Endpoint diam saat Jenkins mati: angka dibiarkan apa adanya, bukan
        // dipaksa nol — angka lama lebih jujur daripada "tidak ada apa-apa".
      }
    };
    void tarik();
    const timer = setInterval(() => void tarik(), intervalMs);
    return () => {
      aktif = false;
      clearInterval(timer);
    };
    // `kunci` (pathname) memicu hitung ulang saat pindah halaman: membuka
    // Notifikasi menandai semuanya terbaca, dan lencana harus ikut turun saat itu
    // juga - bukan setelah poll berikutnya. `login` ikut jadi pemicu karena
    // catatan baca milik akun: ganti akun di peramban yang sama berarti angka
    // berbeda, tanpa menunggu poll.
  }, [intervalMs, kunci, login]);

  return belum;
}

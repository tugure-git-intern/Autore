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
export function useBelumDibaca(intervalMs = 60_000): number {
  const [belum, setBelum] = useState(0);

  useEffect(() => {
    let aktif = true;
    const tarik = async () => {
      try {
        const payload = await fetchNotifikasi();
        if (aktif) setBelum(hitungBelumDibaca(payload.items, bacaTerakhirDibaca()));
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
  }, [intervalMs]);

  return belum;
}

"use client";

import { useEffect, useState } from "react";
import { roleAtLeast, type Role } from "@autore/contracts";
import { fetchAntrean } from "@/lib/antrean-client";

/**
 * Jumlah rilis yang menunggu persetujuan, untuk lencana menu Antrean QA.
 *
 * Hanya role QA ke atas yang memanggil endpoint-nya: dev tidak melihat menu ini,
 * jadi permintaannya cuma beban tanpa manfaat. Angka dibiarkan apa adanya saat
 * gagal (bukan dipaksa nol) — angka lama lebih jujur daripada "tidak ada apa-apa".
 */
export function useJumlahAntrean(role: Role | null | undefined, intervalMs = 60_000): number {
  const [jumlah, setJumlah] = useState(0);

  useEffect(() => {
    if (role == null || !roleAtLeast(role, "qa")) {
      setJumlah(0);
      return;
    }
    let aktif = true;
    const tarik = async () => {
      try {
        const payload = await fetchAntrean();
        if (aktif) setJumlah(payload.items.length);
      } catch {
        // dibiarkan: lihat komentar fungsi.
      }
    };
    void tarik();
    const timer = setInterval(() => void tarik(), intervalMs);
    return () => {
      aktif = false;
      clearInterval(timer);
    };
    // Tanpa pemicu pathname: menandai kartu "dibuka" tidak mengubah jumlah rilis
    // yang menunggu, jadi menarik ulang tiap pindah halaman cuma membakar kuota
    // baca bersama (120/menit) — dan itulah yang membuat halaman berikutnya 429.
  }, [role, intervalMs]);

  return jumlah;
}

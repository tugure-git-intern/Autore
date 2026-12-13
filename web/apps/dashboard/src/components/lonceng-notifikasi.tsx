"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useBahasa } from "./bahasa-provider";
import { bacaTerakhirDibaca, fetchNotifikasi, hitungBelumDibaca } from "@/lib/notifikasi-client";

/**
 * Lonceng topbar: jumlah kejadian baru sejak kunjungan terakhir halaman
 * Notifikasi, lalu lompat ke halaman itu. Datanya endpoint `/api/notifikasi`
 * yang sama dengan halamannya — satu sumber, dua permukaan. Tidak ada dropdown:
 * feed panjang tidak muat dan menambah lapisan state di topbar.
 */
export function LoncengNotifikasi({ intervalMs = 60_000 }: { intervalMs?: number }) {
  const { t, tf } = useBahasa();
  const [belum, setBelum] = useState(0);

  useEffect(() => {
    let aktif = true;
    const tarik = async () => {
      try {
        const payload = await fetchNotifikasi();
        if (aktif) setBelum(hitungBelumDibaca(payload.items, bacaTerakhirDibaca()));
      } catch {
        // Endpoint diam saat Jenkins mati: badge dibiarkan apa adanya, bukan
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

  const label = belum > 0 ? tf("notif.belumDibaca", { n: belum }) : t("navbar.notifikasi");

  return (
    <Link
      href="/notifikasi"
      aria-label={label}
      title={label}
      className="relative inline-flex min-h-11 w-11 items-center justify-center rounded-full text-[#2E406B] transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:text-[#DDE0E5]"
    >
      <Bell className="h-4 w-4" aria-hidden="true" />
      {belum > 0 ? (
        <span
          data-testid="lonceng-badge"
          className="absolute right-1 top-1.5 inline-flex min-w-[16px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold leading-4 text-white"
        >
          {belum > 99 ? "99+" : belum}
        </span>
      ) : null}
    </Link>
  );
}

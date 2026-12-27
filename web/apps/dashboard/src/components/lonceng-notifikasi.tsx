"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useBahasa } from "./bahasa-provider";

/**
 * Lonceng topbar untuk layar sempit saja (`lg:hidden`): di bawah `lg` sidebar
 * tidak pernah tampil dan bar bawah sengaja tidak memuat Notifikasi (empat kolom
 * di 360px sudah penuh), jadi tanpa ini halaman itu tidak punya pintu masuk.
 * Di desktop lonceng disembunyikan dan angka yang sama tampil sebagai lencana
 * pada menu Notifikasi di sidebar — satu angka, satu penanda yang terlihat.
 *
 * Angkanya datang dari Shell lewat prop, bukan polling sendiri: dua poller untuk
 * endpoint yang sama hanya menggandakan kuota baca tanpa menambah informasi.
 */
export function LoncengNotifikasi({ belum }: { belum: number }) {
  const { t, tf } = useBahasa();
  const label = belum > 0 ? tf("notif.belumDibaca", { n: String(belum) }) : t("navbar.notifikasi");

  return (
    <Link
      href="/notifikasi"
      aria-label={label}
      title={label}
      className="relative inline-flex min-h-11 w-11 items-center justify-center rounded-full text-[#2E406B] transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:text-[#DDE0E5] lg:hidden"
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

import { ShieldCheck } from "lucide-react";
import type { RepositoryHealth } from "@/lib/contracts";
import { AnimatedNumber } from "./ui/animated-number";
import { useBahasa } from "./bahasa-provider";

/**
 * Kartu kesehatan repo memakai pola `StatCard` (ikon di kiri judul, tinggi baris
 * judul dikunci `min-h-10`) supaya angkanya duduk di garis yang sama dengan empat
 * kartu metrik lain. Rincian kelas ikut ditampilkan supaya skor bisa diperiksa
 * asalnya, bukan angka telanjang; kelas yang kosong dilewati supaya rinciannya
 * tetap satu baris seperti keterangan empat kartu lain.
 */
export function RepositoryHealthCard({ health }: { health: RepositoryHealth }) {
  const { t, tf } = useBahasa();

  return (
    <section className="flex h-full flex-col rounded-lg border border-gray-200 bg-white p-5 dark:border-[#50638b] dark:bg-[#353b43]">
      <div className="flex min-h-10 items-start gap-2.5">
        <span
          aria-hidden="true"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center text-amber-600 dark:text-amber-300"
        >
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        </span>
        <p className="text-sm text-muted dark:text-[#DDE0E5]">{t("beranda.kesehatanRepo")}</p>
      </div>
      <p className="mt-3 whitespace-nowrap text-xl font-semibold tabular-nums tracking-tight text-ink dark:text-[#DDE0E5]">
        <AnimatedNumber value={health.score_percent} format={(n) => `${n}%`} />
      </p>
      <p className="mt-1 text-xs text-muted dark:text-[#c9d1d9]">
        {[
          tf("beranda.kesehatanRepoJumlah", { total: health.total_repos }),
          ...(["gold", "silver", "bronze"] as const)
            .filter((kelas) => health[kelas] > 0)
            .map((kelas) => tf("beranda.kesehatanRepoKelas", { jumlah: health[kelas], kelas })),
        ].join(" · ")}
      </p>
    </section>
  );
}

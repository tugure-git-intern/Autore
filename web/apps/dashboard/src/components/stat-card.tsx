import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export type StatTone = "blue" | "green" | "violet" | "amber";

/** Hanya warna ikon: tidak ada bidang latar di belakangnya. */
const tones: Record<StatTone, string> = {
  blue: "text-blue-600 dark:text-blue-300",
  green: "text-green-600 dark:text-green-300",
  violet: "text-violet-600 dark:text-violet-300",
  amber: "text-amber-600 dark:text-amber-300",
};

export type StatCardProps = {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  tone?: StatTone;
  hint?: string;
};

export function StatCard({ label, value, icon: Icon, tone = "blue", hint }: StatCardProps) {
  return (
    <section className="flex h-full flex-col rounded-lg border border-gray-200 bg-white p-5 dark:border-[#50638b] dark:bg-[#353b43]">
      {/* Ikon ikut baris judul; nilai tetap duduk di tempat yang sama di bawahnya. */}
      <div className="flex min-h-10 items-start gap-2.5">
        <span
          aria-hidden="true"
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center ${tones[tone]}`}
        >
          <Icon className="h-4 w-4" />
        </span>
        <p className="text-sm text-muted dark:text-[#DDE0E5]">{label}</p>
      </div>
      <p className="mt-3 whitespace-nowrap text-xl font-semibold tabular-nums tracking-tight text-ink dark:text-[#DDE0E5]">
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-muted dark:text-[#c9d1d9]">{hint}</p> : null}
    </section>
  );
}

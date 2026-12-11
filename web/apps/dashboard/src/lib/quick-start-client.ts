import { firstLine } from "./actions-client";

/**
 * Klien aksi "Buat Aplikasi Baru" (`autore quick-start`). Nama aksi, whitelist
 * bahasa, dan regex nama tetap di sini — frontend tidak pernah mengirim perintah,
 * hanya memilih salah satu nilai yang sudah dikenal.
 */

export const STACK = ["python", "nodejs", "java", "go", "dotnet"] as const;
export type Stack = (typeof STACK)[number];
/** Kontrak API tetap dua nilai; dashboard selalu mengirim "contoh" (repo kosong = build pertama gagal). */
export type Kode = "contoh" | "kosong";

/** Cermin `validate_app_name` CLI: huruf kecil/angka di awal, 1-63 karakter. */
export const NAMA_APP = /^[a-z0-9][a-z0-9_-]{0,62}$/;

export function namaSah(nama: string): boolean {
  return NAMA_APP.test(nama.trim());
}

/** Cermin `validate_org_name` CLI: boleh huruf besar dan titik, maks 39 karakter. */
export const NAMA_ORG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,38}$/;

export function orgSah(org: string): boolean {
  return NAMA_ORG.test(org.trim());
}

import type { KunciTerjemah } from "./i18n";

export interface PermintaanQuickStart {
  nama: string;
  stack: Stack;
  kode: Kode;
  /** Organisasi GitHub; kosong = org bawaan API (`AUTORE_DEFAULT_ORG`), atau akun pemilik token. */
  org?: string;
}

export interface HasilQuickStart {
  ok: boolean;
  message: string;
  /** Kunci kamus; `message` tetap cadangan teks mentah. */
  kunci?: KunciTerjemah;
  isi?: Record<string, string | number>;
  /** URL repo GitHub yang dibuat CLI, kalau barisnya terbaca di keluaran. */
  repo?: string;
  /** Diisi kalau server menolak karena sesi; pemanggil yang memindahkan halaman. */
  redirectTo?: string;
}

export async function runQuickStart(permintaan: PermintaanQuickStart): Promise<HasilQuickStart> {
  const nama = permintaan.nama.trim();
  const org = permintaan.org?.trim() ?? "";

  let response: Response;
  try {
    response = await fetch("/api/actions/quick-start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        nama,
        stack: permintaan.stack,
        kode: permintaan.kode,
        ...(org ? { org } : {}),
      }),
    });
  } catch {
    return {
      ok: false,
      message: "Gagal menghubungi server aksi. Cek jaringan lalu coba lagi.",
      kunci: "aksi.gagalHubungi",
    };
  }

  if (response.ok) {
    const payload = (await response.json().catch(() => null)) as { repo?: string } | null;
    return {
      ok: true,
      message: `Aplikasi "${nama}" dibuat. Build pertama sedang berjalan di Jenkins.`,
      kunci: "aksi.buatSukses",
      isi: { nama },
      ...(payload?.repo ? { repo: payload.repo } : {}),
    };
  }

  // 401/403 = identitas, bukan aksi: tampilkan saja akan menyisakan UI yang terus gagal.
  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      message: "Sesi Anda sudah berakhir. Silakan login ulang.",
      kunci: "aksi.sesiBerakhir",
      redirectTo: "/login",
    };
  }

  const payload = (await response.json().catch(() => null)) as
    | { error?: string; output?: string }
    | null;
  const error = payload?.error ?? `Server menolak permintaan (HTTP ${response.status}).`;
  const detail = payload?.output ? firstLine(payload.output) : "";
  return { ok: false, message: detail ? `${error} — ${detail}` : error };
}

import { firstLine } from "./actions-client";

/**
 * Klien aksi "Sambungkan Repo" (`autore connect`). Frontend hanya mengirim URL
 * repo dan nama aplikasi yang sudah lolos pola di sini; perintah dan path tetap
 * disusun server.
 */

/** Cermin `parse_repo_url` CLI: hanya https github.com, tanpa kredensial/SSH. */
export const REPO_GITHUB = /^https:\/\/github\.com\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?$/;

export function repoSah(url: string): boolean {
  const bersih = url.trim();
  return !bersih.includes("..") && REPO_GITHUB.test(bersih);
}

/** Nama repo dipakai sebagai nama aplikasi bawaan, supaya dev tidak wajib mengisi. */
export function namaRepo(url: string): string {
  const cocok = url.trim().match(REPO_GITHUB);
  return cocok ? cocok[2] : "";
}

import type { KunciTerjemah } from "./i18n";

export interface PermintaanConnect {
  repo: string;
  nama: string;
  branch: string;
  /** Lanjutkan checkout sisa percobaan sebelumnya (`--resume`). */
  lanjut?: boolean;
}

export interface HasilConnect {
  ok: boolean;
  message: string;
  /** Kunci kamus; `message` tetap cadangan teks mentah. */
  kunci?: KunciTerjemah;
  isi?: Record<string, string | number>;
  /** URL repo GitHub yang dibaca CLI dari keluarannya. */
  repo?: string;
  /** Peringatan CLI (mis. repo belum punya endpoint /health); connect tetap sukses. */
  peringatan?: string;
  /** Diisi kalau server menolak karena sesi; pemanggil yang memindahkan halaman. */
  redirectTo?: string;
  /** Folder sisa percobaan sebelumnya: tombol "Lanjutkan" boleh ditawarkan. */
  bisaLanjut?: boolean;
  /** Halaman Collaborators repo, kalau push ditolak karena akun bot belum diundang. */
  undangUrl?: string;
  undangAkun?: string;
}

export async function runConnect(permintaan: PermintaanConnect): Promise<HasilConnect> {
  const repo = permintaan.repo.trim();
  const nama = permintaan.nama.trim();
  const branch = permintaan.branch.trim() || "main";

  let response: Response;
  try {
    response = await fetch("/api/actions/connect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repo, nama, branch, ...(permintaan.lanjut ? { lanjut: true } : {}) }),
    });
  } catch {
    return {
      ok: false,
      message: "Gagal menghubungi server aksi. Cek jaringan lalu coba lagi.",
      kunci: "aksi.gagalHubungi",
    };
  }

  if (response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { repo?: string; peringatan?: string }
      | null;
    return {
      ok: true,
      message: `Repo "${nama}" tersambung. Build pertama sedang berjalan di Jenkins.`,
      kunci: "aksi.sambungSukses",
      isi: { nama },
      ...(payload?.repo ? { repo: payload.repo } : {}),
      ...(payload?.peringatan ? { peringatan: payload.peringatan } : {}),
    };
  }

  // 401/403 = identitas, bukan aksi: menampilkan pesan saja menyisakan UI yang terus gagal.
  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      message: "Sesi Anda sudah berakhir. Silakan login ulang.",
      kunci: "aksi.sesiBerakhir",
      redirectTo: "/login",
    };
  }

  const payload = (await response.json().catch(() => null)) as
    | {
        error?: string;
        output?: string;
        bisaLanjut?: boolean;
        undangUrl?: string;
        undangAkun?: string;
      }
    | null;
  const error = payload?.error ?? `Server menolak permintaan (HTTP ${response.status}).`;
  // `@@AUTORE {...}` adalah baris data CLI (progress::tahap), bukan kalimat untuk user.
  const detail = payload?.output
    ? firstLine(
        payload.output
          .split("\n")
          .filter((baris) => !baris.trimStart().startsWith("@@AUTORE "))
          .join("\n"),
      )
    : "";
  // Pesan server sudah memuat sebabnya sejak 0.6.43 ("... gagal di tahap kirim: Push
  // ditolak GitHub (403) ..."), jadi detail hanya dipakai kalau pesannya masih umum.
  const pesan = detail && !error.includes(detail) && error.length < 120 ? `${error} — ${detail}` : error;
  return {
    ok: false,
    message: pesan,
    ...(payload?.bisaLanjut ? { bisaLanjut: true } : {}),
    ...(payload?.undangUrl ? { undangUrl: payload.undangUrl } : {}),
    ...(payload?.undangAkun ? { undangAkun: payload.undangAkun } : {}),
  };
}

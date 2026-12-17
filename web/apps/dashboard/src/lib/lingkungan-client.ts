import {
  isEnvironmentsPayload,
  type EnvironmentsPayload,
  type EnvironmentsSaveBody,
} from "@autore/contracts";
import { GalatPengaturan } from "./settings-client";
import { pesanGalat } from "./pesan-galat";

/**
 * Klien halaman Pengaturan → Lingkungan. Server boleh membalas 403 (role berubah
 * sejak halaman dibuka), 409 (berkas berubah di tempat lain), atau 400 (port
 * kembar / app tak dikenal); semuanya harus sampai ke admin sebagai kalimat.
 */

export async function fetchLingkungan(signal?: AbortSignal): Promise<EnvironmentsPayload> {
  const res = await fetch("/api/settings/environments", {
    method: "GET",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });

  if (res.status === 403) throw new GalatPengaturan("Halaman ini hanya untuk admin.", 403);
  if (!res.ok) {
    throw new GalatPengaturan(
      await pesanGalat(res, `Gagal memuat lingkungan: HTTP ${res.status}`),
      res.status,
    );
  }

  const json: unknown = await res.json();
  if (!isEnvironmentsPayload(json)) {
    // Bentuk asing = jangan tampilkan setengah data lalu menawarkan simpan.
    throw new GalatPengaturan("Jawaban server tidak dikenali.", res.status);
  }
  return json;
}

/** Balapan balasanannya cuma jalur backup; keadaan baru diambil ulang oleh pemanggil. */
export async function simpanLingkungan(
  body: EnvironmentsSaveBody,
  signal?: AbortSignal,
): Promise<{ backup: string }> {
  const res = await fetch("/api/settings/environments", {
    method: "PUT",
    cache: "no-store",
    headers: { "content-type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    throw new GalatPengaturan(
      await pesanGalat(res, `Gagal menyimpan: HTTP ${res.status}`),
      res.status,
    );
  }
  const json = (await res.json().catch(() => ({}))) as { backup?: unknown };
  return { backup: typeof json.backup === "string" ? json.backup : "" };
}

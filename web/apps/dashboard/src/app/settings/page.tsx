"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Settings, ShieldCheck } from "lucide-react";
import { PERAN_UI, parseRole, type Role, type UsersPayload } from "@autore/contracts";
import { useBahasa } from "@/components/bahasa-provider";
import { PengaturanTabs } from "@/components/pengaturan-tabs";
import { StatusInfra } from "@/components/status-infra";
import { PageTabHeader } from "@/components/ui/page-tab-header";
import { useSinkronHalaman } from "@/components/app-shell";
import { useKirimToast } from "@/components/toast";
import { GalatPengaturan, fetchUsers, simpanUsers } from "@/lib/settings-client";

/**
 * Halaman Pengaturan → Pengguna & Role (tahap 1). Halaman ini menjaga dirinya
 * sendiri: role non-admin yang membuka langsung diblokir sebelum daftar
 * dimuat — menyembunyikan menu bukan proteksi. Penegakan sebenarnya ada di API
 * (`/api/settings/users` butuh role admin untuk GET maupun PUT).
 */

/** Baris satu pengguna dalam tabel sunting. `role` dijamin nilai PERAN_UI. */
type Baris = { login: string; role: Role };

const keBaris = (users: UsersPayload["users"]): Baris[] =>
  users.map((u) => ({ login: u.login, role: u.role }));

export default function SettingsPage() {
  const kirimToast = useKirimToast();
  const { t, tf } = useBahasa();
  const [awal, setAwal] = useState<UsersPayload | null>(null);
  const [baris, setBaris] = useState<Baris[]>([]);
  const [revisi, setRevisi] = useState("");
  const [sumber, setSumber] = useState<"berkas" | "env" | null>(null);
  const [loginBaru, setLoginBaru] = useState("");
  const [roleBaru, setRoleBaru] = useState<Role>("dev");
  const [menyimpan, setMenyimpan] = useState(false);
  // Pesan server apa adanya; cadangan diterjemahkan saat render.
  const [galat, setGalat] = useState<{ pesan: string } | null>(null);
  const [ditolak, setDitolak] = useState(false);
  const sinyalRef = useRef<AbortController | null>(null);

  /** `true` kalau daftar terbaru berhasil dipasang — dipakai penarik Sync topbar. */
  const muat = useCallback(async (): Promise<boolean> => {
    sinyalRef.current?.abort();
    const sinyal = new AbortController();
    sinyalRef.current = sinyal;
    setGalat(null);
    try {
      const payload = await fetchUsers(sinyal.signal);
      setAwal(payload);
      setBaris(keBaris(payload.users));
      setRevisi(payload.revisi);
      setSumber(payload.sumber);
      setDitolak(false);
      return true;
    } catch (err) {
      if (sinyal.signal.aborted) return false;
      if (err instanceof GalatPengaturan && err.status === 403) setDitolak(true);
      setGalat({ pesan: err instanceof Error ? err.message : "" });
      return false;
    }
  }, []);

  useEffect(() => {
    void muat();
    return () => sinyalRef.current?.abort();
  }, [muat]);

  const kotor = useMemo(
    () => JSON.stringify(keBaris(awal?.users ?? [])) !== JSON.stringify(baris),
    [awal, baris],
  );

  /**
   * Penarik untuk Sync topbar. Suntingan yang belum disimpan tidak boleh hilang
   * karena satu klik Sync, jadi muat ulang dilewati selama ada perubahan —
   * halaman ini tidak punya mode "paksa".
   */
  const sinkron = useCallback(async (): Promise<boolean> => {
    if (kotor) return true;
    return muat();
  }, [kotor, muat]);
  useSinkronHalaman(sinkron);

  const ubahRole = (login: string, nilai: string) => {
    const role = parseRole(nilai);
    if (role === null) return;
    setBaris((dulu) => dulu.map((b) => (b.login === login ? { ...b, role } : b)));
  };

  const hapus = (login: string) => setBaris((dulu) => dulu.filter((b) => b.login !== login));

  const tambah = () => {
    const login = loginBaru.trim().toLowerCase();
    if (!login || baris.some((b) => b.login === login)) return;
    setBaris((dulu) => [...dulu, { login, role: roleBaru }]);
    setLoginBaru("");
  };

  const simpan = async () => {
    setMenyimpan(true);
    try {
      const { backup } = await simpanUsers({
        revisi,
        users: baris.map((b) => ({ login: b.login, role: b.role })),
      });
      kirimToast(
        backup ? tf("setelan.simpanTersimpanBackup", { berkas: backup }) : t("setelan.simpanTersimpan"),
        "sukses",
      );
      await muat();
    } catch (err) {
      // Server menjelaskan penolakannya; kalimatnya ditampilkan apa adanya.
      kirimToast(err instanceof Error ? err.message : t("setelan.simpanGagal"), "gagal");
      // 409 = revisi basi / env menimpa: suntingan sudah tidak bisa dipakai,
      // jadi muat ulang keadaan sebenarnya. 400 = isian ditolak (mis. login
      // tidak sah) dan suntingannya masih berguna — membuangnya hanya memaksa
      // admin mengetik ulang seluruh daftar.
      if (!(err instanceof GalatPengaturan) || err.status !== 400) await muat();
    } finally {
      setMenyimpan(false);
    }
  };

  if (ditolak) {
    return (
      <main className="flex min-h-[60vh] items-center justify-center px-4">
        <section className="w-full max-w-md rounded-lg border border-gray-200 bg-white p-6 dark:border-[var(--color-line)] dark:bg-[var(--bg-canvas)]">
          <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-ink">
            <ShieldCheck className="h-5 w-5 text-red-600 dark:text-red-300" aria-hidden="true" />
            {t("setelan.ditolakJudul")}
          </h1>
          <p className="mt-2 text-sm text-muted">
            {t("setelan.ditolakIsi")}
          </p>
        </section>
      </main>
    );
  }

  return (
    <div className="space-y-0">
      <PageTabHeader
        title={t("setelan.judul")}
        description={t("setelan.deskripsi")}
        icon={Settings}
      />
      <PengaturanTabs />

      <div className="space-y-4 rounded-b-xl bg-white p-5 pt-4 sm:rounded-b-2xl sm:p-6 dark:bg-[var(--bg-canvas)]">
        <StatusInfra />

        {sumber === "env" ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
            {t("setelan.envIsi")} <code>AUTORE_ALLOWED_USERS</code> {t("setelan.envEkor")}
          </div>
        ) : null}

        {galat ? (
          <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
            <div className="text-sm">
              <p className="font-semibold">{t("setelan.gagalJudul")}</p>
              <p className="mt-1 text-xs text-rose-700 dark:text-rose-200">
                {galat.pesan || t("setelan.gagalUmum")}
              </p>
              <button type="button" onClick={muat} className="mt-3 rounded border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-800 hover:bg-rose-50 dark:border-rose-800 dark:bg-transparent dark:text-rose-200">
                {t("setelan.cobaLagi")}
              </button>
            </div>
          </div>
        ) : null}

        <div className="overflow-x-auto rounded-lg border border-gray-100 dark:border-[var(--color-line)]">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-50 text-xs uppercase tracking-wide text-muted dark:bg-[var(--bg-sidebar)] dark:text-[var(--color-muted)]">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                {t("setelan.kolomAkun")}
              </th>
              <th scope="col" className="w-32 px-4 py-3 font-medium">
                {t("setelan.kolomRole")}
              </th>
              <th scope="col" className="w-16 px-4 py-3 text-right font-medium">
                <span className="sr-only">{t("setelan.kolomAksi")}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-[var(--color-line)]">
            {baris.map((b) => (
              <tr
                key={b.login}
                className="transition-colors hover:bg-gray-50 dark:hover:bg-[var(--bg-sidebar)]"
              >
                <td className="px-4 py-3 font-mono text-xs">{b.login}</td>
                <td className="px-4 py-3">
                  <select
                    aria-label={tf("setelan.roleUntuk", { login: b.login })}
                    value={b.role}
                    onChange={(e) => ubahRole(b.login, e.target.value)}
                    className="w-28 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)]"
                  >
                    {PERAN_UI.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => hapus(b.login)}
                    className="text-xs text-red-600 hover:underline dark:text-red-300"
                  >
                    {t("setelan.hapus")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={loginBaru}
            onChange={(e) => setLoginBaru(e.target.value)}
            placeholder="login-github"
            aria-label={t("setelan.loginBaru")}
            className="h-9 w-56 rounded-md border border-gray-200 bg-white px-3 font-mono text-xs dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)]"
          />
          <select
            aria-label={t("setelan.roleBaru")}
            value={roleBaru}
            onChange={(e) => {
              const role = parseRole(e.target.value);
              if (role !== null) setRoleBaru(role);
            }}
            className="h-9 w-28 rounded-md border border-gray-200 bg-white px-2 text-xs dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)]"
          >
            {PERAN_UI.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={tambah}
            className="h-9 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium hover:bg-gray-50 dark:border-[var(--color-line)] dark:bg-[var(--bg-sidebar)] dark:hover:bg-[var(--bg-canvas)]"
          >
            {t("setelan.tambah")}
          </button>
        </div>

        <div className="flex flex-col gap-2 border-t border-gray-100 pt-4 dark:border-[var(--color-line)]">
          <div>
            <button
              type="button"
              onClick={simpan}
              disabled={menyimpan || !kotor || sumber === "env"}
              className="inline-flex h-9 items-center rounded-md bg-[#273a52] px-4 text-sm font-medium text-[#eaedf3] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#c9d9f2] dark:text-[#282c32]"
            >
              {menyimpan ? t("setelan.menyimpan") : t("setelan.simpan")}
            </button>
          </div>
          <p className="max-w-[62ch] text-xs leading-relaxed text-muted">
            {tf("setelan.catatan", { berkas: "allowed-users.json.bak-*" })}
          </p>
        </div>
      </div>
    </div>
  );
}

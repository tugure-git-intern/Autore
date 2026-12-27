import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { LoginCard } from "@/components/login-card";
import { tujuanSetelahLogin } from "@/lib/tujuan-login";

export const metadata = {
  title: "Masuk — Autore Dashboard",
};

export default async function LoginPage({
  searchParams,
}: {
  // Next 15: searchParams adalah Promise, harus di-await.
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  // Middleware menyisipkan halaman yang tadi dibuka sebelum dialihkan ke sini.
  const tujuan = tujuanSetelahLogin((await searchParams).callbackUrl);

  const session = await auth();
  if (session?.user) redirect(tujuan);

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <LoginCard
        action={async () => {
          "use server";
          await signIn("github", { redirectTo: tujuan });
        }}
      />
    </main>
  );
}

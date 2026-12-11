// Aplikasi HTTP contoh dari `autore init --kode contoh`.
//
// Tiga zona, ditandai langsung di berkas ini:
//
//   ZONA 1  kerangka server   jangan dihapus
//   ZONA 2  pintu health      jangan dihapus
//   ZONA 3  isimu             boleh diganti atau dihapus

// ─────────────────────────────────────────────────────────────
// ZONA 1 — KERANGKA SERVER                          (JANGAN DIHAPUS)
// Membaca port, membangun app, lalu menjalankannya. Tanpa ini container
// menyala, tidak menemukan apa pun untuk dijalankan, lalu mati.
// ─────────────────────────────────────────────────────────────
var builder = WebApplication.CreateBuilder(args);

// Port datang dari ASPNETCORE_URLS (diisi Dockerfile dari appPort). ASP.NET Core
// membaca variabel itu sendiri, jadi UseUrls tidak diperlukan — dan menuliskan URL
// http harfiah di sini hanya mengundang temuan SAST (S5332) tanpa menambah apa pun.

var app = builder.Build();

// ─────────────────────────────────────────────────────
// ZONA 2 — PINTU HEALTH                     (JANGAN DIHAPUS)
// Gate deploy mengetuk path ini dan menunggu JSON {"status":"ok"}.
// ─────────────────────────────────────────────────────
app.MapGet("/health", () => Results.Json(new { status = "ok" }));

// ─────────────────────────────────────────────────────
// ZONA 3 — ISIMU                      (BOLEH DIGANTI / DIHAPUS)
// Rute contoh di bawah silakan diganti dengan punyamu.
// ─────────────────────────────────────────────────────
app.MapGet("/", () => Sapaan());

// RunAsync, bukan Run: analyzer SAST menandai `Run()` yang memblokir (S6966).
await app.RunAsync();

// ─────────────────────────────────────────────────────────────
// ZONA 3 (lanjutan) — ISIMU                   (BOLEH DIGANTI / DIHAPUS)
// Sapaan di bawah cuma contoh. Hapus seluruh zona ini pun tidak apa-apa.
// ─────────────────────────────────────────────────────────────
static string Sapaan()
{
    var versi = (Environment.GetEnvironmentVariable("APP_VERSION") ?? "").Trim();
    return versi.Length == 0 ? "Hello from Autore sandbox" : $"Hello from Autore sandbox ({versi})";
}

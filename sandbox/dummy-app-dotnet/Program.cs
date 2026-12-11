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

// Port datang dari ASPNETCORE_URLS (diisi Dockerfile dari appPort), supaya
// app yang didengar container selalu sama dengan yang ditunggu gate deploy.
builder.WebHost.UseUrls(
    Environment.GetEnvironmentVariable("ASPNETCORE_URLS") ?? "http://0.0.0.0:8080");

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

app.Run();

// ─────────────────────────────────────────────────────────────
// ZONA 3 (lanjutan) — ISIMU                   (BOLEH DIGANTI / DIHAPUS)
// Sapaan di bawah cuma contoh. Hapus seluruh zona ini pun tidak apa-apa.
// ─────────────────────────────────────────────────────────────
static string Sapaan()
{
    var versi = (Environment.GetEnvironmentVariable("APP_VERSION") ?? "").Trim();
    return versi.Length == 0 ? "Hello from Autore sandbox" : $"Hello from Autore sandbox ({versi})";
}

# Health check

Pipeline memakai satu kontrak health yang sama untuk semua aplikasi. Kalau
kontraknya tidak dipenuhi, deploy berhenti di gate 10 — bukan "kuning lalu
dilewati".

## Kontraknya

| Hal | Nilai |
|---|---|
| Path | bisa diatur, default `/health` (lihat di bawah) |
| Method | `GET` |
| Body | JSON `{"status":"ok"}` atau `{"status":"UP"}` (tanpa beda huruf besar/kecil) |
| Status | `200` |
| Content-Type | `application/json` |
| Port | port internal stack (`--app-port`), bukan port host |

Respons `200` dengan body lain akan ditolak — `DOWN`, `OUT_OF_SERVICE`, atau
bukan JSON membuat gate gagal. Aplikasi harus listen di `0.0.0.0`, bukan hanya
`127.0.0.1`, agar probe bisa mengaksesnya lewat jaringan container.

## Path-nya

`init`, `quick-start`, dan `connect` membaca kode lalu memilih path pertama yang
sudah dilayani aplikasi, urutannya: `/actuator/health`, `/healthz`, `/health`,
`/ping`. Path terpilih ditulis ke `Jenkinsfile` sebagai `healthPath`, dan gate
deploy menembak path itu juga — jadi app Spring Boot dengan Actuator tidak perlu
menambah mapping `/health`. Ganti hasil deteksi dengan
`--health-path /status/live` pada `init` atau `quick-start`; `connect` selalu ikut
repo yang di-clone. Kalau tidak ada yang cocok, default-nya `/health`.

## Kapan diperiksa

Dua tempat, dan keduanya harus lolos:

1. **Gate 10** — setelah container naik dari digest terverifikasi, pipeline
   menembak path health aplikasi sampai dijawab. Kalau tidak dijawab, deploy gagal dan
   container dibersihkan.
2. **Watchdog** — selama production hidup, probe yang sama diulang tiap menit.
   Setelah `AUTORE_WATCHDOG_AMBANG` kegagalan beruntun (default 3), rilis
   di-rollback otomatis ke deployment sehat terakhir.

## Promosi dan rollback lebih ketat

Staging boleh jatuh ke smoke probe (`/health`, lalu `/`) kalau path health tidak
dinyatakan. Production tidak boleh: job promote dan rollback menerima path health
secara eksplisit (`--health-path`, default `/health`) dan skrip deploy menolak
jalan kalau nilainya kosong. Dua akibat yang perlu diketahui:

- Path yang dipakai promosi adalah path yang tercatat di deployment staging rilis
  itu (`health_check_url`), jadi app Spring yang lolos staging di
  `/actuator/health` dipromosikan lewat `/actuator/health` — bukan `/health`.
- Jawaban `200` di `/` tidak pernah diterima sebagai bukti sehat di production.
  App yang deployment staging-nya tidak mencatat URL health tetap diprobe ke
  `/health` (kontrak lama); kalau itu pun tidak menjawab, promosi gagal, bukan
  lolos diam-diam.

## Bukti dan cara pakai di production

Path health ikut satu rantai, tidak pernah ditebak ulang di tiap tahap:

```text
staging (health_check_url dicatat)
   └─ promote  → path diambil dari deployment staging rilis itu
        └─ rollback → path diambil dari deployment yang jadi target
```

Artinya: app yang lolos staging di `/actuator/health` akan dipromosikan dan
di-rollback lewat `/actuator/health`, walaupun `/health` tidak pernah ada di app
itu.

### Diperiksa lebih awal, di laptop

`autore dev` memeriksa endpoint yang sama setelah container naik dan mencetak satu
baris: lulus, body salah, atau tidak menjawab. Path diambil dari `healthPath` di
`Jenkinsfile` repo dulu, jadi laptop memeriksa apa yang akan diperiksa Jenkins.
`2xx` dengan body yang bukan JSON `status: ok`/`UP` dilaporkan **tidak sehat**,
bukan sebagai peringatan lain.

Ini pemeriksaan kebaikan, bukan gate: `dev` tetap jalan dan exit code tidak
berubah. Gate deploy dan kontrak promosi/rollback tetap satu-satunya yang
menentukan rilis boleh maju atau tidak.

### Yang perlu dilihat di log job

Promosi:

```text
Memeriksa health kandidat pada http://127.0.0.1:8415/actuator/health...
Verifikasi akhir port 8315/actuator/health...
SUKSES: deployment <app>-production-<n> berjalan dari ...@sha256:...
```

Rollback:

```text
Mode rollback: mengembalikan port 8315 ke ...@sha256:... (digantikan: <deployment aktif>)
SUKSES: rollback <app>-production-<n> aktif di port 8315 dari ...@sha256:...
```

Ringkasan akhir job juga mencetak `Health: /actuator/health`. Kalau baris itu
menunjuk path yang salah, berarti path dari deployment tidak terbaca — periksa
`health_check_url` deployment tersebut, jangan menambal dengan path default.

### Sudah diuji end-to-end

Kontrak ini dibuktikan dengan app Spring yang sengaja hanya punya
`/actuator/health` dan menjawab `404` di `/`:

- promosi production berhasil, dan `Health:` di log menunjuk `/actuator/health`;
- rollback production berhasil mengembalikan port aktif ke digest target, dan
  image yang berjalan setelah rollback adalah digest target — bukan digest
  terakhir yang kebetulan masih ada;
- `curl /actuator/health` menjawab `200 {"status":"UP"}` sementara `curl /`
  menjawab `404`, jadi deploy tidak mungkin lolos karena halaman depan.

### Rollback tidak "gagal dengan aman"

Promosi punya kandidat di port terpisah, jadi kandidat yang tidak sehat tidak
menyentuh production. Rollback tidak begitu: container aktif dihentikan dan
diganti lebih dulu, baru kesehatannya diperiksa. Kalau image target ternyata
tidak sehat, port production bisa kosong dan perlu intervensi manual.

Sebelum rollback production:

- pastikan image target masih ada di registry (deployment target masih berstatus
  sehat di ledger);
- siapkan jalur balik manual: digest deployment yang sedang aktif sekarang;
- jangan mengandalkan rollback sebagai cara memperbaiki app yang dependency-nya
  (DB, cache) sedang rusak — health target akan gagal juga.

## Tambahkan ke repo yang sudah ada

Pilih contoh sesuai stack, lalu letakkan di file yang menjalankan HTTP server.
Port internal default: Python `8000`, Node.js `3000`, Java `8080`, Go `8080`, .NET `8080`, PHP `8080`.
Kalau aplikasi listen di port lain, berikan nilai yang sama lewat `--app-port`
ke `init`, `connect`, atau `quick-start`.

=== "Python — FastAPI"

    ```python
    from fastapi import FastAPI

    app = FastAPI()

    @app.get("/health")
    def health():
        return {"status": "ok"}
    ```

    Jalankan dengan `uvicorn main:app --host 0.0.0.0 --port 8000`.

=== "Python — stdlib"

    ```python
    from http.server import BaseHTTPRequestHandler, HTTPServer

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/health":
                body = b'{"status":"ok"}'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                self.send_error(404)

    HTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
    ```

=== "Node.js — Express"

    ```js
    app.get("/health", (_req, res) => {
      res.status(200).json({ status: "ok" });
    });
    ```

=== "Node.js — node:http"

    ```js
    const http = require("node:http");

    http
      .createServer((req, res) => {
        if (req.method === "GET" && req.url === "/health") {
          const body = JSON.stringify({ status: "ok" });
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          });
          res.end(body);
          return;
        }
        res.writeHead(404).end();
      })
      .listen(3000, "0.0.0.0");
    ```

=== "Java — Spring Boot"

    ```java
    import java.util.Map;
    import org.springframework.web.bind.annotation.GetMapping;
    import org.springframework.web.bind.annotation.RestController;

    @RestController
    public class HealthController {

        @GetMapping("/health")
        public Map<String, String> health() {
            return Map.of("status", "ok");
        }
    }
    ```

=== "Java — JDK saja"

    ```java
    import com.sun.net.httpserver.HttpServer;
    import java.net.InetSocketAddress;
    import java.nio.charset.StandardCharsets;

    public class Main {
        public static void main(String[] args) throws Exception {
            HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", 8080), 0);
            server.createContext("/health", x -> {
                if (!"GET".equals(x.getRequestMethod())) {
                    x.sendResponseHeaders(405, -1);
                    x.close();
                    return;
                }
                byte[] body = "{\"status\":\"ok\"}".getBytes(StandardCharsets.UTF_8);
                x.getResponseHeaders().add("Content-Type", "application/json");
                x.sendResponseHeaders(200, body.length);
                x.getResponseBody().write(body);
                x.close();
            });
            server.start();
        }
    }
    ```

=== ".NET — Minimal API"

    ```csharp
    var builder = WebApplication.CreateBuilder(args);
    var app = builder.Build();

    app.MapGet("/health", () => Results.Json(new { status = "ok" }));

    app.Run();
    ```

    `autore init --kode contoh` sudah menulis rute ini. Port-nya dibaca dari
    `ASPNETCORE_URLS`, yang diisi Dockerfile hasil generate dari `--app-port`.

=== "Go — net/http"

    ```go
    package main

    import "net/http"

    func main() {
        http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
            if r.Method != http.MethodGet {
                http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
                return
            }
            w.Header().Set("Content-Type", "application/json")
            w.Write([]byte(`{"status":"ok"}`))
        })
        http.ListenAndServe(":8080", nil)
    }
    ```

!!! note "Spring Boot Actuator"
    Sudah tertangani: Autore mendeteksi `/actuator/health` dan menerima body
    `{"status":"UP"}`. Pengaturan `management.endpoint.health.show-details` bebas —
    yang dibaca hanya `status`.

### Verifikasi manual

```bash
curl -i http://127.0.0.1:8000/health   # Python
curl -i http://127.0.0.1:3000/health   # Node.js
curl -i http://127.0.0.1:8080/health   # Java / Go
```

Hasil yang diharapkan: `HTTP/1.1 200`, `Content-Type: application/json`, dan body
tepat:

```json
{"status":"ok"}
```

## Kalau belum punya

`autore init`, `dev`, `quick-start`, dan `connect` mendeteksi ini dan mencetak:

```text
PERINGATAN_HEALTH: Repo ini belum punya endpoint health yang dikenal Autore
(/actuator/health, /healthz, /health, /ping). ...
```

Kalau path terdeteksi bukan `/health`, Autore mencetaknya, jadi kamu tahu path apa
yang akan diperiksa gate sebelum push.

Peringatan itu juga tampil di dashboard sebagai peringatan, bukan error — repo
tetap boleh didaftarkan, hanya belum bisa deploy.

!!! warning "Jangan mengakali dengan endpoint palsu"
    Endpoint yang selalu menjawab `ok` tanpa memeriksa apa pun membuat watchdog
    buta. Kalau aplikasi punya dependency wajib (DB, cache), health harus ikut
    memeriksanya — kalau tidak, container yang sebenarnya rusak akan terus
    dianggap sehat dan trafik tetap dialihkan ke sana.

`autore quick-start --kode contoh` menghasilkan aplikasi contoh lengkap yang
sudah memenuhi kontrak ini untuk stack yang dipilih.

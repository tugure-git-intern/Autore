# Health checks

The pipeline uses one health contract for every application. If it is not met, the
deploy stops at gate 10 — not "yellow, then skipped".

## The contract

| Item | Value |
|---|---|
| Path | configurable, default `/health` (see below) |
| Method | `GET` |
| Body | JSON `{"status":"ok"}` or `{"status":"UP"}` (case-insensitive) |
| Status | `200` |
| Content-Type | `application/json` |
| Port | the stack's internal port (`--app-port`), not the host port |

A `200` with any other body is rejected — `DOWN`, `OUT_OF_SERVICE`, or no JSON at
all fails the gate. The app must listen on `0.0.0.0`, not only on `127.0.0.1` — the
probe reaches it through the container's network.

## The path

`init`, `quick-start`, and `connect` read the code and pick the first path the app
already serves, in this order: `/actuator/health`, `/healthz`, `/health`, `/ping`.
The chosen path is written into the generated `Jenkinsfile` as `healthPath`, and
the deploy gate probes exactly that path — so a Spring Boot app with Actuator does
not need an extra `/health` mapping. Override the detection with
`--health-path /status/live` on `init` or `quick-start`; `connect` always follows
the cloned repo. With no match, the default is `/health`.

## When it is checked

Two places, and both must pass:

1. **Gate 10** — after the container comes up from the verified digest, the
   pipeline calls the app's health path until it answers. If it never answers, the deploy fails
   and the container is cleaned up.
2. **Watchdog** — while production is live, the same probe repeats every minute.
   After `AUTORE_WATCHDOG_AMBANG` consecutive failures (default 3), the release is
   rolled back automatically to the last healthy deployment.

## Promotion and rollback are stricter

Staging may fall back to a smoke probe (`/health`, then `/`) when no health path
was declared. Production may not: the promote and rollback jobs receive the health
path explicitly (`--health-path`, default `/health`) and the deploy script fails
closed when it is missing. Two consequences worth knowing:

- The path used for promotion is the one recorded on the release's staging
  deployment (`health_check_url`), so a Spring app that passed staging on
  `/actuator/health` is promoted on `/actuator/health` — not on `/health`.
- A `200` on `/` is never accepted as proof of health in production. Apps whose
  staging deployment recorded no health URL keep the legacy `/health` probe; if
  even that does not answer, the promotion fails instead of slipping through.

## Add it to an existing repo

Pick the snippet for your stack and put it in the file that starts your HTTP
server. Default internal ports: Python `8000`, Node.js `3000`, Java `8080`, Go
`8080`. If your app listens elsewhere, pass the same value with `--app-port` to
`init`, `connect`, or `quick-start`.

=== "Python — FastAPI"

    ```python
    from fastapi import FastAPI

    app = FastAPI()

    @app.get("/health")
    def health():
        return {"status": "ok"}
    ```

    Run it with `uvicorn main:app --host 0.0.0.0 --port 8000`.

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

=== "Java — JDK only"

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
    Already covered: Autore detects `/actuator/health` and accepts its
    `{"status":"UP"}` body. Keep `management.endpoint.health.show-details` as you
    like — only `status` is read.

### Verify manually

```bash
curl -i http://127.0.0.1:8000/health   # Python
curl -i http://127.0.0.1:3000/health   # Node.js
curl -i http://127.0.0.1:8080/health   # Java / Go
```

Expected: `HTTP/1.1 200`, `Content-Type: application/json`, and a body of exactly

```json
{"status":"ok"}
```

## If it does not exist yet

`autore init`, `dev`, `quick-start`, and `connect` detect this and print:

```text
PERINGATAN_HEALTH: Repo ini belum punya endpoint health yang dikenal Autore
(/actuator/health, /healthz, /health, /ping). ...
```

Autore prints the detected path when it is not `/health`, so you can confirm what
the gate will probe before pushing.

The dashboard shows it as a warning, not an error — the repo can still be
registered, it just cannot deploy yet.

!!! warning "Do not fake it"
    An endpoint that always answers `ok` without checking anything blinds the
    watchdog. If the application has mandatory dependencies (DB, cache), health must
    check them too — otherwise a container that is actually broken keeps looking
    healthy and traffic keeps being routed to it.

`autore quick-start --kode contoh` generates a full sample app that already
satisfies this contract for the chosen stack.

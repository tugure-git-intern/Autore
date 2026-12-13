<?php

// Aplikasi HTTP contoh dari `autore init --kode contoh`.
//
// Tiga zona, ditandai langsung di berkas ini:
//
//   ZONA 1  kerangka server   jangan dihapus
//   ZONA 2  pintu health      jangan dihapus
//   ZONA 3  isimu             boleh diganti atau dihapus

declare(strict_types=1);

// ─────────────────────────────────────────────────────────────
// ZONA 1 — KERANGKA SERVER                          (JANGAN DIHAPUS)
// Port datang dari nginx di dalam image (listen APP_PORT), jadi berkas ini tidak
// perlu tahu nomor portnya.
// ─────────────────────────────────────────────────────────────
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$path = rtrim($path, '/') ?: '/';

// ─────────────────────────────────────────────────────
// ZONA 2 — PINTU HEALTH                     (JANGAN DIHAPUS)
// Gate deploy mengetuk path ini dan menunggu JSON {"status":"ok"}.
// ─────────────────────────────────────────────────────
if ($path === '/health') {
    header('Content-Type: application/json');
    echo json_encode(['status' => 'ok']);
    exit;
}

// ─────────────────────────────────────────────────────
// ZONA 3 — ISIMU                      (BOLEH DIGANTI / DIHAPUS)
// Rute contoh di bawah silakan diganti dengan punyamu.
$app = getenv('APP_NAME') ?: 'tugure';

header('Content-Type: text/plain; charset=utf-8');
echo "Hello from Autore sandbox ({$app})\n";

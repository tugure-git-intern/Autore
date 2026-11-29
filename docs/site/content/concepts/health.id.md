# Health check

Pipeline memakai satu kontrak health yang sama untuk semua aplikasi. Kalau
kontraknya tidak dipenuhi, deploy berhenti di gate 10 — bukan "kuning lalu
dilewati".

## Kontraknya

| Hal | Nilai |
|---|---|
| Path | `/health` |
| Method | `GET` |
| Body | JSON `{"status":"ok"}` |
| Status | `200` |
| Port | port internal stack (`--app-port`), bukan port host |

```bash
curl -i http://127.0.0.1:8000/health
```

## Kapan diperiksa

Dua tempat, dan keduanya harus lolos:

1. **Gate 10** — setelah container naik dari digest terverifikasi, pipeline
   menembak `/health` sampai dijawab. Kalau tidak dijawab, deploy gagal dan
   container dibersihkan.
2. **Watchdog** — selama production hidup, probe yang sama diulang tiap menit.
   Setelah `AUTORE_WATCHDOG_AMBANG` kegagalan beruntun (default 3), rilis
   di-rollback otomatis ke deployment sehat terakhir.

## Kalau belum punya

`autore init`, `dev`, `quickstart`, sampai `connect` mendeteksi ini dan mencetak:

```text
PERINGATAN_HEALTH: Repo ini belum punya endpoint /health. Deploy akan gagal di
tahap 10 sampai aplikasi menjawab /health dengan JSON {"status":"ok"} di port
bawaan stack.
```

Peringatan itu juga tampil di dashboard sebagai peringatan, bukan error — repo
tetap boleh didaftarkan, hanya belum bisa deploy.

!!! warning "Jangan mengakali dengan endpoint palsu"
    Endpoint yang selalu menjawab `ok` tanpa memeriksa apa pun membuat watchdog
    buta. Kalau aplikasi punya dependency wajib (DB, cache), health harus ikut
    memeriksanya — kalau tidak, container yang sebenarnya rusak akan terus
    dianggap sehat dan trafik tetap dialihkan ke sana.

## Contoh minimal

```python
# Python (FastAPI)
@app.get("/health")
def health():
    return {"status": "ok"}
```

`autore init --kode contoh` menghasilkan versi yang sudah memenuhi kontrak ini
untuk stack yang dipilih.

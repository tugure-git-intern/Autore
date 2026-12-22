#!/usr/bin/env bash
# Uji `autore init --kode contoh` + `autore dev` di 6 stack dengan Docker nyata.
# Jalankan dari root repo Autore: bash scripts/uji-dev-stack.sh
set -uo pipefail

AUTORE=${AUTORE:-/usr/local/bin/autore}
HASIL=/tmp/uji-dev-hasil.tsv
read -r -a STACKS <<< "${1:-python nodejs java go dotnet php}"
: > "$HASIL"
printf 'stack\tinit\tbuild\thealth\troot\n' >> "$HASIL"
gagal=0

for i in "${!STACKS[@]}"; do
  stack=${STACKS[$i]}
  port=$((8400 + i))
  dir=$(mktemp -d "/tmp/uji-dev-$stack.XXXXXX")
  proj="uji-dev-$stack"
  echo "=== $stack (port $port, $dir) ==="

  if (cd "$dir" && "$AUTORE" init --app-name "uji-$stack" --stack "$stack" \
        --kode contoh --force >"$dir/init.log" 2>&1); then
    init=ok
  else
    init="gagal:$(tail -2 "$dir/init.log" | tr '\n' ' ')"
  fi

  ( cd "$dir" && timeout 600 "$AUTORE" dev --no-watch --port "$port" --app-name "uji-$stack" \
      --project-name "$proj" --health-path /health ) >"$dir/dev.log" 2>&1 &
  pid=$!

  health=000
  for _ in $(seq 1 150); do
    code=$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/health" 2>/dev/null || true)
    if [ "$code" = "200" ]; then health=200; break; fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 2
  done
  root=$(curl -sS "http://127.0.0.1:$port/" 2>/dev/null | head -c 80 | tr '\t\n' '  ')

  kill -INT "$pid" 2>/dev/null || true
  sleep 2
  docker ps -aq --filter "label=com.docker.compose.project=$proj" | xargs -r docker rm -f >/dev/null 2>&1
  kill -TERM "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true

  build=$(grep -cE 'ERROR|error: ' "$dir/dev.log" 2>/dev/null || true)
  printf '%s\t%s\t%s\t%s\t%s\n' "$stack" "$init" "log-err=$build" "$health" "$root" >> "$HASIL"
  [ "$health" = "200" ] || gagal=1
done

if command -v column >/dev/null; then
  column -t -s $'\t' "$HASIL"
else
  cat "$HASIL"
fi
exit "$gagal"

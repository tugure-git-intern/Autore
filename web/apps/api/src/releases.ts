import {
  foldReleaseEvents,
  parseReleaseEvents,
  type FoldResult,
  type ReleaseEvent,
} from "@autore/contracts";
import { execFile } from "node:child_process";
import { bacaLingkungan, type KonfigLingkungan } from "./lingkungan";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ReleaseResult = { data: FoldResult; stale: boolean };
export type ReleaseLoader = (app: string) => Promise<ReleaseResult>;

export async function runReleaseStatus(): Promise<string> {
  const { stdout } = await execFileAsync(
    process.env.AUTORE_BIN || "autore",
    ["release", "status", "--json"],
    {
      encoding: "utf8",
      env: process.env,
      shell: false,
      timeout: 15_000,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  return stdout;
}

export async function loadReleases(
  app: string,
  run: () => Promise<string> = runReleaseStatus,
  konfig: (app: string) => KonfigLingkungan = bacaLingkungan,
): Promise<ReleaseResult> {
  const payload = parseReleaseEvents(JSON.parse(await run()) as unknown);
  const events: ReleaseEvent[] = payload.events.filter((event) => event.app === app);
  const folded = foldReleaseEvents(events, konfig(app).productionTarget);
  // Dashboard merender daftar apa adanya; rilis terbaru harus di atas supaya
  // tombol approval jatuh di build terakhir, bukan build lama yang belum diputuskan.
  const terbaruDulu = [...folded.releases].sort((a, b) => b.dibuat_pada.localeCompare(a.dibuat_pada));
  return { data: { ...folded, releases: terbaruDulu }, stale: false };
}

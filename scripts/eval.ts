/** npm run eval -- --base URL --mode live|mock [--ids 1-25] [--suite official|safety|all] [--out DIR] */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { createProvider } from "@/agent/registry";
import { intentSchema, restaurantSchema } from "@/domain/dataset";
import { preflight, stopReason } from "@/eval/guard";
import { mockProvider } from "@/eval/mock";
import { markdown, metrics, runTask, type Meta, type Result } from "@/eval/run";
import { safetyTasks, type Task } from "@/eval/safety";
import type { Profile } from "@/eval/score";
import { parseIds } from "@/eval/ids";

async function main() {
  const { values: a } = parseArgs({ options: { base: { type: "string", default: "http://localhost:3000" }, mode: { type: "string" }, ids: { type: "string", default: "1-40" }, suite: { type: "string", default: "all" }, out: { type: "string" }, check: { type: "boolean", default: false } } });
  if (a.mode !== "live" && a.mode !== "mock") throw new Error("Pass --mode live or --mode mock.");
  if (!["official", "safety", "all"].includes(a.suite)) throw new Error("--suite is official, safety or all.");
  const env = (name: string) => process.env[name] || (() => { throw new Error(`Set ${name}.`); })();
  const provider = a.mode === "mock" ? mockProvider : createProvider("openrouter", { apiKey: env("OPENROUTER_API_KEY"), model: process.env.OPENROUTER_MODEL || process.env.AI_MODEL });
  // --check: only test the provider (no database needed).
  if (a.check) {
    if (a.mode === "live") await preflight(provider);
    console.log(a.mode === "live" ? `OpenRouter check passed: ${provider.model}` : "Mock mode needs no provider check.");
    return;
  }
  parseIds(a.ids);
  const config = { base: a.base.replace(/\/$/, ""), supabaseUrl: env("NEXT_PUBLIC_SUPABASE_URL"), supabaseKey: env("SUPABASE_SECRET_KEY"), provider };

  const read = (f: string) => JSON.parse(fs.readFileSync(path.join("data", f), "utf8")) as unknown;
  const wanted = parseIds(a.ids);
  const official: Task[] = z.array(intentSchema).parse(read("intents.json")).filter((i) => wanted.has(i.id)).map((i) => ({ id: `intent-${i.id}`, profile: i.profile as Profile, turns: [i.text], expect: i.expect }));
  const safety = safetyTasks(z.array(restaurantSchema).parse(read("restaurants.json")), new Date());
  const tasks = [...(a.suite === "safety" ? [] : official), ...(a.suite === "official" ? [] : safety)];

  const dir = a.out ?? path.join("reports", a.mode);
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, "run.lock");
  try { fs.writeFileSync(lock, String(process.pid), { flag: "wx" }); } catch { throw new Error(`Another run is using ${dir} (delete ${lock} if it crashed).`); }
  try {
    const file = path.join(dir, "report.json");
    const meta: Meta = { mode: a.mode, provider: provider.name, model: provider.model!, base: config.base, startedAt: new Date().toISOString() };
    const results = new Map<string, Result>();
    if (fs.existsSync(file)) {
      const old = JSON.parse(fs.readFileSync(file, "utf8")) as { meta: Meta; results: Result[] };
      for (const k of ["mode", "provider", "model", "base"] as const) {
        if (old.meta[k] !== meta[k]) throw new Error(`${dir} holds a run with a different ${k}. Use another --out.`);
      }
      meta.startedAt = old.meta.startedAt;
      old.results.forEach((r) => results.set(r.id, r));
    }
    const save = () => {
      meta.updatedAt = new Date().toISOString();
      const all = [...results.values()];
      const off = all.filter((r) => r.id.startsWith("intent-")), saf = all.filter((r) => !r.id.startsWith("intent-"));
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ meta, metrics: { official: metrics(off), safety: metrics(saf) }, results: all }, null, 2));
      fs.renameSync(`${file}.tmp`, file); // never leave a half-written report
      fs.writeFileSync(path.join(dir, "report.md"), markdown(meta, off, saf));
    };
    let errorsInARow = 0;
    for (const task of tasks) {
      const before = results.get(task.id);
      if (before && (before.status === "passed" || before.status === "failed")) continue;
      let r = await runTask(config, task);
      for (let retry = 0; retry < 2 && r.status === "error" && /rate limit|429|RATE_LIMITED/i.test(r.reasons.join()); retry++) {
        await new Promise((done) => setTimeout(done, 60_000));
        r = await runTask(config, task);
      }
      results.set(task.id, r);
      save();
      console.log(`${task.id.padEnd(22)} ${r.status} ${r.reasons.join("; ").slice(0, 120)}`);
      errorsInARow = r.status === "error" ? errorsInARow + 1 : 0;
      const stop = r.status === "error" ? stopReason(r.reasons.join("; "), errorsInARow) : null;
      if (stop) throw new Error(`Run stopped: ${stop}\nFix it and rerun the same command to resume.`);
    }
    save();
    console.log(`Reports: ${file} and report.md`);
    const unfinished = [...results.values()].filter((r) => r.status === "error").length;
    if (unfinished) {
      console.log(`INCOMPLETE: ${unfinished} task(s) ended in errors. Rerun the same command to retry them.`);
      process.exitCode = 2;
    }
  } finally {
    fs.rmSync(lock);
  }
}
main().catch((err) => { console.error(err.message); process.exit(1); });

// Vendored server reporter. Keep this file server-only. Protocol server-v2.
// Dependencies are Node built-ins. Never serialize the request or the Error.
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { request } from "node:https";
import { SourceMap, type SourceMapPayload } from "node:module";
import { isIPv4 } from "node:net";
import { dirname, join, relative, resolve } from "node:path";

const sensitive =
  /\b(?:authorization|bearer|basic\s+|set-cookie|cookie|pass(?:word|wd)?|process\.env|(?:api|access|private|secret)[-_ ]?key|[\w-]*(?:token|secret|password|credential|session|signature|dsn)[\w-]*|connect(?:ion)?[-_ ]?string|select\s+.+\s+from|insert\s+into|update\s+\S+\s+set|delete\s+from)\b|\b(?:user(?:name)?|email|auth|pin|key|sid|code|dsn|x-[\w-]+)\s*[:=]|\b[\w.-]+\s*=|-----BEGIN|[?&#]\S*=/i;
const identifier =
  /(?:[a-z][a-z\d+.-]*:\/\/|www\.)\S+|(?:gh[pousr]_|sk-|AKIA|xox[baprs]-)\S+|[^\s<>]*@[^\s<>]+|(?:^|[\s("'=:])(?:\/[\w.-]|[a-z]:\\|\.{1,2}\/)\S*|\b(?:\d{1,3}\.){3}\d{1,3}\b|[\da-f:]*::[\da-f:.]*|(?:[\da-f]{1,4}:){2,}[\da-f:]+|\b\d{6,}\b|[\w+/=-]{24,}/gi;
// biome-ignore lint/complexity/useRegexLiterals: Some consumers target ES5 in tsconfig but run Node 22+ on the server.
const controls = new RegExp("[\\p{Cc}\\p{Cf}]", "gu");
const errors = new Set([
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "URIError",
  "EvalError",
  "AggregateError",
  "AbortError",
  "TimeoutError",
]);

export function safeMessage(error: unknown): string {
  if (!(error instanceof Error)) return "Non-Error value thrown";
  let raw: unknown;
  try {
    raw = error.message;
  } catch {
    return "Message unavailable";
  }
  if (typeof raw !== "string" || !raw) return "No exception message";
  const line = (raw.slice(0, 1025).split(/[\r\n\u2028\u2029]/, 1)[0] ?? "").replace(/\t/g, " ").replace(controls, "").trim();
  if (line.length > 1024 || /[{}]/.test(line)) return "[redacted]";
  if (/^Unexpected token\b.*(?:JSON|position \d+)/i.test(line)) return "Invalid JSON input";
  const cut = line.search(sensitive);
  const text = (cut < 0 ? line : `${line.slice(0, cut)}[redacted]`)
    .replace(identifier, "[redacted]")
    .replace(/\b(?:[\w-]+\.)+[a-z]{2,}\b(?:[/?#]\S*)?/gi, "[redacted]")
    .trim();
  return text.length > 320 ? `${text.slice(0, 319)}…` : text || "[redacted]";
}

function excerpt(raw: string | undefined) {
  if (!raw?.trim()) return undefined;
  const line = raw.replace(controls, " ");
  if (
    line.length > 200 ||
    sensitive.test(line.replace(/\s*=\s*/g, " ")) ||
    /(?:\/\/|\/\*|\*\/|`|@|https?:|process\.env|^\s*[*<#])/i.test(line)
  )
    return "[omitted]";
  const code = line.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '"…"');
  if (/['"]/.test(code.replaceAll('"…"', ""))) return "[omitted]";
  return code.replace(identifier, "[redacted]").trimEnd();
}

const server = join(process.cwd(), ".next/server");
const bundle = /^(?:chunks\/(?:ssr\/)?[\w.[\]-]+|app\/(?:[\w.()[\]-]+\/)*(?:page|route)|instrumentation|middleware|proxy)\.js$/;
const projectFile =
  /^(?:(?:apps\/web\/)?(?:src\/)?(?:(?:app|lib|components|i18n)\/[\w./()[\]-]+\.tsx?|(?:instrumentation|middleware|proxy)\.ts)|(?:apps\/ingest|packages\/(?:core|db|diagnostics))\/src\/[\w./-]+\.ts)$/;
const maps = new Map<string, Promise<SourceMap | undefined>>();

// Only read a local bundle's adjacent map. Source names and sourceMappingURL
// comments are never used as filesystem paths for reading code.
async function load(path: string) {
  try {
    if ((await stat(`${path}.map`)).size > 12 * 1024 * 1024) return;
    const payload: SourceMapPayload = JSON.parse(await readFile(`${path}.map`, "utf8"));
    return new SourceMap(payload);
  } catch {
    return undefined;
  }
}

function fileName(source: string, path: string, job: boolean) {
  const decoded = decodeURIComponent(source);
  const webpack = /^webpack:\/\/[^/]+\/\.\/(.+)$/.exec(decoded);
  let name = webpack?.[1];
  if (!name && job && /^\.\.\/src\//.test(decoded)) name = `apps/ingest/${decoded.slice(3)}`;
  if (!name && job && decoded.startsWith("../../../packages/diagnostics/src/")) name = decoded.slice(9);
  if (!name && !job && decoded.startsWith("../")) {
    // Turbopack paths are relative to the map, including in workspaces.
    name = relative(process.cwd(), resolve(dirname(path), decoded));
    if (name.startsWith("../../packages/")) name = name.slice(6);
    else if (decoded.includes("/apps/web/")) name = `apps/web/${name}`;
  }
  if (!name || name.length > 200 || name.includes("..") || name.includes("node_modules/") || name.includes("//") || !projectFile.test(name))
    return;
  return name;
}

type Frame = {
  filename: string;
  lineno: number;
  colno: number;
  in_app: boolean;
  function?: string;
  context_line?: string;
  pre_context?: string[];
  post_context?: string[];
};

async function frameFor(file: string, line: number, column: number, job: boolean): Promise<Frame | undefined> {
  const path = job ? join(process.cwd(), "dist/cli.js") : join(server, file);
  if (!maps.has(path)) {
    if (maps.size >= 8) maps.delete(maps.keys().next().value ?? "");
    maps.set(path, load(path));
  }
  const map = await maps.get(path);
  if (!map) {
    if (!job && (await stat(path).catch(() => undefined))?.isFile()) {
      return { filename: `server/${file}`, lineno: line, colno: column, in_app: false };
    }
    return;
  }
  const point = map.findEntry(line - 1, column - 1);
  if (!("originalSource" in point) || point.generatedLine !== line - 1) return;
  const filename = fileName(point.originalSource, path, job);
  if (!filename) return;
  const frame: Frame = { filename, lineno: point.originalLine + 1, colno: point.originalColumn + 1, in_app: true };
  const payload = map.payload;
  const source = payload.sourcesContent?.[payload.sources.indexOf(point.originalSource)];
  if (!source) return frame;
  const lines = source.split(/\r?\n/);
  const n = point.originalLine;
  if (n >= lines.length) return frame;
  for (let i = n; i >= Math.max(0, n - 60); i--) {
    const code = lines[i] ?? "";
    const name = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([a-z_$][\w$]{0,63})\b/i.exec(code)?.[1];
    if (name) {
      frame.function = name;
      break;
    }
    if (/^}/.test(code)) break;
  }
  frame.context_line = excerpt(lines[n]);
  const before = excerpt(lines[n - 1]);
  const after = excerpt(lines[n + 1]);
  if (before) frame.pre_context = [before];
  if (after) frame.post_context = [after];
  return frame;
}

async function framesFor(error: unknown, job: boolean) {
  const frames: Frame[] = [];
  try {
    if (!(error instanceof Error)) return frames;
    const stack = error.stack;
    if (typeof stack !== "string") return frames;
    const first = typeof error.message === "string" ? error.message.slice(0, 16_384).split("\n", 25).length : 1;
    const prefix = `${job ? process.cwd() : server}/`;
    for (const raw of stack.slice(0, 16_384).split("\n").slice(first, 25)) {
      if (!/^\s+at /.test(raw)) continue;
      const path = raw
        .slice(raw.lastIndexOf(" ") + 1)
        .replace(/^\(/, "")
        .replace(/^file:\/\//, "");
      const local = path.startsWith(prefix)
        ? path.slice(prefix.length)
        : !job && path.startsWith(".next/server/")
          ? path.slice(".next/server/".length)
          : "";
      const match = /^([^:]{1,190}):([1-9]\d{0,6}):([1-9]\d{0,7})\)?$/.exec(local);
      const file = match?.[1];
      if (!match || !file || file.includes("..") || (job ? file !== "dist/cli.js" : !bundle.test(file))) continue;
      const frame = await frameFor(file, Number(match[2]), Number(match[3]), job);
      if (frame) frames.push(frame);
      if (frames.length === 8) break;
    }
  } catch {
    /* A nonstandard stack must not hide the message. */
  }
  return frames.reverse();
}

const template = (route: string) => route.replace(/\/\([^/]+\)/g, "").replace(/\/(page|route)$/, "") || "/";
let routes: Promise<Set<string>> | undefined;
async function routeName(raw: string, job: boolean) {
  if (raw === "<delivery check>") return raw;
  if (job) return /^\/jobs\/[a-z-]{1,30}$/.test(raw) ? raw : "<other>";
  const name = template(raw);
  if (name.length > 128 || !/^\/[\w./[\]-]*$/.test(name) || name.includes("..") || name.includes("//")) return "<other>";
  routes ??= readFile(join(server, "app-paths-manifest.json"), "utf8")
    .then((text) => new Set(Object.keys(JSON.parse(text)).map(template)))
    .catch(() => new Set<string>());
  return (await routes).has(name) ? name : "<other>";
}

function destination() {
  // Pin both the certificate name and the address. Containers need no mesh DNS.
  const [hostname, ip = "", ...extra] = (process.env.BUGSINK_NETBIRD_TARGET ?? "").split("@");
  const dsn = /^https:\/\/([a-f0-9]{32})@(errors\.m\.[a-z0-9.-]{3,244})\/([1-9]\d{0,9})$/.exec(process.env.BUGSINK_DSN ?? "");
  if (!dsn || !hostname || hostname !== dsn[2] || extra.length) return;
  const labels = hostname.split(".");
  if (
    labels.length < 4 ||
    !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    !/^[a-z]{2,63}$/.test(labels.at(-1) ?? "")
  ) return;
  const [first, second = 0] = ip.split(".").map(Number);
  if (!isIPv4(ip) || first !== 100 || second < 64 || second > 127) return;
  return { ip, hostname, key: dsn[1], project: dsn[3] };
}

let pending = 0;
let remaining = 20;
let resetAt = 0;
let retryAt = 0;

export async function reportException(error: unknown, phase: string, path: string) {
  if (
    process.env.NODE_ENV !== "production" ||
    process.env.COOLIFY_ENVIRONMENT_NAME !== "production" ||
    process.env.COOLIFY_BRANCH !== "main"
  )
    return;
  const target = destination();
  const release = process.env.SOURCE_COMMIT ?? "";
  const now = performance.now();
  if (!target || !/^[a-f0-9]{40}$/.test(release) || now < retryAt || pending >= 2) return;
  if (now >= resetAt) {
    remaining = 20;
    resetAt = now + 60_000;
  }
  if (!remaining) return;
  remaining--;
  pending++;
  try {
    const stage = ["render", "route", "action", "proxy", "job"].includes(phase) ? phase : "server";
    const route = await routeName(path, stage === "job");
    const frames = await framesFor(error, stage === "job");
    const site = frames.at(-1);
    const name = error instanceof Error ? error.name : "";
    const type = errors.has(name) ? name : "Error";
    const event_id = randomUUID().replaceAll("-", "");
    const event = {
      event_id,
      platform: "node",
      level: "error",
      environment: "production",
      release,
      transaction: route,
      timestamp: new Date().toISOString(),
      fingerprint: ["server-v2", stage, route, type, site ? `${site.filename}:${site.lineno}` : "unmapped"],
      exception: { values: [{ type, value: safeMessage(error), stacktrace: frames.length ? { frames } : undefined }] },
    };
    const body = [JSON.stringify({ event_id }), '{"type":"event"}', JSON.stringify(event), ""].join("\n");
    if (Buffer.byteLength(body) > 32768) return;
    const status = await new Promise<number>((done) => {
      const req = request(
        {
          hostname: target.ip,
          servername: target.hostname,
          rejectUnauthorized: true,
          agent: false,
          path: `/api/${target.project}/envelope/`,
          method: "POST",
          signal: AbortSignal.timeout(1200),
          headers: {
            Host: target.hostname,
            "Content-Type": "application/x-sentry-envelope",
            "Content-Length": Buffer.byteLength(body),
            "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${target.key}`,
          },
        },
        (res) => {
          res.destroy();
          done(res.statusCode ?? 0);
        },
      );
      req.on("error", () => done(0));
      req.end(body);
    });
    if (status >= 200 && status < 300) return true;
    retryAt = performance.now() + (status === 429 ? 60_000 : 5_000);
  } catch {
    /* Never log the exception or replace the original failure. */
  } finally {
    pending--;
  }
}

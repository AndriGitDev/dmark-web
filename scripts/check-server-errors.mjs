// Check the production hook in its actual standalone directory. No network I/O.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const host = process.argv[2];
assert.ok(host, "Pass the production hostname to the build check");
const standalone = resolve(".next/standalone", fs.existsSync(".next/standalone/.next/server") ? "." : "apps/web");
const server = join(standalone, ".next/server");
// Standalone tracing can skip server maps. Copy only maps of shipped code.
let count = 0;
for (const file of fs.readdirSync(server, { recursive: true })) {
  if (!file.endsWith(".js")) continue;
  const source = join(".next/server", `${file}.map`);
  if (!fs.existsSync(source)) continue;
  const dest = join(server, `${file}.map`);
  if (!fs.existsSync(dest) || fs.statSync(source).ino !== fs.statSync(dest).ino) fs.copyFileSync(source, dest);
  count++;
}
assert.ok(count > 0, "Missing server maps");
for (const file of fs.readdirSync(".next/static", { recursive: true })) {
  assert.ok(!file.endsWith(".map"), "Public source map");
  if (file.endsWith(".js")) {
    assert.doesNotMatch(fs.readFileSync(join(".next/static", file), "utf8"), /BUGSINK_DSN|X-Sentry-Auth|BUGSINK_NETBIRD_TARGET/);
  }
}

process.chdir(standalone);
Object.assign(process.env, {
  NODE_ENV: "production",
  NEXT_RUNTIME: "nodejs",
  COOLIFY_BRANCH: "main",
  COOLIFY_ENVIRONMENT_NAME: "production",
  COOLIFY_FQDN: host,
  BUGSINK_DSN: `https://${"a".repeat(32)}@errors.m.example.test/42`,
  BUGSINK_NETBIRD_TARGET: "errors.m.example.test@100.100.10.11",
  SOURCE_COMMIT: "b".repeat(40),
});
const events = [];
https.request = (options, respond) =>
  Object.assign(new EventEmitter(), {
    end(body) {
      events.push({ options, body });
      respond({ statusCode: 200, destroy() {} });
    },
  });
syncBuiltinESMExports();
const mod = await import(pathToFileURL(join(server, "instrumentation.js")).href);
const hook = mod.onRequestError ?? mod.default?.onRequestError;
assert.equal(typeof hook, "function", "Missing request error handler");
function probe(routePath) {
  const err = new TypeError("Synthetic diagnostic check Authorization: Bearer private-canary");
  // Exercise actual bundled stack locations without adding a test endpoint.
  Object.defineProperty(err, "stack", {
    get() {
      return new Error("Synthetic diagnostic check").stack;
    },
  });
  return hook(err, { path: "/private-canary?private-canary", headers: { cookie: "private-canary" } }, { routePath, routeType: "route" });
}
for (const [key, value] of Object.entries({
  COOLIFY_FQDN: "preview.example",
  COOLIFY_BRANCH: "pr-1",
  COOLIFY_ENVIRONMENT_NAME: "preview",
  BUGSINK_NETBIRD_TARGET: "errors.m.example.test@192.0.2.1",
  BUGSINK_DSN: "disabled",
  SOURCE_COMMIT: "invalid",
})) {
  const before = process.env[key];
  process.env[key] = value;
  await probe("<delivery check>");
  process.env[key] = before;
}
const pinned = process.env.BUGSINK_NETBIRD_TARGET;
process.env.BUGSINK_NETBIRD_TARGET = "errors.m.other.test@100.100.10.11";
await probe("<delivery check>");
process.env.BUGSINK_NETBIRD_TARGET = pinned;
assert.equal(events.length, 0, "Reporting must stay disabled outside the production binding");
await probe("<delivery check>");
await probe("<delivery check>");
await probe("/private-canary");
const manifest = JSON.parse(fs.readFileSync(join(server, "app-paths-manifest.json"), "utf8"));
const template = Object.keys(manifest).find((path) => /^\/[a-zA-Z0-9[\]./_-]+\/(?:page|route)$/.test(path) && !path.startsWith("/_"));
assert.ok(template, "Missing application route manifest");
await probe(template);
assert.equal(events.length, 4);
const parsed = events.map(({ options, body }) => {
  assert.equal(options.hostname, "100.100.10.11");
  assert.equal(options.rejectUnauthorized, true);
  assert.equal(options.servername, "errors.m.example.test");
  assert.equal(options.headers.Host, options.servername);
  assert.equal(options.path, "/api/42/envelope/");
  assert.doesNotMatch(body, /private-canary|node_modules|file:\/\/|\bwebpack:|\/home\/|Authorization|Bearer|X-Sentry-Auth/);
  const event = JSON.parse(body.split("\n")[2]);
  assert.equal(event.release, process.env.SOURCE_COMMIT);
  const error = event.exception.values[0];
  assert.equal(error.value, "Synthetic diagnostic check [redacted]");
  assert.ok(
    error.stacktrace?.frames.some(
      (frame) =>
        frame.in_app &&
        frame.filename.endsWith("/server-errors.ts") &&
        frame.lineno > 0 &&
        frame.colno > 0 &&
        frame.context_line?.includes(".stack"),
    ),
    "Missing original TypeScript location",
  );
  return event;
});
assert.equal(parsed[0].transaction, "<delivery check>");
assert.deepEqual(parsed[0].fingerprint, parsed[1].fingerprint);
assert.notEqual(parsed[0].event_id, parsed[1].event_id);
assert.equal(parsed[2].transaction, "<other>");
assert.equal(parsed[3].transaction, template.replace(/\/(page|route)$/, ""));
console.log(`Checked ${count} private server maps, capture, grouping and preview isolation`);

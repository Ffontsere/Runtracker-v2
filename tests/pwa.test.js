// Service worker, fonts i emmagatzematge: el que fa que l'app s'obri sense connexió i no perdi dades.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ensurePersistent, persistText } from "../js/data/storage.js";

const root = new URL("..", import.meta.url).pathname;
const sw = readFileSync(join(root, "sw.js"), "utf8");
const listed = [...sw.match(/const APP_FILES = \[([\s\S]*?)\];/)[1].matchAll(/"\.\/([^"]*)"/g)].map(m => m[1]);
const walk = d => readdirSync(join(root, d)).flatMap(f => statSync(join(root, d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]);

test("el service worker desa tots els fitxers de l'app, i res que no existeixi", () => {
  const app = ["index.html", "manifest.json", ...["js", "css", "icons"].flatMap(walk), ...walk("fonts").filter(f => f.endsWith(".woff2"))].sort();
  assert.deepEqual(listed.filter(Boolean).sort(), app);
});

test("cap fitxer de l'app depèn d'un altre domini en carregar", () => {
  const html = readFileSync(join(root, "index.html"), "utf8");
  const css = readFileSync(join(root, "css/app.css"), "utf8");
  assert.doesNotMatch(html, /<(link|script)[^>]+(href|src)="https?:/);
  assert.doesNotMatch(css, /url\(["']?https?:/);
  for (const m of css.matchAll(/url\(\.\.\/(fonts\/[^)]+)\)/g)) assert.ok(listed.includes(m[1]), m[1] + " no és al service worker");
});

test("sense mode fosc", () => {
  const css = readFileSync(join(root, "css/app.css"), "utf8");
  const html = readFileSync(join(root, "index.html"), "utf8");
  assert.doesNotMatch(css, /prefers-color-scheme|data-theme|color-scheme:\s*dark/);
  assert.doesNotMatch(html, /prefers-color-scheme/);
});

test("emmagatzematge persistent: demana el permís i diu el resultat", async () => {
  let asked = 0;
  assert.deepEqual(await ensurePersistent({ storage: { persisted: async () => true, persist: async () => { asked++; return true; } } }), { supported: true, persisted: true });
  assert.equal(asked, 0);
  assert.deepEqual(await ensurePersistent({ storage: { persisted: async () => false, persist: async () => false } }), { supported: true, persisted: false });
  assert.deepEqual(await ensurePersistent({}), { supported: false, persisted: false });
  const err = await ensurePersistent({ storage: { persisted: async () => { throw new Error("bloquejat"); }, persist: async () => true } });
  assert.equal(err.error, "bloquejat");
  assert.match(persistText(err), /bloquejat/);
  assert.match(persistText({ supported: true, persisted: true }), /protegides/);
});

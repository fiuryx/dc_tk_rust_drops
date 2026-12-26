import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker, { revisar } from "../src/index.js";
import { leerPagina } from "../src/facepunch.js";
import { mensaje } from "../src/mensaje.js";

const leer = (n) => readFileSync(new URL(`./muestras/${n}.html`, import.meta.url), "utf8");
const TWITCH = leer("twitch");
const KICK = leer("kick");
const VACIA = '<div class="hero"><h1 class="title hero-title">Drops on Kick</h1></div>';
const INICIO = 1797534000000;
const FIN = 1799348400000;
const HORA = 3600000;

function base() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const prepare = (sql, args = []) => ({
    bind: (...a) => prepare(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return { prepare };
}

function simular(t, webs) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const hechos = [];
  globalThis.fetch = async (url, o = {}) => {
    for (const p of ["twitch", "kick"])
      if (url === `https://${p}.facepunch.com/`)
        return webs[p] === null ? new Response("", { status: 503 }) : new Response(webs[p]);
    if (url.includes("/messages")) {
      const c = JSON.parse(o.body);
      hechos.push(`${o.method} ${c.content ? "recordatorio" : c.embeds[0].author.name}`);
      return Response.json({ id: String(hechos.length) });
    }
    return Response.json({ id: "9", verify_key: webs.clave ?? "00" });
  };
  return hechos;
}
const entorno = () => ({ DB: base(), DISCORD_TOKEN: "x", DISCORD_CHANNEL_ID: "1", PUBLIC_URL: "https://w.test" });

test("lee las webs reales de Twitch y Kick", () => {
  const [t] = leerPagina(TWITCH, "twitch");
  assert.deepEqual([t.id, t.titulo, t.subtitulo, t.inicio, t.fin], ["twitch:56", "Twitch Rustmas 2026", "Season's Beatings!", INICIO, FIN]);
  assert.deepEqual(t.drops.map((d) => [d.nombre, d.minutos])[4], ["Christmas Frozen Garage Door", 300]);
  assert.ok(t.drops.every((d) => d.imagen.endsWith(".jpg") && !d.streamers.length));
  const [k] = leerPagina(KICK, "kick");
  assert.equal(k.id, "kick:4");
  assert.equal(k.drops.length, 6);
  assert.match(k.logo, /^https:/);
});

test("sin campaña devuelve vacío y una web irreconocible da error", () => {
  assert.deepEqual(leerPagina(VACIA, "kick"), []);
  assert.throws(() => leerPagina("<html>Mantenimiento</html>", "kick"), /no se reconoce/);
});

test("drops de streamer, de pareja y de equipo", () => {
  const caja = (nombre, cabecera = "") =>
    `<div class="drop-box is-live"><div class="drop-box-header">${cabecera}</div><span class="drop-type">${nombre}</span><div class="drop-time"><i></i><span>2 Hours</span></div></div>`;
  const s = (n) => `<a href="https://www.twitch.tv/${n}" class="streamer-info"><span class="streamer-name">${n}</span></a>`;
  const extra =
    caja("AK", s("uno") + s("dos")) +
    `<div class="section-header team-header"><h1 class="title">Team X</h1>${[1, 2, 3, 4, 5, 6].map((n) => `<a class="tag is-live" href="https://www.twitch.tv/m${n}"><span class="username">m${n}</span></a>`).join("")}</div>` +
    caja("Team X") + caja("General");
  const [c] = leerPagina(TWITCH.replace('<section class="section is-large', `${extra}$&`), "twitch");
  const por = Object.fromEntries(c.drops.map((d) => [d.nombre, d.streamers.map((x) => x.nombre)]));
  assert.deepEqual(por.AK, ["uno", "dos"]);
  assert.equal(por["Team X"].length, 6);
  assert.deepEqual(por.General, []);
  assert.match(mensaje(c, "activa").embeds[0].description, /\*\*Team X\*\* — 2 h: \[m1\]\(https:\/\/www\.twitch\.tv\/m1\).* y 2 más/);
});

test("un mensaje enorme respeta los límites de Discord", () => {
  const [c] = leerPagina(TWITCH, "twitch");
  c.drops = Array.from({ length: 90 }, (_, i) => ({ nombre: `Drop ${i}`, minutos: 90, streamers: [{ nombre: "x".repeat(25), url: `https://www.twitch.tv/${"x".repeat(25)}` }] }));
  const { description } = mensaje(c, "activa").embeds[0];
  assert.ok(description.length < 4096);
  assert.match(description, /90 min.*\n… y más en la web$/s);
});

test("ciclo: anuncia, empieza, edita, recuerda y cierra sin repetir", async (t) => {
  const webs = { twitch: TWITCH, kick: VACIA };
  const hechos = simular(t, webs);
  const env = entorno();
  const pasar = async (ahora) => { hechos.length = 0; const r = await revisar(env, ahora); assert.deepEqual(r.errores, []); return [...hechos]; };
  assert.deepEqual(await pasar(INICIO - HORA), ["POST 🗓️ Próximos drops en Twitch"]);
  assert.deepEqual(await pasar(INICIO - 1), []);
  assert.deepEqual(await pasar(INICIO), ["POST 🟢 Drops activos en Twitch"]);
  assert.deepEqual(await pasar(INICIO + HORA), []);
  webs.twitch = TWITCH.replace("Snowman AR", "Snowman LR");
  assert.deepEqual(await pasar(INICIO + 2 * HORA), ["PATCH 🟢 Drops activos en Twitch"]);
  assert.deepEqual(await pasar(FIN - 23 * HORA), ["POST recordatorio"]);
  assert.deepEqual(await pasar(FIN - 22 * HORA), []);
  webs.twitch = VACIA;
  assert.deepEqual(await pasar(FIN), ["PATCH 🔴 Drops terminados en Twitch"]);
  assert.deepEqual(await pasar(FIN + HORA), []);
});

test("una web caída no genera avisos falsos ni bloquea a la otra", async (t) => {
  const webs = { twitch: TWITCH, kick: KICK };
  const hechos = simular(t, webs);
  const env = entorno();
  await revisar(env, INICIO + HORA);
  assert.equal(hechos.length, 2);
  webs.kick = null;
  const r = await revisar(env, INICIO + 2 * HORA);
  assert.deepEqual(r.errores, ["kick: la web respondió 503"]);
  webs.kick = KICK;
  await revisar(env, INICIO + 3 * HORA);
  assert.equal(hechos.length, 2);
});

test("sin token lee las webs, no publica y lo anota", async (t) => {
  const hechos = simular(t, { twitch: TWITCH, kick: KICK });
  const r = await revisar({ DB: base() }, INICIO);
  assert.deepEqual(r.errores, ["Falta el secreto DISCORD_TOKEN"]);
  assert.equal(r.campanas.length, 2);
  assert.equal(hechos.length, 0);
});

test("/drops responde con firma válida y rechaza las falsas", async (t) => {
  const par = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const hex = (b) => Buffer.from(b).toString("hex");
  const clave = hex(await crypto.subtle.exportKey("raw", par.publicKey));
  simular(t, { twitch: TWITCH, kick: VACIA, clave });
  const env = entorno();
  const ahora = INICIO + HORA;
  t.mock.method(Date, "now", () => ahora);
  await revisar(env, ahora);
  const pedir = async (firma) => {
    const body = JSON.stringify({ type: 2, data: { name: "drops" } });
    firma ??= hex(await crypto.subtle.sign("Ed25519", par.privateKey, new TextEncoder().encode("5" + body)));
    return worker.fetch(new Request("https://w.test/interactions", {
      method: "POST", body, headers: { "X-Signature-Ed25519": firma, "X-Signature-Timestamp": "5" },
    }), env);
  };
  assert.equal((await pedir("0".repeat(128))).status, 401);
  const { data } = await (await pedir()).json();
  assert.equal(data.content, "🔴 No hay drops en Kick");
  assert.equal(data.embeds[0].title, "Twitch Rustmas 2026");
});

import { PLATAFORMAS, buscar } from "./facepunch.js";
import { embeds, faseDe, mensaje, recordatorio } from "./mensaje.js";
import { discord, firmaValida } from "./discord.js";

const HORA = 3600000;
const DIA = 24 * HORA;

const leerEstado = async (env, clave) =>
  (await env.DB.prepare("SELECT valor FROM estado WHERE clave = ?").bind(clave).first())?.valor;

const guardarEstado = (env, clave, valor) =>
  env.DB.prepare("INSERT OR REPLACE INTO estado (clave, valor) VALUES (?, ?)").bind(clave, valor).run();

const guardarCampana = (env, c, f) =>
  env.DB.prepare(
    "INSERT OR REPLACE INTO campanas (id, datos, fin, fase, mensaje_id, huella, recordado) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(c.id, JSON.stringify(c), c.fin, f.fase, f.mensaje_id, f.huella, f.recordado).run();

async function huella(texto) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Registra /drops y apunta Discord a este Worker. Solo se repite si cambia el token o la URL.
async function configurar(env) {
  const actual = await huella(`${env.DISCORD_TOKEN.trim()}|${env.PUBLIC_URL}`);
  if ((await leerEstado(env, "configurado")) === actual) return;
  const app = await discord(env, "GET", "/applications/@me");
  // Debe guardarse antes del PATCH: Discord comprueba la firma en ese momento.
  await guardarEstado(env, "clave_publica", app.verify_key);
  await discord(env, "PUT", `/applications/${app.id}/commands`, [
    { name: "drops", type: 1, description: "Ver los drops de Rust en Twitch y Kick" },
  ]);
  await discord(env, "PATCH", "/applications/@me", {
    interactions_endpoint_url: `${env.PUBLIC_URL}/interactions`,
  });
  await guardarEstado(env, "configurado", actual);
}

const publicar = async (env, cuerpo) =>
  (await discord(env, "POST", `/channels/${env.DISCORD_CHANNEL_ID}/messages`, cuerpo)).id;

async function editar(env, id, cuerpo) {
  if (!id) return null;
  try {
    await discord(env, "PATCH", `/channels/${env.DISCORD_CHANNEL_ID}/messages/${id}`, cuerpo);
    return id;
  } catch (e) {
    // Alguien borró el aviso: no se vuelve a publicar.
    if (e.status === 404) return null;
    throw e;
  }
}

async function tratar(env, c, ahora) {
  const fase = faseDe(c, ahora);
  if (fase === "terminada") return;
  const fila = await env.DB.prepare("SELECT * FROM campanas WHERE id = ?").bind(c.id).first();
  const cuerpo = mensaje(c, fase);
  const marca = await huella(JSON.stringify(cuerpo));
  const f = { fase, huella: marca, mensaje_id: fila?.mensaje_id ?? null, recordado: fila?.recordado ?? 0 };
  const ultimoDia = fase === "activa" && c.fin - ahora <= DIA;

  if (!fila || fila.fase === "terminada" || (fila.fase === "proxima" && fase === "activa")) {
    f.mensaje_id = await publicar(env, cuerpo);
    f.recordado = ultimoDia ? 1 : 0;
    await guardarCampana(env, c, f);
  } else if (fila.huella !== marca) {
    f.mensaje_id = await editar(env, fila.mensaje_id, cuerpo);
    await guardarCampana(env, c, f);
  }
  // En campañas de menos de dos días el recordatorio sobraría.
  if (ultimoDia && !f.recordado && c.fin - c.inicio > 2 * DIA) {
    await publicar(env, recordatorio(c));
    await guardarCampana(env, c, { ...f, recordado: 1 });
  }
}

async function cerrarTerminadas(env, ahora) {
  const { results } = await env.DB.prepare("SELECT * FROM campanas WHERE fase != 'terminada' AND fin <= ?").bind(ahora).all();
  for (const fila of results) {
    const c = JSON.parse(fila.datos);
    const mensaje_id = await editar(env, fila.mensaje_id, mensaje(c, "terminada"));
    await guardarCampana(env, c, { ...fila, fase: "terminada", mensaje_id });
  }
}

export async function revisar(env, ahora = Date.now()) {
  const errores = [];
  const intentar = async (tarea) => {
    try {
      await tarea();
    } catch (e) {
      errores.push(e.message);
    }
  };

  const campanas = [];
  await Promise.all(
    Object.keys(PLATAFORMAS).map((p) =>
      intentar(async () => {
        const leidas = await buscar(p);
        campanas.push(...leidas);
        await guardarEstado(env, `lectura_${p}`, JSON.stringify({ fecha: ahora, campanas: leidas }));
      }),
    ),
  );

  if (!env.DISCORD_TOKEN) errores.push("Falta el secreto DISCORD_TOKEN");
  else {
    await intentar(() => configurar(env));
    if (!env.DISCORD_CHANNEL_ID) errores.push("Falta DISCORD_CHANNEL_ID");
    else {
      for (const c of campanas) await intentar(() => tratar(env, c, ahora));
      await intentar(() => cerrarTerminadas(env, ahora));
    }
  }
  const res = { fecha: new Date(ahora).toISOString(), campanas: campanas.map((c) => c.id), errores };
  console.log(JSON.stringify(res));
  await guardarEstado(env, "ultima_revision", JSON.stringify(res));
  return res;
}

// Responde con la última lectura guardada: Discord solo espera 3 segundos.
// Se revisa cada 8 horas: con más de 9 sin leer, algo falla.
async function comandoDrops(env, ahora = Date.now()) {
  const lineas = [];
  const lista = [];
  for (const [clave, p] of Object.entries(PLATAFORMAS)) {
    const lectura = JSON.parse((await leerEstado(env, `lectura_${clave}`)) ?? "null");
    if (!lectura || ahora - lectura.fecha > 9 * HORA) lineas.push(`⚠️ No consigo leer la web de ${p.nombre}: ${p.web}`);
    const vigentes = (lectura?.campanas ?? []).filter((c) => faseDe(c, ahora) !== "terminada");
    if (lectura && !vigentes.length) lineas.push(`🔴 No hay drops en ${p.nombre}`);
    // Sin galería de imágenes: caben todas las campañas en una respuesta.
    lista.push(...vigentes.map((c) => embeds(c, faseDe(c, ahora))[0]));
  }
  // Discord admite 6000 caracteres entre todos los embeds.
  let total = 0;
  const caben = lista.filter((e) => (total += JSON.stringify(e).length) <= 6000);
  if (caben.length < lista.length)
    lineas.push(...lista.filter((e) => !caben.includes(e)).map((e) => `${e.author.name}: [${e.title}](<${e.url}>)`));
  return { flags: 64, content: lineas.join("\n"), embeds: caben, allowed_mentions: { parse: [] } };
}

async function interaccion(request, env) {
  const cuerpo = await request.text();
  const valida = await firmaValida(
    await leerEstado(env, "clave_publica"),
    request.headers.get("X-Signature-Ed25519"),
    request.headers.get("X-Signature-Timestamp"),
    cuerpo,
  );
  if (!valida) return new Response("Firma no válida", { status: 401 });
  const datos = JSON.parse(cuerpo);
  if (datos.type === 1) return Response.json({ type: 1 });
  if (datos.type === 2 && datos.data?.name === "drops")
    return Response.json({ type: 4, data: await comandoDrops(env) });
  return new Response("Interacción no admitida", { status: 400 });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === "POST" && pathname === "/interactions") return interaccion(request, env);
    return new Response("dc_tk_rust_drops en marcha\n", { status: pathname === "/" ? 200 : 404 });
  },
  async scheduled(evento, env) {
    await revisar(env);
  },
};

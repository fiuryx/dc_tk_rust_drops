export const PLATAFORMAS = {
  twitch: {
    nombre: "Twitch",
    color: 0x9146ff,
    web: "https://twitch.facepunch.com/",
    streams: "https://www.twitch.tv/directory/category/rust",
    inventario: "https://www.twitch.tv/drops/inventory",
  },
  kick: {
    nombre: "Kick",
    color: 0x53fc18,
    web: "https://kick.facepunch.com/",
    streams: "https://kick.com/category/rust",
    inventario: "https://kick.com/drops/inventory",
  },
};

const ENTIDADES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const limpiar = (html = "") =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (todo, hex, dec, nombre) =>
      hex || dec ? String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)) : ENTIDADES[nombre] ?? todo)
    .replace(/\s+/g, " ")
    .trim();

const ATRIBUTOS = { class: /\sclass="([^"]*)"/, href: /\shref="([^"]*)"/, src: /\ssrc="([^"]*)"/ };
const atributo = (etiqueta, nombre) => limpiar(etiqueta.match(ATRIBUTOS[nombre])?.[1]);
const tieneClase = (etiqueta, clase) =>
  (etiqueta.match(ATRIBUTOS.class)?.[1] ?? "").split(/\s+/).includes(clase);

// Etiquetas de apertura con esa clase. Salta de aparición en aparición en vez de recorrer
// toda la página: el plan gratis de Cloudflare solo da 10 ms de CPU por ejecución.
function etiquetas(html, clase) {
  const halladas = [];
  for (let i = html.indexOf(clase); i !== -1; i = html.indexOf(clase, i + clase.length)) {
    const inicio = html.lastIndexOf("<", i);
    const fin = html.indexOf(">", i);
    if (inicio === -1 || fin === -1) continue;
    const texto = html.slice(inicio, fin + 1);
    if (/^<\w/.test(texto) && tieneClase(texto, clase) && halladas.at(-1)?.index !== inicio)
      halladas.push({ index: inicio, texto });
  }
  return halladas;
}

// Contenido de los elementos con esa clase. Sirve para los que no anidan otra etiqueta igual.
const textos = (html, clase) =>
  etiquetas(html, clase).map(({ index, texto }) => {
    const cierre = html.indexOf(`</${texto.match(/\w+/)[0]}>`, index);
    return limpiar(html.slice(index + texto.length, cierre === -1 ? undefined : cierre));
  });

const enlaceSeguro = (url) => (/^https:\/\/[^\s()<>]+$/.test(url) ? url : undefined);

function streamersDe(html, claseEnlace, claseNombre) {
  return etiquetas(html, claseEnlace).filter((e) => e.texto.startsWith("<a ")).flatMap((e) => {
    const cierre = html.indexOf("</a>", e.index);
    const [nombre] = textos(html.slice(e.index, cierre === -1 ? undefined : cierre), claseNombre);
    return nombre ? [{ nombre, url: enlaceSeguro(atributo(e.texto, "href")) }] : [];
  });
}

function duracion(texto = "") {
  const m = texto.match(/([\d.]+)\s*(hour|min)/i);
  return m ? Math.round(m[1] * (/hour/i.test(m[2]) ? 60 : 1)) : undefined;
}

function leerDrops(html) {
  // Un equipo es una cabecera con sus miembros seguida de la caja del drop.
  const marcas = [...etiquetas(html, "drop-box"), ...etiquetas(html, "team-header")].sort((a, b) => a.index - b.index);
  let equipo = [];
  const drops = [];
  marcas.forEach((m, i) => {
    const bloque = html.slice(m.index, marcas[i + 1]?.index);
    if (tieneClase(m.texto, "team-header")) {
      equipo = streamersDe(bloque, "tag", "username");
      return;
    }
    let streamers = streamersDe(bloque, "streamer-info", "streamer-name");
    if (!streamers.length) streamers = textos(bloque, "streamer-name").map((nombre) => ({ nombre }));
    if (!streamers.length) streamers = equipo;
    equipo = [];
    const [nombre] = textos(bloque, "drop-type");
    if (!nombre) return;
    const imagen = [...bloque.matchAll(/<img\b[^>]*>/g)]
      .map((x) => atributo(x[0], "src"))
      .find((src) => /^https:\/\/files\.facepunch\.com\//.test(src));
    drops.push({ nombre, minutos: duracion(textos(bloque, "drop-time")[0]), imagen, streamers });
  });
  // Orden fijo: así un cambio de orden en la web no parece un cambio de campaña.
  return drops.sort(
    (a, b) =>
      (a.streamers.length > 0) - (b.streamers.length > 0) ||
      (a.minutos ?? 0) - (b.minutos ?? 0) ||
      (a.nombre < b.nombre ? -1 : 1),
  );
}

export function leerPagina(html, plataforma) {
  const inicios = etiquetas(html, "campaign");
  if (!inicios.length) {
    // Sin campaña, la web solo muestra el título "Drops on Twitch/Kick".
    if (/class="[^"]*\bhero-title\b/.test(html) && !/class="[^"]*\bevent-title\b/.test(html)) return [];
    throw new Error(`${plataforma}: la web ha cambiado y no se reconoce`);
  }
  const finCabecera = etiquetas(html, "section")[0]?.index;
  const campanas = inicios.map((m, i) => {
    const bloque = html.slice(m.index, inicios[i + 1]?.index ?? (finCabecera > m.index ? finCabecera : undefined));
    const [titulo] = textos(bloque, "event-title");
    let fechas = [...bloque.matchAll(/data-date-id="[^"]*-(\d{10})"/g)].map((f) => f[1] * 1000);
    if (fechas.length < 2)
      fechas = (bloque.match(/setupCountdown\([^,]+,\s*(\d{13}),\s*(\d{13})\)/) ?? []).slice(1).map(Number);
    if (!titulo || fechas.length < 2) throw new Error(`${plataforma}: campaña sin título o sin fechas`);
    const ronda = textos(bloque, "event-round").find((t) => /^\d+$/.test(t));
    return {
      id: `${plataforma}:${ronda ?? titulo.toLowerCase()}`,
      plataforma,
      titulo,
      ronda,
      subtitulo: textos(bloque, "event-subtitle")[0],
      inicio: fechas[0],
      fin: fechas[1],
      drops: [],
    };
  });
  campanas.forEach((c, i) => {
    if (campanas.findIndex((x) => x.id === c.id) !== i) c.id += `:${c.titulo.toLowerCase()}`;
  });
  // La lista de drops es común a la página: pertenece a la campaña visible.
  const visible = campanas[Math.max(0, inicios.findIndex((m) => tieneClase(m.texto, "is-active")))];
  visible.drops = leerDrops(html);
  visible.logo = html.match(/class="hero-visual">\s*<img src="(https:\/\/files\.facepunch\.com\/[^"]+)"/)?.[1];
  return campanas;
}

export async function buscar(plataforma) {
  const { web } = PLATAFORMAS[plataforma];
  for (let intento = 0; ; intento++) {
    try {
      const r = await fetch(web, {
        headers: { "User-Agent": "dc-rust-drops/2.0 (+https://github.com/fiuryx/dc_tk_rust_drops)" },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`${plataforma}: la web respondió ${r.status}`);
      return leerPagina(await r.text(), plataforma);
    } catch (e) {
      if (intento) throw e;
    }
  }
}

import { PLATAFORMAS } from "./facepunch.js";

const FASES = {
  proxima: { icono: "🗓️", texto: "Próximos drops" },
  activa: { icono: "🟢", texto: "Drops activos" },
  terminada: { icono: "🔴", texto: "Drops terminados", color: 0x747f8d },
};
const MAX_DESCRIPCION = 3500;
const STREAMERS_VISIBLES = 4;

const seguro = (t) => t.replace(/[\\*_`~|[\]<>]/g, "\\$&");
const tiempo = (min) => (min ? ` — ${min % 60 ? `${min} min` : `${min / 60} h`}` : "");
const fecha = (ms, formato) => `<t:${Math.floor(ms / 1000)}:${formato}>`;

function linea(d) {
  const visibles = d.streamers
    .slice(0, STREAMERS_VISIBLES)
    .map((s) => (s.url ? `[${seguro(s.nombre)}](${s.url})` : seguro(s.nombre)));
  const resto = d.streamers.length - visibles.length;
  const quien = visibles.length ? `: ${visibles.join(", ")}${resto > 0 ? ` y ${resto} más` : ""}` : "";
  return `• **${seguro(d.nombre)}**${tiempo(d.minutos)}${quien}`;
}

function descripcion(c) {
  const generales = c.drops.filter((d) => !d.streamers.length);
  const deStreamer = c.drops.filter((d) => d.streamers.length);
  const lineas = [
    [c.ronda && `Ronda ${c.ronda}`, c.subtitulo && seguro(c.subtitulo)].filter(Boolean).join(" · "),
    ...(generales.length ? ["", "**🎁 En cualquier stream de Rust con drops**", ...generales.map(linea)] : []),
    ...(deStreamer.length ? ["", "**📺 Viendo a estos streamers**", ...deStreamer.map(linea)] : []),
    ...(c.drops.length ? [] : ["", "La lista de drops aún no está publicada."]),
  ];
  let texto = "";
  for (const l of lineas) {
    if (texto.length + l.length > MAX_DESCRIPCION) return `${texto}\n… y más en la web`;
    texto += `${texto ? "\n" : ""}${l}`;
  }
  return texto;
}

export const faseDe = (c, ahora) => (ahora < c.inicio ? "proxima" : ahora < c.fin ? "activa" : "terminada");

export function embeds(c, fase) {
  const p = PLATAFORMAS[c.plataforma];
  const f = FASES[fase];
  const imagenes = c.drops.map((d) => d.imagen).filter(Boolean).slice(0, 4);
  const principal = {
    author: { name: `${f.icono} ${f.texto} en ${p.nombre}` },
    title: c.titulo.slice(0, 256),
    url: p.web,
    description: descripcion(c),
    color: f.color ?? p.color,
    fields: [
      { name: "Empieza", value: fecha(c.inicio, "f"), inline: true },
      { name: "Termina", value: `${fecha(c.fin, "f")}\n${fecha(c.fin, "R")}`, inline: true },
    ],
    ...(c.logo && { thumbnail: { url: c.logo } }),
  };
  // Discord junta en una galería las imágenes de los embeds con la misma URL.
  return [
    { ...principal, ...(imagenes[0] && { image: { url: imagenes[0] } }) },
    ...imagenes.slice(1).map((url) => ({ url: p.web, image: { url } })),
  ];
}

const boton = (label, url) => ({ type: 2, style: 5, label, url });

export function mensaje(c, fase) {
  const p = PLATAFORMAS[c.plataforma];
  return {
    embeds: embeds(c, fase),
    components:
      fase === "terminada"
        ? []
        : [{
            type: 1,
            components: [
              boton("🔗 Vincular cuentas", `${p.web}connect`),
              boton("📺 Ver streams", p.streams),
              boton("🎒 Reclamar", p.inventario),
            ],
          }],
    allowed_mentions: { parse: [] },
  };
}

export function recordatorio(c) {
  const p = PLATAFORMAS[c.plataforma];
  return {
    content: `⏰ Los drops de **${seguro(c.titulo)}** en ${p.nombre} terminan ${fecha(c.fin, "R")}. Reclama los que te falten antes de que acaben.`,
    components: mensaje(c, "activa").components,
    allowed_mentions: { parse: [] },
  };
}

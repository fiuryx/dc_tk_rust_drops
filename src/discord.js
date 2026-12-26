const API = "https://discord.com/api/v10";

export async function discord(env, metodo, ruta, cuerpo) {
  for (let intento = 0; ; intento++) {
    const r = await fetch(API + ruta, {
      method: metodo,
      headers: {
        Authorization: `Bot ${env.DISCORD_TOKEN.trim()}`,
        "Content-Type": "application/json",
        "User-Agent": "DiscordBot (https://github.com/fiuryx/dc_tk_rust_drops, 2.0)",
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    if (r.status === 429 && intento < 2) {
      const espera = Number(r.headers.get("Retry-After")) || 1;
      await r.body?.cancel();
      if (espera <= 10) {
        await new Promise((ok) => setTimeout(ok, espera * 1000 + 100));
        continue;
      }
      throw new Error(`Discord pide esperar ${espera} s`);
    }
    if (!r.ok) {
      const detalle = (await r.text()).slice(0, 300);
      throw Object.assign(new Error(`Discord ${metodo} ${ruta}: ${r.status} ${detalle}`), { status: r.status });
    }
    return r.status === 204 ? null : r.json();
  }
}

const deHex = (h) => Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));

export async function firmaValida(claveHex, firmaHex, marca, cuerpo) {
  if (!claveHex || !marca || !/^[0-9a-f]{128}$/i.test(firmaHex ?? "")) return false;
  const clave = await crypto.subtle.importKey("raw", deHex(claveHex), { name: "Ed25519" }, false, ["verify"]);
  return crypto.subtle.verify("Ed25519", clave, deHex(firmaHex), new TextEncoder().encode(marca + cuerpo));
}

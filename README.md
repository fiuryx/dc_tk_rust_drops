# dc_tk_rust_drops

Bot de Discord que avisa de los **drops de Rust en Twitch y Kick**. Funciona en Cloudflare Workers, sin servidor.

## Qué hace

Cada 8 horas (3:05, 11:05 y 19:05 UTC; las campañas suelen empezar a las 19:00 UTC) lee [twitch.facepunch.com](https://twitch.facepunch.com/) y [kick.facepunch.com](https://kick.facepunch.com/) y:

- Avisa cuando se anuncia una campaña y cuando empieza, con fechas, lista de drops, horas necesarias, streamers e imágenes.
- Actualiza el aviso si Facepunch cambia algo, sin publicar otro.
- Recuerda reclamar cuando quedan menos de 24 horas.
- Marca el aviso como terminado cuando acaba la campaña.
- Si una web falla, no publica nada y lo reintenta en la siguiente revisión.

`/drops` muestra las campañas vigentes (solo lo ve quien lo pide).

## Configuración

En Cloudflare: Worker `dc-rust-drops` → Settings → Variables and Secrets, como **secretos**:

| Secreto | Uso |
| --- | --- |
| `DISCORD_TOKEN` | Token del bot (Discord Developer Portal → Bot) |
| `DISCORD_CHANNEL_ID` | Canal donde se publican los avisos |

El bot necesita su propia aplicación de Discord y, en el canal, permisos para ver el canal, enviar mensajes e insertar enlaces. No necesita intents. `/drops` se registra solo en la siguiente revisión.

## Desarrollo

```sh
npm install
npm test
npx wrangler deploy
```

Para una instalación desde cero, crea la base de datos con `npx wrangler d1 create dc-rust-drops`, pon su id y tu `PUBLIC_URL` en `wrangler.jsonc` y ejecuta `npx wrangler d1 execute dc-rust-drops --remote --file schema.sql`.

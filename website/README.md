# Asistente — versión web

Sitio en https://asistente.maurocastro.cl (PHP 8.4 + MariaDB, cPanel).

## Estructura

| Carpeta local      | En el servidor                              | Qué contiene |
|--------------------|---------------------------------------------|--------------|
| `public/`          | `/home/maurocastro/asistente.maurocastro.cl` | docroot: páginas, API, assets |
| `asistente-app/`   | `/home/maurocastro/asistente-app`            | código privado: bootstrap, vistas, migraciones, `config.php`, `uploads/` |
| `deploy/`          | —                                           | script de empaquetado |

- Login: Google Identity Services; el servidor valida el ID token con `tokeninfo` (no usa client secret).
- Registro: el login muestra «Registrarse con Google» (mismo flujo). Cada cuenta nueva recibe el plan Gratis,
  que por ahora solo permite **reuniones** (+ Documentos como contexto); `free_session_kinds` en `config.php` lo cambia.
  Pro / Vitalicia ven todos los tipos. El límite se aplica en `index.php`, `api.php`, `call.php` y `stream.php`.
- `config.php` solo existe en el servidor (credenciales MySQL). Plantilla: `asistente-app/config.example.php`.
- Migraciones: `asistente-app/migrations/NNN_*.sql` se aplican solas en la primera conexión a la BD
  (tabla `schema_migrations`). Para cambiar el esquema, agregar un archivo nuevo; no editar los aplicados.

## Sesión en vivo (`call.php`)

- «Iniciar sesión» en el dashboard abre `call.php?id=N`: modal **Conectar sesión** → `getDisplayMedia`
  (pestaña o ventana con audio) + micrófono. Modo «Solo micrófono» para llamadas telefónicas en altavoz.
- Audio → AudioWorklet (PCM16 16 kHz) → 2 WebSockets STT al gateway (`stt_url`): canal *Entrevistador*
  (audio compartido) y *Tú* (micrófono).
- Respuestas: `stream.php` (SSE) llama al gateway de chat (`iamiko_base_url`) con CV, documentos,
  descripción del cargo y preferencias. Captura = frame del video compartido enviado como imagen.
- Transcripción, preguntas y respuestas se guardan en `call_messages` si «Guardar transcripción» está activo.
- Requiere en `config.php`: `iamiko_token` (solo servidor) y `stt_token` (se entrega al navegador del
  usuario logueado, porque el hosting no puede hacer proxy de WebSockets).

## Reunión y clase (como en la app de escritorio)

- Tipos de sesión `meeting` y `class` (`asistente-app/meeting.php`). Cada frase de los demás pasa por
  `stream.php` en modo `auto`: el modelo devuelve una **nota** (💡 Idea, ✅ Pendiente, 📌 Decisión…), una
  **respuesta sugerida** (`💬 Respuesta:` + viñetas) si la pregunta va dirigida al usuario, o `—`.
- «Tu nombre» (`prefs.user_name`, se guarda también por defecto) ayuda a reconocer cuándo te preguntan a ti;
  si está vacío se usa el nombre de la cuenta Google.
- Las notas se filtran en el navegador con `public/assets/notes.js` (copia de `src/renderer/notes.js`).
- Al finalizar, `api.php?action=summarize_session` genera el resumen (JSON en `call_sessions.summary`) y
  actualiza la memoria `memory_items` (pendientes / tareas): crea los nuevos y cierra los que se dieron por hechos.
  La memoria abierta y los últimos resúmenes entran como contexto en las siguientes sesiones del mismo tipo.

## Desplegar

Automático: el workflow «Publicar sitio web» (`.github/workflows/deploy-website.yml`) corre en cada push a
`main` que toque `website/asistente-app/` o `website/public/` (o a mano desde Actions). Revisa la sintaxis PHP y
sube los mismos archivos que el zip con `website/deploy/deploy_site.py` por FTPS: cada archivo va a un nombre
temporal y se renombra, primero `asistente-app/` y después el docroot. Nunca toca `config.php`, `uploads/`,
`descargas/` ni `transcripciones-desktop/`, y no borra archivos que ya no existan en el repo.

- Secretos: `FTPS_HOST`, `FTPS_USER` y `FTPS_PASSWORD` (la misma cuenta de los instaladores). Su carpeta raíz debe
  ser `/home/maurocastro`; los instaladores funcionan con esa raíz o con la del docroot. Variable opcional
  `SITE_FTPS_ROOT` si ambas carpetas cuelgan de una subcarpeta del login.
- Si la cuenta no ve `asistente-app/` y `asistente.maurocastro.cl/`, o falta `asistente-app/config.php`, se detiene
  sin subir nada.
- `python website/deploy/deploy_site.py --dry-run` lista lo que subiría.

Manual (zip):

```
python website/deploy/package.py
```

Genera `website/deploy/asistente-deploy.zip` (sin `config.php` ni `uploads/`). Subirlo a `/home/maurocastro`
con el Administrador de archivos de cPanel y extraerlo ahí mismo (sobrescribe código, conserva credenciales y archivos de usuarios).

## App de escritorio para Windows

```
npm run setup:win
```

Genera `dist/meeting-AIsist-Setup.exe` (instalador NSIS, sin `.env`: cada usuario carga su `claves.env` desde
⚙ Configuración). Adjunta el `.exe` al release del mismo tag que los `.dmg`.

El workflow «Instalador Mac (.dmg)» publica los tres instaladores por FTPS en
`asistente.maurocastro.cl/descargas/` después de adjuntar los `.dmg` al release.
Si Windows se adjunta después, ejecuta «Publicar instaladores en el hosting»
con ese tag. El zip de deploy no incluye `descargas/`.

`public/descargar.php` (enlazada desde el menú lateral y el login) detecta el sistema operativo —y en Mac el
chip, cuando el navegador lo dice— y ofrece primero el instalador adecuado. Lista lo que exista en `descargas/`:
`meeting-AIsist-Setup.exe`, `meeting-AIsist-arm64.dmg` (chip Apple) y `meeting-AIsist-x64.dmg` (Intel; los .dmg salen
del workflow «Instalador Mac (.dmg)» de GitHub Actions).

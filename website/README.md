# Asistente — versión web

Sitio en https://asistente.maurocastro.cl (PHP 8.4 + MariaDB, cPanel).

## Estructura

| Carpeta local      | En el servidor                              | Qué contiene |
|--------------------|---------------------------------------------|--------------|
| `public/`          | `/home/maurocastro/asistente.maurocastro.cl` | docroot: páginas, API, assets |
| `asistente-app/`   | `/home/maurocastro/asistente-app`            | código privado: bootstrap, vistas, migraciones, `config.php`, `uploads/` |
| `deploy/`          | —                                           | script de empaquetado |

- Login: Google Identity Services; el servidor valida el ID token con `tokeninfo` (no usa client secret).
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

## Desplegar

```
python website/deploy/package.py
```

Genera `website/deploy/asistente-deploy.zip` (sin `config.php` ni `uploads/`). Subirlo a `/home/maurocastro`
con el Administrador de archivos de cPanel y extraerlo ahí mismo (sobrescribe código, conserva credenciales y archivos de usuarios).

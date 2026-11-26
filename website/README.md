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

## Desplegar

```
python website/deploy/package.py
```

Genera `website/deploy/asistente-deploy.zip` (sin `config.php` ni `uploads/`). Subirlo a `/home/maurocastro`
con el Administrador de archivos de cPanel y extraerlo ahí mismo (sobrescribe código, conserva credenciales y archivos de usuarios).

# Renombre de ParakeetAI a meeting-AIsist

## Alcance ejecutado

- Identidad visible de Electron, metadatos Windows, bundle macOS, accesos directos y bandeja.
- Paquetes: `meeting-AIsist.exe`, `meeting-AIsist-Setup.exe`, `meeting-AIsist.app`, `meeting-AIsist-arm64.dmg`, `meeting-AIsist-x64.dmg` y sus ZIP.
- Workflows de GitHub Actions, nombres de artifacts/releases, publicación FTPS y página de descargas.
- Updater apuntando a `Maurog-castros/meeting-AIsist` y User-Agent nuevo.
- Rutas persistentes bajo `Documentos/meeting-AIsist`.
- Scripts de inicio/instalación, workspace, documentación y pruebas.

## Migración de usuarios

En el primer arranque la aplicación copia (sin sobrescribir archivos ya presentes y sin borrar el origen, que sirve como rollback):

- `Documentos/ParakeetAI` → `Documentos/meeting-AIsist`: configuración, claves y transcripciones.
- `userData` antiguo → `userData` nuevo: memoria (`parakeet-memory.json`), contexto legado y preferencias del renderer (localStorage). El `productName` nuevo cambia la carpeta: antes era `%APPDATA%\parakeet-mvp` (Windows/dev) o `~/Library/Application Support/ParakeetAI` (Mac); ahora `meeting-AIsist`. Se omiten cachés y archivos de bloqueo.

Cada migración escribe `.migrated-from-parakeetai` en el destino al completarse; si falla a medias (p. ej. la app antigua abierta) se reintenta en el siguiente arranque. El instalador Mac no siembra `asistente.conf` si existe uno en `Documentos/ParakeetAI`, para que gane la configuración del usuario.

Por el `appId` distinto, la app antigua queda instalada en paralelo (accesos directos «ParakeetAI», `~/Applications/ParakeetAI.app`): desinstalarla tras verificar la nueva. Las versiones antiguas siguen encontrando actualizaciones porque GitHub redirige el repo renombrado y `pickAsset` no depende del nombre del archivo. Los enlaces directos antiguos a `descargas/ParakeetAI-*` dejan de existir salvo que se mantengan en el servidor.

El cambio de `appId` (`cl.maurocastro.meetingaisist`) y bundle ID hace que Windows/macOS traten el paquete como una aplicación nueva. Los permisos de captura de macOS deben concederse nuevamente.

## Publicación

1. Renombrar el repositorio GitHub a `meeting-AIsist` y actualizar `origin`.
2. Windows: `npm run setup:win` produce `dist/meeting-AIsist-Setup.exe`.
3. macOS: ejecutar el workflow `Instalador Mac (.dmg)`; produce los dos DMG con el nombre nuevo.
4. Publicar los tres archivos en el mismo release; `publish-installers.yml` exige el conjunto completo antes de subirlo por FTPS.
5. Verificar `/descargar.php`, actualización automática y descarga/instalación limpia en ambos sistemas.

## Rollback

Revertir el commit de renombre, restaurar el nombre del repositorio y volver a publicar el último release anterior. Los datos antiguos permanecen intactos porque la migración solo copia.

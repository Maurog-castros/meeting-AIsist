# Renombre de ParakeetAI a meeting-AIsist

## Alcance ejecutado

- Identidad visible de Electron, metadatos Windows, bundle macOS, accesos directos y bandeja.
- Paquetes: `meeting-AIsist.exe`, `meeting-AIsist-Setup.exe`, `meeting-AIsist.app`, `meeting-AIsist-arm64.dmg`, `meeting-AIsist-x64.dmg` y sus ZIP.
- Workflows de GitHub Actions, nombres de artifacts/releases, publicación FTPS y página de descargas.
- Updater apuntando a `Maurog-castros/meeting-AIsist` y User-Agent nuevo.
- Rutas persistentes bajo `Documentos/meeting-AIsist`.
- Scripts de inicio/instalación, workspace, documentación y pruebas.

## Migración de usuarios

En el primer arranque, si `Documentos/meeting-AIsist` aún no existe pero sí `Documentos/ParakeetAI`, la aplicación copia recursivamente configuración, claves y transcripciones. La carpeta anterior no se elimina: sirve como rollback.

El cambio de `appId` (`cl.maurocastro.meetingaisist`) y bundle ID hace que Windows/macOS traten el paquete como una aplicación nueva. Los permisos de captura de macOS deben concederse nuevamente.

## Publicación

1. Renombrar el repositorio GitHub a `meeting-AIsist` y actualizar `origin`.
2. Windows: `npm run setup:win` produce `dist/meeting-AIsist-Setup.exe`.
3. macOS: ejecutar el workflow `Instalador Mac (.dmg)`; produce los dos DMG con el nombre nuevo.
4. Publicar los tres archivos en el mismo release; `publish-installers.yml` exige el conjunto completo antes de subirlo por FTPS.
5. Verificar `/descargar.php`, actualización automática y descarga/instalación limpia en ambos sistemas.

## Rollback

Revertir el commit de renombre, restaurar el nombre del repositorio y volver a publicar el último release anterior. Los datos antiguos permanecen intactos porque la migración solo copia.

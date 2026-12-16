# Revisión local de la web móvil

Las tarjetas WM-01 a WM-15 están en Mejoras.MeetingAIsist. El historial de cada tarjeta contiene el alcance, las pruebas y la siguiente comprobación. La implementación web no requiere publicar un instalador de escritorio.

## Reproducir las pruebas

Desde la raíz del repositorio, con Node, PHP 8.3+, Python, Playwright, Pillow y PyMuPDF disponibles, ejecutar en PowerShell

```powershell
python -m playwright install chromium webkit
npm.cmd install --prefix "$env:TEMP\meeting-mobile-deps" --ignore-scripts --omit=optional pdfjs-dist@4.10.38
python scripts/mobile-smoke.py
php scripts/mobile-grant-test.php
npm.cmd test
```

La prueba genera las vistas PHP reales con datos ficticios. Intercepta las solicitudes al servidor y simula el WebSocket. La prueba PDF requiere que aparezca «PDF OK 4». La matriz de audio físico sigue abierta.

| Entorno | Escenario | Resultado |
| --- | --- | --- |
| Chromium emulado | 320, 390 y 430 px en vertical y 844 en horizontal | Controles, escucha simulada y chat |
| WebKit emulado | 375 px | Chat sin audio, ajustes y asistente de creación |
| Safari en iPhone | Altavoz externo, auriculares, llamada interna, bloqueo y cambio de red | Pendiente |
| Chrome en Android | Mismos escenarios, con permiso aceptado y rechazado | Pendiente |

Con dos voces, anotar por separado preguntas perdidas, respuestas a la voz propia y retraso desde el final de la frase. Mantener el modo manual con una entrada compartida hasta verificar esos resultados.

## Condiciones antes de ampliar el acceso

- La asignación de credenciales requiere una sesión activa de la cuenta y comprueba su plan. El modo heredado sigue enviando la clave configurada a usuarios autorizados. Para evitarlo, activar `stt_require_grant` en la configuración privada. Sin emisor, el modo estricto permite continuar por texto.
- `stt_grant_url` debe ser un emisor HTTPS de confianza. Recibe POST JSON con user_id, session_id, expires_at (Unix, máximo 60 segundos), scope transcribe y nonce. Usa `stt_grant_secret` como Bearer. Debe responder HTTP 200 con user_id, session_id, token y expires_at. El servidor de voz debe aceptar el token como subprotocolo del WebSocket, vincularlo a la sesión e invalidarlo al cerrarla. Probar revocación, reintento y dos cuentas reales en un entorno controlado.
- `voice_lab` está desactivado por defecto. Solo calcula amplitud local. No identifica personas. No usar la muestra para autenticación. Se libera al cancelar, al iniciar la sesión o al abandonar la página.
- Desactivar el guardado impide encolar mensajes nuevos. El procesamiento por el proveedor continúa mientras se usa el servicio. No elimina historial anterior.
- Verificar en una cuenta de prueba la persistencia de preferencias, los permisos sobre CV, la edición y la reconexión. El emulador no prueba la base de datos ni el gateway desplegado.

## Piloto de imágenes

El comando opcional `python scripts/mobile-vision-benchmark.py --run` requiere requests, Pillow y Consolas. Envía 126 solicitudes sintéticas al gateway configurado y puede generar consumo. El primer paso de extracción se mide por separado. No compara modelos idénticos.

| Operación | Aciertos | p50 / p95 ms | Tokens totales |
| --- | --- | --- | --- |
| Extraer 12 fragmentos de código | Sin puntuar | 750,5 / 1539 | 1970 |
| Código por imagen | 12/12 | 596 / 1847 | 1836 |
| Código por texto extraído | 12/12 | 306,5 / 840 | 614 |
| Extraer 30 identificadores | Sin puntuar | 902,5 / 1019 | 5060 |
| Identificador por imagen | 30/30 | 732 / 2783 | 4500 |
| Identificador por texto extraído | 30/30 | 615,5 / 759 | 1580 |

Se conserva la imagen en la pestaña para repreguntas explícitas. El texto extraído solo se usa en el piloto. Validar con casos más variados antes de cambiar el comportamiento.

# meeting-AIsist

Asistente de conversaciones en tiempo real (overlay de escritorio, Electron). Código propio, inspirado en el género.

La app tiene tres modos:

- **💼 Entrevista**: copiloto de entrevistas laborales. Escucha al entrevistador y sugiere respuestas alineadas a tu CV y al cargo. Incluye una práctica con entrevistador IA.
- **👥 Reunión**: para cualquier conversación (reuniones de trabajo, llamadas, charlas entre amigos). Toma notas en vivo, resume, detecta ideas y pendientes, recuerda lo pendiente de conversaciones anteriores y propone próximos pasos e iniciativas.
- **🎓 Clase online**: toma apuntes, resume ideas y ejemplos, identifica tareas y propone temas de repaso. Su memoria de tareas se mantiene separada de la de reuniones.

**Flujo:** audio del sistema (loopback) y/o micrófono → STT en streaming por WebSocket (puerta de voz `stt.iamiko.cl`) → sugerencias o notas generadas por la misma conexión → overlay. Los resúmenes, traducciones y la práctica usan el gateway de chat (`ia.iamiko.cl`, compatible con OpenAI).

## Características
- Overlay sin marco, siempre visible y transparente. Barra compacta que se expande a transcripción + panel de respuestas o notas.
- Activa por defecto la protección de captura del sistema operativo. La visibilidad al compartir pantalla se puede cambiar desde la barra o en ⚙ Configuración y depende de la herramienta de captura.
- Dos fuentes: 🖥 **audio del sistema** (lo que suena por los altavoces: Teams, Meet, Zoom…) y 🎙 **micrófono**, cada una con su propia conexión de STT.
- Sin integración con la app de videollamada: basta con que el audio salga por los altavoces o auriculares del sistema.
- Ícono en la bandeja (gris = en pausa, verde = escuchando) con menú para mostrar, activar el paso del ratón o salir.
- Cada sesión se guarda en **su propia carpeta** (transcripción + resumen, pendientes, ideas y próximos pasos) y se puede revisar desde **📚 Historial**.
- Windows y macOS 14.2+.

## Requisitos
- Node.js 22.12+ para desarrollo y empaquetado. El instalador de escritorio ya incluye Electron.
- Windows 10/11, o macOS 14.2 (Sonoma) o más nuevo para capturar el audio del sistema.
- Tokens del gateway de chat (`IAMIKO_TOKEN`) y de la puerta de voz (`STT_TOKEN`).

## Desarrollo local

Windows (PowerShell):

```powershell
npm install
Copy-Item .env.example .env
```

macOS:

```bash
npm install
cp .env.example .env
```

Completa `IAMIKO_TOKEN` y `STT_TOKEN` en `.env`, y ejecuta:

```bash
npm start
```
Al arrancar, la consola imprime los modelos disponibles del gateway (`[iamiko] models: ...`). Usa esos nombres en `CHAT_MODEL`.

Tests: `npm test` (node:test, sin dependencias extra).

## Config (.env)
| var | qué |
|---|---|
| `IAMIKO_BASE_URL` | gateway de chat (def. `https://ia.iamiko.cl/vscode/v1`) |
| `IAMIKO_TOKEN` | clave del gateway de chat (**obligatorio**) |
| `CHAT_MODEL` | modelo de chat (def. `auto-vscode`; usa uno de los que lista `/models`) |
| `VISION_MODEL` | opcional: modelo con visión para 📸 Captura (def. `CHAT_MODEL`) |
| `STT_URL` | STT en vivo, WebSocket compatible con Deepgram (def. `wss://stt.iamiko.cl/v1/listen`) |
| `STT_TOKEN` | clave de la puerta de voz (**obligatorio**) |
| `STT_LANG` | idioma fijo del STT en modo español (def. `es`; `multi`/`auto` o valores inválidos se fuerzan a `es`). El inglés se elige a mano en el selector |
| `STT_MODEL` | modelo de STT (def. `nova-2`) |
| `DEEPGRAM_API_KEY` | opcional: voz del entrevistador (TTS) en la práctica y respaldo STT si cae la puerta de voz |
| `DEEPGRAM_TTS_MODEL` | voz del entrevistador en la práctica (def. `aura-2-olivia-es`) |
| `VISION_TIMEOUT_MS` | tiempo máximo de una consulta con captura (def. 90000 ms) |
| `UPDATE_REPO` | repositorio de releases del updater (def. `Maurog-castros/meeting-AIsist`) |
| `ASISTENTE_LICENCIA` | licencia alternativa para la subida de sesiones si no está configurada en la app |

En la app instalada, usa **Iniciar sesión** o **Cargar archivo de claves** desde ⚙ Configuración. El archivo `claves.env` se guarda en `Documentos/meeting-AIsist/`.

## Atajos
| atajo | acción |
|---|---|
| `Ctrl+Shift+Space` | mostrar / ocultar el asistente |
| `Ctrl+Shift+M` | paso del ratón (los clics atraviesan la ventana) |
| `Ctrl+Shift+Q` | salir |
| `Ctrl+Shift+X` | capturar la pantalla y adjuntarla a la conversación |
| `Ctrl+Shift+Enter` | pedir respuesta ahora (solo mientras se escucha el audio del sistema) |
| `Ctrl+Shift+Backspace` | limpiar y empezar una sesión nueva (ídem) |
| `Ctrl+Shift+L` | cambiar el idioma de la llamada español ⇄ inglés (ídem) |
| `Ctrl+←` / `Ctrl+→` | respuesta o nota anterior / siguiente |

En macOS se usa `Cmd` en lugar de `Ctrl` (salvo `Ctrl+←/→`).

## 📸 Captura de pantalla
- **📸 Captura** (o `Ctrl+Shift+X`, en cualquier momento) toma un pantallazo de la pantalla donde está el asistente y lo adjunta a la conversación. El overlay no sale en la imagen.
- En la captura adjunta, escribe opcionalmente qué necesitas (p. ej. *resuelve el ejercicio*) y pulsa **💡 Sugerir**: el asistente responde en base a la imagen, la conversación reciente y tu contexto (CV/cargo o contexto de la reunión). Los ejercicios de código vienen con la solución en un bloque.
- La imagen se guarda como `captura_HH-MM-SS.jpg` en la carpeta de la sesión y queda enlazada en `transcripcion.md`.
- Requiere un modelo con visión en el gateway (`VISION_MODEL`). En macOS pide el permiso de *Grabación de pantalla*.

## 💼 Modo entrevista
- Pulsa **⚙ Configuración** y pega la **descripción del cargo** y tu **CV** (o cárgalo desde .txt, .md o .pdf). Ahí también defines el largo máximo de la respuesta (120–1500 caracteres), el formato (guion completo, guion + viñetas o viñetas), el método STAR, muletillas (con guion completo), el tono (simple, formal, técnico o cercano) e instrucciones personales. Los ajustes se guardan en `asistente.conf` en la raíz durante el desarrollo y en `Documentos/meeting-AIsist/` en la app instalada.
- 🖥 escucha al entrevistador. Al terminar cada frase, la puerta de voz detecta si es una pregunta y propone una respuesta oral, natural y en primera persona, alineada al cargo y respaldada por el CV, sin inventar experiencia. Si no es pregunta, no responde.
- **Auto respuesta** responde cada pregunta sola; si la desactivas, pide la respuesta con **Responder** (`Ctrl+Shift+Enter`).
- **Mis preguntas**: si 🎙 está activo, también explica brevemente lo que preguntas tú.
- Historial de respuestas navegable (`Ctrl+←/→`) y botón para copiar.

### 🎤 Práctica de entrevista
Simulación de 2 a 10 preguntas generadas según tu CV y el cargo. Para cada pregunta: voz del entrevistador opcional (🔊, requiere `DEEPGRAM_API_KEY`), una respuesta óptima de referencia y tu respuesta por micrófono. Al final (o antes, con *Terminar y evaluar*) entrega puntaje, fortalezas, aspectos a mejorar, una respuesta rehecha y un plan de práctica.

### Idioma de la llamada (español ⇄ inglés)
- Selector **🇪🇸 Español / 🇬🇧 English** en el panel de transcripción, o `Ctrl+Shift+L` mientras se escucha. Pensado para cuando una entrevista pasa de repente al inglés: lo cambias a mano en ese momento.
- El idioma siempre es fijo (`detect_language=false`, sin autodetección): al cambiarlo, las conexiones del entrevistador y del micrófono se reabren con `language=en` (o `es`) sin cortar el audio. La transcripción y las respuestas anteriores se mantienen.
- **English**: las respuestas sugeridas (en vivo, 💡 Responder y 📸 Captura) llegan en inglés hablado simple, fácil de leer en voz alta; términos técnicos y comandos se mantienen. En reunión/clase las notas siguen en español y solo la respuesta sugerida va en inglés.
- No se guarda: cada vez que abres la app empieza en español. La práctica de entrevista sigue en español.
- Web: el mismo cambio está en el menú 🌐 de la llamada (o `Ctrl+Shift+L`); queda guardado en la sesión.

## 👥 Modo reunión
Elige **👥 Reunión** en el selector de la barra (queda guardado). 🖥 escucha a los demás en la videollamada; 🎙 capta tu voz o una conversación en persona.

- **Notas en vivo**: tras cada frase se anota solo lo relevante: 💡 idea, ✅ pendiente, 📌 decisión, 🔁 retoma de un pendiente anterior, ❓ pregunta abierta. La charla trivial se ignora. *Notas en vivo* y *Mis frases* activan o desactivan las notas de cada fuente.
- **📝 Resumir**: genera título, resumen, temas, ideas, decisiones, pendientes nuevos (con responsable), pendientes anteriores que se dieron por cerrados, próximos pasos y próximas iniciativas. Se escribe en la carpeta de la conversación y se guarda en la memoria. Resumir otra vez la misma sesión reemplaza el resumen anterior.
- **⏹ Terminar**: cierra la reunión sin perder lo último que se dijo. Fuerza el cierre de la frase en curso, deja de escuchar, resume, guarda transcripción y memoria y deja la pantalla lista para la siguiente conversación. Si el resumen falla, la transcripción queda en pantalla para reintentar con 📝 Resumir.
- **🧠 Memoria** (`userData/parakeet-memory.json`): pendientes abiertos (marcar como hecho o eliminar), completados y conversaciones anteriores. Los pendientes abiertos y los últimos resúmenes se envían como contexto a las notas en vivo y al resumen siguiente, así el asistente sabe qué quedó pendiente. **💡 Proponer próximos pasos** sugiere prioridades, acciones, iniciativas y temas para retomar a partir de la memoria.
- En ⚙ Configuración puedes agregar contexto, tu nombre y documentos de referencia en PDF, TXT o Markdown. El nombre ayuda a distinguir las preguntas dirigidas a ti.

> Cada conexión de voz solo oye su propia fuente: las notas de 🖥 ven lo que dicen los demás y las de 🎙 lo que dices tú. El resumen sí usa la conversación completa.

## Sesiones guardadas

### Una carpeta por conversación
Cada sesión (entrevista, reunión o clase) se guarda en su propia carpeta dentro de `transcripciones/` por defecto. La carpeta se crea con la fecha y hora de inicio y, al resumir, se renombra agregando el título. Ejemplo de reunión:

```
transcripciones/2026-11-19_20-00-00_viaje-a-pucon/
  transcripcion.md    transcripción + notas en vivo (o respuestas sugeridas)
  resumen.md          resumen, temas y decisiones
  pendientes.md       nuevos, cerrados y los que siguen abiertos de antes
  ideas.md            ideas que surgieron + iniciativas propuestas
  proximos-pasos.md   próximos pasos
  reunion.json        todo lo anterior en formato estructurado
```

- En desarrollo: `<repo>/transcripciones/` (ignorada por git). En la app empaquetada: `Documentos\meeting-AIsist\transcripciones`, fuera de la carpeta de la app, para que reinstalar no la borre.
- La transcripción se guarda sola cada 20 s, al pulsar **Limpiar** (que además empieza una sesión nueva) y al salir.
- En las entrevistas solo se crea `transcripcion.md`.
- En clase se guardan `tareas.md` y `ejemplos.md` además del resumen, ideas, próximos pasos y transcripción.
- Puedes cambiar la carpeta de transcripciones desde ⚙ Configuración. Si la app tiene licencia, puede subir la sesión al sitio al terminar.
- Las sesiones antiguas guardadas como un único `.md` siguen funcionando.

### 📚 Historial
Abre 📚 desde la barra o *Ver historial completo* desde 🧠 Memoria.

- Lista las sesiones guardadas de la más reciente a la más antigua, con el modo y el estado de cada una.
- Buscador por título, resumen y transcripción completa (sin distinguir mayúsculas ni tildes).
- El visor muestra las pestañas según el modo y permite exportar a Word o PDF.
- **📝 Resumir** las reuniones que quedaron sin resumen (por ejemplo, una que se cerró sin pulsar Resumir); el resultado queda en su carpeta y en la memoria como si se hubiera resumido en vivo. Un log antiguo de un solo `.md` se mueve primero a su propia carpeta.
- **📂 Abrir carpeta** abre la carpeta de la conversación; **📂 Carpetas** abre `transcripciones/`.

## Empaquetado

- **Windows (público)**: `npm run setup:win` genera `dist/meeting-AIsist-Setup.exe` sin `.env`.
- **Windows**: `npm run dist:win` genera `dist/meeting-AIsist-win32-x64/meeting-AIsist.exe` y un `.zip`. El `.env` de la raíz va incluido, así que el zip lleva tus claves: compártelo solo en privado. `Iniciar meeting-AIsist.cmd` arranca la versión de desarrollo.
- **macOS (público)**: el workflow [Instalador Mac (.dmg)](.github/workflows/mac-dmg.yml) genera `meeting-AIsist-arm64.dmg` (Apple Silicon) y `meeting-AIsist-x64.dmg` (Intel), sin claves. Consulta [la guía del DMG](mac/LEEME-dmg.txt) para instalar y conceder permisos.
- **macOS (privado)**: `python mac/make-bundle.py` crea `dist/meeting-AIsist-Mac.zip` con el `.env` local y el script `Instalar meeting-AIsist.command`. Consulta [la guía del ZIP](mac/LEEME.txt) y distribúyelo solo en privado.

La app consulta los releases al iniciar, como máximo una vez al día en las comprobaciones automáticas, y ofrece abrir la descarga si encuentra una versión nueva. Para publicar en el hosting, adjunta el EXE y los dos DMG al mismo release. El workflow de publicación descarga los tres instaladores y verifica la subida por FTPS. Consulta [la guía del sitio](website/README.md).

El procedimiento completo de cambio de identidad y migración está en [`RENOMBRE.md`](RENOMBRE.md).

## Estructura
| archivo | qué |
|---|---|
| `src/main.js` | proceso principal: ventana, bandeja, atajos, IPC, guardado de sesiones y memoria |
| `src/preload.js` | puente seguro (`window.api`) entre el renderer y el proceso principal |
| `src/llm.js` | prompts y llamadas al LLM: respuestas, notas, resúmenes, traducción, práctica |
| `src/meetingMemory.js` | memoria de reuniones: pendientes, resúmenes, contexto para el LLM |
| `src/sessionFiles.js` | nombre de la carpeta de sesión y contenido de resumen/pendientes/ideas/próximos pasos |
| `src/history.js` | listado, búsqueda y lectura de sesiones guardadas |
| `src/transcriptLog.js` | `transcripcion.md` de cada sesión (y su lectura inversa) |
| `src/renderer/` | interfaz: `index.html`, `renderer.js`, cliente STT (`deepgram.js`), worklet de audio |
| `test/` | tests con `node:test` |

## Límites conocidos
- Solo dos conexiones de voz a la vez (sistema + micrófono); la práctica de entrevista detiene la escucha.
- No identifica a cada participante: la transcripción distingue solo *Yo* (micrófono) y *Otros* / *Entrevistador* (audio del sistema).
- Las notas en vivo de cada fuente no ven la otra (ver arriba).
- Si el sistema reproduce el audio en modo exclusivo, el loopback puede no captarlo.

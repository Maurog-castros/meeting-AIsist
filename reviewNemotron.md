# Revisión del proyecto **meeting‑AIsist** (OpenCode)

## 1. Diagnóstico rápido
- **Estado actual**: La aplicación está funcional y ya se usa en Windows/macOS.  
- **Cambios recientes**: `src/llm.js` y `src/renderer/renderer.js` presentan modificaciones (git status).  
- **Arquitectura**: Código JavaScript puro, lógica de LLM concentrada en ~800 líneas, UI en ~1 000 líneas.  
- **Objetivo**: Aportar mejoras de calidad, mantenibilidad, seguridad y experiencia de usuario.

## 2. Arquitectura y calidad de código
| Área | Problema | Mejora recomendada |
|------|----------|--------------------|
| **Modularidad** | Lógica mezclada (prompts, proveedores, parsing). | Separar en módulos (`prompts.js`, `providers.js`, `responseParser.js`, `utils.js`). |
| **Tipado** | JavaScript sin tipos estáticos. | Migrar a **TypeScript** (Node 22 lo soporta). Empezar por `llm.js` y `renderer.js`. |
| **Separación de concerns** | Renderer llama a lógica del LLM. | Crear capa de servicios (`src/services/`) que exponga funciones como `configureGateway`, `suggestAnswer`. |
| **Configuración** | Variables duplicadas y hard‑codeadas. | Centralizar en un módulo de configuración (`config.js`) que lea del `.env`. |
| **Manejo de errores** | `try/catch` dispersos, a veces se pierden errores de red. | Implementar una capa `ErrorHandler` con códigos estructurados y reintentos con back‑off. |

## 3. Funcionalidades y experiencia de usuario (UX)
- **Dark / Light mode**: Falta; añadir toggle y guardar preferencia en `localStorage`.  
- **Personalización de barra**: posición, tamaño, colores, contenido; UI en Configuración → `localStorage`.  
- **Respuestas estructuradas**: actualmente texto plano; introducir formatos semánticos (listas, código, tablas) y renderizar con `<pre>`, `<ul>`, `<code>`.  
- **Historial con búsqueda**: campo de búsqueda y navegación con flechas para respuestas pasadas.  
- **Integración calendario/tareas**: export/import iCal, integración con Todoist/Asana.  
- **Modo offline**: cachear transcripción, permitir ejecución local con modelo (e.g., llama.cpp).  
- **Accesibilidad**: ARIA, soporte completo de teclado, contraste adecuado, modo “solo audio”.  
- **Exportación a PDF/Word**: mejorar UI (selección de rango, barra de progreso).  

## 4. Seguridad y manejo de tokens
- **Tokens en `.env`**: no versionar; usar `dotenv-cli` o Vault en despliegue.  
- **Exposición de claves**: evitar mostrarlas en UI o logs.  
- **Validación de inputs**: sanitizar texto de captura de pantalla antes de enviarlo al LLM (prompt injection).  
- **Retención de datos**: definir política (p.ej., 30 días) y ofrecer borrado manual/automático.  

## 5. Tests, CI/CD y calidad
- **Cobertura de pruebas**: añadir pruebas unitarias a `formatRulesFor`, `buildInstructions`, `onGatewaySuggestion`.  
- **CI automatizado**: GitHub Actions que ejecuten `npm test`, ESLint, Prettier, `npm run build`, y generen artefactos (installers).  
- **Análisis estático**: integrar SonarQube o CodeQL.  
- **Testing de UI**: Playwright o Cypress para flujos críticos (captura → sugerencia, cambio de idioma, modo entrevista vs reunión).  

## 6. Internacionalización y escalabilidad
- **Multilingüe**: externalizar textos a `i18n/*.json` y usar helper `t(key)`.  
- **Registry de modos**: crear `src/modes/` donde cada modo provea `buildInstructions`, `buildContextBlock`, `buildSummaryPrompt`. Facilita añadir nuevos modos (webinar, etc.).  

## 7. Rendimiento y consumo de recursos
- **STT**: enviar frames sólo cuando hay cambios de nivel; implementar back‑pressure.  
- **LLM**: caching de respuestas frecuentes, usar `temperature: 0.2` en entrevista, reducir tokens.  
- **Renderizado**: debounce actualizaciones del DOM, mover formateo a Web Worker si es costoso.  
- **Gestión de memoria**: limpiar `answers` y `bubbles` antiguos (mantener últimas 50 interacciones), liberar `AudioContext` en pausa.  

## 8. Documentación y onboarding
- **README ampliado**: arquitectura, guía de contribución, despliegue, ejemplos de `.env`.  
- **Docs de API**: generar con TypeDoc a partir de JSDoc/TSDoc.  
- **Ejemplos de uso**: scripts/notebooks que muestren creación de práctica de entrevista, modo clase, etc.  
- **Changelog**: `CHANGELOG.md` con anotaciones SemVer.  

## 9. Próximos pasos (quick‑wins)
1. Ejecutar `npm test` y revisar cobertura; añadir pruebas unitarias a funciones de formateo.  
2. Crear rama `refactor-modularization` y mover lógica de prompts a `prompts.js`; validar que la app siga funcionando.  
3. Implementar modo “dark” (CSS + toggle) y probar en Windows/macOS.  
4. Añadir búsqueda en el historial de respuestas.  

## 10. Recomendación de validación con otro modelo
Para asegurarnos de que las mejoras propuestas (especialmente la modularización y el uso de TypeScript) no introduzcan regresiones, se recomienda **validar el código con un modelo de LLM diferente**.  

**Procedimiento sugerido**:
1. **Seleccionar otro modelo** disponible en la plataforma (p.ej., `gpt-4o-mini`, `claude-3-sonnet`, `llama-3-70b`).  
2. **Ejecutar una prueba de integración**:  
   - Pedir al modelo que revise una sección específica (p.ej., `formatRulesFor` o `buildInstructions`).  
   - Solicitar que genere una versión refactorizada en TypeScript y que explique los cambios.  
3. **Comparar respuestas**: evaluar coherencia, precisión y cumplimiento de los requisitos de formato y estilo.  
4. **Incorporar feedback**: usar la salida del modelo para ajustar la implementación antes de mezclar la rama a `main`.  

Esta validación cruzada garantiza que la arquitectura y los cambios de estilo no dependan de la lógica interna de un único modelo, reduciendo riesgos de bugs y mejorando la robustez del código.  

---  
*Conclusión*: El proyecto tiene una base sólida, pero se beneficia enormemente de una mayor modularidad, tipado estático, pruebas automatizadas y una experiencia de usuario más refinada. Implementar las mejoras sugeridas y validarlas con otro modelo aumentará la calidad, mantenibilidad y adopción del asistente.
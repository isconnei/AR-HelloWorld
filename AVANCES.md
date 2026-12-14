# Avances — Prototipo WebAR "pájaro en vuelo"

> Documento compartido entre Claude Chat y Claude Code. El brief completo está en `CLAUDE.md`.
> Al terminar cada sesión: actualizar el estado de los pasos, los problemas abiertos y añadir una línea al **Historial**.
>
> Código: rama `feature/webar` de github.com/isconnei/AR-HelloWorld (historial propio, independiente de la app Unity de `main` y `feature/talking-avatar`). Carpeta local en el Mac: `~/avatares-webar`.

## Actualización del 02-dic-2026 (vigente)
Resumen de los cambios de alcance (detalle en `CLAUDE.md`):
1. **Lugar:** el demo se construye y prueba en un punto de prueba en la casa de Isaías, con el martín pescador procedural. Desde enero se parametriza para el Parque Urbano El Bosque o el Humedal Angachilla. **Hito T09** (semana del 28-dic): el pájaro aparece en el punto de prueba en casa desde un link/QR.
2. **Sin base de datos en el piloto:** configuración en `public/instances/<id>.json`, con `schemaVersion`, ids estables y campos planos para migrar después a PostgreSQL/PostGIS.
3. **Privacidad:** nunca subir ni publicar coordenadas de la casa. Modo `/?i=demo&setup=1` con botón "Fijar punto aquí" (solo localStorage). La instancia `demo` publicada no trae coordenadas. Archivos locales: `public/instances/*.local.json` (en `.gitignore`).
4. **Conversación:** el MVP usa el guion. La IA es un extra por instancia: `/api/chat` en Azure llama a Claude Haiku 5.5, con clave en variable de entorno, límite por IP, máximo de turnos y sin guardar conversaciones. Una instancia sin IA es 100 % estática.
5. **Métricas anónimas** en Application Insights: sesión iniciada, pájaro apareció, número de turnos, conversación completada. Sin IP, sin ubicación, sin texto.
6. **Hosting:** Azure Static Web Apps, plan gratuito.
7. **IDs de la Gantt** en commits y entregables (ej. `T07: geocerca con watchPosition`, `T07_prototipo-webar_v1.zip`). Pasos 1–4 = T07, paso 5 = T10, paso 6 = T06, paso 7 = T19.

## Estado de los pasos

| Paso | Qué | Estado |
|---|---|---|
| 1 · T07 | Esqueleto: Vite + TS + three.js, HTTPS local, pantalla de inicio con permisos, cámara de fondo | **Hecho y probado** en iPhone SE (Safari): cámara a pantalla completa, 3 permisos ok, 60 FPS |
| 2 · T07 | Orientación: cubo de prueba fijo en el mundo con el giroscopio | **Hecho y probado** en iPhone SE: el cubo se queda en su sitio |
| 3 · T07 | Pájaro procedural + seguimiento en vuelo | **Hecho y probado** en iPhone SE |
| 4 · T07 | Geocerca con JSON de instancia y modo debug | Hecho, **pendiente de probar en el iPhone** (lógica probada con lecturas simuladas). Falta ajustarlo a la actualización del 02-dic: instancia `demo` sin coordenadas, modo `?setup=1` y `schemaVersion` en el JSON |
| T05 | Modelo GLB del martín pescador (`GltfAvatar`): v2 con esqueleto y aleteo, v3 liviano rígido (el que usa `demo` desde el 14-dic) | Hecho y probado en la vista previa de escritorio, **pendiente de probar en el iPhone** (FPS, giro y tamaño del v3) |
| 5 · T10 | Chat con guion (sin IA) | Pendiente |
| 6 · T06 | Proxy en Azure Functions + Claude Haiku 5.5 (solo instancias con IA), guion de respaldo y métricas anónimas | **Código hecho y probado con pruebas automáticas** (14/14). Falta: crear los recursos en Azure (Isaías), probar con la clave real y conectar `askAvatar` y las métricas de conversación al chat de la T10 |
| 7 · T19 | PWA, despliegue en Azure Static Web Apps (plan gratuito) y QR | Pendiente |

## T06 — backend: proxy, métricas y esquema de instancias (10-dic)
- **Esquema de instancias v1:** `schemas/instance.schema.json` (JSON Schema 2020-12). `schemaVersion: 1` obligatorio; ids estables en puntos y preguntas frecuentes (`script.faq[].id`); bloque nuevo `ai: { enabled, maxTurns }` (sin él, solo guion). Campos opcionales para la T10: `faq[].suggested` y `faq[].question` (preguntas sugeridas del wireframe 05). `npm run check:instances` valida todo `public/instances/` y corre antes de cada build (un JSON roto frena la publicación). `demo` tiene IA activada; `parque-el-bosque`, no.
- **`api/`** (funciones administradas de Static Web Apps, Node 22 + TypeScript, sin SDKs): `POST /api/chat` y `POST /api/event`. Detalle, variables y cómo probar: `api/README.md`.
  - La personalidad y el bloque `ai` se leen de una copia de las instancias dentro de `api/` (se genera al compilar): el navegador solo manda el id y el historial.
  - Límites: 400 caracteres por mensaje, `maxTurns` preguntas por conversación (12 por defecto), 10/min y 150/día por IP (hash con sal en memoria, la IP no se guarda), tope diario global `AI_DAILY_CAP` (3000), 300 tokens por respuesta, 15 s de espera.
  - System prompt = personalidad + respuestas del guion como datos + reglas fijas (2–3 frases, español de Chile, sin markdown ni emojis, apto para niños, no pedir datos personales, no inventar horarios ni reglas del lugar, honestidad si preguntan en serio si es una IA).
  - Cualquier error → `{ error, fallback: true }` y el navegador responde con el guion.
- **Navegador:** `src/api.ts` con `askAvatar(instance, history)` (nunca lanza error; devuelve la respuesta de IA o `{ source: 'guion', reason }`) y `track()` para métricas. Ya se envían `sesion_iniciada` y `pajaro_aparecio`; `conversacion_completada` y `conversacion_abandonada` (con `turnos` y `modo`) se conectan en la T10. `?nometrics=1` apaga las métricas; con `?debug=1` van marcadas como `debug` para filtrarlas. En GitHub Pages no hay `/api`: la primera respuesta 404/405 apaga las métricas de esa visita y el chat usa el guion.
- `vite.config.ts`: en desarrollo `/api` se reenvía a `localhost:7071`. `public/staticwebapp.config.json`: runtime `node:22`, cabeceras de privacidad y tipos MIME de `.glb` y `.wasm`.
- **Cambio respecto de la T02:** el plan gratuito de Static Web Apps no admite una Function App propia (Flex Consumption), solo funciones administradas. Se usan esas: mismo costo (US$0) y se publican junto con el sitio.

## Cómo probar (T06)
1. En el Mac: `cd ~/avatares-webar/api && npm install && npm test` → deben pasar 14 pruebas.
2. Con la clave real (opcional antes de Azure): seguir "Probar en el Mac" de `api/README.md`.
3. En Azure (lo hace Isaías, ~30 min): crear el Static Web App (plan Free) conectado a la rama `feature/webar`, con *App location* `/`, *Api location* `api` y *Output location* `dist`; luego agregar `ANTHROPIC_API_KEY` y, si se quiere ver métricas, crear un Application Insights y pegar su connection string en `APPLICATIONINSIGHTS_CONNECTION_STRING`.

## T05 — modelo GLB con esqueleto y aleteo (10-dic)
- Modelo: `public/avatars/martin-pescador/T05_martin-pescador-aleteo-movil_v2.glb` (0,55 MB, 48.526 triángulos, textura 1024, Draco). Martín pescador grande (*Megaceryle torquata*), modelo de Pedro Pablo Mora. Esqueleto de 11 huesos (`raiz > pecho > cuello > cabeza`, `raiz > cola`, `pecho > ala_brazo > ala_antebrazo > ala_mano` .L/.R); sin huesos de pico, patas ni párpados. Una animación: `aleteo_camara_lenta` (8 s, 2 ciclos de 4 s, en cámara lenta a propósito).
- **El modelo v1 ("Móvil 1K") no estaba en el repo** ni en la rama: no quedó copia de respaldo. Si Isaías lo tiene, se agrega en la misma carpeta.
- Decodificador Draco en `public/draco/` (copiado de three 0.170, solo WASM): se sirve desde la propia app, sin CDN, para que funcione sin red cuando esté la PWA.
- `src/avatar/GltfAvatar.ts`: carga el `.glb` (con Draco), crea un `AnimationMixer` y busca los clips por nombre: `vuelo_aleteo` (o `aleteo_camara_lenta`), `vuelo_planeo`, `llegada`, `saludo`, `hablar`, `pensar`, `parpadeo` y `despedida`. Si un clip no existe, usa el movimiento simulado. Capas: `root` (seguimiento e inclinación en las curvas) > `motion` (vaivén, sacudón al saludar, cabeceo al hablar) > `container` (escala y giro; no se toca el SkinnedMesh) > `offset` (centrado sobre la envolvente del aleteo) > modelo.
  - **Aleteo:** `timeScale = flapSpeed`, hasta +50 % cuando te persigue y +60 % al saludar.
  - **Pensar:** ladea el hueso `cabeza` encima del clip. **Hablar:** cabecea la cabeza y un poco el cuerpo (aún no hay pico animado).
  - **Despedida:** sin clip `despedida`, se aleja planeando si el `.glb` trae `vuelo_planeo`.
- `src/avatar/createAvatar.ts`: elige el avatar según `avatar.type` de la instancia (`gltf` o `procedural-kingfisher`). Si el `.glb` no carga, usa el procedural. El modelo se descarga mientras se lee la pantalla de inicio.
- `public/instances/demo.json` (nuevo, `schemaVersion: 1`, **sin coordenadas**): avatar `gltf` con `lengthMeters: 0.3`, `yawOffsetDeg: 45`, `flapSpeed: 3`, `distance: 0.85`. Sin punto fijado, el aviso dice que hay que fijarlo con `?debug=1` → "Fijar punto aquí".
- Modo `?debug=1` con GLB: deslizadores **Aleteo** (`flapSpeed`, 0,5–8) y **Giro** (`yawOffsetDeg`, −180° a 180°), y una línea en el panel con los valores actuales. No se guardan: hay que anotarlos y pasarlos al JSON.
- Vista previa de escritorio: `http://localhost:5174/preview.html?i=demo` (además `&yaw=`, `&flap=`, `&size=`, `&still=1`, `&think=1`, `&talk=1`).
- **PWA:** aún no existe (es el paso 7, T19). Cuando se haga, el precache debe incluir el `.glb`, `public/draco/*` y el JSON de la instancia.
- Medido en el Mac: el modelo se carga y prepara en ~80 ms. El bundle de JS pasa a 637 kB (166 kB gzip) por `GLTFLoader` y `DRACOLoader`.

## T05 — modelo liviano v3 sin animación (14-dic)
- Modelo: `public/models/T05_martin-pescador-liviano_v3.glb`. Malla rígida: sin esqueleto ni animaciones, alas extendidas en planeo. Medido en el archivo: **2,2 MB, sin Draco**, 24.334 triángulos y texturas de color 2048, normales 1024 y rugosidad 512 (el encargo decía 1,4 MB, Draco y textura 1024).
- `demo.json` apunta al v3 con `yawOffsetDeg: 20` (de frente al usuario, con el pico apenas de perfil; con 0° el pico apunta a la cámara y no se ve) y `lengthMeters: 0.3`. El v2 sigue en el repo.
- **Volver al v2:** en `public/instances/demo.json`, `"model": "avatars/martin-pescador/T05_martin-pescador-aleteo-movil_v2.glb"` y `"yawOffsetDeg": 45`.
- `GltfAvatar` sin clips: no falla. Se mueve el cuerpo entero (vaivén vertical y leve balanceo de alas y cabeceo), sin aleteo. Al pensar, como no hay hueso `cabeza`, se ladea el cuerpo; al hablar, cabecea el cuerpo. En el modo debug se oculta el deslizador de aleteo y el panel dice "sin animación".

## Cómo probar (T05)
1. Abre en el iPhone `https://isconnei.github.io/AR-HelloWorld/?i=demo&debug=1` (o `https://<IP-del-Mac>:5173/?i=demo&debug=1` con `npm run dev`) y toca "Comenzar".
2. Toca **Simular dentro** (o **Fijar punto aquí**): el martín pescador llega volando, de tres cuartos, aleteando en bucle.
3. Mira la primera línea del panel: **FPS 30 o más** (meta en el iPhone SE). La segunda línea dice "Modelo GLB · aleteo ×3.00 · giro 45° · 0.30 m".
4. Mueve **Aleteo** hasta que el ritmo se vea natural, y **Giro** hasta el ángulo que más te guste. Anota los dos valores.
5. Gira el teléfono: al perseguirte aletea más rápido; quieto frente a ti vuelve a tu valor. Prueba **Saludar** (sacudón y aleteo rápido), **Hablar** (cabeceo) y **Pensar** (ladea la cabeza).

## Paso 1 — qué hay
- `npm run dev` levanta Vite con HTTPS (certificado autofirmado de `@vitejs/plugin-basic-ssl`) y `--host`, para abrirlo desde el iPhone en la misma red.
- `index.html`: vídeo de cámara (`playsinline muted autoplay`), canvas de three.js transparente encima, pantalla de inicio, pantalla de error y panel de debug.
- `src/permissions.ts`: pide **movimiento → cámara → ubicación**. El permiso de movimiento de iOS se pide como primera instrucción del clic en "Comenzar" (antes de cualquier `await`), que es lo que exige Safari. Si se deniega algo, se muestran instrucciones concretas para iOS o Android en lugar de una pantalla en blanco.
- `src/scene.ts`: renderer three.js transparente, cámara virtual con FOV configurable, luz hemisférica + direccional, sin sombras, densidad de píxeles limitada a 2× y bucle de animación con contador de FPS.
- `src/config.ts`: parámetros de URL: `?debug=1` (panel de estado), `?fov=63` (FOV vertical de la cámara virtual), `?i=<instancia>` (para el paso 4).
- Línea de privacidad en la pantalla de inicio. La ubicación solo se lee en el teléfono.

## Publicación de prueba en GitHub Pages
- Decisión (Isaías, 2026-11-27): publicar la app web en **GitHub Pages** para probar con un link HTTPS real, sin el Mac ni el aviso de certificado.
- Desde el 02-dic el hosting del proyecto es **Azure Static Web Apps (plan gratuito)**. GitHub Pages queda solo como entorno de prueba mientras tanto (por ejemplo, para el hito T09 si Azure aún no está listo). Cuando el sitio esté en Azure, se puede desactivar.
- `.github/workflows/pages.yml`: con cada push a `feature/webar`, GitHub Actions compila (`npm run build -- --base /<repo>/`) y publica `dist/` en `https://isconnei.github.io/AR-HelloWorld/`. También se puede lanzar a mano desde la pestaña Actions ("Run workflow").
- Requisitos en GitHub (los hace Isaías):
  1. El repo es privado: GitHub Pages gratis exige repo público (o GitHub Pro). Revisado: el historial de las tres ramas no contiene claves.
  2. Settings → Pages → Source: **GitHub Actions**.
  3. Settings → Environments → `github-pages` → Deployment branches: agregar `feature/webar` (por defecto solo deja publicar desde `main`).
- La página es pública para quien tenga el link. No contiene claves; la ubicación sigue sin salir del teléfono.

## Paso 4 — qué hay
- `public/instances/parque-el-bosque.json`: lugar, puntos de geocerca, avatar, personalidad (para el paso 6) y guion (saludo, despedida, preguntas frecuentes y respuestas de relleno, para el paso 5). **Las coordenadas del punto son provisionales** (centro de Valdivia): hay que poner las del punto real del parque.
- `src/instance.ts`: carga y valida la instancia elegida con `?i=<id>` (se descarga mientras se lee la pantalla de inicio). Si no existe, muestra un mensaje amable.
- `src/geofence.ts`: `watchPosition` + distancia con haversine al punto más cercano. Para que el GPS no haga aparecer y desaparecer al pájaro en el borde:
  - **Entrar:** distancia ≤ radio + mín(precisión/2, 15 m).
  - **Salir:** distancia > radio + 15 m, con precisión de ±60 m o mejor, durante 8 s seguidos.
- Llegada: el pájaro llega volando desde un lado y saluda. Despedida: aletazo y se aleja volando hacia un lado y hacia arriba; a los 2,6 s desaparece.
- Mientras estás fuera, un aviso abajo dice dónde está el pájaro y cuánto falta ("Te faltan unos 230 m para llegar"); sin GPS, "Buscando tu ubicación…".
- La ubicación solo se usa en el teléfono: no se envía a ningún sitio.
- Modo `?debug=1`: el panel muestra el punto, la distancia, la precisión y el estado de la geocerca. Botones nuevos: **Simular dentro** (alterna), **Fijar punto aquí** (pide una lectura nueva del GPS y la guarda como punto de prueba, **solo en este teléfono**, sin escribir coordenadas en el repo y sin recargar; el radio es de 30 m o la precisión del GPS si es peor, hasta 100 m) y **Quitar punto** (vuelve a los puntos de la instancia). También se puede pasar un punto por URL: `?lat=…&lon=…&r=…`.

## Cómo probar (paso 4)
1. Recarga `https://<IP-del-Mac>:5173/?debug=1` en el iPhone y toca "Comenzar".
2. Como el punto provisional está lejos, el pájaro **no** aparece y abajo se ve "Martín está en Parque Urbano El Bosque · Te faltan unos … para llegar".
3. **Simular dentro** → llega volando; volver a tocarlo → se despide y se va.
4. En casa, toca **Fijar punto aquí**: el botón dice "Buscando GPS…" y luego "Fijado · r 30 m", y el pájaro llega porque estás en el centro del punto.
5. Aléjate caminando: a unos 45 m del punto (más 8 s) se despide; al volver, a unos 30–45 m según la precisión, vuelve a llegar.
6. Al terminar, **Quitar punto**.

## Paso 3 — qué hay
- `src/avatar/AvatarBody.ts`: base común de los avatares (`root`, `talking`, `thinking`, `greet()`, `update()`, `dispose()`), igual que en Unity. El seguimiento mueve `root`; el avatar anima su cuerpo dentro.
- `src/avatar/ProceduralKingfisher.ts`: port de `KingfisherAvatar.cs` en pose de **vuelo cernido** (cuerpo inclinado 25°, alas extendidas, patas recogidas, cola abierta). Animaciones: aleteo continuo (7 aletazos/s, hasta 11 cuando te persigue o saluda), el cuerpo sube con cada aletazo, vaivén lento, parpadeo, vistazos, te mira de lado con un ojo alternando, pico al hablar con cabeceo, aleteo fuerte al saludar y cabeza ladeada al pensar.
- `src/avatar/featherTextures.ts`: texturas en `<canvas>` (barrado, vetas, brillo), port de `FeatherTextures.cs`.
- `src/flight.ts` (`FlightFollower`): el objetivo es un punto delante de la cámara (inclinación limitada a ±35°). Se suavizan por separado el ángulo alrededor del usuario, la altura y la distancia con un resorte críticamente amortiguado (port de `SmoothDamp`), así vuela **en arco a tu alrededor** (no te atraviesa en un giro de 180°), sube hasta 18 cm mientras te alcanza y se ladea hacia la curva. Siempre mira al usuario. Al empezar llega volando desde un lado y saluda.
- Parámetros de URL para ajustar en terreno: `?dist=0.85` (m), `?size=1.5` (× tamaño real), `?lag=0.45` (s de retraso), `?test=1` (vuelve a mostrar los objetos del paso 2).
- Con `?debug=1` hay botones abajo: **Saludar**, **Hablar** (alterna), **Pensar** (alterna) y **Llegar** (repite la llegada).
- Vista previa en el escritorio, sin cámara ni permisos: `npm run preview:avatar` y abrir `http://localhost:5174/preview.html` (la cámara gira sola; `?still=1`, `?talk=1`, `?think=1`).

## Cómo probar (paso 3)
1. Con `npm run dev` corriendo, recarga en Safari del iPhone `https://<IP-del-Mac>:5173/?debug=1` y toca "Comenzar".
2. El martín pescador llega volando desde un lado, saluda aleteando fuerte y se queda flotando delante, a unos 85 cm, aleteando.
3. Gira el teléfono a un lado: el pájaro tarda medio segundo, vuela en arco subiendo un poco, inclinado hacia la curva, y vuelve a ponerse delante.
4. Date media vuelta rápido: debe rodearte por arriba, no pasar a través.
5. Prueba los botones Saludar, Hablar y Pensar.
6. Mira los FPS en el panel: la meta es 30 o más.

## Paso 2 — qué hay
- `src/orientation.ts` (`DeviceOrientationTracker`): convierte `alpha`, `beta` y `gamma` en un cuaternión con la misma fórmula del antiguo `DeviceOrientationControls` de three.js (Euler `YXZ` + giro de −90° en X + compensación del ángulo de pantalla) y lo suaviza con `slerp` amortiguado (`smoothing = 18`) para quitar el temblor sin añadir retraso visible.
- `src/testObjects.ts`: cubo de colores a 1 m delante de donde mirabas al empezar, tres esferas a 90° (roja), 180° (amarilla) y 270° (verde), y una cuadrícula en el suelo 1,4 m por debajo del teléfono. Se colocan con la primera lectura válida del giroscopio.
- El panel `?debug=1` muestra además las lecturas por segundo del giroscopio y los ángulos α, β, γ.

## Cómo probar (paso 2)
1. Con `npm run dev` corriendo, abre en Safari del iPhone `https://<IP-del-Mac>:5173/?debug=1` (o recarga la página si ya estaba abierta) y toca "Comenzar".
2. Debe aparecer un cubo de colores girando lentamente a 1 m delante y una cuadrícula blanca en el suelo.
3. Gira el teléfono a izquierda y derecha, arriba y abajo: el cubo y la cuadrícula deben quedarse en su sitio respecto a la habitación, sin temblar.
4. Date una vuelta completa: verás la esfera roja a tu derecha (90°), la amarilla detrás (180°), la verde a tu izquierda (270°) y vuelves al cubo.
5. Es normal que, en varios minutos, el cubo se desplace unos grados: el giroscopio acumula deriva (no hay brújula ni anclaje). Para el pájaro no importa, porque te sigue.

## Cómo probar (paso 1)
1. En el Mac: `npm run dev` dentro de esta carpeta. Muestra una dirección `https://<IP-del-Mac>:5173/`.
2. El iPhone y el Mac deben estar en la misma red (o el Mac conectado al hotspot del iPhone).
3. En Safari del iPhone, abre `https://<IP-del-Mac>:5173/?debug=1`. Safari avisa de que el certificado no es de confianza: "Mostrar detalles" > "visitar este sitio web".
4. Toca "Comenzar" y acepta movimiento, cámara y ubicación.
5. Debe verse la cámara trasera a pantalla completa y, arriba a la izquierda, el panel de debug con FPS, permisos y precisión del GPS.

## Problemas abiertos
- **Coordenadas del lugar del piloto**: pasan a enero (T23: reunión con la organización y visita con medición GPS). `parque-el-bosque.json` tiene coordenadas provisionales (centro de Valdivia, no son de la casa de Isaías).
- **Ajustes de T07 por la actualización del 02-dic** (pendientes): instancia `demo` publicada sin coordenadas, modo `/?i=demo&setup=1` con "Fijar punto aquí", `schemaVersion` e ids estables en el JSON.
- **Prueba en terreno del paso 4** en iPhone y Android, incluido el arreglo de "Fijar punto aquí" en Android (01-dic).
- **T05:** probar el v3 en el iPhone SE (FPS, giro, tamaño) y decidir entre v2 y v3. El v3 pesa 2,2 MB sin Draco y con textura de color de 2048: se puede comprimir si hace falta. Falta el modelo v1 "Móvil 1K" como respaldo (no está en el repo). El precache del `.glb` y de `public/draco/` queda para la PWA (T19).
- Observación de la prueba: el GPS dio ±54 m en interiores. La geocerca tolera la imprecisión (histéresis y radio ajustado a la precisión al fijar el punto).

## Historial
- 2026-11-27 · Claude Code: repo creado; paso 1 (esqueleto, HTTPS local, permisos, cámara de fondo).
- 2026-11-27 · Isaías: paso 1 probado en iPhone SE — cámara a pantalla completa, permisos ok, 60 FPS, vídeo 720×1280, GPS ±54 m en interiores.
- 2026-11-27 · Claude Code: paso 2 (orientación con el giroscopio, cubo y cuadrícula de prueba).
- 2026-11-27 · Isaías: paso 2 probado en iPhone SE — todo funciona.
- 2026-11-27 · Claude Code: el código se sube a la rama `feature/webar` de `isconnei/AR-HelloWorld`.
- 2026-11-27 · Claude Code: paso 3 (martín pescador procedural en vuelo cernido y seguimiento en arco), probado en la vista previa de escritorio.
- 2026-11-27 · Isaías: paso 3 probado en iPhone SE — OK.
- 2026-11-27 · Claude Code: paso 4 (JSON de instancia, geocerca con histéresis, llegada y despedida, aviso de distancia, herramientas de debug).
- 2026-11-27 · Claude Code: flujo de GitHub Actions para publicar en GitHub Pages (decisión de Isaías).
- 2026-12-01 · Isaías: "Fijar punto aquí" no funcionaba en Android. Claude Code: ahora pide una lectura nueva del GPS, ajusta el radio a la precisión, no recarga la página y avisa en el propio botón (sin `alert()`).
- 2026-12-02 · Isaías: actualización de alcance (demo en casa, sin base de datos, modo `setup=1`, IA por instancia con Haiku 5.5, métricas anónimas, Azure SWA gratuito, IDs de la Gantt). Claude Code: `CLAUDE.md` y `AVANCES.md` actualizados.
- 2026-12-10 · Claude Code: T05 — `GltfAvatar` con `AnimationMixer` y clips por nombre, modelo `T05_martin-pescador-aleteo-movil_v2.glb` con Draco, instancia `demo` sin coordenadas apuntando al modelo, deslizadores de aleteo y giro en el modo debug. Probado en la vista previa de escritorio.
- 2026-12-10 · Claude: T06 — esquema JSON de instancias v1 con validación en el build, funciones `/api/chat` (Claude Haiku 5.5 con límites y respaldo de guion) y `/api/event` (métricas anónimas), cliente `src/api.ts`. 14 pruebas automáticas pasan. Falta la parte de Azure y conectarlo al chat de la T10.
- 2026-12-14 · Claude Code: T05 — modelo liviano v3 (rígido, sin animación) en `public/models/`; `demo` lo usa con giro 20°. `GltfAvatar` funciona sin clips con vaivén y balanceo del cuerpo. El v2 queda en el repo.

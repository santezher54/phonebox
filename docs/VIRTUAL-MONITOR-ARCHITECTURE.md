# Monitor virtual integrado en PhoneBox (prototipo X11)

Esta implementación extiende el proyecto existente; conserva emparejamiento, permisos, TLS y los enlaces LAN, Tailscale y USB. El modo espejo sigue disponible. La extensión necesita que X11 tenga un backend compatible preparado en el anfitrión. El código no instala ni carga controladores.

## Arquitectura

```mermaid
flowchart LR
  A[Android: widget remote-desktop] --> S[DesktopSession: sesión y generación]
  A --> V[DesktopVideo: WebM o fMP4 / MSE]
  S --> P[Proxy Android / AgentLink con TLS fijado]
  V --> P
  P --> T[Transporte existente: LAN / Tailscale / adb reverse]
  T --> R[RequestGate + permisos PhoneBox]
  R --> M[VirtualMonitorSessions]
  R --> D[RemoteDesktop: captura e input]
  M --> W[Worker privado Python JSON-lines]
  W --> X[XRandR / salida existente / EVDI preparado]
  X --> D
  D --> E[GStreamer VP8 / FFmpeg H264 opcional]
  D --> I[xdotool: coordenadas X11]
```

| Se reutiliza | Se añade o amplía |
| --- | --- |
| Emparejamiento QR, autorización, permisos compartir/controlar | Permiso local `allowVirtualMonitor` y selección de backend |
| AgentLink, TLS fijado, proxy de WebView y adb reverse | Cabecera privada de sesión y ruta `/api/desktop/session` |
| Widget de escritorio, zoom, ajuste de imagen y gestos | Sesiones, modo extender, resolución, posición, rotación y refresco |
| Captura X11 por región, VP8/WebM y fallback de imágenes | Generación de topología, secuencias de entrada y plan FFmpeg H264 |
| Servicio y configuración PhoneBox | Supervisor de leases y worker por sesión con limpieza |

Los módulos principales son `agent/PhoneBox.Agent/VirtualMonitorSessions.cs`, `Unix/VirtualMonitorWorker.py`, `RemoteDesktop.cs`, `DesktopEncoding.cs` y `android/app/src/main/assets/www/widgets/desktop-session.js`. El worker se incorpora como recurso del agente; no abre sockets. El vídeo viaja por el HTTP autenticado existente, sin puerto adicional.

## Backends de pantalla

La selección se hace desde la configuración del widget en el anfitrión. El teléfono no puede proporcionar comandos, rutas de ejecutables ni argumentos arbitrarios.

* **mirror:** adopta la pantalla elegida; no cambia su modo ni la apaga al cerrar.
* **extend / existing:** adopta una salida secundaria ya activa. No es propietario de ella y no permite reconfigurarla ni apagarla.
* **extend / evdi:** requiere EVDI cargado y reconocido por X11, y el helper en `~/.local/share/PhoneBox/monitor/phonebox-monitor`. Inicia el helper y configura la salida DVI nueva. Se rechaza si el backend no está preparado. El instalador de prueba independiente de `extras/monitor-trial/` no se ejecuta automáticamente.
* **extend / randr:** opción avanzada que exige configurar localmente el nombre exacto de una salida DP/HDMI desconectada. Que una salida exista no significa que la GPU acepte activarla sin un monitor físico.

Se admiten presets 1280×720, 1920×1080, 2560×1440 y 3840×2160; 30/60 Hz; derecha, izquierda, arriba, abajo o superpuesta; rotación normal, izquierda, derecha o invertida. XRandR puede rechazarlos según el controlador. Una petición aceptada devuelve la geometría real que X11 confirmó.

En esta laptop, la salida DP desconectada rechazó la extensión en la prueba previa. La prueba de EVDI del 10 de diciembre de 2026 creó una salida de 1280×720 a la derecha durante 20 segundos; la pantalla física conservó la imagen, confirmado por el usuario. La salida se retiró al cerrar el worker. Esta validación cubre un arranque de prueba, no habilita el controlador permanentemente ni certifica otros modos. VKMS no se utiliza: la prueba anterior dejó la pantalla física negra. Tener NVIDIA disponible tampoco garantiza un monitor virtual utilizable.

## Captura, calidad y entrada

La captura selecciona exclusivamente el rectángulo X11 de la salida solicitada. El identificador, la generación y el token vinculan vídeo y entrada con esa sesión. Una reconfiguración invalida primero la generación anterior y bloquea la entrada mientras XRandR aplica el cambio. El cliente reinicia el vídeo con la geometría confirmada. Las coordenadas normalizadas se transforman incluyendo el offset del monitor; no se utiliza el origen del monitor principal para una sesión extendida.

Desde 0.11.12, el modo automático prefiere H264 cuando FFmpeg y MSE están disponibles; elige NVENC solo después de una prueba real de codificación de un cuadro. VP8/WebM por GStreamer sigue disponible como alternativa. FFmpeg es opcional: `libx264` con `ultrafast`/`zerolatency`, o `h264_nvenc` explícito con `p1`/`ull`, sin B frames, y salida fMP4 para MSE. La existencia de FFmpeg anuncia H264; NVENC tiene además una comprobación de ejecución acotada y cacheada por proceso. La disponibilidad anunciada no valida la reproducción en un teléfono concreto. El cliente comprueba MSE y puede volver a VP8 o imágenes si falla el vídeo.

El vídeo conserva el límite actual de 1080p y hasta 30 fps, aunque el escritorio virtual tenga un modo de mayor resolución. El fallback PNG puede conservar más detalle a costa de fluidez. Elegir 60 Hz en XRandR no implica transmitir 60 fps. La latencia final depende además de captura, encoder, búfer MSE, WebView y red; este prototipo no promete una cifra de latencia.

Los gestos incluyen puntero directo, panel táctil, zoom y arrastres. Desde 0.11.9, deslizar un dedo en modo táctil desplaza el contenido de la ventana tocada; mantener al menos 350 ms antes de mover conserva el arrastre. Dos dedos desplazan el lienzo y pellizcar cambia el zoom. Los arrastres se reproducen al terminar el gesto; no hay todavía multitáctil nativo, lápiz, audio, HDR, cursor independiente por monitor ni todas las funciones de un monitor físico.

## Ciclo de vida y límites

Hay como máximo dos sesiones y una salida poseída por el servicio. El cliente renueva cada cuatro segundos; el supervisor vence la sesión tras 15 segundos y el worker tiene una guarda de 20 segundos. Cerrar el visor, cambiar de página, pasar a segundo plano, revocar permisos o detener el servicio cierra la sesión. Ante pérdida de red, la caducidad permite recuperar recursos sin depender de que llegue un mensaje de cierre.

El worker apaga únicamente su salida y elimina sus modos temporales. Intenta restaurar posiciones desplazadas si no han sido modificadas posteriormente por el usuario. Una salida adoptada se conserva. EOF y SIGTERM ejecutan la limpieza; SIGKILL, fallo de Xorg o corte eléctrico no garantizan restauración. Un diario de recuperación de huérfanos queda pendiente. Los cambios externos de geometría se detectan por sondeo, no instantáneamente.

## Plan incremental y aceptación

1. **Contrato y modo espejo:** sesiones privadas, generación, caducidad y pruebas con worker simulado. Implementado. Aceptación: ningún input con token, página, generación o secuencia incorrectos llega a X11.
2. **Topología aislada:** backends existentes/XRandR/EVDI preparado y limpieza. Implementado en el prototipo y probado con XRandR simulado. Prueba física de 20 segundos completada en este equipo a 1280×720, conservando la pantalla principal. Pendiente: aceptación desde Android y otros modos; la carga del controlador sigue limitada al arranque de prueba.
3. **Vídeo:** mantener VP8 probado y añadir planes H264 CPU/NVENC y fMP4. Implementado. Pendiente: validar FFmpeg, decodificación Android, consumo y latencia en el hardware real; FFmpeg se preparó en la carpeta de usuario de la laptop el 10 de diciembre de 2026; el ensayo local de H264/NVENC se documenta en SCREEN-PERFORMANCE.md.
4. **Cliente y control:** ajustes de monitor, gesto/input ligado a generación, cierre al abandonar el visor y transporte Android. Implementado y cubierto por pruebas de navegador; falta la aceptación de pantalla extendida real con un APK de producción nuevo.
5. **Producto:** medir latencia/fps/colas, recuperación de huérfanos, eventos XRandR, arrastre continuo y adaptación de bitrate. Pendiente. Publicar una actualización firmada solo después de estas pruebas físicas.

Ver [protocolo y ejemplos](VIRTUAL-MONITOR-PROTOCOL.md). Las pruebas se ejecutan con `python3 tools/test-virtual-monitor.py`, `dotnet test agent/PhoneBox.Agent.Tests --filter 'FullyQualifiedName~Pairing|FullyQualifiedName~RemoteDesktop|FullyQualifiedName~VirtualMonitor'` y Playwright en `tools/ui-tests`.

## Referencias primarias

* [FFmpeg: captura X11](https://ffmpeg.org/ffmpeg-devices.html#x11grab).
* [FFmpeg: contenedores MP4 fragmentados](https://ffmpeg.org/ffmpeg-formats.html#mov_002c-mp4_002c-ismv).
* [NVIDIA: FFmpeg y codificación GPU](https://docs.nvidia.com/video-technologies/video-codec-sdk/13.1/ffmpeg-with-nvidia-gpu/).
* [EVDI: módulo y configuración](https://github.com/DisplayLink/evdi/blob/main/module/README.md).

Ver [mediciones y límites de rendimiento](SCREEN-PERFORMANCE.md) para la revisión 0.11.12.

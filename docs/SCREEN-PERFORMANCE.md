# Rendimiento del visor — revisión 0.11.12

El usuario reportó congelamientos, retraso en Wi-Fi y ausencia del cursor. Estos ensayos ayudan a localizar problemas del anfitrión. **No constituyen una medición de latencia ni una aceptación en Android por Wi-Fi.** La validación con el teléfono sigue pendiente.

## Mediciones locales del 10 de diciembre de 2026

Equipo: Linux Mint X11, monitor virtual EVDI 1280×720 y RTX 3050 Laptop. Las pruebas conservaron el monitor físico. Se cerraron las sesiones, procesos y conexiones temporales al terminar.

| Ensayo | Resultado |
| --- | --- |
| Captura anterior, proceso nuevo por imagen, cinco muestras por calidad | Mediana de 466 ms en PNG nativo, 335 ms en JPEG equilibrado y 408 ms en económico. Son muestras de ejecución, sin tiempo de red ni pausa del visor. |
| Captura nueva, región X11 y proceso persistente, JPEG equilibrado, 60 s | 454 imágenes, 7,6 fps incluyendo una pausa de 40 ms; mediana de captura/IPC 95,6 ms y p95 137,5 ms. Sin errores. RSS observado entre 22.292 y 22.340 KiB. |
| Vídeo VP8 sintético de referencia, navegador local, 60 s | 1.801 cuadros totales y 6 perdidos. Este patrón era diferente al ensayo H264; no es una comparación controlada entre codecs. |
| H264/NVENC sintético 1280×720 a 30 fps y 3 Mbit/s, fMP4/MSE, 180 s | 5.406 cuadros totales y 1 perdido; sin errores del stream. Se enviaron unos 67,8 MB. Ensayo por loopback, sin Android ni radio Wi-Fi. |
| Captura X11 del monitor virtual real + H264/NVENC + MSE local, 60 s | 1.796 cuadros y 0 perdidos; doce muestras sin error de reproducción. Fuente estática de escritorio, unos 2,5 MB. Al cerrar la prueba, el monitor volvió a desactivarse. |
| Cursor real mediante XFixes en el monitor virtual | Coincidieron los 83 píxeles opacos de referencia. El puntero se devolvió a su posición original y se cerró la sesión de prueba. |

La captura nueva evita iniciar Python y consultar XRandR mediante procesos externos en cada imagen. Usa XRRGetMonitors para localizar la salida activa y XGetImage únicamente sobre su rectángulo; el cursor XFixes se compone antes de reducir la imagen. Se rechazan salidas desconocidas, monitores lógicos sin salida y formatos de píxel no admitidos. No se captura silenciosamente el monitor principal si desaparece una salida virtual.

El worker de capturas usa stdin/stdout JSON-lines, no abre puertos, procesa una solicitud a la vez y termina al cerrar stdin o tras 15 segundos inactivo. El agente lo elimina ante cancelación/error y puede reiniciarlo en la siguiente captura. El gate existente serializa el acceso. Las respuestas grandes siguen acotadas y la autorización se comprueba antes y después de capturar.

Dependencias de la captura nativa: Python/Pillow, libX11.so.6, libXrandr.so.2 y libXfixes.so.3. El formato implementado es BGRX de 32 bits, little endian, validado en este anfitrión. Los demás formatos fallan explícitamente. Las declaraciones ABI se verificaron contra los headers de desarrollo de la distribución.

## Cambios en el flujo

- Vídeo automático: H264 si el cliente anuncia MSE compatible; NVENC solo si una prueba de codificación del agente termina correctamente. CPU y VP8 conservan sus rutas alternativas.
- Perfil inicial equilibrado: vídeo hasta 1280×720, 30 fps y 3 Mbit/s. Económico: hasta 960×540 y 1,5 Mbit/s. Nítido: hasta 1920×1080 y 6 Mbit/s. Se mantienen los controles manuales.
- VP8 usa rate control CBR y colas de captura que descartan imágenes antiguas. Las capturas JPEG equilibradas se limitan a 720p y las económicas a 540p.
- El cliente intenta volver al vídeo tras un fallo con espera creciente hasta 30 segundos; un lector sin datos durante cinco segundos se cancela y entra en recuperación.
- MSE limita el atraso dentro de su búfer; esto no equivale a medir ni garantizar latencia de extremo a extremo.
- El panel lateral indica Vídeo/Capturas/Respaldo y los fps calculados en el cliente. Transmisión y calidad tienen etiquetas visibles.
- La captura de vídeo y de imágenes incluye el cursor del anfitrión. El control táctil también muestra una marca local inmediata. El cursor real aparece únicamente cuando está dentro del monitor enviado.

FFmpeg se extrajo del paquete de la distribución a `~/.local/share/PhoneBox/tools/bin/ffmpeg`, utilizando bibliotecas ya presentes. Se guardaron su copyright y hash en la carpeta de licencias de las herramientas. No se instaló ni actualizó un controlador de GPU.

## Validación pendiente

Instalar el APK firmado y observar en el teléfono el modo activo, fps, congelamientos y calidad de control durante una sesión prolongada por Wi-Fi. Comparar movimiento real y respuesta táctil. La ruta Android incluye su proxy WebView, TLS, decodificador y red; no se presume que las métricas del navegador local se reproduzcan allí. Ajustar después de esa evidencia, conservando capturas como respaldo explícito.

La carga EVDI continúa limitada al arranque de prueba autorizado. Esta revisión no la hace permanente.

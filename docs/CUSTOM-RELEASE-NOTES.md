PhoneBox Custom 0.11.7 integra el prototipo de monitor virtual X11 en el visor Android.

- Sesiones privadas con caducidad, generación de geometría y secuencias de entrada para evitar controles desfasados.
- Selección de espejo o extensión y ajustes de resolución, refresco, posición y rotación cuando el backend del anfitrión lo permite.
- Control táctil ligado al rectángulo y offset del monitor, conservando zoom y ajuste del lienzo.
- Vídeo VP8/WebM y ruta H264 opcional con FFmpeg, libx264 o NVENC. H264 requiere validación en el hardware; no se instala FFmpeg automáticamente.
- Cierre de sesión al abandonar el visor y limpieza de la salida poseída al desconectar o caducar.

Instala el APK y el agente Linux de esta misma versión para probar las sesiones nuevas. Se conserva la identidad y firma de PhoneBox Custom, por lo que Android permite actualizar la instalación existente.

La extensión real requiere un backend compatible preparado localmente: una pantalla secundaria activa, EVDI ya cargado y reconocido por X11, o una salida XRandR que acepte el modo. Esta versión no instala ni carga controladores. En la laptop de desarrollo EVDI todavía no está activado, la salida DP desconectada rechazó la prueba anterior y VKMS continúa deshabilitado. La extensión física y H264/NVENC aún requieren pruebas reales.

Arquitectura, protocolo y límites: docs/VIRTUAL-MONITOR-ARCHITECTURE.md y docs/VIRTUAL-MONITOR-PROTOCOL.md en el repositorio.

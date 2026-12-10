PhoneBox Custom 0.11.12 aborda retraso, recuperación del vídeo y cursor invisible.

- Vídeo automático H264 cuando es compatible, con NVENC si el anfitrión supera una prueba real de codificación.
- Perfil inicial equilibrado de hasta 720p/30 fps y 3 Mbit/s para reducir carga de red. Las opciones de calidad se conservan.
- Capturas de respaldo por región X11 con un proceso persistente, evitando arrancar Python y capturar el escritorio completo en cada imagen.
- Cursor real incluido en vídeo y capturas, más una marca local visible en modo táctil.
- Recuperación de conexiones de vídeo silenciosas y reintentos después de fallos temporales.
- Etiquetas visibles de transmisión/calidad y estado con modo activo y fps en los ajustes laterales.

Ensayos locales: H264/NVENC sintético durante tres minutos cerca de 30 fps con un cuadro perdido de unos 5.400; respaldo JPEG durante un minuto a 7,6 fps. Estas cifras son del anfitrión y navegador local: todavía se debe validar la experiencia real por Wi-Fi en Android. Mediciones y límites en docs/SCREEN-PERFORMANCE.md.

Actualizar APK y agente. La firma y vinculación se conservan. La prueba de EVDI sigue siendo de un solo arranque; no se cambió a carga permanente.

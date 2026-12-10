PhoneBox Custom 0.11.10 permite completar el arranque del backend EVDI.

- El worker espera hasta ocho segundos de sondeo para descubrir la salida, en lugar de tres. En la laptop de prueba el helper tarda unos 6,5 segundos en conectarla.
- Se amplían los plazos de control a 20 segundos en el agente y 25 segundos en el visor Android.
- La detección de EVDI comprueba el directorio del módulo cargado; el archivo opcional de versión no siempre existe.
- Se conservan el scroll táctil de 0.11.9, la barra lateral y el cierre automático de las sesiones.

Prueba física completada: pantalla virtual 1280×720 a la derecha de eDP-1 durante 20 segundos. El usuario confirmó que la laptop conservó la imagen normal. Al cerrar la prueba volvió a quedar solo la pantalla principal.

Actualiza APK y agente. En la laptop de prueba la extensión se habilitará para el widget existente con EVDI como backend. El controlador se cargó por una prueba de un solo arranque; esta actualización no cambia esa prueba a carga permanente. Otros modos y la reproducción en Android aún deben comprobarse.

# PhoneBox Desktop Session Protocol v1

Las rutas heredan la autenticación de PhoneBox y los permisos del widget identificado por `page` y `widget`. Se utiliza el mismo origen que la conexión existente. LAN y Tailscale reutilizan el listener TLS (8766 por defecto, configurable). USB conserva `adb reverse`: el puerto 8765 del teléfono llega al listener TLS de loopback asignado por el host; no debe confundirse con el HTTP local 8765 del anfitrión.

## Control de sesión

`POST /api/desktop/session?page=<page>&widget=<widget>` con `Content-Type: application/json`.

```json
{"operation":"open","mode":"extend","width":1280,"height":720,"refreshHz":60,"position":"right","rotation":"normal"}
```

`mode` es `mirror` o `extend`. En espejo puede enviarse `screen`. El backend y el conector avanzado se eligen localmente en la configuración del host. Respuesta de apertura:

```json
{
  "status": {
    "version":1,"session":"<identificador opaco>","generation":1,"leaseMs":15000,
    "mode":"extend","rectangle":{"id":"DVI-I-1-1","width":1280,"height":720,"x":1920,"y":0},
    "owned":true,"codec":"vp8","transport":"webm-http","control":true
  },
  "leaseToken":"<64 caracteres hexadecimales aleatorios>"
}
```

El token se entrega una sola vez. Se conserva en memoria y se envía en `X-PhoneBox-Session`; no va en URLs, almacenamiento persistente ni registros. El servidor conserva su hash y compara en tiempo constante. El token complementa la autenticación general; no la sustituye.

Las siguientes peticiones incluyen esa cabecera y los campos `session` y `generation` en el cuerpo:

```json
{"operation":"renew","session":"<id>","generation":1}
```

Renovar cada cuatro segundos. Devuelve `status` y puede anunciar una generación nueva si cambió externamente la geometría.

```json
{"operation":"configure","session":"<id>","generation":1,"mode":"extend","width":1920,"height":1080,"refreshHz":60,"position":"right","rotation":"normal"}
```

Solo las salidas poseídas admiten configuración. Se invalida la generación anterior antes de modificar X11; la respuesta confirma la nueva generación y el rectángulo real. No reutilizar eventos ni vídeo de la generación anterior. Un fallo del backend cierra la sesión y ejecuta limpieza.

```json
{"operation":"close","session":"<id>","generation":2}
```

Cerrar devuelve `{"closed":true}`. El propietario puede cerrar incluso si se han revocado los permisos del widget. Si no llega el cierre, actúan el lease y la guarda del worker.

## Vídeo e imágenes

Con la misma cabecera privada:

```text
GET /api/desktop/stream?page=P&widget=W&screen=S&session=ID&generation=G&quality=sharp&fps=30&codec=vp8&encoder=auto
GET /api/desktop/frame?page=P&widget=W&screen=S&session=ID&generation=G&quality=sharp
```

`codec`: `vp8` (predeterminado) o `h264`. `encoder`: `auto`, `x264` o `nvenc`; para H264, `auto` utiliza CPU. Las calidades conservan los presets existentes del visor. `frame` devuelve una imagen y `stream` entrega WebM/VP8 o MP4 fragmentado/H264. Un chunk HTTP no equivale a una trama de vídeo: el demultiplexor MSE interpreta timestamps y límites del contenedor. No se encapsula vídeo en JSON ni base64.

El servidor valida permisos y sesión antes y durante el stream, limita encoders concurrentes y termina el proceso al desconectar o invalidar la sesión. La captura usa la salida concreta, su tamaño y su offset X11. El cliente debe descartar el stream anterior tras una nueva generación.

## Entrada

`POST /api/desktop/input?page=P&widget=W`, con la cabecera de sesión:

```json
{"action":"click","x":0.5,"y":0.5,"screen":"DVI-I-1-1","session":"<id>","generation":2,"seq":1}
```

Se conservan las acciones existentes del visor, incluidas `move`, `click`, `drag`, `scroll`, `key` y `text`. `drag` añade `endX`/`endY`. Las coordenadas de puntero se normalizan a `[0,1]` después de descontar bandas, zoom y desplazamiento del lienzo:

```text
X = rectangle.x + round(x * (rectangle.width  - 1))
Y = rectangle.y + round(y * (rectangle.height - 1))
```

La entrada de sesión exige `seq` estrictamente creciente. La validación, el mapeo y la inyección comparten exclusión mutua con la reconfiguración. Las acciones antiguas que modificaban topología no se aceptan dentro de una sesión; usar `configure`.

## Android y compatibilidad

WebView no expone el cuerpo POST al interceptor existente. El cliente duplica exclusivamente el JSON de control/entrada en `X-PhoneBox-Desktop-Input` como base64. El proxy limita el tamaño, reconstruye el cuerpo y solo reenvía `X-PhoneBox-Session` si tiene formato de 64 dígitos hexadecimales y la ruta pertenece a la lista de escritorio autorizada. AgentLink conserva TLS fijado y la selección LAN/USB.

Los clientes antiguos conservan las rutas de espejo sin sesión. No pueden acceder por esa vía a una salida que esté poseída por una sesión. El estado `/api/desktop/status` anuncia versión/capacidades; anunciar H264 indica que se encontró FFmpeg, no que se haya probado NVENC.

## Errores y límites

| Código | Significado |
| --- | --- |
| 400 | Petición o preset inválido; codec/encoder no reconocido |
| 403 | Permisos, token o ámbito incorrectos; generación inválida en medios/entrada; configuración no permitida |
| 409 | Backend no preparado, operación fallida, generación de control antigua o secuencia de entrada repetida |
| 410 | Sesión reconocida pero vencida/revocada durante control |
| 429 | Límite de sesiones o encoders |

Tras eliminar una sesión, su identificador deja de ser reconocido y puede responder 403. El cliente no debe inferir disponibilidad del backend a partir de un solo código ni reintentar una extensión capturando silenciosamente la pantalla principal. Una respuesta de error puede no contener JSON; los consumidores deben tolerarlo.

Límites actuales: dos sesiones, una salida poseída, cuerpos de control acotados a 8192 bytes, ocho cambios de modo por worker y presets de modo enumerados. Vídeo máximo 1080p/30 fps; el modo de escritorio y el formato transmitido son decisiones separadas.

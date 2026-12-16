# Registro de Jornada

App para que operadores registren entrada y salida, con o sin señal.

## Arrancar
    ADMIN_TOKEN=tu-clave-larga node server.js
Abre http://localhost:3000. Los operadores y máquinas se editan en `data/config.json` (se crea al primer arranque).

## Para usarla en celulares
Debe publicarse con HTTPS (Render, Railway, un VPS con Caddy, etc.). Sin HTTPS no funcionan el GPS ni el modo sin señal.
Cada operador abre la dirección una vez con señal, inicia sesión y la instala ("Agregar a pantalla de inicio").

## Foto de cada registro
Al registrar ENTRADA o SALIDA, la app abre la cámara y la foto es obligatoria.
- Se lee la hora de la foto (metadata EXIF) y se guarda junto al registro.
- La hora oficial es la del registro. La hora de la foto se usa para comparar: si difiere más de 2 minutos, o la foto no trae hora, el registro queda marcado (FOTO_DESFASE / FOTO_SIN_FECHA).
- La foto se guarda en `data/fotos/` y su huella queda dentro de la cadena, así no se puede cambiar después sin que el verificador lo detecte.
- Avisa a tus operadores: la foto es un dato personal (rostro). Inclúyela en tu aviso de privacidad.

## Auditoría
- /admin?token=...        tabla de registros, alertas y estado de la cadena
- /admin.csv?token=...    exportar a Excel
- /admin/verificar?token=...  revisa que ningún registro haya sido alterado
Los registros se guardan en `data/registros.jsonl` (solo se agrega). Respalda ese archivo.

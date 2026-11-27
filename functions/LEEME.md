# Servidor de notificaciones (preparado, SIN publicar)

Pedido de Thomas (27/11/2026): dejarlo preparado para retomarlo cuando se haga la versión
nativa (app instalable en los celus de los clientes y en las compus del box). No está
desplegado, no está conectado a nada pago y no se ejecuta.

## Qué hace `index.js`
- **alMandarAviso**: cuando el staff manda un aviso (`sedes/{sede}/avisos/{id}`), lo reparte por
  notificación push (Firebase Cloud Messaging), mail (Brevo) y WhatsApp (API de Meta).
- **recordatorios**: cada 5 minutos revisa las reservas del día y manda el recordatorio de las 8:00
  y el de 1 h 30 antes de la clase ("Tu clase es a las 19:00 · Open Box con Martín. ¡Te esperamos!").
  Respeta la preferencia `notif.antesClase` del alumno y no repite (colección `recordatorios`).

Cada canal se activa solo si están sus claves (si faltan, se saltea sin error):
| Canal | Variables | Qué hace falta |
|---|---|---|
| Push | (ninguna) | Plan Blaze; en la app, pedir el token con la clave VAPID y guardarlo en `usuarios/{uid}.tokens` (agregar `tokens` a los campos propios en firestore.rules). En la app nativa: token de FCM del SDK nativo. |
| Mail | `BREVO_API_KEY`, `MAIL_REMITENTE` | Cuenta en Brevo (gratis hasta ~300/día) con el remitente verificado. |
| WhatsApp | `WA_TOKEN`, `WA_PHONE_ID`, opcional `WA_IDIOMA` | Cuenta de WhatsApp Business (Meta), número sin WhatsApp instalado, plantillas `aviso_box` y `recordatorio_clase` aprobadas (texto en el comentario de `mandarWhatsApp`). Pago por mensaje. |
| Región | `DB_REGION` | La misma ubicación de la base Firestore. |

## Para publicarlo (cuando toque)
`npm ci` en esta carpeta, cargar las variables en `functions/.env` y `firebase deploy --only functions`.

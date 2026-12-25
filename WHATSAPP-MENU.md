# Menú de atención de WhatsApp

El menú utiliza el webhook y el proceso de respuestas del catálogo existentes. Los casos requieren la migración de soporte indicada más abajo. Se conservan las plantillas de Meta. Mantén la configuración actual del catálogo, el dominio público y las credenciales del servidor.

- «Hola» y «Ayuda» reinician la búsqueda. «Menú» conserva el evento seleccionado para preguntas de compra y pago.
- «Hablar con asesor» explica cómo abrir un caso. Si configuras `WHATSAPP_SUPPORT_EMAIL`, también se ofrece el correo como alternativa.
- Las respuestas interactivas se envían dentro de la ventana de atención existente. Ante un rechazo HTTP 400 se usa texto. Los errores de red ambiguos no se reenvían automáticamente.
- La alternativa escrita acepta «Opción 1», «Opción 2», etc. Un número solo puede representar el presupuesto.

## Verificación

Ejecuta `node -r ts-node/register/transpile-only --test tests/whatsapp/*.test.cjs` y `npx tsc --noEmit`.

En el número de prueba, envía «Hola», abre «Buscar eventos» y busca un evento publicado. Comprueba que el enlace abre la ficha correcta. Vuelve al menú y elige «Métodos de pago». Prueba «Mis entradas y QR» con la sesión cerrada y comprueba que requiere iniciar sesión. Verifica también el carrusel, la ubicación y los botones de las plantillas ya aprobadas.

## Consultas privadas desde WhatsApp

Publica primero el frontend con las rutas `/tickets/consulta/{compras,pendientes,entradas,payphone,smartpay}`. Con `ASSISTANT_PUBLIC_ENABLED=true` los mensajes enlazan a esas vistas. Si el asistente web está desactivado, los enlaces abren la pantalla habitual de entradas.

El enlace indica únicamente la categoría. El navegador solicita el inicio de sesión y consulta `POST /assistant/private/messages` con una frase fija. El servidor filtra por la cuenta autenticada. No se usa el teléfono, el consentimiento para avisos ni el enlace de atribución como prueba de identidad. No se comparten importes, identificadores de compra ni pases en el chat.

Para verificarlo, abre el mismo enlace con dos cuentas de prueba. Comprueba que solo aparecen los registros de la cuenta activa y que, al cerrar sesión, el enlace lleva al inicio de sesión. Simula también una consulta fallida y una sin resultados.

## Atención humana

Aplica `20261224170000_support_cases` con Prisma Migrate en el entorno de destino, genera el cliente Prisma y publica los dos servicios. El webhook firmado y el procesador del catálogo de WhatsApp deben estar activos. El widget web usa `NEXT_PUBLIC_ASSISTANT_ENABLED`. La atención requiere que un administrador supervise `/admin/soporte`.

- El cliente web selecciona «Hablar con asesor», inicia sesión y abre un caso en `/soporte`. La conversación anterior no se copia. El cliente puede responder y reabrir su caso en esa página.
- En WhatsApp, «Asesor:» seguido de una descripción registra un mensaje. Hay un caso activo por chat. «Mis casos» muestra los cinco más recientes con preferencia por el activo. Para consultar uno anterior escribe su código TNT completo desde el mismo chat. Después de la resolución, un nuevo mensaje con el prefijo abre otro caso. Las preguntas normales siguen llegando al asistente.
- La bandeja muestra los casos activos por prioridad. Busca el número completo para consultar también los resueltos. Toma el caso, revisa la prioridad y responde antes de resolver. «Liberar» permite que otro administrador lo tome. El historial conserva los cambios. El listado se actualiza cada 15 segundos y la conversación abierta cada 8 segundos.
- Los cobros duplicados y problemas de ingreso empiezan como urgentes. Los problemas de pago y entradas faltantes tienen prioridad alta. Las demás consultas empiezan con prioridad normal. La clasificación es orientativa y el asesor puede corregirla.
- Las respuestas de WhatsApp usan el chat de origen dentro de las 24 horas del último mensaje de soporte o consulta de estado. Si la ventana se cerró, espera un mensaje del cliente. «Aceptado por WhatsApp» indica que Meta devolvió un identificador. La entrega y lectura no se verifican. Los envíos inciertos no se repiten automáticamente. Los cambios de estado se consultan en «Mis casos».
- Los casos de WhatsApp no acreditan titularidad. Usa las consultas privadas para datos personales. Nunca solicites ni envíes un QR, contraseña o datos bancarios. El sistema almacena mensajes y destinatario de WhatsApp para atender el caso. Define una política de conservación antes de operar en producción.

### Pruebas

Ejecuta `node -r ts-node/register/transpile-only tests/support/cases.test.cjs` con `SUPPORT_TEST_DATABASE_URL` apuntando a una base PostgreSQL aislada, vacía y migrada. La prueba crea usuarios de prueba, procesa la bandeja de entrada y simula el transporte de WhatsApp. No uses una base con mensajes de clientes.

## Avisos y seguimiento automático

Aplica la migración `20261224190000_proactive_notices` después de la de soporte, genera Prisma y reinicia el backend. El proceso de `src/index.ts` revisa la cola cada 30 segundos al terminar el ciclo anterior. La web consulta la bandeja cada 20 segundos mientras está visible. Los avisos de la aplicación están en `/notifications` y en «Mis avisos» de Assistant. Para Socket.IO configura `JWT_ACCESS_SECRET` y `NEXT_PUBLIC_SOCKET_URL`. La selección del destinatario se deriva de la sesión.

### Atención al cliente

- Se avisa al equipo al recibir casos y mensajes. Los casos urgentes, los plazos vencidos y los problemas de envío se notifican a administradores. Las respuestas y resoluciones de casos web van al propietario. Los enlaces al caso requieren autenticación.
- El primer mensaje pendiente inicia un plazo de 10 minutos para urgentes, 30 minutos para prioridad alta y 2 horas para normal. Tomar el caso o consultar el estado no reinicia el plazo. Si vence, el equipo recibe una alerta y el cliente un aviso de demora. El caso permanece abierto. Si se espera una respuesta del cliente, hay un recordatorio a las 12 horas. Estos plazos son reglas internas de seguimiento y no garantizan un tiempo de respuesta.
- Para recibir alertas del equipo por WhatsApp configura `WHATSAPP_SUPPORT_ALERT_PHONE` con un número de guardia en formato internacional, solo dígitos. Tras reiniciar, desde esa línea escribe ACTIVAR SEGUIMIENTO al WhatsApp del negocio. El aviso es genérico y exige abrir el panel con permisos de administrador. Si falta el número, se mantienen los avisos del panel.

### WhatsApp y compras

- «Mis avisos» explica ACTIVAR SEGUIMIENTO y CANCELAR SEGUIMIENTO. El permiso es independiente de ACEPTO AVISOS y CANCELAR AVISOS para la confirmación de compra. Los nuevos mensajes automáticos requieren seguimiento activo, una interacción en las últimas 24 horas, `ENABLE_WHATSAPP_CATALOG_REPLIES=true`, credenciales y `NEXT_PUBLIC_APP_URL` con HTTPS. No se envían recordatorios retroactivos al cambiar permisos. La confirmación de compra conserva su flujo de plantillas anterior.
- Los pagos pendientes a partir de 5 minutos, confirmados, cancelados, rechazados y reembolsos confirmados generan avisos en la cuenta. El proceso comprueba cambios recientes desde la activación con hasta 24 horas de recuperación. WhatsApp usa solo el chat vinculado a la compra. No se incluye el importe, QR ni el nombre del cliente en los nuevos avisos automáticos.
- Hay recordatorios al entrar en los intervalos de 24 y 2 horas previos al evento publicado, para asistencias registradas hace al menos 5 minutos. Si el evento empieza en menos de dos horas, se omite el aviso de 24 horas. Se vuelve a comprobar el acceso y la fecha. También se avisan cambios de condiciones de ingreso. WhatsApp requiere una confirmación enviada vinculada a la entrada para esos avisos.
- La cola `NoticeJob` conserva claves de deduplicación. Solo un rechazo 429 se reintenta hasta dos veces. Un envío incierto queda como `unknown` para revisión. `accepted` significa aceptación por Meta, sin acreditar lectura ni entrega. `skipped` indica que no correspondía el envío externo y puede coexistir con un aviso web.
- Para verificar usa PostgreSQL aislado con ambas migraciones y `SUPPORT_TEST_DATABASE_URL`. Ejecuta `node -r ts-node/register/transpile-only --test --test-concurrency=1 tests/support/*.test.cjs tests/whatsapp/*.test.cjs`. Los transportes de WhatsApp se simulan.

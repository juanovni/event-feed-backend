# Design

## Context

| Área | Implementación observada | Cambio propuesto |
| --- | --- | --- |
| WhatsApp | `whatsapp.service.ts` envía una plantilla de registro desde asistencia. | Recibir mensajes y ubicaciones mediante Meta, conservar el contexto mínimo y entregar confirmaciones de compra. |
| Catálogo | `event.routes.ts` expone detalle por slug y búsqueda pública `/nearby` por rectángulo y fecha. Prisma ya tiene ciudad, lugar, latitud, longitud y tipos de entrada. | Reutilizar criterios de publicación y vigencia, combinar filtros y ordenar resultados por distancia cuando haya coordenadas. |
| Checkout | `/api/payments/quote`, `prepare` y `confirm` requieren autenticación. `Ticket` y `AdmissionPass` referencian a `User`. | Reusar la autenticación y conservar la selección y el origen durante el inicio de sesión o registro. La compra y sus entradas conservan el propietario por `userId`. |
| Pago y entradas | `payment.service.ts` reserva stock en Prisma, verifica PayPhone y finaliza el intento en una transacción. La página Next.js `/payments/response` envía los identificadores a la confirmación autenticada. | Procesar el retorno de PayPhone en servidor y persistir la entrega a WhatsApp al confirmar la compra. |

## Goals / Non-Goals

**Goals**

- Extender el flujo web desde el detalle del evento y mantener una sola implementación de precios, inventario, pago, emisión y liquidación.
- Separar los permisos de navegación pública, checkout y acceso a entradas.

**Non-Goals**

- El asistente se limita a interpretar consultas y recuperar resultados. El comprador autoriza la compra desde el sitio web.
- El MVP usa las coordenadas de Prisma y PostgreSQL. Redis y PostGIS quedan para cuando se justifiquen por carga o cobertura.

## Decisions

1. **Recepción durable.** Añadir webhook de Meta en Express con verificación de suscripción y firma sobre el cuerpo original. Persistir los identificadores únicos antes de responder y procesar con un worker respaldado por PostgreSQL. Guardar filtros y la selección actual por contacto, con expiración. Reutilizar el servicio saliente de WhatsApp y persistir identificadores de entrega y estados.
2. **Búsqueda estructurada.** El asistente interpreta el texto como filtros validados y llama a la búsqueda del catálogo. Usar ciudad y recinto para coincidencia textual, pedir ciudad si una dirección es ambigua y geocodificar direcciones mediante un adaptador. Para GPS o direcciones resueltas, aplicar un rectángulo de preselección y filtrar por distancia real. Excluir eventos sin coordenadas de esa consulta y permitir búsqueda por ciudad. Resolver fechas en la zona del mercado inicial, Ecuador continental, y comparar presupuestos con cotizaciones de entradas disponibles en la moneda solicitada.
3. **Reutilizar el detalle web.** Compartir el slug con un token opaco y efímero asociado al evento y al chat emisor. Guardar su hash, canjearlo al iniciar el checkout para que las vistas previas no lo consuman y limpiar la URL. Guardar en servidor el contexto de evento, tipo de entrada, cantidad y origen durante el login o registro. Revalidar precio y stock al volver. Guardar el canal al preparar la compra y el `userId` de la cuenta autenticada como propietario. Un enlace válido del asistente da origen `WHATSAPP`. El enlace público da origen `WEB`, incluso si circuló por chat. La atribución de promotor se valida por separado.
4. **Confirmación y entrega.** Recibir el retorno de PayPhone en una ruta de servidor antes de mostrar la pantalla de resultado. Validar el intento y confirmar con PayPhone. La [documentación del Botón de Pago](https://docs.payphone.app/boton-de-pago) indica una ventana de cinco minutos para confirmar. La [notificación externa](https://docs.payphone.app/notificacion-externa) describe avisos sobre pagos aprobados. Validar en un ambiente de prueba cuándo llega ese aviso y qué mecanismo permite confirmar a tiempo si el navegador nunca entrega el retorno. Hacer de esa prueba una condición de activación del canal. Tratar toda notificación como señal para consultar al proveedor. Guardar la entrega pendiente en la transacción que confirma el pago y despacharla con reintentos y deduplicación. Con `ENABLE_WHATSAPP_AUTO_CONFIRMATION=true`, preguntar por el permiso en el chat que recibe el enlace. Guardar aceptación y revocación desde el webhook firmado, y asociar el permiso vigente al preparar la compra. En el despacho, comprobar la misma aceptación y una ventana abierta de 24 horas desde el último mensaje del destinatario. Enviar texto sin datos de compra ni plantilla. El enlace reenviado conserva el canal y los datos de la compra permanecen en la cuenta del comprador. El flujo anterior queda disponible fuera del piloto. «Ver mis entradas» abre el historial protegido por cuenta. Mostrar el resultado en la web y, para el flujo de WhatsApp, el enlace de regreso al chat.
5. **Reservas y estados.** La sesión para elegir entradas tiene una vigencia distinta de la reserva creada al preparar el pago. Hacer la preparación idempotente por sesión e intento y reutilizar el stock ya reservado durante un reintento. Liberar la reserva una vez al constatar cancelación, reverso o expiración definitiva del proveedor. Una respuesta ambigua mantiene el intento pendiente de conciliación. Las compras pagadas conservan la liquidación y la emisión de entradas existentes.

## Risks / Trade-offs

- **Dependencia del retorno de PayPhone** → Probar cierre de navegador antes del retorno y después de recibirlo. Si el aviso llega solo después de Confirm, validar un mecanismo de consulta independiente antes de activar el canal.
- **Duplicados o fallos de entrega** → Unicidad por mensaje entrante, intento de pago y confirmación saliente lógica. Registrar respuestas ambiguas de Meta para evitar reenvíos automáticos indistinguibles.
- **Exposición de datos personales** → Limitar retención de conversación y ubicación, redactar teléfonos y tokens en registros y exigir verificación antes de exponer entradas. Enviar únicamente la dirección necesaria al geocodificador y los filtros necesarios al componente de interpretación.
- **Cobertura de coordenadas** → Ofrecer búsqueda textual si una dirección no se resuelve o faltan coordenadas en el catálogo.
- **Restricciones de envío de Meta** → Validar plantilla transaccional y disponibilidad de la ventana de atención antes de producción. El acceso web autorizado también está disponible durante fallos de entrega.

## Migration Plan

1. Aplicar migraciones aditivas para contexto de checkout, origen de compra y procesamiento de mensajes. Mantener lectura compatible de compras existentes.
2. Desplegar backend y frontend con el canal inactivo. Validar si el número de la cuenta de WhatsApp Business existente se puede reutilizar para el piloto. Comprobar administración de la cuenta, identidad pública, vigencia y permisos del token, suscripción del webhook y plantilla transaccional. Configurar el dominio de retorno y las credenciales de prueba mediante los secretos del entorno.
3. Activar un piloto tras verificar la confirmación sin retorno del navegador, la entrega de entradas y la regresión del checkout web.
4. Si es necesario revertir la activación, deshabilitar sesiones nuevas y mantener confirmación, conciliación y entregas de compras iniciadas.

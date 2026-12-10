# Tasks

## 1. Integración con proveedores

- [ ] 1.1 Probar el Botón de Pago de PayPhone con retorno normal y cierre del navegador antes y después del retorno. Documentar el mecanismo disponible para confirmar a tiempo sin retorno y comprobar que concilia aprobaciones, cancelaciones y reversos antes de habilitar el canal.
- [ ] 1.2 Validar la cuenta de Meta existente para el piloto o usar un número de prueba. Comprobar identidad pública, permisos del token, suscripción del webhook y plantilla transaccional. Verificar recepción de un mensaje de texto, ubicación y estados de entrega, y documentar las variables de configuración.

## 2. Conversación y catálogo

- [x] 2.1 Incorporar el webhook firmado y procesamiento persistente. Verificar que firmas inválidas se rechazan y que el mismo mensaje recibido dos veces se procesa una sola vez.
- [ ] 2.2 Compartir la consulta de catálogo y adaptar filtros de nombre, ciudad, barrio, fecha, categoría, presupuesto y distancia. Verificar eventos borrador, fechas pasadas, entradas agotadas, direcciones ambiguas y coincidencias fuera del radio.
- [x] 2.3 Implementar interpretación en español, selección de resultados y seguimiento de filtros por contacto. Verificar en el número de prueba una conversación por texto y otra con ubicación compartida.

## 3. Detalle y compra con cuenta

- [x] 3.1 Agregar enlaces efímeros y origen validado en servidor. Verificar migración, expiración y clasificación del enlace del asistente frente al enlace público.
- [ ] 3.2 Integrar el enlace en el detalle de Next.js y reutilizar el checkout autenticado. Verificar que login y registro retoman evento, tipo, cantidad y origen, que la vista previa no consume el enlace y que los cambios de precio o stock se revalidan.
- [x] 3.3 Reutilizar la preparación de pago con una clave de idempotencia vinculada al intento. Verificar doble clic, fallo de preparación y concurrencia por la última entrada.

## 4. Confirmación y entradas

- [ ] 4.1 Implementar el retorno en servidor y la conciliación validada con PayPhone. Verificar importe y moneda incorrectos, solicitudes repetidas y liberación única de stock ante un estado definitivo.
- [x] 4.2 Vincular la compra al chat verificado y despachar la confirmación tras verificar el pago. Probar un enlace reenviado, reintentos, caída de Meta y plantilla fuera de la ventana de atención.
- [ ] 4.3 Añadir pantalla de resultado, botón Volver a WhatsApp y enlace a «Mis entradas» de la cuenta compradora. Verificar que un enlace reenviado no expone la compra ni los QR.

- [x] 4.4 Pedir consentimiento en el chat y enviar un aviso genérico al confirmar el pago dentro de 24 horas. Conservar la atribución con o sin aviso.
- [ ] 4.5 Probar el aviso automático con el número piloto, incluyendo revocación, vencimiento y una compra sin consentimiento.

## 5. Verificación del piloto

- [ ] 5.1 Ejecutar un recorrido móvil desde una dirección en WhatsApp hasta el detalle, pago, confirmación y retorno al chat. Repetir con cancelación y con cierre del navegador antes del retorno.
- [ ] 5.2 Comparar una compra confirmada por enlace del asistente y otra por enlace público, con sus canales, historial, precios, atribución a promotores y liquidación. Desactivar el canal durante una compra de prueba y comprobar que la confirmación pendiente se procesa.

## Evidencia de pruebas manuales confirmadas

| Tareas | Prueba | Resultado observado |
| --- | --- | --- |
| 1.2, 2.3 | Mensajes de texto y ubicación compartida en WhatsApp | El asistente respondió a texto, solicitó ubicación al recibir «Eventos cerca de mí» y devolvió un evento con distancia al recibir la ubicación. |
| 2.2, 2.3 | Ciudad, barrio y presupuesto en mensajes sucesivos | «Eventos en Guayaquil» devolvió dos eventos. «Cerca de La Aurora» devolvió Masico Hallowen. «Hasta $20» mostró ambos eventos y «Hasta $10» devolvió el mensaje de sin resultados. |
| 3.2, 5.1 | Checkout desde un enlace del asistente | Se realizó una compra de prueba de Masico Hallowen desde el detalle local conservando el parámetro `wa`. |
| 3.3 | Doble clic al iniciar el pago | El botón bloqueó el segundo clic. |
| 1.1, 4.2 | Pago de prueba con retorno y confirmación por WhatsApp | Se completó el pago de prueba y el chat recibió «Tu compra fue confirmada» con el enlace a Mis entradas. |
| 1.1, 4.1 | Cancelación con la X del formulario de PayPhone | PayPhone devolvió `id=0`. Tras el ajuste, se comprobó que el cupo reservado volvió al inventario. |
| 1.1, 5.1 | Cierre de la pestaña sin completar el pago | Masico Hallowen pasó de 39 a 38 cupos al reservar y volvió a 39 después del plazo de abandono local. |
| 5.2 | Comparación inicial de canales | Se realizaron pruebas desde un enlace del asistente y desde la web. Se confirmó que ambas aparecían en la revisión. |

| 1.2, 2.3 | Plantilla `event_recommendation` con un resultado | WhatsApp mostró la tarjeta de Masico Hallowen con imagen, lugar, fecha, hora y precio con IVA. |

| 1.2, 2.3 | Carrusel `events_carousel` con tres resultados | El chat mostró tres tarjetas de eventos con imagen y botón de compra. |
| 1.2, 4.2 | Plantilla `purchase_confirmed` tras un pago de prueba | El comprador confirmó la recepción de la plantilla después de verificar el chat y completar la compra. |

| 1.1, 4.1, 5.1 | Pago de prueba con backend detenido y retorno fallido | El intento local de Rolkss2 por $25 quedó abandonado, sin confirmación iniciada ni entradas emitidas. El intento se originó en WEB y no tuvo registro de envío por WhatsApp. El comprador confirmó que PayPhone mostró la transacción `94529658` como cancelada. |

Soporte de PayPhone indicó que, si el comprador completa el pago y TheNextTicket pierde el retorno sin confirmar la transacción, esta queda anulada. En modo prueba se confirmó la cancelación en PayPhone y la ausencia de entradas en TheNextTicket. Queda por verificar la liberación única del cupo para ese intento y repetir el escenario desde WhatsApp con el chat verificado para comprobar la ausencia de confirmación. La recuperación del cupo por abandono local ya se comprobó con el cierre antes de pagar.

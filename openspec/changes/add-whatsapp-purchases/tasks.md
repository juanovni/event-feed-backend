# Tasks

## 1. Integración con proveedores

- [ ] 1.1 Probar el Botón de Pago de PayPhone con retorno normal y cierre del navegador antes y después del retorno. Documentar el mecanismo disponible para confirmar a tiempo sin retorno y comprobar que concilia aprobaciones, cancelaciones y reversos antes de habilitar el canal.
- [ ] 1.2 Validar la cuenta de Meta existente para el piloto o usar un número de prueba. Comprobar identidad pública, permisos del token, suscripción del webhook y plantilla transaccional. Verificar recepción de un mensaje de texto, ubicación y estados de entrega, y documentar las variables de configuración.

## 2. Conversación y catálogo

- [x] 2.1 Incorporar el webhook firmado y procesamiento persistente. Verificar que firmas inválidas se rechazan y que el mismo mensaje recibido dos veces se procesa una sola vez.
- [ ] 2.2 Compartir la consulta de catálogo y adaptar filtros de nombre, ciudad, barrio, fecha, categoría, presupuesto y distancia. Verificar eventos borrador, fechas pasadas, entradas agotadas, direcciones ambiguas y coincidencias fuera del radio.
- [ ] 2.3 Implementar interpretación en español, selección de resultados y seguimiento de filtros por contacto. Verificar en el número de prueba una conversación por texto y otra con ubicación compartida.

## 3. Detalle y compra con cuenta

- [x] 3.1 Agregar enlaces efímeros y origen validado en servidor. Verificar migración, expiración y clasificación del enlace del asistente frente al enlace público.
- [ ] 3.2 Integrar el enlace en el detalle de Next.js y reutilizar el checkout autenticado. Verificar que login y registro retoman evento, tipo, cantidad y origen, que la vista previa no consume el enlace y que los cambios de precio o stock se revalidan.
- [ ] 3.3 Reutilizar la preparación de pago con una clave de idempotencia vinculada al intento. Verificar doble clic, fallo de preparación y concurrencia por la última entrada.

## 4. Confirmación y entradas

- [ ] 4.1 Implementar el retorno en servidor y la conciliación validada con PayPhone. Verificar importe y moneda incorrectos, solicitudes repetidas y liberación única de stock ante un estado definitivo.
- [x] 4.2 Vincular la compra al chat verificado y despachar la confirmación tras verificar el pago. Probar un enlace reenviado, reintentos, caída de Meta y plantilla fuera de la ventana de atención.
- [ ] 4.3 Añadir pantalla de resultado, botón Volver a WhatsApp y enlace a «Mis entradas» de la cuenta compradora. Verificar que un enlace reenviado no expone la compra ni los QR.

## 5. Verificación del piloto

- [ ] 5.1 Ejecutar un recorrido móvil desde una dirección en WhatsApp hasta el detalle, pago, confirmación y retorno al chat. Repetir con cancelación y con cierre del navegador antes del retorno.
- [ ] 5.2 Comparar una compra confirmada por enlace del asistente y otra por enlace público, con sus canales, historial, precios, atribución a promotores y liquidación. Desactivar el canal durante una compra de prueba y comprobar que la confirmación pendiente se procesa.

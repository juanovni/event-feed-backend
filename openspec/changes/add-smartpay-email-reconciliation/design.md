# Design

## Context

`Ticket` representa la compra, `TicketItem` las líneas y `PaymentAttempt` el intento único por compra. `payment.service.ts` reserva inventario y tiene transacciones para aprobar compras o liberar reservas. La preparación y confirmación actuales llaman a PayPhone. SmartPay necesita su propio ingreso y verificación con los mismos controles de inventario y habilitación.

### Evidencia del piloto de correo

Una transferencia interna real de Banco Guayaquil generó un comprobante con la misma referencia para el ordenante y el beneficiario. El organizador verificó el abono y el filtro de Gmail entregó el aviso a través del alias de Cloudflare al buzón de prueba. Del HTML se extrajeron la referencia con ceros iniciales, el importe en USD, la cuenta beneficiaria enmascarada y la fecha de la operación. El correo descargado registró SPF, DKIM y DMARC aprobados en Gmail.

El alias bancario invocó al Email Worker y los logs registraron el reenvío al buzón de prueba. En la prueba de extracción, el Worker encontró referencia, importe, cuenta beneficiaria y fecha en el correo y detectó una cabecera de autenticación. Los indicadores de presencia dejan pendiente la comparación exacta de valores y la validación del dominio autenticado.

La entrega de un correo de prueba desde el Worker al backend local mediante un túnel HTTPS respondió con HTTP 201 para un alias registrado en SmartPay. La prueba local con PostgreSQL comprobó que las entregas concurrentes de un mismo aviso bancario registran un solo movimiento. Un aviso real descargado del buzón de destino se envió dos veces directamente al backend local con el alias de la cuenta beneficiaria correcta. La primera entrega devolvió HTTP 201 y `REVIEW_REQUIRED`. El reintento devolvió HTTP 200 con el mismo identificador y `duplicate: true`. Falta correlacionar un aviso bancario en vivo con su respuesta del backend a través del Worker.

Usar una muestra anonimizada para comprobar la referencia con ceros iniciales, el importe en centavos, la cuenta enmascarada y la fecha con su zona horaria. En el Worker, leer el mensaje crudo y preservar el orden de las cabeceras para identificar los resultados agregados por Cloudflare y determinar qué dominio quedó autenticado. Conservar el reenvío a un buzón verificado durante la prueba y registrar únicamente metadatos operativos sin datos bancarios.

## Goals / Non-Goals

- Reutilizar cotización, facturación, inventario y finalización local para compras SmartPay.
- Permitir que los correos se reciban y se reprocesen independientemente del checkout.
- Mantener las llamadas y la contabilización de PayPhone limitadas a su método de pago. Los ingresos SmartPay llegan a la cuenta del organizador y deben distinguirse en los reportes de liquidación.

## Decisions

1. **Correo recibido en un dominio dedicado.** Usar un adaptador de recepción con alias opacos asignados por conexión, con Cloudflare Email Routing y un Worker como opción inicial del piloto. Validar su disponibilidad y la entrega de metadatos con un correo real antes de habilitar conexiones. Usar el destinatario SMTP aportado por el receptor y autenticar la entrega al backend. Guardar los resultados de autenticación que provea el receptor y las anomalías del reenvío. El remitente visible y el asunto se usan como datos de clasificación.
2. **Entidades separadas y trazables.** Registrar conexión bancaria, recepción de correo, movimiento normalizado y decisión de revisión. Guardar referencia como texto para preservar ceros iniciales, importe como centavos enteros, moneda y fecha normalizada. Congelar cuenta, total y vigencia al crear el intento. En SmartPay, el backend calcula el vencimiento de las nuevas reservas a 15 minutos, comunica esa duración en la cotización y devuelve el vencimiento exacto en el checkout. Aplicar unicidad al identificador de entrega y a la operación bancaria dentro de su cuenta, incluida la rotación de alias. Limitar el acceso y la retención del correo original, evitar cuerpos completos en logs y enmascarar la cuenta en vistas de revisión.
3. **Coincidencia determinista.** Calcular la sugerencia con los avisos y las referencias persistidas al consultar el caso. Así refleja ambos órdenes de llegada, las reservas vencidas y las coincidencias que aparecen después de un primer aviso. Separar avisos incompletos, comprobantes de ordenante y posibles abonos. Preservar las diferencias como motivos de revisión. Si el correo es ambiguo, exigir evidencia bancaria verificable que permita registrar el abono con los mismos criterios antes de aprobar. Usar la fecha de la operación para evaluar la ventana.
4. **Aprobación transaccional.** Incorporar un método al intento con compatibilidad para registros históricos PayPhone. En una sola transacción bloquear intento y movimiento, verificar permisos, conexión con la cuenta congelada, vigencia e inventario reservado, consumir el abono, registrar la auditoría y ejecutar la finalización local. Compartir el control de concurrencia con la liberación de reserva. La aprobación repetida devuelve el resultado existente si corresponde a la misma compra y al mismo abono.
5. **Integración con checkout y revisión.** Exponer contratos autenticados para opciones y estado de pago, reporte de referencia, configuración de conexión y decisiones de revisión. La autorización usa la titularidad del evento y de la conexión. Las vistas de checkout y revisión se integran en el frontend correspondiente.

## Risks / Trade-offs

- Reenvío que altera cabeceras o comprobante que acredita solo la instrucción → conservar su clasificación y verificar el abono en el registro bancario antes de aprobar.
- Abono que llega tras el vencimiento → conservar un caso para seguimiento del organizador. Cualquier nueva compra debe pasar por una reserva válida.
- Referencia reutilizada por el banco o colisión entre avisos → validar el identificador de operación con muestras del banco y retener colisiones para revisión.
- Diferencia en liquidación por método → revisar reportes y pruebas de regresión para excluir importes ya abonados directamente del saldo a desembolsar y aplicar las reglas de PayPhone a sus propios pagos.

## Migration Plan

1. Desplegar migración aditiva con PayPhone como método de los intentos existentes y SmartPay deshabilitado.
2. Probar un alias y un abono de prueba antes de abrir el checkout para un organizador piloto.
3. Si se suspende el piloto, deshabilitar compras nuevas y conservar el ingreso, revisión y auditoría necesarios para resolver transferencias en curso.

### Integraciones bancarias en Mis ventas

Las tarjetas de SmartPay muestran la disponibilidad de cada banco. Banco Guayaquil abre el flujo existente según el estado de sus cuentas. Banco Pichincha se muestra como Próximamente. Mis eventos enlaza al catálogo y mantiene la asociación de una cuenta activa con cada evento.

### Disponibilidad de SmartPay

La pausa por evento se guarda aparte de la conexión de destino. La preparación de pago comprueba ambos valores dentro de la transacción y conserva el destino capturado en cada reserva. El menú SmartPay da acceso a las integraciones del organizador. Se serializan las activaciones para impedir una segunda cuenta activa del mismo banco y se bloquea la baja cuando la cuenta sigue vinculada a un evento.

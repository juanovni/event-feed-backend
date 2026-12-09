# Tasks

## 1. Conexión y piloto de correo

- [x] 1.1 Agregar el método de pago y los registros SmartPay con una migración aditiva. Verificar en PostgreSQL que los intentos existentes conservan su comportamiento y que las restricciones evitan duplicados por cuenta.
- [x] 1.2 Implementar gestión de conexión y alias, activación tras prueba y deshabilitación. Verificar que cada organizador accede a sus conexiones y que una conexión en pruebas no aparece en checkout.
- [x] 1.3 Probar la recepción por el alias bancario, el reenvío al buzón de prueba y la detección de referencia, importe, cuenta beneficiaria y fecha dentro del Email Worker. Verificar los eventos de recepción, reenvío y diagnóstico sin valores bancarios en logs.
- [x] 1.4 Crear el parser de Banco Guayaquil y documentar los formatos comprobados con muestras anonimizadas. Verificar abono, comprobante del ordenante, referencia con ceros, aviso incompleto y reenvío duplicado.
- [x] 1.5 Conectar el Worker al backend y documentar el filtro de Gmail. Verificar que el backend autentica la entrega y que repetirla no duplica el movimiento.
- [x] 1.6 Validar en el Worker la procedencia del resultado de autenticación agregado por Cloudflare y el dominio autenticado. Probar que un resultado ausente o sin atribución al dominio bancario deja el aviso en revisión.

## 2. Checkout y conciliación

- [x] 2.1 Crear intentos SmartPay con la cotización y reserva existentes, congelando monto, cuenta y vencimiento. Verificar que se rechazan carritos mixtos y que una reserva vencida se libera una sola vez.
- [x] 2.2 Exponer el reporte de referencia y la consulta de estado al comprador titular, con ejemplos de los contratos. Verificar que el reporte puede reintentarse sin duplicados y sigue pendiente de revisión.
- [x] 2.3 Implementar candidatos de conciliación y motivos de revisión. Verificar coincidencia para ambos órdenes de llegada, datos divergentes, candidatos múltiples y aislamiento entre organizadores.

## 3. Revisión y habilitación de entradas

- [x] 3.1 Implementar la bandeja y las decisiones de revisión con evidencia, actor y fecha. Verificar el rechazo por permisos y que un correo ambiguo por sí solo no permite aprobar.
- [x] 3.2 Integrar el consumo transaccional del abono con la finalización y el vencimiento. Probar aprobaciones simultáneas, reintentos y una carrera entre aprobación y liberación de inventario.
- [x] 3.3 Separar en los reportes los ingresos SmartPay recibidos por el organizador. Verificar que no se incluyen en saldos a desembolsar ni se les aplican costos de PayPhone.
- [x] 3.4 Integrar en el frontend las instrucciones de transferencia, el estado del comprador y la bandeja del organizador. Verificar habilitación de entradas después de la aprobación y ausencia del método para cuentas inactivas.

## 4. Verificación integral

- [ ] 4.1 Completar un piloto con un aviso bancario real y verificación del abono por el organizador. Demostrar el flujo desde el alias hasta las entradas y verificar una compra PayPhone en paralelo.

## Métodos de pago antes de publicar

- [x] Guardar la conexión activa durante el envío a revisión y permitir configurarla desde Mis eventos. Verificar el resumen de métodos y la confirmación para continuar sin SmartPay cuando la cuenta esté pendiente.

- [x] Presentar las integraciones bancarias, reutilizar los pasos de Banco Guayaquil y enlazar el catálogo desde la configuración de pagos del evento.

- [x] Agregar el menú SmartPay, limitar las nuevas activaciones a una cuenta por banco y evitar la baja de cuentas vinculadas. Agregar la pausa por evento y aplicarla a nuevas reservas.

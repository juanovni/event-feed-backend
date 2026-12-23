## 1. P0 — Conciliación y desembolso PayPhone

- [ ] 1.1 Conciliar costos reales por evento, moneda e ID de transacción. Diferenciar coincidencias, diferencias, faltantes y filas sin correspondencia.
- [ ] 1.2 Registrar excepciones con evidencia y bloquear el desembolso hasta conciliar el corte. Distinguir retiro de PayPhone, pago al organizador y conciliación.
- [ ] 1.3 Verificar lote repetido, bloqueo y ejemplo de $11,21 con costos reales de $0,64, $0,65 y $0,66.

- [x] 1.4 Cargar el Reporte global en XLSX, mostrar una vista previa de solo lectura y verificar la aplicación y los reintentos en Chromium y PostgreSQL de QA.

## 2. P0 — Reembolsos y contracargos

- [ ] 2.1 Confirmar por contrato las responsabilidades, las reglas de reintegro de cargos y los débitos y créditos del proveedor.
- [ ] 2.2 Diseñar e implementar movimientos en centavos, estados, límites de principal, deduplicación y vínculo con compra, acceso y corte.
- [ ] 2.3 Integrar reembolsos totales y parciales, disputas, recuperación y ajustes antes y después de desembolsar. Incluir evidencia bancaria para SmartPay directo.
- [ ] 2.4 Verificar eventos duplicados, reversos superpuestos, fallos, reembolsos parciales, accesos usados y contracargos ganados o perdidos antes y después del desembolso.

## 3. P1 — Neto mínimo, precio público y desglose

- [ ] 3.1 Definir activación por evento, fórmula en centavos, impuestos, vigencia y reconfirmación de cotización.
- [ ] 3.2 Mostrar al organizador precio público, reserva de IVA, obligación de promotor y neto mínimo. Guardar el desglose histórico por venta.
- [ ] 3.3 Unificar el precio del catálogo y checkout. Mostrar cambios de precio y pedir confirmación antes del pago.
- [ ] 3.4 Mostrar neto y desembolso por compra y comisión neta administrativa. Probar paridad por medio de pago, varias unidades, gratuidad y ventas históricas.

## 4. P1 — Cobro SmartPay

- [ ] 4.1 Configurar la cuenta de TheNextTicket y confirmar con contabilidad la oportunidad de emisión de la factura electrónica.
- [x] 4.2 Implementar cortes principal y complementarios, plazo de siete días, verificación bancaria y ajustes posteriores con idempotencia.
- [x] 4.3 Verificar vencimientos, comprobantes, abonos parciales, reintentos y confirmaciones tardías en QA aislado.
- [ ] 4.4 Medir cobranza efectiva y costo de revisión durante el piloto.
- [x] 4.5 Verificar que el seeder recree la conexión ficticia con alias fijo para la tienda demo y que Chromium la muestre pendiente en SmartPay. La entrega real de correo queda fuera de esta prueba.
- [x] 4.6 Ejecutar el seeder de demo local y confirmar en Chromium el alias fijo, el estado pendiente y la ausencia de avisos bancarios.
- [x] 4.7 Probar en QA la simulación, el alta pendiente, la conservación de conexiones y el rechazo de conflictos del script SmartPay separado del seeder.

## 5. Panel administrativo de liquidaciones

- [x] 5.1 Verificar en escritorio y móvil la tabla de plazos, sus filtros, el guardado de días calendario y el diálogo de revisión.
- [x] 5.2 Publicar un corte SmartPay desde el diálogo y comprobar el saldo persistido y el reintento sin duplicados en QA aislado.
- [x] 5.3 Verificar el arrastre de XLSX, el pegado de CSV y los importes del resumen por organizador en escritorio y móvil, hasta la vista previa.
- [x] 5.4 Verificar en escritorio y móvil la búsqueda, la paginación y los estados de Ventas pagadas recientes, junto con el estilo del resumen por organizador.
- [x] 5.5 Verificar en Chromium el ID de PayPhone junto al intento de pago, la copia al portapapeles y la coincidencia al pegarlo con el costo del reporte.
- [x] 5.6 Aplicar un lote PayPhone desde la vista previa en QA y comprobar el costo confirmado, la referencia persistida y la actualización del resumen por organizador.
- [x] 5.7 Comprobar el bloqueo con conciliación incompleta y el registro de un desembolso ficticio tras conciliar todas las ventas PayPhone del evento.
- [x] 5.8 Verificar en Chromium que el evento de prueba configurado quede fuera de los plazos, el selector, las ventas recientes y los totales del panel administrativo.
- [x] 5.9 Verificar en Chromium que los eventos archivados por el seeder permanezcan en Eventos pasados y fuera de Liquidaciones tras recrearse con IDs distintos.
- [x] 5.10 Verificar los filtros de organizador, evento y fechas, el alcance operativo de la conciliación, Hoy por defecto y Limpiar filtros en escritorio y móvil.
- [x] 5.11 Verificar en escritorio y móvil el IVA, los signos y colores de las deducciones, el badge y el cuadre del resumen por organizador.
- [x] 5.12 Verificar en escritorio y móvil Comprador, identificación de facturación, búsqueda por nombre y cédula, paginación y autorización administrativa en la API aislada.

Los resultados de API, PostgreSQL y navegador se registraron en las [evidencias de QA](qa-evidence.md).

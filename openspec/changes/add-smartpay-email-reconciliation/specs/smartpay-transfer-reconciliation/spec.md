# SmartPay

## Purpose

Vincular transferencias bancarias con compras de entradas mediante notificaciones por correo y revisión del abono por el organizador.

## ADDED Requirements

### Requirement: Activación supervisada de cuentas bancarias

SmartPay SHALL asignar un alias exclusivo por conexión de Banco Guayaquil y habilitarla para recibir nuevas compras solo tras verificar el reenvío y una transferencia de prueba en la cuenta registrada.

#### Scenario: Conexión pendiente o deshabilitada

- **WHEN** la conexión sigue en pruebas o se deshabilita
- **THEN** el checkout deja de ofrecerla para nuevas compras y conserva el historial de las compras existentes

### Requirement: Compra por transferencia

El checkout SHALL ofrecer SmartPay únicamente en eventos habilitados con conexión activa, mostrar la cuenta de destino, monto exacto en USD y vencimiento, y permitir al comprador informar la referencia de su transferencia para su propia compra pendiente.

#### Scenario: Reserva de entradas para transferir

- **WHEN** el comprador pulsa «Ver datos bancarios» y el backend crea el intento SmartPay
- **THEN** las entradas quedan reservadas por 15 minutos desde la creación del intento y el paso de confirmación muestra la hora exacta de vencimiento
- **AND** seleccionar transferencia como método de pago deja el inventario disponible hasta que se crea el intento

#### Scenario: Compra con varios organizadores

- **WHEN** el carrito incluye entradas que se liquidarían en cuentas distintas o pertenecen a distintos organizadores
- **THEN** el checkout no permite iniciar un pago SmartPay para ese carrito

#### Scenario: Referencia reportada

- **WHEN** el comprador registra una referencia para una compra vigente
- **THEN** la compra queda pendiente de conciliación y sus entradas aún no están disponibles

### Requirement: Ingreso y clasificación de notificaciones

SmartPay SHALL asociar cada aviso al alias de destino recibido por el servicio de correo, registrar el resultado de su procesamiento y evitar generar movimientos duplicados por reenvío o reintento.

#### Scenario: Reenvío de un aviso ya recibido

- **WHEN** se recibe varias veces la notificación de una misma operación para la cuenta
- **THEN** existe un solo movimiento utilizable para conciliación

#### Scenario: Evidencia insuficiente

- **WHEN** el alias es conocido pero el correo está incompleto, el origen es incierto o el mensaje solo acredita que el ordenante inició una transferencia
- **THEN** el aviso queda identificado para revisión sin habilitar entradas

### Requirement: Sugerencias de conciliación

SmartPay SHALL sugerir una conciliación únicamente ante una coincidencia inequívoca de organizador, cuenta beneficiaria, referencia, importe, moneda y fecha dentro de la vigencia de la compra.

#### Scenario: Coincidencia exacta en cualquier orden de llegada

- **WHEN** se dispone del aviso interpretable y de la referencia reportada por el comprador, sin importar cuál llegó primero
- **THEN** el movimiento queda vinculado como candidato para revisión y la compra sigue pendiente

#### Scenario: Monto distinto o coincidencia ambigua

- **WHEN** el monto difiere, la operación ocurrió fuera de la ventana o más de una compra cumple los criterios
- **THEN** SmartPay presenta el motivo para revisión y no aprueba ninguna compra

### Requirement: Aprobación y auditoría

SmartPay SHALL exigir que un revisor autorizado para el organizador compruebe el abono en la cuenta y registre su decisión antes de habilitar entradas. Cada abono solo puede aprobar una compra y cada compra solo puede aprobarse una vez.

#### Scenario: Aprobación concurrente

- **WHEN** dos solicitudes intentan aplicar al mismo tiempo un mismo abono o pagar la misma compra
- **THEN** solo se efectúa una aprobación y las entradas se habilitan una sola vez

#### Scenario: Compra vencida o rechazada

- **WHEN** se intenta aprobar una compra cuya reserva ya se liberó o el revisor rechaza el caso
- **THEN** las entradas no se habilitan y el caso conserva el motivo, con actor y fecha cuando existe una decisión humana

#### Scenario: Acceso a datos de otro organizador

- **WHEN** un actor solicita consultar o decidir sobre un movimiento ajeno a su organizador
- **THEN** el sistema deniega el acceso y no revela los datos del movimiento

### Requirement: Configuración de métodos de pago antes de publicar

El formulario de eventos SHALL mostrar PayPhone y permitir elegir una conexión SmartPay activa del organizador antes de enviar el evento a revisión. Mis eventos SHALL permitir ajustar la conexión durante la revisión y después de publicar mientras el evento esté vigente.

#### Scenario: El organizador elige SmartPay

- **WHEN** el organizador envía el evento a revisión con una conexión propia y activa
- **THEN** la configuración se guarda con el evento y SmartPay se ofrece en el checkout cuando el evento se publique y la conexión siga activa

#### Scenario: Cuenta pendiente de activación

- **WHEN** el organizador quiere usar SmartPay y la cuenta aún está pendiente
- **THEN** la interfaz muestra el acceso a la configuración de la cuenta y permite continuar con PayPhone mediante confirmación explícita

### Requirement: Integraciones bancarias de SmartPay

Mis ventas SHALL ofrecer una sección de integraciones bancarias con tarjetas para Banco Guayaquil y Banco Pichincha. Mis eventos SHALL enlazar a esa sección para configurar cuentas.

#### Scenario: Configuración de Banco Guayaquil

- **WHEN** el organizador abre la tarjeta de Banco Guayaquil
- **THEN** puede iniciar los pasos de datos bancarios, conexión de Gmail y verificación del abono, retomar una configuración pendiente o administrar las cuentas activas según su estado

#### Scenario: Banco todavía no disponible

- **WHEN** el organizador consulta la tarjeta de Banco Pichincha
- **THEN** la tarjeta muestra Próximamente sin una acción de integración

### Requirement: Pausa de SmartPay por evento y protección de la cuenta

El organizador SHALL gestionar sus integraciones desde el menú SmartPay y tener una sola cuenta activa por banco. Los datos bancarios de una cuenta verificada SHALL permanecer fijos. SmartPay SHALL impedir la baja mientras exista un evento vinculado.

#### Scenario: Pausar nuevas transferencias

- **WHEN** el organizador desactiva SmartPay en un evento
- **THEN** el checkout deja de ofrecerlo e impide iniciar nuevas reservas por transferencia, conservando el vínculo y las reservas existentes

#### Scenario: Reactivar la opción

- **WHEN** el organizador reactiva SmartPay en un evento vigente con una cuenta activa vinculada
- **THEN** el checkout vuelve a ofrecer transferencia bancaria

### Requirement: Acceso al piloto de producción

En producción, el backend SHALL permitir la configuración de SmartPay y la creación de nuevas reservas únicamente para los eventos del organizador autorizado por `SMARTPAY_PILOT_ORGANIZER_EMAIL`.

#### Scenario: Compra en un evento del organizador piloto

- **WHEN** un comprador inicia el checkout de un evento del organizador autorizado con una conexión activa vinculada y SmartPay habilitado
- **THEN** puede elegir SmartPay independientemente de su correo como comprador

#### Scenario: Organizador ajeno al piloto

- **WHEN** un organizador ajeno solicita acceso a SmartPay o un comprador intenta iniciar una transferencia para uno de sus eventos
- **THEN** el backend deniega la configuración y la nueva reserva por transferencia, y PayPhone sigue disponible bajo sus reglas habituales

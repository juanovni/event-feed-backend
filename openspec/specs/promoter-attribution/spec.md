# Atribución y comisiones de promotores

## Purpose

Describir el comportamiento vigente para atribuir compras y consultar comisiones de promotores en TheNextTicket. El backend valida el código y conserva el acuerdo aplicado a cada compra.

## Requirements

### Requirement: Atribución al preparar la compra

El backend SHALL atribuir una compra a un promotor únicamente si recibe un código válido para el evento, la asignación está aceptada y tiene una comisión configurada.

#### Scenario: Compra con un código válido
- **WHEN** se prepara una compra con un código válido del evento
- **THEN** se guarda la atribución y los términos vigentes de la comisión junto con la compra

#### Scenario: Compra sin código
- **WHEN** se prepara una compra sin código de promotor
- **THEN** se prepara sin atribución a un promotor

#### Scenario: Código revocado antes de preparar la compra
- **WHEN** se intenta preparar una compra con un código cuya asignación fue revocada
- **THEN** el backend rechaza el código y el comprador puede volver a intentar sin él

### Requirement: Comisión sobre entradas elegibles

El backend SHALL calcular la comisión porcentual sobre el subtotal elegible sin IVA, o la comisión fija por cada entrada elegible, según el acuerdo aplicado al preparar la compra.

#### Scenario: Compra con entradas gratuitas y pagadas
- **WHEN** se calcula la comisión de una compra que contiene entradas gratuitas
- **THEN** las entradas gratuitas quedan fuera de la base y de la cantidad elegible

#### Scenario: Cambio de acuerdo
- **WHEN** el organizador cambia el acuerdo después de que se preparó la compra
- **THEN** la atribución conserva la modalidad, el valor y el importe registrados con la compra

### Requirement: Consulta de ventas y comisiones confirmadas

El reporte SHALL incluir únicamente compras atribuidas con pago confirmado y mostrar la comisión generada, los ajustes vigentes, los pagos registrados y el saldo.

#### Scenario: Pago pendiente
- **WHEN** una compra atribuida todavía está pendiente de pago
- **THEN** la compra queda fuera del reporte de comisiones

#### Scenario: Permisos de consulta
- **WHEN** el promotor abre su reporte o un administrador u organizador autorizado abre el reporte del evento
- **THEN** cada consulta devuelve únicamente las compras confirmadas dentro de su alcance

#### Scenario: Compra preparada antes de la revocación
- **WHEN** se confirma el pago de una compra atribuida que se preparó antes de revocar la asignación
- **THEN** el comportamiento vigente conserva la atribución registrada y la compra aparece en el reporte

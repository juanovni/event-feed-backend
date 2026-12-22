## ADDED Requirements

### Requirement: Elegibilidad temporal de una orden legada

El endpoint POST /api/tickets SHALL rechazar un artículo cuando su evento no esté publicado, ya haya iniciado según la hora del servidor o el tipo de entrada no esté disponible o haya vencido. SHALL aplicar la validación a todos los artículos antes de crear una orden.

#### Scenario: Evento iniciado o finalizado

- **WHEN** se solicita una orden para un evento con fecha de inicio anterior o igual a la hora del servidor
- **THEN** la respuesta es HTTP 400, no se crea orden ni ítem y el inventario se conserva

#### Scenario: Orden con varios artículos

- **WHEN** al menos un artículo corresponde a un evento no elegible
- **THEN** se rechaza la orden completa sin registrar artículos ni afectar inventario

#### Scenario: Orden futura elegible

- **WHEN** el evento publicado todavía no inicia y la entrada está disponible
- **THEN** el endpoint conserva la creación de la orden pendiente con el importe calculado en backend
- **AND** no marca la compra pagada ni emite QR de acceso

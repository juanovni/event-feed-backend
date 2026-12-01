# Costo de procesamiento de PayPhone

## Purpose

Definir cómo se informa y se liquida el costo de procesamiento de las entradas pagadas con PayPhone.

## Requirements

### Requirement: El organizador asume el costo de PayPhone

El sistema SHALL descontar el costo de procesamiento de PayPhone, incluida la comisión y su IVA, de la liquidación del organizador. El costo de PayPhone no se suma como recargo al total de la compra.

#### Scenario: Una entrada pagada

- **WHEN** el comprador adquiere una entrada mediante PayPhone
- **THEN** paga el precio final de la entrada con su IVA, y el costo de procesamiento se aplica a la liquidación del organizador

### Requirement: Estimación visible antes de la revisión

El formulario de creación del evento SHALL mostrar, para cada tipo de entrada con precio pagado válido, el costo estimado de PayPhone que asume el organizador antes de enviar el evento a revisión.

#### Scenario: El organizador configura una entrada pagada

- **WHEN** el organizador configura un precio válido y el backend devuelve la estimación correspondiente a ese precio
- **THEN** ve el total que paga el comprador, el costo de PayPhone y la comisión provisional de TheNextTicket por separado, ambos con su IVA, y el importe estimado que recibiría tras esos dos descuentos

#### Scenario: Estimación y liquidación

- **WHEN** el formulario muestra el costo de PayPhone antes de que existan ventas
- **THEN** lo identifica como una estimación por una entrada y aclara que la liquidación puede variar según el costo real de PayPhone y la comisión acordada con TheNextTicket

# Spec Delta

## Purpose

Permitir que un comprador descubra eventos en WhatsApp y complete una compra verificable en TheNextTicket.

## ADDED Requirements

### Requirement: Búsqueda conversacional de eventos

El asistente SHALL interpretar consultas en español y buscar eventos publicados y futuros por nombre, ciudad, barrio, dirección o ubicación compartida, con filtros opcionales de fecha, categoría y presupuesto. SHALL obtener los datos del catálogo.

#### Scenario: Consulta con una dirección

- **WHEN** el comprador solicita conciertos cerca de una dirección y esta se puede resolver
- **THEN** recibe coincidencias cercanas del catálogo con fecha, lugar y precio disponible, respetando los filtros solicitados

#### Scenario: Coordenadas compartidas

- **WHEN** el comprador comparte su ubicación tras pedir eventos cercanos
- **THEN** la búsqueda aplica el radio configurado a esas coordenadas y conserva los filtros de la conversación

#### Scenario: Ubicación ambigua o búsqueda vacía

- **WHEN** la ubicación es ambigua o no hay resultados que cumplan los filtros
- **THEN** el asistente solicita una aclaración o informa que no hay coincidencias y permite cambiar los filtros

### Requirement: Detalle del evento y checkout con cuenta

El sistema SHALL compartir el detalle web y exigir una cuenta autenticada antes de iniciar el pago. SHALL conservar evento, selección y origen durante el ingreso o registro y validar precio, stock, facturación y aceptación de términos.

#### Scenario: Selección de un evento

- **WHEN** el comprador selecciona un evento disponible
- **THEN** el botón «Ver evento y comprar» abre el detalle y permite elegir tipo y cantidad antes de iniciar sesión

#### Scenario: Comprador sin sesión activa

- **WHEN** intenta comprar y completa el inicio de sesión o registro
- **THEN** retoma el mismo checkout con su selección y el sistema revalida precio y stock antes de permitir el pago

#### Scenario: Disponibilidad o precio cambian

- **WHEN** el comprador intenta pagar y el precio o inventario cambió
- **THEN** el checkout muestra la cotización o disponibilidad actual y requiere una nueva confirmación antes de cobrar

#### Scenario: Sesión expirada

- **WHEN** el comprador abre un enlace expirado
- **THEN** puede ver el detalle público y volver a WhatsApp para solicitar un enlace vigente

### Requirement: Confirmación verificable y entrega de entradas

El sistema SHALL marcar la compra como pagada solo tras verificar con PayPhone la aprobación y su correspondencia con el intento, el importe y la moneda. SHALL habilitar las entradas una sola vez en el historial de la cuenta compradora. Para el flujo de WhatsApp, la web SHALL ofrecer un enlace para volver al chat.

#### Scenario: Pago aprobado

- **WHEN** el servidor verifica el pago, incluso si el comprador ya cerró la pantalla de resultado
- **THEN** la compra queda pagada y si la compra tiene un chat verificado se programa una confirmación por WhatsApp con «Ver mis entradas»

#### Scenario: Pendiente o cancelado

- **WHEN** el resultado todavía es incierto o indica cancelación definitiva
- **THEN** la web muestra el estado disponible, permite volver al chat y no emite entradas. Una cancelación definitiva libera el inventario reservado una sola vez

#### Scenario: Confirmación repetida

- **WHEN** el backend recibe varias veces el resultado de un mismo pago
- **THEN** conserva una sola compra confirmada, un solo conjunto de entradas y una sola confirmación lógica por WhatsApp

### Requirement: Privacidad de la conversación y de las entradas

El sistema SHALL aceptar únicamente eventos auténticos del canal, deduplicar mensajes entrantes y usar los datos del comprador para la búsqueda y su compra. SHALL exigir la cuenta autorizada para visualizar entradas o QR. SHALL verificar que el comprador controla el chat destinatario antes de enviar datos de compra.

#### Scenario: Enlace reenviado

- **WHEN** otra persona recibe un enlace de acceso a entradas sin acceso a la cuenta autorizada
- **THEN** no puede ver datos de la compra ni los códigos de admisión

#### Scenario: Enlace de compra reenviado

- **WHEN** alguien compra mediante un enlace del asistente reenviado y el chat original carece de verificación para esa compra
- **THEN** la compra figura en la cuenta compradora y el chat original no recibe datos de pago ni de entradas

#### Scenario: Confirmación fuera de la ventana de atención

- **WHEN** el envío se procesa fuera de la ventana de atención aplicable
- **THEN** usa una plantilla transaccional aprobada si está habilitada y mantiene el acceso a las entradas desde la pantalla web autorizada

### Requirement: Canal de origen de la compra

El sistema SHALL guardar `WHATSAPP` cuando el checkout use un enlace de origen válido emitido por el asistente y `WEB` cuando use el flujo público. SHALL conservar el canal por separado de la atribución a promotores y contabilizar como ventas solo compras con pago confirmado.

#### Scenario: Compra desde el asistente

- **WHEN** la persona abre un enlace válido del asistente, completa el registro y paga
- **THEN** la venta confirmada se atribuye a `WHATSAPP` y conserva la atribución de promotor si corresponde

#### Scenario: Enlace público compartido

- **WHEN** la persona compra a partir de un enlace público del evento compartido por cualquier medio
- **THEN** la venta confirmada se atribuye a `WEB`

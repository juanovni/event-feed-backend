# API de casos de soporte

Todas las rutas usan el prefijo `/api/support` y requieren `Authorization: Bearer <accessToken>`. Las respuestas de soporte usan `Cache-Control: no-store`.

## Rutas

| Método y ruta | Permisos | Respuesta |
| --- | --- | --- |
| `GET /purchases?page=0` | Usuario autenticado, compras propias | `200`, `{ items: Purchase[], more: boolean }` |
| `POST /cases` | Usuario autenticado | `201`, resumen del caso y `purchase` |
| `GET /cases` | Usuario autenticado, casos propios | `200`, `{ items: CaseSummary[], more: boolean }` |
| `GET /cases/:code` | Propietario del caso | `200`, resumen, `entries` y `purchase` |
| `GET /admin/cases` | Administrador | `200`, `{ items: CaseSummary[], more: boolean }` |
| `GET /admin/cases/:code` | Administrador | `200`, detalle completo con `customer` y `assignee` |
| `POST /cases/:code/messages` | Propietario del caso | `204` |
| `PATCH /admin/cases/:code` | Administrador | `204` |

Las listas usan páginas de 20 elementos, con índice basado en cero. Las bandejas de casos conservan los filtros `status`, `priority` y `code`. El selector de compras incluye órdenes de todos los estados de pago, ordenadas desde la más reciente.

## Crear un caso

```json
{
  "category": "payment",
  "body": "Tengo un problema con el pago de mis entradas.",
  "purchaseId": "e09d3c2a-f934-45d4-8f36-08a23ec70a16"
}
```

`purchaseId` corresponde al campo `id` de una orden devuelta por `GET /purchases`. Es opcional y admite `null`. La categoría admite `payment`, `duplicate`, `tickets`, `access`, `refund` y `other`. El cuerpo conserva las validaciones actuales de soporte.

La API verifica que la compra pertenezca a la cuenta autenticada dentro de la transacción de creación. Una compra inexistente o de otro cliente genera `404` con `{ "message": "Compra no encontrada." }`. La creación conserva el límite de cinco casos por hora.

## Compra vinculada

El objeto `Purchase` tiene el mismo formato en el selector, la creación y ambos detalles de caso.

```json
{
  "id": "e09d3c2a-f934-45d4-8f36-08a23ec70a16",
  "ticketNumber": "TCK-E09D3C2A-FESTIVAL-2026",
  "event": { "id": "event-id", "title": "Festival", "currency": "USD" },
  "events": [{ "id": "event-id", "title": "Festival", "currency": "USD" }],
  "itemsInOrder": 2,
  "total": 50.0,
  "currency": "USD",
  "paymentStatus": "approved",
  "isPaid": true,
  "createdAt": "2026-12-29T12:00:00.000Z"
}
```

- `ticketNumber` sigue el formato del número de ticket existente. Para vincular la compra se usa `id`.
- `itemsInOrder` es el total de entradas de la orden. `total` es el importe total en unidades de la moneda, con impuestos incluidos.
- `event` representa el primer evento de la orden y puede ser `null`. `events` incluye todos los eventos únicos asociados a ella.
- `currency` usa la moneda registrada en la liquidación, o la del evento cuando no existe liquidación. El valor histórico `USA` se normaliza a `USD`.
- `paymentStatus` refleja el estado almacenado del intento de pago, por ejemplo `pending`, `approved`, `rejected`, `canceled` o `abandoned`. Para órdenes sin intento, se devuelve `approved` si están pagadas y `pending` en los demás casos.
- `purchaseId` y `purchase` son `null` para casos sin compra vinculada. Las listas de casos incluyen `purchaseId`; la información completa se carga al consultar el detalle.

## Detalle para administradores

Además de los campos existentes del caso (`code`, `channel`, `category`, `priority`, `status`, `version`, fechas, indicadores de asignación y `entries`), `GET /admin/cases/:code` devuelve lo siguiente.

```json
{
  "customer": {
    "id": "user-id",
    "name": "Ana",
    "lastName": "Pérez",
    "username": "ana",
    "avatar": null,
    "email": "ana@example.org",
    "phone": "+593990000000",
    "purchaseCount": 3
  },
  "assignee": {
    "id": "agent-id",
    "name": "María",
    "lastName": "García",
    "username": "maria",
    "avatar": null
  },
  "agent": "maria",
  "purchaseId": "e09d3c2a-f934-45d4-8f36-08a23ec70a16"
}
```

El campo `purchase` contiene el objeto `Purchase` descrito anteriormente. `customer.purchaseCount` cuenta órdenes pagadas del cliente, independientemente de la cantidad de entradas. `name`, `lastName`, `phone` y `avatar` pueden ser `null` según el perfil. Para los casos de WhatsApp sin cuenta vinculada, `customer` será `null`. Si el caso no tiene asesor, `assignee` es `null` y el campo histórico `agent` se omite. El detalle de cliente conserva sus campos previos y agrega `purchaseId` y `purchase`.

## Errores y autorización

- `400` para entradas inválidas.
- `401` cuando falta autenticación válida.
- `403` cuando el usuario intenta acceder a rutas administrativas.
- `404` para casos ajenos o inexistentes y compras no disponibles para el usuario autenticado.
- `409` para conflictos de versión o asignación.
- `429` para límites de frecuencia.

La migración `20261229120000_support_case_purchase` agrega la relación opcional a `Ticket` y conserva los casos anteriores. Si se elimina una compra, su vínculo se establece en `null`.

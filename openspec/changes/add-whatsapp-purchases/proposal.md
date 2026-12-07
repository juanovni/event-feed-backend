# Proposal

## Why

Un comprador puede consultar eventos en TheNextTicket y pagar con PayPhone, pero hoy WhatsApp no recibe consultas ni conecta una recomendación con una compra. El cambio permite descubrir un evento desde el chat y completar el pago en el sitio web con su cuenta de TheNextTicket.

## What Changes

- Recibir consultas en español por nombre de evento, ciudad, barrio, dirección o ubicación compartida. Admitir filtros de fecha, categoría y presupuesto, así como aclaraciones cuando falten datos.
- Compartir el enlace al detalle web del evento seleccionado con el botón «Ver evento y comprar». El comprador elige entradas en el checkout web compartido, inicia sesión o se registra si hace falta, retoma su selección y paga con PayPhone después de completar la facturación.
- Confirmar el pago desde el backend, habilitar las entradas en «Mis entradas» y enviar al chat verificado la confirmación con un enlace protegido y ofrecer un botón para volver al chat desde la web.
- Registrar `WHATSAPP` para compras iniciadas desde un enlace válido del asistente y `WEB` para el flujo público, con atribución de promotor por separado. El panel para organizadores, la recuperación de compras históricas por chat, las campañas y las recomendaciones personalizadas quedan para cambios posteriores.

## Capabilities

### New Capabilities

- `whatsapp-purchases` — Búsqueda conversacional, checkout con cuenta obligatoria y confirmación de compras iniciadas en WhatsApp.

### Modified Capabilities

## Impact

Afecta al backend Express y Prisma, al detalle y al retorno de pago en el frontend Next.js y a la configuración de Meta y PayPhone. Reutiliza catálogo, cotización, inventario, entradas y liquidación. El conector de geocodificación resolverá direcciones cuando la búsqueda textual no sea suficiente.

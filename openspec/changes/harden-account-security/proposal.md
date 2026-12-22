## Why

La auditoría integral de QA identificó tres defectos P1 relacionados con la exposición de datos personales y credenciales, y tres defectos P2 sobre elegibilidad de órdenes, revocación de sesiones y enumeración de cuentas. Las correcciones deben preservar los flujos legítimos y los resultados financieros existentes.

## What Changes

- Restringir el listado general de usuarios a administradores autenticados y devolver únicamente datos mínimos.
- Aplicar proyecciones explícitas para el perfil social y el perfil privado del titular. Excluir credenciales de las respuestas de lectura y actualización del perfil.
- Emitir identificadores únicos para los refresh tokens y actualizar o revocar solamente la credencial vigente mediante una operación atómica.
- Homogeneizar la respuesta de inicio de sesión con credenciales incorrectas, cuenta inexistente o no verificada.
- Aplicar al endpoint legado de creación de tickets la misma restricción temporal de inicio del evento que usa el checkout.
- Registrar las evidencias de repetición de los seis hallazgos y conservar la trazabilidad de los resultados originales.

## Capabilities

### New Capabilities

- `account-security` — Privacidad de perfiles, control del listado de cuentas, rotación de sesión y respuesta uniforme de autenticación.
- `legacy-ticket-eligibility` — Elegibilidad temporal del endpoint legado de creación de órdenes.

## Impact

Backend Express y consultas Prisma. La aplicación cliente mantiene el perfil privado del titular y actualiza su caché y estado persistido mediante el cambio homónimo del frontend. No se requiere migración de base de datos. La política de frecuencia de intentos, secretos de despliegue e infraestructura y la resolución del crédito SmartPay no elegible siguen pendientes de validación.

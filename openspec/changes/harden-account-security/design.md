## Context

Los casos C01–C03 demostraron exposición de correos, datos privados de perfiles ajenos y campos de credenciales en la respuesta de edición. A26 creó una orden pendiente para un evento finalizado. B16 mostró que un logout con un refresh token anterior podía revocar la sesión vigente. C05 distinguió cuentas existentes de inexistentes por el mensaje de login.

## Goals / Non-Goals

**Goals**

- Usar la identidad autenticada y el rol consultado en base de datos para autorizar operaciones de cuenta.
- Seleccionar solo los campos necesarios en las consultas de perfil y listado.
- Conservar la sesión más reciente cuando una credencial anterior se reutiliza.
- Rechazar una compra cuando el evento ya comenzó o el tipo de entrada es inválido, siguiendo las restricciones del checkout existente.

**Non-Goals**

- Cambiar el mecanismo de almacenamiento de sesiones o el contrato de la autenticación legítima.
- Cambiar la política de emisión de credenciales de acceso, proveedores de pago, liquidaciones o datos del seed.
- Certificar la protección del perímetro, la frecuencia de autenticación, la configuración de secretos o el rendimiento de producción.

## Decisions

- `GET /api/users` exige autenticación y rol admin vigente. Devuelve id, name y createdAt. El directorio administrativo específico de organizadores conserva el acceso autorizado a sus correos.
- `GET /api/users/:id` proyecta los datos sociales que consume la interfaz. Únicamente el titular recibe correo, teléfono, nacimiento, género, intereses y estado de verificación. La edición reutiliza la proyección privada y el servidor nunca selecciona password, refreshToken o googleSubject en estos perfiles. Las respuestas de perfil y listado usan Cache-Control: no-store.
- Cada refresh token nuevo recibe un jti aleatorio. Renovar y cerrar sesión usan updateMany con id y refreshToken actual en la misma escritura. Una credencial anterior devuelve 403 sin alterar la vigente. El formato previo firmado y vigente sigue siendo compatible.
- El login utiliza el mismo HTTP 400 y mensaje «Credenciales incorrectas» para las variantes rechazadas. Cuando la cuenta no existe o no está verificada se evalúa un hash bcrypt de coste 10 como el usado por el registro normal. Las diferencias temporales se evaluaron de forma observacional.
- `POST /api/tickets` verifica eventDate contra la hora del servidor, además de los controles previos. El comportamiento de una orden pendiente válida y del checkout permanece consistente.

## Risks / Trade-offs

- Los clientes que usaban el listado general sin rol administrador deben utilizar la función autorizada correspondiente.
- El límite de intentos de login y los secretos obligatorios de producción requieren una validación específica posterior.
- Las pruebas de la corrección se realizaron en PostgreSQL desechable con cuentas y eventos ficticios. Se preservan los resultados iniciales y las repeticiones finales, sin filas de base de datos ni credenciales.

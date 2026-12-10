## Context

El frontend guarda la sesión de TheNextTicket en el store de autenticación y conserva el destino interno solicitado. El registro por correo comprueba la propiedad del correo mediante un código.

## Goals / Non-Goals

Completar la autenticación con Google en ambos puntos de entrada y conservar el ID, el perfil y los permisos de las cuentas locales. Mantener el registro por correo y el inicio de sesión con contraseña.

## Decisions

- Google Identity Services entrega la credencial al callback del navegador. El frontend la envía como JSON a la API con la configuración CORS existente. La librería oficial del backend verifica firma, audiencia, emisor y vencimiento. Se requiere un correo verificado.
- Guardar el identificador estable `sub` con unicidad en la cuenta. Un correo coincidente por sí solo no vincula cuentas. La contraseña vigente autoriza la vinculación de una cuenta local verificada.
- El alta directa usa correos Gmail o Google Workspace. Para otros correos asociados a Google se conserva el registro con código de TheNextTicket y luego se permite vincular Google con contraseña.
- Una cuenta nueva recibe el rol de comprador y un nombre de usuario generado. Los datos de perfil que Google no entrega quedan disponibles para completar más adelante.

## Risks / Trade-offs

La habilitación necesita un Client ID web y los orígenes autorizados del frontend. Los usos de Google con correo de terceros pasan por el registro existente.

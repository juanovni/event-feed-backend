## ADDED Requirements

### Requirement: Listado general de usuarios autorizado y mínimo

El backend SHALL exigir autenticación y rol administrativo vigente para acceder a GET /api/users. SHALL devolver exclusivamente id, name y createdAt. El directorio específico de organizadores SHALL conservar el acceso autorizado a sus datos de contacto.

#### Scenario: Solicitante anónimo o con rol ordinario

- **WHEN** una solicitud llega sin credencial válida o con rol de comprador u organizador
- **THEN** el servicio responde 401 o 403 según corresponda y no devuelve correos ni el listado

#### Scenario: Listado por administrador

- **WHEN** el administrador autenticado consulta el listado general
- **THEN** únicamente recibe los datos mínimos permitidos de cada cuenta

### Requirement: Proyección de perfil y credenciales protegidas

El backend SHALL devolver solo los datos sociales permitidos para un perfil ajeno. SHALL añadir los datos privados de perfil únicamente al titular. Las respuestas de lectura y actualización de perfil SHALL excluir password, refreshToken y googleSubject. Las respuestas de perfil y listado SHALL indicar Cache-Control: no-store.

#### Scenario: Consulta de otro usuario

- **WHEN** un comprador o administrador consulta el perfil de otra cuenta
- **THEN** recibe los campos sociales y no recibe email, phone, birthdate, gender, categories ni isVerified

#### Scenario: Edición de perfil propio

- **WHEN** el titular actualiza su perfil por JSON o multipart, incluyendo campos de privilegio o credenciales no editables
- **THEN** conserva los campos privados permitidos y los cambios legítimos se guardan
- **AND** los campos protegidos no cambian y la respuesta no incluye credenciales

### Requirement: Renovación y revocación de sesión atómicas

El backend SHALL generar refresh tokens con identificador único. SHALL renovar o revocar una sesión únicamente si el refresh token presentado es el vigente para esa cuenta, mediante una modificación atómica. SHALL admitir un token vigente firmado antes de incorporar el identificador único.

#### Scenario: Logout de un token anterior

- **WHEN** se emite una nueva sesión y el refresh token previo intenta cerrar sesión
- **THEN** devuelve 403 y la sesión vigente continúa renovándose

#### Scenario: Renovaciones simultáneas

- **WHEN** varias solicitudes intentan renovar el mismo token vigente
- **THEN** solo una renovación tiene éxito y las restantes reciben 403

#### Scenario: Cierre de sesión vigente

- **WHEN** el titular cierra sesión con el refresh token vigente
- **THEN** la credencial queda revocada y su renovación posterior es rechazada

### Requirement: Respuesta uniforme de autenticación local

El inicio de sesión con contraseña SHALL devolver el mismo estado HTTP 400 y mensaje de error para credenciales incorrectas, cuentas inexistentes y cuentas no verificadas. SHALL realizar una comparación bcrypt con hash de coste equivalente cuando falte una cuenta elegible.

#### Scenario: Cuenta no elegible o contraseña incorrecta

- **WHEN** se presenta una contraseña incorrecta de una cuenta existente, una cuenta inexistente o una cuenta no verificada
- **THEN** la API devuelve «Credenciales incorrectas» sin emitir ni alterar una sesión

#### Scenario: Credenciales válidas

- **WHEN** una cuenta verificada presenta las credenciales correctas
- **THEN** se emite una sesión válida y el usuario conserva su acceso

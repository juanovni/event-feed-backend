## ADDED Requirements

### Requirement: Autenticación con Google

El sistema SHALL ofrecer acceso con Google en el inicio de sesión y el registro cuando esté configurado. El backend SHALL validar el ID token antes de emitir una sesión de TheNextTicket.

#### Scenario: Alta de un comprador

- **WHEN** un usuario presenta un token válido con un correo Gmail o de Google Workspace verificado y el correo está libre
- **THEN** se crea una cuenta de comprador vinculada al identificador estable de Google y se inicia sesión

#### Scenario: Acceso posterior

- **WHEN** un usuario presenta un token válido de un identificador Google ya vinculado
- **THEN** inicia sesión en la cuenta vinculada y conserva su historial y permisos

#### Scenario: Correo de una cuenta local

- **WHEN** el correo ya pertenece a una cuenta local verificada y el identificador Google no está vinculado
- **THEN** el sistema exige la contraseña de TheNextTicket antes de asociar el identificador y emitir la sesión

#### Scenario: Credencial inválida

- **WHEN** la credencial tiene firma, audiencia, emisor o vencimiento inválidos o su correo no está verificado
- **THEN** la API no emite una sesión ni crea o vincula una cuenta

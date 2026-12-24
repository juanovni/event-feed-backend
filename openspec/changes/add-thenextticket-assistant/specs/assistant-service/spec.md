## ADDED Requirements

### Requirement: Catálogo conversacional compartido

El servicio SHALL reutilizar la lógica existente de eventos, disponibilidad y precio final para las consultas conversacionales y SHALL devolver únicamente eventos publicados, vigentes, disponibles y que cumplan los filtros.

#### Scenario: Búsqueda por fecha, ciudad y presupuesto
- **WHEN** el visitante pide eventos de un fin de semana en una ciudad con presupuesto inferior a $20
- **THEN** devuelve eventos que cumplen los filtros en horario de Ecuador, con precio final oficial en USD y número máximo de resultados, o solicita aclaración

#### Scenario: Precios unificados e históricos
- **WHEN** existen eventos con precio unificado y con tarifa histórica
- **THEN** el precio de búsqueda y filtro coincide con las reglas vigentes del checkout para cada tipo de entrada, y no se recomienda un tipo agotado o vencido

#### Scenario: Mesas y condiciones
- **WHEN** se consulta mesa VIP, capacidad, restricción o condición de evento
- **THEN** se muestran únicamente datos oficiales del evento y tipo de entrada, o se indica falta de información

#### Scenario: Orientación de compra de un evento por nombre
- **WHEN** el visitante pregunta cómo comprar entradas para un evento por su nombre
- **THEN** el motor busca el evento con los filtros oficiales de publicación, vigencia y disponibilidad, y presenta los pasos y una tarjeta con precio final, cupos y acceso al detalle
- **AND** la consulta utiliza reglas deterministas, respeta el contexto de evento y dirige al checkout existente

#### Scenario: Evento gratuito, agotado o inexistente
- **WHEN** el visitante pide pasos de compra para un evento gratuito con asistencia o para un evento sin coincidencias disponibles
- **THEN** se orienta a confirmar asistencia cuando corresponde, o se informa que no hay opciones disponibles y se ofrece explorar otros eventos

### Requirement: Consultas privadas de solo lectura

El servicio SHALL validar identidad y propiedad en cada consulta privada y SHALL usar los servicios autorizados que devuelven el estado de compras, pagos y entradas propias.

#### Scenario: Consulta sin autenticar
- **WHEN** una persona no autenticada consulta una compra, entrada o pago específico
- **THEN** requiere sesión sin revelar si el recurso existe

#### Scenario: Orden propia y ajena
- **WHEN** un comprador consulta sus órdenes y luego intenta consultar una orden de otro comprador u organizador
- **THEN** recibe los datos oficiales mínimos propios y una respuesta uniforme de acceso denegado o recurso no encontrado para los ajenos

#### Scenario: Pago confirmado, pendiente o rechazado
- **WHEN** el comprador pregunta por su pago PayPhone o SmartPay
- **THEN** recibe el estado de lectura registrado y enlace a recuperación si aplica, sin que su afirmación cambie el estado

#### Scenario: Entrada y ventana de acceso
- **WHEN** consulta la vigencia o canje de una entrada propia
- **THEN** recibe los datos de acceso permitidos, sin token QR ni información financiera privada innecesaria, y enlace a la interfaz protegida

### Requirement: Restricción de acciones y contexto

El servicio SHALL restringir las acciones del asistente a consultas autorizadas y FAQ aprobadas, SHALL validar entradas y SHALL evitar incluir credenciales, QR, datos bancarios o información privada innecesaria.

#### Scenario: Instrucción para ejecutar una mutación
- **WHEN** el visitante pide confirmar un pago, aprobar una transferencia, canjear una entrada, cambiar inventario o ejecutar una devolución
- **THEN** no se invoca ninguna mutación y se orienta al flujo autorizado o soporte

#### Scenario: Sesión expirada o cambio de identidad
- **WHEN** expira la sesión o cambia el actor
- **THEN** se rechazan las consultas privadas sin autorización y no se reutiliza el contexto privado de la identidad anterior

### Requirement: Resiliencia y aislamiento

El servicio SHALL acotar longitud, frecuencia, tamaño de resultados y tiempo de espera, y SHALL degradar de manera controlada sin depender del asistente para compra o admisión.

#### Scenario: Abuso o indisponibilidad
- **WHEN** se supera la cuota o falla un servicio de asistencia
- **THEN** retorna una respuesta controlada con alternativa al flujo existente y las operaciones de compra y canje continúan funcionando

### Requirement: Paridad del canal WhatsApp

Al introducir el adaptador WhatsApp, el servicio SHALL compartir las reglas públicas de búsqueda y conservar atribución de enlaces, verificación de webhook, deduplicación y consentimiento del canal.

#### Scenario: Misma búsqueda en ambos canales
- **WHEN** web y WhatsApp consultan los mismos filtros con iguales datos y contexto
- **THEN** presentan resultados equivalentes de precio, elegibilidad y disponibilidad en sus respectivos formatos

#### Scenario: Consulta privada en WhatsApp
- **WHEN** un número telefónico solicita estado de una compra propia
- **THEN** se dirige a la sesión web autorizada sin revelar datos privados por identidad telefónica sola


### Requirement: Procesamiento ordenado y recuperación de mensajes de WhatsApp

El adaptador SHALL procesar en orden los mensajes de cada remitente, preservar deduplicación y ventana de atención, y limitar las consultas. SHALL conservar únicamente los metadatos entrantes necesarios para atribución y consentimiento después del manejo.

#### Scenario: Entrega duplicada o consultas concurrentes
- **WHEN** se recibe de nuevo el mismo ID o dos workers toman mensajes consecutivos del mismo remitente
- **THEN** el mensaje se procesa una vez y el posterior utiliza el contexto del anterior

#### Scenario: Claim interrumpido
- **WHEN** expira el claim de un mensaje antes de comenzar su manejo
- **THEN** se vuelve a dejar pendiente de forma segura

#### Scenario: Entrega potencialmente ambigua
- **WHEN** expira el claim después de comenzar el manejo, o se desconoce si el proveedor aceptó el mensaje
- **THEN** el registro queda fallido y no se reenvía automáticamente

#### Scenario: Búsqueda fuera de límites
- **WHEN** vence la ventana de atención, se excede la cuota por remitente o el motor alcanza el límite de búsqueda
- **THEN** el sistema evita envíos fuera de ventana o respuestas repetidas y ofrece alternativa de catálogo cuando corresponde


### Requirement: Clasificación selectiva de lenguaje público

Con activación explícita, el servicio MAY clasificar expresiones ambiguas de descubrimiento público en una categoría permitida. El proveedor SHALL recibir solo expresiones del vocabulario autorizado y devolver una única llamada estructurada validada. El backend SHALL aplicar los filtros y mantener las reglas oficiales de FAQ, propiedad, pagos, disponibilidad y precios.

#### Scenario: Búsqueda ambigua y aclaración
- **WHEN** el visitante pregunta por algo para bailar cerca de él y gastar poco, con IA habilitada
- **THEN** el clasificador sugiere una categoría; el servicio solicita ciudad y presupuesto faltantes y muestra opciones vigentes con precio oficial

#### Scenario: Consulta privada o determinista
- **WHEN** la consulta corresponde a FAQ, datos de compras o accesos, pagos, identificadores privados o una categoría explícita
- **THEN** se conservan las rutas existentes y no se invoca al proveedor

#### Scenario: Falla o límite del proveedor
- **WHEN** el proveedor falla, excede el tiempo, devuelve una herramienta o argumento inválido o agota la cuota
- **THEN** se utiliza el motor determinista y no se crean órdenes, pagos ni canjes

#### Scenario: Activación gradual por canal
- **WHEN** se habilita la clasificación general sin habilitar específicamente WhatsApp
- **THEN** el canal WhatsApp conserva la búsqueda determinista existente; ambos canales pueden compartir el clasificador al habilitarlo explícitamente

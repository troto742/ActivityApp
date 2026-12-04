# Home Manager — arquitectura y plan

## Arquitectura general

Monolito modular: Expo/React Native consume una API REST ASP.NET Core. PostgreSQL es la fuente de verdad. Cada recurso compartido lleva `HomeId`; la API obtiene el usuario del JWT y comprueba `HomeMembers` antes de leer o escribir. La evolución prevista separa cada módulo en Dominio, Aplicación, Infraestructura y API sin introducir microservicios.

```text
Móvil (Expo) -> API REST + SignalR -> módulos -> EF Core -> PostgreSQL
                                              -> objetos privados (previsto)
```

## Carpetas

- `apps/mobile`: app TypeScript, caché remota con TanStack Query y credenciales en SecureStore.
- `src/backend/HomeManager.Api`: API, autenticación, entidades y persistencia de la primera entrega.
- `docs`: decisiones, contrato y modelo objetivo.
- `docker-compose.yml`: PostgreSQL local.
- `Dockerfile` y `docker-compose.production.example.yml`: imagen no privilegiada y plantilla de despliegue del backend.

Cuando aumente el dominio, el backend se dividirá en `Domain`, `Application`, `Infrastructure` y `Api`, manteniendo módulos Agenda, Tasks, Meals, Inventory, Shopping y Documents.

## Modelo relacional

El vertical slice actual implementa `Users`, `Homes`, `HomeMembers`, `HomeInvitations`, `Tasks`, `TaskChecklistItems`, `Events`, `MealPlanEntries`, `Recipes`, `RecipeIngredients`, `Products`, `InventoryBatches`, `InventoryMovements`, `ShoppingLists`, `ShoppingListItems`, `BudgetEntries`, `HouseholdIssues`, `IssueAttachments`, `Documents`, `DocumentPermissions`, `PushDevices` y `Reminders`. Índices únicos protegen correo, token de invitación, la vinculación compra-gasto e idempotencia de lotes, movimientos y recordatorios; la clave compuesta de membresía evita duplicados; todos los recursos compartidos tienen índice por hogar.

El modelo objetivo añade las tablas solicitadas: participantes/recordatorios/recurrencias de evento; asignaciones/checklists/recurrencias/ejecuciones/comentarios de tareas; recetas/ingredientes/preferencias; categorías/ubicaciones/lotes/movimientos/umbrales/reservas; items y registros de compra; incidencias, documentos/permisos, notificaciones y auditoría. Los movimientos usarán transacción, idempotency key única por hogar y control de concurrencia. Las entidades privadas añadirán ACL explícita; no se confiará solo en filtros del cliente.

Relaciones esenciales: `User N—N Home` mediante `HomeMember`; `Home 1—N` para todo dato compartido; una receta tiene ingredientes y se referencia desde una entrada de menú; un producto tiene lotes por ubicación; una compra confirmada genera movimientos de inventario; cada artículo comprado con precio puede tener un único gasto presupuestario asociado; eventos e incidencias pueden referenciar tareas sin duplicarlas.

## Navegación y pantallas

Barra principal: Inicio, Agenda, Tareas, Menú e Inventario. Compras, presupuesto, miembros, incidencias, documentos y ajustes son accesos contextuales. El presupuesto permite navegar por meses, separar ingresos, agrupar gastos por categoría y consultar el ahorro neto. Flujo inicial: acceso/registro → crear o seleccionar hogar → resumen → listas de cada módulo → formulario sencillo.

## Contratos HTTP implementados

- `POST /api/auth/register`, `POST /api/auth/login`
- `DELETE /api/account`
- `GET|POST /api/homes`
- `POST /api/homes/{homeId}/invitations`, `POST /api/invitations/{token}/accept`
- `GET|POST /api/homes/{homeId}/tasks`
- `PATCH /api/homes/{homeId}/tasks/{taskId}`
- `POST /api/homes/{homeId}/tasks/{taskId}/checklist`
- `PATCH /api/homes/{homeId}/tasks/{taskId}/checklist/{itemId}`
- `GET /api/homes/{homeId}/members`
- `GET|POST /api/homes/{homeId}/events`
- `GET|POST /api/homes/{homeId}/meals`
- `GET|POST /api/homes/{homeId}/products`
- `GET /api/homes/{homeId}/products/by-barcode/{barcode}`
- `PUT /api/homes/{homeId}/products/{productId}/barcode`
- `GET|POST /api/homes/{homeId}/shopping-lists`
- `POST /api/homes/{homeId}/shopping-lists/{listId}/items`
- `PATCH /api/homes/{homeId}/shopping-lists/{listId}/items/{itemId}`
- `POST /api/homes/{homeId}/shopping-lists/{listId}/receive`
- `GET /api/homes/{homeId}/budget?month=AAAA-MM`
- `POST /api/homes/{homeId}/budget/entries`
- `DELETE /api/homes/{homeId}/budget/entries/{entryId}`
- `POST /api/homes/{homeId}/products/{productId}/movements`
- `GET|POST /api/homes/{homeId}/products/{productId}/batches`
- `POST /api/homes/{homeId}/products/{productId}/batches/{batchId}/consume`
- `GET /api/homes/{homeId}/alerts`
- `POST /api/devices`, `POST /api/devices/deactivate`
- `GET|POST /api/homes/{homeId}/reminders`
- `DELETE /api/homes/{homeId}/reminders/{reminderId}`
- `GET|POST /api/homes/{homeId}/recipes`
- `GET|POST /api/homes/{homeId}/issues`
- `PATCH /api/homes/{homeId}/issues/{issueId}`
- `POST /api/homes/{homeId}/issues/{issueId}/create-task`

Swagger en `/swagger`. Los errores internos se normalizan como `Problem Details` e incluyen un identificador de correlación sin exponer la excepción. El registro valida nombre, correo y longitud de contraseña; sigue pendiente ampliar la validación sistemática de todos los contratos.

## Seguridad y observabilidad

La API exige una clave JWT de al menos 32 bytes y se niega a iniciar en producción con la clave de desarrollo. Registro e inicio de sesión usan una ventana fija por dirección IP para limitar intentos. Todas las respuestas incluyen `X-Correlation-ID`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` y `Referrer-Policy: no-referrer`; el servidor registra método, ruta sin query string, estado y latencia dentro del ámbito de correlación.

El acceso usa JWT de 15 minutos y refresh tokens aleatorios de 30 días. PostgreSQL conserva únicamente su hash SHA-256. Cada renovación rota el token dentro de una familia; reutilizar uno revocado invalida toda la familia. `POST /api/auth/logout` revoca la familia activa y la eliminación de cuenta borra sus sesiones. El cliente guarda las credenciales en SecureStore o `localStorage`, evita renovaciones simultáneas y renueva antes de expirar tanto para HTTP como para SignalR. Las duraciones se configuran mediante `Security:AccessTokenMinutes` y `Security:RefreshTokenDays`.

`GET|PUT /api/account` permite consultar y editar nombre y correo tras confirmar la contraseña actual. `PUT /api/account/password` comprueba la contraseña anterior, aplica la misma política de longitud que el registro e incrementa `TokenVersion`. Cada JWT contiene esa versión y la autenticación la contrasta con PostgreSQL, por lo que un cambio de contraseña invalida inmediatamente los JWT emitidos y revoca todos los refresh tokens. La interfaz limpia además credenciales, caché offline y hogar activo antes de volver al acceso.

La recuperación usa `POST /api/auth/password-reset/request` y `POST /api/auth/password-reset/confirm`. La solicitud siempre devuelve el mismo mensaje para no revelar si un correo existe. Los tokens contienen 256 bits aleatorios, PostgreSQL guarda únicamente SHA-256, una nueva solicitud invalida la anterior y cada token caduca tras `Security:PasswordResetMinutes` (30 minutos por defecto). Al confirmar se aplica la política de contraseña, se incrementa `TokenVersion` y se revocan todos los refresh tokens. Desarrollo y pruebas registran el enlace local; producción lo envía por SMTP configurado mediante `PasswordReset__Smtp__Host`, `Port`, `EnableSsl`, `From`, `Username` y `Password`.

`GET /health/live` comprueba que el proceso responde. `GET /health/ready` y el alias compatible `GET /health` verifican una conexión real con PostgreSQL y devuelven `503` si no está disponible. Estos endpoints separan la sonda de vida de la de preparación para despliegues y supervisión.

La imagen de producción ejecuta .NET 9 como usuario no privilegiado, conserva los archivos privados en `/app/App_Data` y usa readiness como healthcheck. La plantilla de Compose mantiene PostgreSQL y los archivos en volúmenes separados, puede aplicar migraciones al arrancar una única instancia y solo publica la API en loopback para colocarla detrás de un proxy HTTPS. En Production Swagger queda deshabilitado y CORS se limita a `Cors:AllowedOrigins`; los orígenes loopback dinámicos solo se admiten fuera de Production.

El hub autenticado `GET /hubs/home` acepta el JWT mediante `accessTokenFactory`. Cada cliente invoca `JoinHome(homeId)`; el servidor vuelve a comprobar la membresía antes de añadir la conexión al grupo. Tras una escritura HTTP correcta, el backend publica `HomeChanged` solo al grupo correspondiente y la app invalida las consultas afectadas. El cliente muestra el estado de la conexión y reintenta automáticamente tras cortes temporales.

La app conserva el identificador del hogar activo mientras dura la sesión. El selector solo ofrece los hogares devueltos por `GET /api/homes`; al cambiar, todas las consultas usan claves que incluyen el nuevo `HomeId` y SignalR abandona la conexión anterior para unirse al grupo autorizado del nuevo hogar. Crear un hogar adicional se realiza en un modal y lo selecciona al completarse. El contexto activo se elimina al cerrar o perder la sesión.

La gestión de miembros usa los roles `Admin` y `Member`. Cualquier integrante puede consultar el directorio, pero solo un administrador puede usar `PUT /api/homes/{homeId}/members/{memberId}/role` y `DELETE /api/homes/{homeId}/members/{memberId}`. Ambas operaciones bloquean la fila del hogar durante la decisión para impedir que cambios simultáneos dejen el hogar sin administración. Al retirar a una persona se eliminan sus recordatorios y permisos de ese hogar, se desasignan sus tareas e incidencias y se borran sus documentos privados para evitar contenido huérfano.

Las invitaciones se generan con 256 bits aleatorios, caducan en siete días y se vinculan al correo normalizado de la persona destinataria. Mientras estén activas, repetir la invitación devuelve el mismo enlace `homemanager://invite?token=...` en vez de crear duplicados. La aceptación contrasta el correo con la cuenta autenticada, solo puede realizarse una vez y devuelve el `HomeId` para seleccionarlo. La app abre el enlace profundo o permite pegar el token manualmente, tanto si la cuenta ya tiene hogares como durante el alta inicial.

La cola offline usa Async Storage para conservar hasta 100 escrituras JSON seguras. Las operaciones `PATCH`, `PUT` y `DELETE` repetidas sobre el mismo recurso se compactan al último estado; los movimientos, lotes y recepciones conservan en el cuerpo su clave estable de idempotencia durante todos los reintentos. NetInfo activa el vaciado secuencial al recuperar Internet y TanStack Query vuelve a consultar únicamente los recursos confirmados. Las subidas de archivos y las creaciones que todavía no tienen idempotencia de servidor no se encolan.

## Plan incremental

1. Endurecer Fase 1: migraciones, validación, permisos configurables, invitación por enlace, dashboard agregado y pruebas de aislamiento.
2. Agenda y tareas: checklists, participantes, recurrencias inmutables, ejecuciones y rotación.
3. Inventario/alimentación: lotes, unidades compatibles, recetas, reservas, movimientos atómicos y confirmación de compra.
4. SignalR, cola offline idempotente, resolución visible de conflictos, push, documentos privados y escáner.
5. Pruebas E2E/multiusuario, accesibilidad, observabilidad, copias/exportación/borrado y publicación.

## Límites explícitos de esta versión

La Fase 5 comienza con un proyecto xUnit de integración basado en `WebApplicationFactory` y Testcontainers. Cada ejecución usa un PostgreSQL 17 efímero y verifica aislamiento de productos, tareas, incidencias, compras, lotes y adjuntos entre hogares; ACL de documentos privados; recordatorios personales; repetición idempotente de movimientos; retiradas concurrentes y grupos multiusuario de SignalR. Los conflictos de serialización de PostgreSQL se traducen a `409 Conflict` en lugar de exponer un error interno. El cliente incorpora Jest con `jest-expo`; la cola offline vive en un módulo aislado con pruebas de persistencia, compactación, orden de reintento y tratamiento de errores permanentes.

La capa móvil añade semántica de lector de pantalla a navegación, formularios, tareas y modales; comunica estados seleccionados, ocupados y deshabilitados, y anuncia cambios de conexión o cola offline. Los controles principales respetan un objetivo táctil mínimo de 44 puntos. `useWindowDimensions` adapta el ancho de contenido y la cabecera a ventanas estrechas, web y escalado de fuente elevado.

El backend incorpora pruebas de regresión para las sondas de salud, las cabeceras defensivas, la propagación y sustitución del identificador de correlación, la validación de credenciales y la respuesta `429 Too Many Requests` al superar el límite de autenticación.

La API permite adjuntar a incidencias imágenes, PDF, texto y documentos de Office de hasta 10 MB. Los metadatos se guardan en PostgreSQL y el contenido en almacenamiento privado configurable (`AttachmentStorage:Root`); la descarga vuelve a comprobar membresía y `HomeId`, y solo el autor o un administrador puede borrar el archivo. En producción este almacenamiento debe sustituirse por un servicio de objetos persistente y privado.

La interfaz de incidencias permite seleccionar archivos mediante el selector nativo, subirlos con autenticación, descargarlos o previsualizarlos y solicitar su borrado. En web la descarga utiliza un `Blob`; en Android e iOS se usa el almacenamiento temporal y la previsualización o compartición del sistema.

Los documentos compartidos se almacenan fuera del contenido público y pueden ser visibles para todo el hogar o privados para el propietario y una ACL de miembros seleccionados. Listado y descarga aplican la ACL en el backend; solo el propietario o un administrador puede cambiar permisos o borrar. La interfaz los mantiene como acceso secundario y permite crear, abrir, descargar y administrar sus permisos mediante modales.

Los lotes de inventario registran cantidad, fecha de caducidad, código y ubicación. Su alta y consumo actualizan el stock total dentro de una transacción y usan claves de idempotencia por hogar. El resumen de alertas calcula el stock bajo y las caducidades dentro de un umbral configurable usando la zona horaria del hogar; la interfaz lo expone como acceso secundario.

Los recordatorios pertenecen a un usuario y a una tarea o evento del mismo hogar. El backend comprueba membresía, evita duplicados mediante idempotencia, cancela avisos de tareas completadas y un servicio en segundo plano entrega los avisos mediante Expo Push. En Android e iOS la app solicita permiso y registra el token Expo; si no hay `projectId` de EAS usa una notificación local. La entrega push remota requiere una development build y credenciales FCM/APNs configuradas en EAS.

Los productos pueden tener un código de barras único dentro de cada hogar. El backend permite buscarlo o vincularlo sin exponer productos de otros hogares. En Inventario, el escáner contextual usa `expo-camera`, permite introducir el código manualmente, crear o vincular un producto y registrar una entrada rápida de stock.

SignalR mantiene sincronizadas las consultas de tareas, agenda, menú, inventario, compras, presupuesto, incidencias, documentos, alertas y recordatorios. La pertenencia al hogar se comprueba tanto en los endpoints HTTP como al entrar en cada grupo del hub; un usuario ajeno no puede suscribirse a sus eventos. La cola offline cubre los cambios de estado naturalmente idempotentes y las operaciones que ya disponen de claves de idempotencia en la API.

No están implementados aún: edición y borrado completos de cada recurso, recurrencias, rotaciones, comentarios, reservas de ingredientes, sugerencias automáticas y autorización granular. La eliminación de cuenta y sus datos asociados sí está disponible; la API de recetas ya existe y su editor completo en la app queda para un incremento posterior.

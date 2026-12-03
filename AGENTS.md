# AGENTS.md — Home Manager

## Estado actual

El proyecto ha completado la **Fase 4: funciones complementarias** y el cierre técnico de la **Fase 5: calidad y publicación**. El proyecto móvil ya está vinculado a Expo/EAS y el repositorio está preparado para despliegue y builds; quedan operaciones externas de hosting, firma, pruebas físicas y publicación con Apple y Google.

Fecha de actualización: 3 de diciembre de 2026.

## Fases completadas

### Fase 1 — Base funcional

Implementado:

- Aplicación Expo/React Native con TypeScript.
- API REST ASP.NET Core y PostgreSQL.
- Registro e inicio de sesión mediante JWT.
- Contraseñas almacenadas mediante hash.
- Creación de hogares.
- Invitaciones con token y caducidad.
- Miembros y aislamiento de datos por hogar.
- Swagger/OpenAPI.
- Credenciales móviles con SecureStore y alternativa web con `localStorage`.

Pendiente de endurecimiento:

- Permisos configurables por recurso más allá de los roles Admin y Member.

### Fase 2 — Organización doméstica

Implementado:

- Agenda mensual con eventos y tareas.
- Navegación entre meses y detalle por día.
- Tareas con fecha, prioridad, responsable y estado.
- Estados pendiente, en proceso, completada y aplazada.
- Checklists persistentes.
- Conversión de incidencias en tareas sin duplicarlas.
- Formularios de creación mediante modales.

Pendiente:

- Recurrencias de eventos y tareas.
- Rotaciones automáticas.
- Comentarios y fotografías.
- Participantes y recordatorios configurables.
- Edición y borrado completos.
- Estadísticas por integrante.

### Fase 3 — Alimentación, inventario y compras

Implementado:

- Productos de inventario.
- Cantidad, unidad, mínimo y ubicación básica.
- Movimientos atómicos con claves de idempotencia.
- Prevención de stock negativo.
- Aviso visual de stock bajo.
- Listas y artículos de compra.
- Marcado de artículos comprados.
- Confirmación separada de recepción.
- Actualización del inventario al confirmar la entrada.
- Creación automática de productos recibidos que aún no existen.
- Modelo y API de recetas e ingredientes.
- Relación opcional entre entradas de menú y recetas.

Pendiente:

- Editor móvil completo de recetas.
- Categorías y ubicaciones configurables.
- Reservas de ingredientes.
- Cálculo de faltantes para menús.
- Consumo confirmado al cocinar.
- Unidades compatibles y ajuste de raciones.
- Sugerencias de recetas y generación inteligente de compras.

## Fase 4 — Funciones complementarias (completada)

Implementado en esta fase:

- Registro de incidencias domésticas.
- Descripción, ubicación, prioridad y responsable.
- Estados pendiente, en reparación y resuelta.
- Fecha de resolución.
- Conversión idempotente de una incidencia en tarea.
- Acceso secundario a incidencias, sin añadir una sexta pestaña principal.
- API de fotografías y archivos asociados a incidencias (subida, listado, descarga y borrado autorizado).
- Archivos privados acotados por hogar, con límite de 10 MB y tipos permitidos.
- Interfaz móvil y web para seleccionar, subir, abrir, descargar y borrar adjuntos de incidencias.
- Documentos compartidos para todo el hogar o restringidos mediante permisos por usuario.
- Gestión móvil y web de documentos, permisos, descarga y borrado autorizado.
- Lotes de inventario con cantidad, caducidad, código y ubicación opcionales.
- Entradas y consumos de lote atómicos e idempotentes, sincronizados con el stock total.
- Alertas por stock bajo y por lotes caducados o próximos a caducar según la zona horaria del hogar.
- Acceso secundario a alertas y alta de lotes mediante modal en móvil y web.
- Recordatorios personales para tareas y eventos, persistentes y cancelables.
- Registro de dispositivos mediante tokens Expo y entrega push desde un servicio en segundo plano.
- Notificaciones locales como alternativa cuando aún no existe un proyecto EAS configurado.
- Cancelación automática de recordatorios pendientes al completar una tarea.
- Códigos de barras únicos por hogar para productos de inventario.
- Escáner contextual con cámara, búsqueda manual, creación y vinculación de productos.
- Entrada rápida de una unidad tras reconocer un producto escaneado.
- Sincronización en tiempo real con SignalR para los recursos de cada hogar.
- Hub autenticado con JWT, grupos aislados por hogar y reconexión automática del cliente.
- Invalidación selectiva de la caché móvil al recibir cambios de otro dispositivo.
- Cola offline persistente para cambios idempotentes de tareas, inventario, compras, incidencias, documentos y recordatorios.
- Reintento automático al recuperar Internet, compactación de cambios repetidos y límite de 100 operaciones pendientes.
- Indicador visible de cambios pendientes y limpieza segura de la cola al cerrar sesión.

Siguiente trabajo recomendado, en este orden:

1. Desplegar la API y configurar su URL HTTPS en los entornos preview y production de EAS.
2. Ejecutar builds internos Android/iOS y completar pruebas en dispositivos físicos.
3. Crear las fichas de Google Play y App Store Connect y realizar el envío a pruebas cerradas.

## Fase 5 — Calidad y publicación

Cierre técnico completado. Pendiente de ejecución externa: despliegue HTTPS, builds firmados, pruebas en dispositivos y envío a tiendas.

Implementado:

- Proyecto xUnit de integración incluido en `HomeManager.sln`.
- PostgreSQL 17 efímero mediante Testcontainers, sin usar la base local.
- Aplicación automática de migraciones antes de las pruebas.
- Prueba de aislamiento de productos entre hogares.
- Prueba de idempotencia de movimientos de inventario.
- Prueba de retiradas concurrentes y prevención de stock negativo.
- Conversión de conflictos de serialización concurrente en respuesta HTTP 409.
- Pruebas de aislamiento de tareas e incidencias entre hogares.
- Prueba de documentos privados ocultos y concesión explícita de acceso.
- Prueba de recordatorios personales entre miembros del mismo hogar.
- Prueba multiusuario de SignalR con recepción entre miembros y rechazo de usuarios externos.
- Jest configurado con `jest-expo` para pruebas del cliente.
- Cola offline extraída a un módulo comprobable con persistencia, compactación y vaciado secuencial.
- Pruebas unitarias de restauración, compactación, reintento y descarte de errores permanentes de la cola offline.
- Pruebas de aislamiento para listas de compra, lotes de inventario y adjuntos de incidencias.
- Botones reutilizables con nombre, rol, estado ocupado y estado deshabilitado accesibles.
- Roles y estados para pestañas, tareas, checklists y selectores de estado.
- Etiquetas para acceso, cierre de sesión, accesos secundarios, navegación y cierre de modales.
- Regiones dinámicas para anunciar conexión en directo y operaciones offline pendientes.
- Objetivos táctiles mínimos de 44 puntos en controles principales.
- Diseño adaptable al ancho de ventana y al escalado de texto del sistema.
- Pruebas con React Native Testing Library para semántica y estados de los botones.
- Validación obligatoria de la clave JWT y rechazo de la clave de desarrollo en producción.
- Limitación por dirección IP de los intentos de registro e inicio de sesión.
- Validación defensiva de nombre, correo y longitud de contraseña en el registro.
- Respuestas `Problem Details` para errores internos sin filtrar detalles sensibles.
- Identificador de correlación por petición, registro estructurado de estado y latencia y cabeceras HTTP defensivas.
- Comprobaciones separadas de proceso vivo y disponibilidad real de PostgreSQL.
- Pruebas de integración para salud, cabeceras, correlación, validación y límite de autenticación.
- Copias conjuntas de PostgreSQL y archivos privados con manifiesto SHA-256.
- Restauración en una base alternativa y prueba de recuperación aislada y eliminable.
- Documentación de retención, almacenamiento externo, cifrado y recuperación operativa.
- Identidad visual, identificadores nativos y pantalla de arranque de Home Manager.
- Perfiles Expo Build para desarrollo, simulador, preview y producción con versionado remoto.
- Preflight automatizado y guía para firma, pruebas internas y envío a Google Play y App Store Connect.
- Eliminación de cuenta con contraseña y confirmación explícita desde un acceso secundario.
- Revocación de tokens de cuentas eliminadas, limpieza de hogares exclusivos y sucesión administrativa en hogares compartidos.
- Borradores de privacidad, declaración de datos y ficha de tiendas pendientes únicamente de datos legales y URLs públicas.
- Refresh tokens rotatorios almacenados mediante hash, con detección de reutilización y revocación de la familia comprometida.
- Renovación automática de sesión en móvil y web, almacenamiento seguro y revocación del refresh token al cerrar sesión.
- Pruebas de integración y cliente para rotación, reutilización, cierre y renovación concurrente de sesión.
- Selector accesible de hogar activo con persistencia local, cambio seguro del contexto de consultas y SignalR y creación de hogares adicionales mediante modal.
- Edición de nombre y correo con reautenticación, y cambio de contraseña desde la interfaz de cuenta.
- Versión de seguridad incluida en cada JWT para invalidar inmediatamente todas las sesiones al cambiar la contraseña.
- Pruebas de perfil, correo duplicado, contraseña y revocación conjunta de JWT y refresh tokens.
- Gestión de miembros y roles Admin/Member desde un acceso secundario, con promoción, degradación, salida y expulsión autorizadas en backend.
- Protección transaccional del último administrador y limpieza de asignaciones, recordatorios, permisos y documentos privados al retirar un miembro.
- Pruebas de autorización para cambios de rol, pérdida de acceso y conservación obligatoria de una persona administradora.
- Invitaciones creadas desde la gestión de miembros mediante enlaces profundos `homemanager://`, reutilizables hasta su aceptación y con caducidad de siete días.
- Aceptación desde enlace o token en móvil y web, selección automática del hogar incorporado y comprobación del correo destinatario en backend.
- Pruebas de enlaces, correo incorrecto, reutilización previa, aceptación única y rechazo de miembros ya incorporados.
- Recuperación de contraseña con tokens aleatorios de un solo uso, hash en PostgreSQL, caducidad configurable y entrega SMTP en producción.
- Apertura mediante enlace profundo `homemanager://reset-password` o token manual, y revocación inmediata de JWT y refresh tokens al restablecer.
- Pruebas de sustitución de solicitudes anteriores, uso único, política de contraseña y cierre de sesiones existentes.
- Imagen Docker multi-stage del backend ejecutada como usuario no privilegiado y con healthcheck de disponibilidad.
- Plantilla de producción con PostgreSQL, migraciones controladas, volúmenes persistentes y exposición local para proxy HTTPS.
- CORS configurable por origen en producción y Swagger deshabilitado fuera de entornos de desarrollo y pruebas.
- Integración continua para compilar y probar backend, cliente Expo, exportación web e imagen Docker en cada pull request y cambio de `main`.
- Revisión semanal automatizada de dependencias NuGet, npm, GitHub Actions e imágenes Docker mediante Dependabot.
- Prueba E2E con Chromium del registro, creación de hogar, cierre de sesión y nuevo acceso contra API y PostgreSQL desechables.

Cobertura completada:

- Pruebas unitarias, de integración y de interfaz.
- Pruebas de aislamiento entre hogares.
- Pruebas de concurrencia e idempotencia.
- Pruebas multiusuario.
- Accesibilidad y adaptación móvil.
- Seguridad, observabilidad y copias de seguridad.
- Preparación para Android e iOS.

## Arquitectura y ejecución

- Móvil: `apps/mobile`
- Backend: `src/backend/HomeManager.Api`
- Documentación: `docs/ARCHITECTURE.md`
- PostgreSQL local: `docker-compose.yml`
- Migraciones: `src/backend/HomeManager.Api/Migrations`

Comandos habituales:

```powershell
docker compose up -d
dotnet tool restore
dotnet tool run dotnet-ef database update --project src/backend/HomeManager.Api
dotnet run --project src/backend/HomeManager.Api --urls http://0.0.0.0:5080
```

En otra terminal:

```powershell
cd apps/mobile
npx expo start --web --clear
```

## Reglas para continuar el desarrollo

- Mantener el aislamiento por `HomeId` en todas las consultas y operaciones.
- Comprobar la membresía en el backend; nunca confiar solo en el cliente.
- No devolver entidades de Entity Framework con navegaciones bidireccionales. Usar DTOs o proyecciones planas para evitar ciclos JSON.
- Aplicar transacciones e idempotencia en movimientos de inventario y confirmaciones de compra.
- Marcar un artículo como comprado no debe incrementar el inventario; solo la confirmación de recepción puede hacerlo.
- No descontar ingredientes hasta que el usuario confirme el consumo.
- Toda creación contextual en la interfaz debe abrir un modal.
- Mantener Inicio, Agenda, Tareas, Menú e Inventario como navegación principal. Compras, incidencias, documentos y configuración deben ser accesos secundarios o contextuales.
- No presentar funciones pendientes mediante botones decorativos o datos simulados.
- Al añadir entidades, generar y aplicar una migración de EF Core.
- Actualizar `CHANGELOG.md` en cada bloque de trabajo. Anotar los cambios bajo `Cambios sin publicar` antes de entregar, usando las categorías Añadido, Cambiado, Corregido, Seguridad, Eliminado u Obsoleto según corresponda.
- Antes de entregar cambios, ejecutar:

```powershell
dotnet build HomeManager.sln --configuration Release
cd apps/mobile
npx tsc --noEmit
npx expo export --platform web --output-dir dist-verification
```

## Problemas corregidos que no deben reintroducirse

- En web, la API debe usar `http://localhost:5080`; `10.0.2.2` es solo para el emulador Android.
- SecureStore no funciona en web; usar el adaptador existente con `localStorage`.
- Mantener `MapInboundClaims = false` o aceptar tanto `sub` como `NameIdentifier` al leer el usuario del JWT.
- No serializar directamente relaciones como `Task → ChecklistItem → Task`, `ShoppingList → Item → ShoppingList` o `Recipe → Ingredient → Recipe`.
- Esperar a que exista un hogar activo antes de acceder a `home.id`.

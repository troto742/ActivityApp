# AGENTS.md — Home Manager

## Estado actual

El proyecto ha completado la **Fase 4: funciones complementarias** y ha iniciado la **Fase 5: calidad y publicación** con pruebas de integración del backend.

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

- Refresh tokens rotatorios.
- Permisos configurables y autorización granular.
- Recuperación de contraseña.
- Edición completa del perfil y cambio entre varios hogares desde la interfaz.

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

## Fase actual — Fase 4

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

1. Preparar copias de seguridad y recuperación verificable.
2. Preparar publicación Android/iOS.

## Fase 5 — Calidad y publicación

Iniciada.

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

Debe incluir:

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

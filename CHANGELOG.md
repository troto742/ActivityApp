# Registro de cambios

Este documento recoge los cambios relevantes de Home Manager. Se mantiene siguiendo una estructura inspirada en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## Cambios sin publicar

### Añadido

- Turnos en rutinas diarias, semanales y quincenales. El hogar puede ordenar a los participantes y gestionar la rotación desde Hoy.

- Escaneo de tickets en Compras con foto o archivo JPG/PNG, lectura en el servidor y revisión de productos, cantidades, unidades, importes y total pagado. La confirmación registra la compra recibida y un único gasto.

- Planificación directa desde las sugerencias de recetas. Se puede elegir día, tipo de comida y raciones, y abrir el día elegido al guardar.

- Acción «Se acabó» en Inventario. Confirma la retirada del stock y los lotes y añade el producto a la lista habitual del hogar, salvo que ya esté por comprar o por recibir.

- Los faltantes del menú semanal tienen en cuenta las compras por hacer y las compras por recibir. La revisión desglosa las cantidades por lista y avisa si cambiaron antes de guardar.

- Plantillas del menú semanal por hogar. Conservan los días, los platos, las recetas vinculadas y las raciones para reutilizar la semana completa o una selección de días, tipos de comida y platos.

- Sugerencias de recetas guardadas y del recetario inicial según el inventario, con cantidades que faltan y prioridad para los lotes que caducan en los próximos siete días.

- Registro de platos cocinados desde Hoy, con revisión de las cantidades consumidas, descuento confirmado del inventario y prioridad para los lotes que antes caducan.

- Copia de los platos de una semana de menú a otra, conservando el día, la receta y las raciones planificadas.
- Raciones por plato y borrador de compra semanal que agrupa ingredientes, descuenta el stock en unidades compatibles y permite quitar artículos o ajustar cantidades antes de guardar.

- Catálogo compartido entre Compras e Inventario con productos cotidianos, botiquín, bebé, menaje, bricolaje y herramientas.
- Recetario inicial con ideas veganas, vegetarianas, de pescado y de carne, búsqueda por ingrediente y kcal estimadas por ración editables.

- Borradores para repetir listas anteriores y reponer mínimos de inventario. Se pueden excluir artículos, consultar el stock compatible y ajustar cantidades antes de guardar una lista completa.
- Recetas base de dos raciones con ingredientes, cantidades y preparación para todos los platos sugeridos. Se pueden editar y vincular al menú.

- Pantalla Hoy con tareas vencidas y pendientes, agenda y menú del día. Permite completar o aplazar a mañana desde la misma lista.
- Rutinas diarias, semanales y quincenales con una próxima tarea por rutina, listas de comprobación reutilizadas y opción de dejar de repetir.

- Selectores de opciones habituales, fechas, horas, unidades y ubicaciones en los formularios del hogar. Compras permite repetir artículos, Menú reutiliza platos anteriores, Recetas añade ingredientes desde el inventario y Presupuesto recupera conceptos con su categoría.

- Despliegue familiar de Expo web y la API bajo un mismo dominio, con proxy HTTPS y almacenamiento persistente.
- Borrado confirmado de productos del inventario, con retirada de sus lotes y conservación de las recetas, compras y gastos.
- Búsqueda en Inventario por nombre, ubicación o código y filtros por categoría y stock bajo.
- Altas con cantidad inicial, unidad, stock mínimo y ubicación, y edición de la ficha del producto.
- Ajustes de stock con cantidades decimales y selección de lote para las retiradas.
- Filtros en Presupuesto, Alertas, Incidencias y Recordatorios, con búsqueda en movimientos e incidencias.
- Edición de movimientos manuales de presupuesto, prioridades al registrar incidencias y opción de reabrirlas.
- Creación de avisos para tareas y eventos desde Recordatorios, con fecha, hora e historial de envíos.
- Preparación de la compra desde la vista Semana de Menú. Suma las recetas planificadas, agrupa los ingredientes en la misma unidad y descuenta las existencias antes de completar la lista.
- Categorías persistentes y editables para el inventario, con secciones de Alimentación, Limpieza, Huerto y jardín, Mascotas, Papelería, Baño e higiene y Otros.
- Acción en cada receta y comida planificada para calcular los ingredientes que faltan y añadirlos a la lista `Ingredientes del menú` sin duplicarlos.
- Prueba de integración del cálculo de faltantes de recetas respecto al inventario.
- Recetario del hogar con nombre, raciones, tiempo, ingredientes, cantidades, unidades y pasos de preparación, editable desde la sección Menú.
- Selección de recetas al planificar una comida, con vista previa de ingredientes y datos de preparación.

### Cambiado

- Listas de compra compactas, agrupadas por secciones y con progreso visible, marcado en un toque y edición bajo el menú de cada artículo.

- Compras abre una lista a la vez y separa los artículos pendientes, por recibir y recibidos. Marcar como comprado requiere un toque y el precio se anota aparte.
- Inventario permite sumar o restar una unidad directamente, abrir el ajuste detallado en «Más» y preparar una compra de reposición.

- Paleta cálida de crema, arena y verde salvia con terracota para avisos, aplicada también al arranque y a los controles móviles.

- La vista móvil concentra los accesos del hogar en «Más» y reduce el espacio de la cabecera, el formulario de acceso y la navegación.

- La configuración móvil y los perfiles EAS usan `https://casa.troto.es` como servidor de la API, sin valores locales de reserva en el cliente publicado.
- Las pantallas secundarias usan controles pastel, mensajes de error visibles y accesos contextuales, con opciones de 7, 14 y 30 días para revisar caducidades.
- Restaurado el diseño anterior de la aplicación, con la cabecera pastel y los accesos rápidos visibles.
- Menú presenta en un único selector las vistas Día, Semana y Recetas, con tarjetas de comida más compactas y una jerarquía visual más clara.
- Inventario muestra un resumen de stock, secciones por categoría y tarjetas adaptables en una o dos columnas.
- Los productos creados al confirmar una compra se clasifican automáticamente; planificar una comida no aumenta el stock hasta confirmar su recepción.
- Cada desayuno, almuerzo, merienda o cena admite ahora varios platos independientes, que se pueden añadir, editar y borrar por separado en las vistas diaria y semanal.
- La interfaz de Menú separa claramente el planificador y el recetario mediante dos vistas accesibles.
- Tareas abandona la distribución tipo Trello y muestra una vista directa con resumen, filtros por estado, orden por fecha, tarjetas adaptables y checklists desplegables.

### Corregido

- En la web, las invitaciones al hogar tienen un enlace que se puede copiar y abrir en el navegador. La invitación se conserva durante el acceso y muestra los errores al intentar aceptarla.

- En Android, las fotos del ticket se adjuntan desde el archivo nativo para que el servidor pueda leerlas.

- Los nombres largos de las listas de compra dejan espacio para pulsar las acciones en Android.

- La app avisa si el servidor aún no admite rutinas o aplazamientos con fecha, antes de enviar cambios que una API anterior guardaría incompletos.

- Las pestañas móviles reservan su propio espacio y respetan la zona segura del teléfono, incluidos los botones y gestos de navegación del sistema.

- La validación horaria de recordatorios y las claves de ajustes de inventario respetan la regla de pureza de React.
- El proxy de `casa.troto.es` reenvía `/api`, `/hubs` y `/health` al backend para el APK de Android, y mantiene el acceso de la web publicada por `/backend`.
- Retirada de inventario entre varios lotes en modo automático, empezando por el stock sin lote y las caducidades más cercanas.
- Las retiradas de stock mantienen la coherencia entre el total del producto y las cantidades registradas en lotes.

- La recepción de una compra mantiene separadas las cantidades del mismo producto cuando se registran en unidades distintas.

- El encabezado mantiene ahora la acción de cerrar sesión dentro del área visible y pulsable incluso con nombres de hogar largos o ventanas estrechas.

### Corregido

- Los tableros creados con una plantilla muestran inmediatamente sus tarjetas predeterminadas, y una migración completa los tableros de rutina antiguos que estaban vacíos sin duplicar tareas.
- Los productos de una lista de compra se pueden editar antes de recibirlos, incluyendo nombre, cantidad y unidad.
- La confirmación para borrar productos y listas de compra ahora ejecuta la acción correctamente en web y mantiene el diálogo nativo en Android e iOS.

### Cambiado

- Renovación visual general con acceso en formato de bienvenida, cabecera pastel con mayor jerarquía, accesos rápidos agrupados, navegación principal con iconos y una zona de trabajo diferenciada y adaptable.
- Navegación móvil persistente en la parte inferior, accesos rápidos en una sola fila desplazable y acción contextual visible para cambiar de sección sin recorrer toda la página.
- Las plantillas de tableros de Rutina diaria, Rutina semanal, Limpieza y Proyecto del hogar crean cinco tarjetas básicas con pasos sugeridos.
- Dependencias móviles alineadas con los parches compatibles actuales de Expo SDK 58.

### Añadido

- Planificador de menú con vistas diaria y semanal, navegación por fechas y espacios editables para desayuno, almuerzo, merienda y cena.
- Tableros de tareas específicos por hogar, con plantillas de rutina, creación personalizada, filtrado, asignación de tareas y borrado sin perder las tareas.
- Vista tipo Trello en Agenda con columnas por estado, tarjetas de tarea, progreso de checklist, próximos eventos y movimiento funcional entre columnas.
- Diseño adaptable de Compras con cada producto en su propia tarjeta, estados visibles, acciones alineadas y dos columnas en pantallas anchas.
- Categorías desplegables de Jardín, Papelería y Comida para perro en el selector rápido de Compras, con productos habituales listos para añadir.
- Selector rápido de Compras con verduras, frutas, opciones veganas, carne y pescado, alimentación general y un catálogo completo de limpieza; permite indicar cantidad y unidad, añadir varios seguidos y evita duplicados visibles.
- Borrado confirmado de productos y listas de compra completas; conserva inventario y gastos históricos de artículos ya recibidos y elimina los movimientos provisionales.
- Confirmación integrada de recepción al registrar una compra, que crea o actualiza el producto de inventario sin introducirlo dos veces.
- Mensaje de error visible al añadir productos y prueba de regresión para múltiples artículos dentro de una misma lista.
- Presupuesto mensual compartido por hogar con ingresos individualizados, gastos agrupados en veinte categorías y categoría personalizada.
- Resumen automático de ingresos, gastos y ahorro neto, con navegación entre meses y detalle de cada movimiento.
- Vinculación de Compras con Presupuesto: el precio real de cada producto comprado genera un gasto y desmarcarlo lo retira sin duplicados.
- Pruebas de integración para cálculos mensuales, aislamiento entre hogares y sincronización de gastos procedentes de compras.
- Página de registro de cambios del proyecto.
- Selector de tareas domésticas habituales al crear una tarea, con alternativa de texto libre y hora configurable.
- Regla de desarrollo que obliga a actualizar este documento en cada bloque de trabajo.
- Scripts para respaldar PostgreSQL y los archivos privados con manifiesto y hashes SHA-256.
- Restauración segura en una base alternativa y prueba automática de recuperación sobre destinos temporales.
- Guía de operación, retención, cifrado y comprobación periódica de las copias.
- Identidad visual propia de Home Manager para icono, splash y Android adaptive icon.
- Identificadores Android/iOS, perfiles Expo Build y envío controlado a tiendas mediante `eas.json`.
- Proyecto móvil vinculado a `@pingus2000/home-manager` con su identificador EAS real y verificable.
- Development build con `expo-dev-client` y preflight automatizado para publicación móvil.
- Guía de publicación, pruebas internas, firma y requisitos pendientes de las cuentas de Apple, Google y Expo.
- Eliminación de cuenta dentro de la app con reautenticación, confirmación destructiva y revocación inmediata del JWT.
- Limpieza de hogares exclusivos y conservación segura de hogares compartidos con sucesión de administración.
- Borradores de política de privacidad, eliminación web y fichas de Google Play/App Store basados en los datos realmente tratados.
- Pruebas de integración para eliminación completa, rechazo de contraseña incorrecta y continuidad de hogares compartidos.
- Refresh tokens rotatorios con almacenamiento de hash, migración de base de datos y renovación automática en móvil y web.
- Pruebas de integración para rotación, reutilización y cierre de sesión, y pruebas de cliente para renovación concurrente y credenciales revocadas.
- Selector accesible para cambiar entre hogares, persistencia del hogar activo y alta de hogares adicionales mediante modal.
- Pruebas de interfaz para selección, estado activo y creación de hogares.
- Edición de nombre y correo con confirmación de contraseña, cambio seguro de contraseña y migración de versión de sesión.
- Pruebas de integración para actualización de perfil, correo duplicado e invalidación de todas las sesiones tras cambiar la contraseña.
- Gestión accesible de miembros y roles del hogar, con promoción, degradación, salida y expulsión desde la aplicación.
- Pruebas de autorización para roles, pérdida de acceso y protección del último administrador.
- Flujo completo de invitaciones con enlace profundo, uso manual del token, selección automática del hogar y posibilidad de compartir desde la aplicación.
- Pruebas de invitaciones para correo destinatario, idempotencia previa, aceptación única y enlaces móviles.
- Recuperación de contraseña desde la pantalla de acceso, mediante enlace profundo o token manual y entrega SMTP configurable.
- Migración y pruebas de integración para tokens de recuperación sustituidos, de un solo uso, almacenados como hash y con revocación de sesiones.
- Imagen Docker multi-stage del backend, ejecutada como usuario no privilegiado y con healthcheck de PostgreSQL.
- Plantilla de despliegue con migraciones controladas, volúmenes persistentes y ejemplo de secretos mediante variables de entorno.
- Guía de despliegue del backend detrás de HTTPS y comprobación real del contenedor contra PostgreSQL aislado.
- Flujo de GitHub Actions para backend, PostgreSQL efímero, Expo Doctor, lint, TypeScript, Jest, exportación web y construcción Docker.
- Configuración semanal de Dependabot para NuGet, npm, GitHub Actions e imágenes Docker.
- Prueba E2E con Playwright que recorre registro, creación de hogar, cierre de sesión y nuevo acceso contra PostgreSQL aislado.
- Ejecutor reproducible que aplica migraciones, arranca API y web en puertos separados y limpia todos los recursos temporales.
- Cierre técnico de la Fase 5, con publicación externa documentada como único bloque pendiente.

### Cambiado

- Dependencias compatibles actualizadas dentro de las versiones actuales de .NET 9 y Expo: JWT Bearer, pruebas MVC, OpenAPI y React Query.
- El README enlaza ahora al registro de cambios.
- Las dependencias transitivas se actualizaron sin cambios incompatibles, eliminando el aviso crítico de `npm audit`.
- El estado del proyecto identifica la Fase 4 como completada y la Fase 5 como cierre técnico, sin presentar fases ya terminadas como trabajo activo.
- El README señala el despliegue HTTPS y los builds firmados como siguiente hito externo y enlaza su procedimiento.
- La pantalla principal estrena una identidad pastel rosada y lila, una cabecera con mayor jerarquía, navegación adaptable y un estado vacío más cálido.
- Las fechas límite y los recordatorios de tareas usan ahora la hora indicada por la persona usuaria en vez de fijarse siempre a mediodía.

### Corregido

- Los accesos rápidos y las cinco secciones principales se ajustan ahora en varias filas para evitar textos y botones cortados en pantallas estrechas.
- Las sesiones caducadas o revocadas eliminan ahora el token local, limpian la caché y devuelven al acceso en vez de dejar la aplicación intentando reconectar indefinidamente.
- El backend acepta Expo web desde cualquier puerto local de desarrollo, incluido el 8082 que Metro propone cuando el 8081 está ocupado.
- TypeScript ignora las carpetas de exportación web para que su regeneración no interfiera con la comprobación de tipos.
- Swagger queda oculto en producción y CORS solo permite los orígenes públicos configurados; los puertos loopback dinámicos se conservan para desarrollo.
- Los formularios de cuenta y la selección inicial de hogar ya no provocan actualizaciones de estado síncronas dentro de efectos de React.
- Jest y Playwright usan directorios de pruebas separados para evitar que un corredor intente ejecutar las pruebas del otro.
- Los artefactos generados `bin` y `obj` dejan de estar versionados y continúan excluidos mediante `.gitignore`.

### Seguridad

- Se documentaron los avisos moderados restantes de herramientas Expo/Jest; no se aplica la corrección forzada porque degradaría el proyecto de SDK 58 a SDK 52.
- Los JWT de acceso duran 15 minutos; los refresh tokens duran 30 días, rotan en cada uso y una reutilización revoca toda la familia comprometida.
- Cada JWT incorpora una versión contrastada con la cuenta; cambiar la contraseña incrementa esa versión y revoca inmediatamente JWT y refresh tokens anteriores.
- Las operaciones administrativas de miembros se serializan por hogar y limpian permisos y recursos privados para evitar hogares sin administrador o datos huérfanos.
- Los tokens de invitación usan 256 bits aleatorios y el backend exige que la cuenta autenticada coincida con el correo destinatario.
- Las solicitudes de recuperación no revelan si el correo existe; restablecer la contraseña invalida todos los JWT y refresh tokens anteriores.

## 2026-11-26 — Fases 4 y 5

### Añadido

- Documentos compartidos públicos para el hogar o privados mediante permisos por usuario.
- Lotes de inventario, fechas de caducidad y alertas de stock bajo.
- Recordatorios personales, registro de dispositivos y notificaciones Expo.
- Códigos de barras y escáner contextual para productos.
- Sincronización entre dispositivos mediante SignalR.
- Cola offline persistente con compactación, reintentos e idempotencia.
- Proyecto de pruebas de integración con xUnit, Testcontainers y PostgreSQL 17.
- Pruebas móviles con Jest y React Native Testing Library.
- Mejoras de accesibilidad, adaptación a distintos tamaños de pantalla y objetivos táctiles mínimos.
- Limitación de intentos de autenticación por dirección IP.
- Respuestas Problem Details para errores internos.
- Identificadores de correlación, registro de latencia y cabeceras HTTP defensivas.
- Sondas separadas de proceso vivo y disponibilidad de PostgreSQL.

### Cambiado

- Los conflictos de serialización concurrente de inventario se convierten en respuestas HTTP 409.
- Las consultas móviles se invalidan de forma selectiva cuando SignalR comunica cambios remotos.
- La clave JWT debe tener al menos 32 bytes y la clave de desarrollo se rechaza en producción.

### Corregido

- Aislamiento entre hogares para productos, tareas, incidencias, compras, lotes, adjuntos y documentos privados.
- Prevención de stock negativo ante retiradas concurrentes.
- Cancelación automática de recordatorios cuando se completa una tarea.

## Historial anterior

- `bdbd1a3`: adjuntos de incidencias y migración correspondiente.
- `c1f45f3`: integración de la aplicación móvil en el monorepositorio.
- `43c79ee`: documentación inicial de fases y funciones.
- `0897d87`: creación inicial del proyecto.

## Cómo mantener este registro

Cada cambio debe añadirse primero a **Cambios sin publicar**, bajo una de estas categorías: `Añadido`, `Cambiado`, `Corregido`, `Seguridad`, `Eliminado` o `Obsoleto`. No se deben crear categorías vacías.

Al preparar una versión, hay que mover esas entradas a una sección con fecha `AAAA-MM-DD` y dejar **Cambios sin publicar** listo para el siguiente bloque.

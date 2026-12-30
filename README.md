# Home Manager

Aplicación doméstica colaborativa con las fases funcionales y el cierre técnico de calidad completados.

El proyecto `apps/mobile` ya está vinculado con Expo/EAS. El siguiente hito es externo al repositorio: desplegar la API bajo HTTPS, configurar esa URL en EAS, generar builds firmados y enviarlos a las pistas internas de Google Play y TestFlight. El procedimiento y los datos necesarios están detallados en [docs/MOBILE_RELEASE.md](docs/MOBILE_RELEASE.md).

## Arranque

1. `docker compose up -d` (PostgreSQL queda disponible en `localhost:5433` para no interferir con instalaciones locales en el puerto estándar)
2. `dotnet tool restore` y `dotnet tool run dotnet-ef database update --project src/backend/HomeManager.Api`
3. `dotnet run --project src/backend/HomeManager.Api --urls http://0.0.0.0:5080`
4. En otra terminal: `cd apps/mobile` y `npm start`

Android Emulator usa por defecto `http://10.0.2.2:5080`. En un teléfono físico define `EXPO_PUBLIC_API_URL` con la IP LAN del equipo. Swagger queda en `http://localhost:5080/swagger`.

La imagen Docker de la API incluye Tesseract con los idiomas `spa` y `eng` para leer tickets. Si arrancas la API con `dotnet run`, la lectura necesita `tesseract` en el PATH o la ruta del ejecutable en `ReceiptOcr__Executable`.

La app abre una conexión SignalR autenticada contra `/hubs/home` y sincroniza automáticamente los cambios del hogar entre dispositivos. En la cabecera se muestra si la conexión en directo está activa o reconectando.

Si una cuenta pertenece a varios hogares, el selector situado bajo la cabecera permite cambiar el hogar activo o crear otro. La elección se conserva durante la sesión y todas las consultas y conexiones en directo cambian al nuevo contexto.

El acceso secundario **Miembros** muestra las personas y roles del hogar. Una persona administradora puede promover, degradar o retirar miembros; el backend impide que el hogar se quede sin al menos un administrador.

Desde esa misma pantalla, una persona administradora puede crear y compartir una invitación vinculada al correo destinatario. El enlace `homemanager://invite` abre la aceptación en la app; también puede pegarse el token mediante **Unirme**.

Los cambios idempotentes que fallen por falta de red se guardan localmente y se reintentan en orden al recuperar Internet. La cabecera muestra cuántas operaciones siguen pendientes; la cola se elimina al cerrar sesión para no mezclar datos entre cuentas.

Las claves de `appsettings.json` son únicamente de desarrollo. En despliegue deben venir de secretos y rotarse. Configura `Jwt__Key` con al menos 32 bytes; la API rechaza la clave de desarrollo cuando el entorno es `Production`.

Las sesiones usan un JWT corto y un refresh token rotatorio. El cliente renueva la sesión automáticamente y revoca el refresh token al salir. En producción pueden ajustarse las duraciones con `Security__AccessTokenMinutes` y `Security__RefreshTokenDays`.

El acceso secundario **Cuenta** permite editar nombre y correo confirmando la contraseña actual, cambiar la contraseña o eliminar la cuenta. Cambiar la contraseña cierra inmediatamente todas las sesiones abiertas.

La pantalla de acceso permite recuperar una contraseña mediante un enlace `homemanager://reset-password` de un solo uso. En producción configura `PasswordReset__Smtp__Host`, `PasswordReset__Smtp__From` y, si son necesarios, puerto, SSL, usuario y contraseña SMTP. La API nunca indica públicamente si el correo solicitado existe.

La disponibilidad del proceso se consulta en `http://localhost:5080/health/live`; `http://localhost:5080/health/ready` comprueba además la conexión real con PostgreSQL. Las respuestas incluyen `X-Correlation-ID`, que puede enviarse también en la petición para rastrear una operación en los registros.

## Pruebas

Con Docker Desktop activo, ejecuta `dotnet test HomeManager.sln --configuration Release`. Las pruebas de integración levantan un PostgreSQL 17 temporal, aplican todas las migraciones y lo eliminan al terminar; no modifican la base de desarrollo.

GitHub Actions repite automáticamente la compilación, las pruebas backend y móviles, Expo Doctor, lint, TypeScript, la exportación web y la construcción de la imagen Docker en cada pull request y cambio de `main`. Dependabot revisa semanalmente NuGet, npm, las acciones y la imagen base del contenedor.

Para las pruebas unitarias del cliente ejecuta `cd apps/mobile` y `npm test`. La suite verifica la persistencia, compactación y recuperación de la cola offline.

La prueba completa de navegador crea un PostgreSQL desechable, aplica migraciones, arranca la API y una exportación web y verifica registro, creación de hogar, cierre de sesión y nuevo acceso. Con Docker Desktop activo, ejecútala desde la raíz mediante `./scripts/e2e/Test-WebE2E.ps1 -InstallBrowser`; no modifica la base local.

Los flujos principales incluyen etiquetas y estados para VoiceOver/TalkBack, controles táctiles ampliados y un contenedor adaptable para móvil, web, rotación y tamaños de texto elevados.

Las copias de seguridad incluyen PostgreSQL y los archivos privados. Consulta [docs/BACKUP_AND_RESTORE.md](docs/BACKUP_AND_RESTORE.md) para crear una copia, probar su restauración en un entorno aislado y ejecutar una recuperación operativa.

El backend puede desplegarse como contenedor no privilegiado con PostgreSQL, migraciones controladas, almacenamiento persistente y healthcheck. Consulta [docs/BACKEND_DEPLOYMENT.md](docs/BACKEND_DEPLOYMENT.md); la plantilla de producción publica el servicio solo en loopback para situarlo detrás de un proxy HTTPS.

Para publicar la web y la API juntas para la familia, consulta [Publicación web para la familia](docs/FAMILY_WEB_RELEASE.md).

La configuración de builds Android/iOS, perfiles de prueba y envío a tiendas está documentada en [docs/MOBILE_RELEASE.md](docs/MOBILE_RELEASE.md).

Los borradores de [política de privacidad](docs/PRIVACY_POLICY_DRAFT.md), [eliminación de cuenta](docs/ACCOUNT_DELETION.md) y [ficha de tiendas](docs/STORE_LISTING.md) recogen el cumplimiento previo a publicación y los datos externos aún pendientes.

Consulta [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) para el diseño, contratos, esquema objetivo y alcance pendiente. Los cambios de cada bloque se anotan en [CHANGELOG.md](CHANGELOG.md).

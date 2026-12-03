# Home Manager

Primera entrega funcional de una app doméstica colaborativa.

## Arranque

1. `docker compose up -d` (PostgreSQL queda disponible en `localhost:5433` para no interferir con instalaciones locales en el puerto estándar)
2. `dotnet tool restore` y `dotnet tool run dotnet-ef database update --project src/backend/HomeManager.Api`
3. `dotnet run --project src/backend/HomeManager.Api --urls http://0.0.0.0:5080`
4. En otra terminal: `cd apps/mobile` y `npm start`

Android Emulator usa por defecto `http://10.0.2.2:5080`. En un teléfono físico define `EXPO_PUBLIC_API_URL` con la IP LAN del equipo. Swagger queda en `http://localhost:5080/swagger`.

La app abre una conexión SignalR autenticada contra `/hubs/home` y sincroniza automáticamente los cambios del hogar entre dispositivos. En la cabecera se muestra si la conexión en directo está activa o reconectando.

Los cambios idempotentes que fallen por falta de red se guardan localmente y se reintentan en orden al recuperar Internet. La cabecera muestra cuántas operaciones siguen pendientes; la cola se elimina al cerrar sesión para no mezclar datos entre cuentas.

Las claves de `appsettings.json` son únicamente de desarrollo. En despliegue deben venir de secretos y rotarse. Configura `Jwt__Key` con al menos 32 bytes; la API rechaza la clave de desarrollo cuando el entorno es `Production`.

La disponibilidad del proceso se consulta en `http://localhost:5080/health/live`; `http://localhost:5080/health/ready` comprueba además la conexión real con PostgreSQL. Las respuestas incluyen `X-Correlation-ID`, que puede enviarse también en la petición para rastrear una operación en los registros.

## Pruebas

Con Docker Desktop activo, ejecuta `dotnet test HomeManager.sln --configuration Release`. Las pruebas de integración levantan un PostgreSQL 17 temporal, aplican todas las migraciones y lo eliminan al terminar; no modifican la base de desarrollo.

Para las pruebas unitarias del cliente ejecuta `cd apps/mobile` y `npm test`. La suite verifica la persistencia, compactación y recuperación de la cola offline.

Los flujos principales incluyen etiquetas y estados para VoiceOver/TalkBack, controles táctiles ampliados y un contenedor adaptable para móvil, web, rotación y tamaños de texto elevados.

Consulta [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) para el diseño, contratos, esquema objetivo y alcance pendiente. Los cambios de cada bloque se anotan en [CHANGELOG.md](CHANGELOG.md).

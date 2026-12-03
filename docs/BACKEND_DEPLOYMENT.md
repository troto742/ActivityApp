# Despliegue del backend

La API dispone de una imagen de producción multi-stage basada en .NET 9 Alpine. Se ejecuta como usuario no privilegiado, expone el puerto interno `8080` y comprueba `/health/ready` desde el `HEALTHCHECK` del contenedor.

## Preparar el entorno

1. Copia `.env.production.example` como `.env.production`.
2. Sustituye `POSTGRES_PASSWORD` y `JWT_KEY` por valores aleatorios. La clave JWT debe contener al menos 32 bytes.
3. Configura `PUBLIC_APP_ORIGIN` con el origen HTTPS exacto de Expo web, sin ruta.
4. Completa SMTP para que la recuperación de contraseña pueda enviar correos.

El archivo `.env.production` está ignorado por Git y no debe copiarse a registros, tickets ni imágenes.

## Construir y arrancar

```powershell
docker compose --env-file .env.production -f docker-compose.production.example.yml up -d --build
docker compose --env-file .env.production -f docker-compose.production.example.yml ps
Invoke-RestMethod http://localhost:5080/health/ready
```

El ejemplo publica la API solo en `127.0.0.1:5080`. Un proxy inverso o servicio administrado debe terminar TLS y exponerla mediante HTTPS. `ASPNETCORE_FORWARDEDHEADERS_ENABLED` permite que ASP.NET Core interprete el protocolo original enviado por el proxy.

La primera instancia aplica las migraciones pendientes porque `Database__MigrateOnStartup` está habilitado. Durante una actualización debe levantarse una sola instancia migradora antes de escalar réplicas para evitar que varios procesos intenten migrar simultáneamente.

## Datos persistentes

- `postgres_data` contiene PostgreSQL.
- `private_data` contiene adjuntos y documentos bajo `/app/App_Data`.

Ambos volúmenes forman una única unidad de recuperación y deben copiarse mediante el procedimiento de [BACKUP_AND_RESTORE.md](BACKUP_AND_RESTORE.md). No recrees los volúmenes al actualizar la imagen.

## Comprobaciones de publicación

- `/health/live` debe responder aunque PostgreSQL no esté disponible.
- `/health/ready` solo debe responder `200` cuando PostgreSQL esté accesible y debe usarse para readiness.
- `/swagger` no está publicado cuando `ASPNETCORE_ENVIRONMENT=Production`.
- CORS acepta únicamente los orígenes declarados mediante `Cors__AllowedOrigins__0`, `__1`, etc.; las apps nativas no necesitan CORS.
- El proxy público debe forzar HTTPS y conservar `X-Forwarded-For` y `X-Forwarded-Proto`.
- Antes de actualizar, crea una copia y prueba su restauración en un destino aislado.

Para detener el ejemplo sin borrar datos:

```powershell
docker compose --env-file .env.production -f docker-compose.production.example.yml down
```

No añadas `--volumes` salvo que quieras eliminar deliberadamente PostgreSQL y todos los archivos privados.

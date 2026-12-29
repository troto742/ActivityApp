# Publicación web para la familia

La web, la API y la sincronización usan el mismo dominio. La instalación requiere un equipo encendido con Docker Compose, un nombre DNS que apunte al equipo o al proxy que lo publica, y acceso HTTPS desde los teléfonos de la familia.

1. Copia `.env.production.example` como `.env.production`. Configura `PUBLIC_APP_ORIGIN` con el dominio HTTPS real, sin barra final. Genera valores nuevos para `POSTGRES_PASSWORD` y `JWT_KEY`. Configura SMTP si se quiere ofrecer recuperación por correo. Mantén el archivo fuera de Git.
2. Si Caddy va a obtener el certificado, dirige los puertos 80 y 443 al servidor y deja que Caddy gestione HTTPS. Si ya hay otro proxy en esos puertos, utiliza un perfil interno de Caddy y publica solo el proxy existente.
3. Arranca con un nombre de proyecto propio. La primera instalación empieza con una base vacía. Si quieres conservar la base local, incorpora una copia de PostgreSQL y del almacenamiento privado con el [procedimiento de restauración](BACKUP_AND_RESTORE.md) antes de invitar a la familia.

```powershell
docker compose -p homemanager-family --env-file .env.production -f docker-compose.production.example.yml -f docker-compose.family.yml up -d --build --wait
```

Comprueba `/health/ready` y abre la dirección HTTPS desde un móvil en otra red. Crea tu cuenta y tu hogar. Desde **Miembros**, genera una invitación por cada correo. En la web, la otra persona puede registrarse y usar **Unirme** con el token de invitación.

Conserva los volúmenes del proyecto al actualizar. La base guarda los datos del hogar, el almacenamiento privado contiene adjuntos y documentos, y el volumen de Caddy mantiene los certificados.

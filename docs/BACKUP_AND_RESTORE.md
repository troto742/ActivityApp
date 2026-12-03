# Copias de seguridad y recuperación

Home Manager necesita conservar dos conjuntos inseparables: PostgreSQL y los archivos privados de `App_Data`. Una copia solo se considera válida cuando sus hashes coinciden y puede restaurarse en una base aislada.

## Crear una copia

Con Docker Desktop y el servicio `postgres` en ejecución, desde la raíz del repositorio:

```powershell
.\scripts\backup\Backup-HomeManager.ps1
```

Se crea una carpeta ignorada por Git bajo `backups/` con:

- `database.dump`: volcado personalizado de PostgreSQL, sin propietarios ni privilegios del entorno de origen.
- `private-files.zip`: adjuntos de incidencias y documentos privados.
- `manifest.json`: versión del formato, fecha, tamaños y hashes SHA-256.

Para que los metadatos y archivos correspondan al mismo instante, detén la API o bloquea temporalmente las escrituras mientras se crea la copia.

## Probar la recuperación

```powershell
.\scripts\backup\Test-HomeManagerBackup.ps1 -BackupPath .\backups\20261203T100000Z
```

La prueba verifica los hashes, restaura PostgreSQL en una base temporal, comprueba que existen tablas y migraciones, extrae los archivos privados en una carpeta temporal y elimina ambos destinos al terminar. Nunca reemplaza `homemanager`.

## Restaurar de forma operativa

Detén primero la API. Restaura inicialmente con un nombre nuevo y una carpeta vacía:

```powershell
.\scripts\backup\Restore-HomeManager.ps1 `
  -BackupPath .\backups\20261203T100000Z `
  -TargetDatabase homemanager_recovered `
  -PrivateDataDestination C:\HomeManager\recovered-App_Data
```

Después de validar la aplicación contra esos destinos, cambia la configuración o realiza el intercambio operativo. `-ReplaceTarget` permite reemplazar una base existente y debe usarse únicamente con una ventana de mantenimiento y una copia ya verificada. El script nunca mezcla archivos privados con una carpeta que ya contenga datos.

## Política recomendada

- Automatizar una copia diaria y conservar, como mínimo, 7 diarias, 4 semanales y 12 mensuales.
- Ejecutar la prueba de recuperación al menos una vez por semana.
- Copiar los respaldos fuera del equipo y cifrarlos; los hashes detectan corrupción, pero no sustituyen cifrado ni firma.
- Restringir el acceso porque el volcado y el ZIP contienen datos personales y documentos privados.
- Supervisar el resultado y alertar si falla la copia o la restauración de prueba.
- Para requisitos de punto en el tiempo o menor pérdida de datos, añadir copias base y archivado WAL en la infraestructura de producción.

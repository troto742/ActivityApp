# Registro de cambios

Este documento recoge los cambios relevantes de Home Manager. Se mantiene siguiendo una estructura inspirada en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## Cambios sin publicar

### Añadido

- Página de registro de cambios del proyecto.
- Regla de desarrollo que obliga a actualizar este documento en cada bloque de trabajo.

### Cambiado

- El README enlaza ahora al registro de cambios.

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

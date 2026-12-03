# Política de privacidad de Home Manager — borrador

> Este documento describe el comportamiento actual del producto, pero no debe publicarse hasta sustituir los campos `[PENDIENTE]` y ser revisado por la persona responsable del servicio.

Última actualización técnica: 3 de diciembre de 2026.

## Responsable

- Responsable del servicio: `[NOMBRE LEGAL PENDIENTE]`.
- Correo de privacidad: `[CORREO PENDIENTE]`.
- País y dirección de contacto: `[PENDIENTE]`.

## Datos tratados

Home Manager trata los datos necesarios para prestar sus funciones:

- Cuenta: nombre, correo electrónico, identificador interno y contraseña almacenada mediante hash.
- Hogar compartido: miembros, roles e invitaciones.
- Contenido aportado: tareas, eventos, comidas, recetas, inventario, compras, incidencias, recordatorios y texto libre.
- Archivos aportados voluntariamente: fotografías, documentos y otros adjuntos permitidos.
- Dispositivo: token de Expo Push y plataforma cuando se activan notificaciones.
- Datos técnicos: identificador de correlación, ruta, estado y latencia de las peticiones; los servicios de infraestructura pueden tratar dirección IP para seguridad y operación.

La cámara se usa para leer códigos de barras. Home Manager no almacena ni transmite las imágenes de la cámara salvo que la persona seleccione expresamente un archivo para adjuntarlo. La app no solicita ubicación, contactos, datos publicitarios, información sanitaria ni datos de pago.

## Finalidades

- Crear y autenticar la cuenta.
- Sincronizar y compartir la organización del hogar con sus miembros autorizados.
- Entregar recordatorios y notificaciones solicitadas.
- Guardar y descargar los archivos elegidos por la persona usuaria.
- Prevenir abuso, diagnosticar errores y mantener la seguridad y disponibilidad.

No se usan los datos para publicidad, seguimiento entre aplicaciones ni venta a terceros.

## Proveedores

El servicio puede apoyarse en:

- `[PROVEEDOR DE HOSTING PENDIENTE]` para API, base de datos y almacenamiento privado.
- Expo para la entrega de notificaciones push.
- Apple Push Notification Service y Firebase Cloud Messaging, según la plataforma.
- Apple y Google para distribución y operación de sus respectivas tiendas.

Antes de publicar deben confirmarse proveedores, regiones de alojamiento, contratos y posibles transferencias internacionales.

## Conservación y eliminación

Los datos activos se conservan mientras exista la cuenta o sean necesarios para un hogar compartido. Desde **Cuenta → Privacidad y cuenta**, la persona puede eliminar su cuenta inmediatamente tras confirmar su contraseña.

Al eliminarla:

- Se borran perfil, credenciales, membresías, dispositivos, recordatorios y permisos personales.
- Se eliminan los hogares donde era la única persona, junto con sus datos y archivos privados.
- En hogares compartidos se conserva la información común para los demás miembros, se eliminan sus documentos privados y otra persona pasa a ser administradora si es necesario.
- Las referencias históricas conservadas en contenido común dejan de estar vinculadas a un perfil identificable.

Las copias de seguridad se eliminan al expirar su periodo de retención. La política técnica propuesta conserva 7 copias diarias, 4 semanales y 12 mensuales; debe confirmarse antes de publicación.

## Seguridad

El servicio aplica contraseñas con hash, JWT de duración limitada, comprobación de membresía y hogar en el servidor, archivos privados, limitación de autenticación, registros de correlación y copias verificadas. En producción todas las comunicaciones deben usar HTTPS.

## Derechos y consultas

Las solicitudes de acceso, rectificación, oposición, portabilidad o eliminación que no puedan resolverse dentro de la app se dirigirán a `[CORREO DE PRIVACIDAD PENDIENTE]`. Deben añadirse los plazos, base jurídica y autoridad de control correspondientes al país del responsable.

## Menores y cambios

Debe definirse antes de publicar la edad mínima y el tratamiento aplicable a menores. Los cambios materiales de esta política se comunicarán y se actualizará la fecha de vigencia.

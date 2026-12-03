# Publicación móvil

La aplicación usa Expo SDK 58 y Continuous Native Generation. `android/` e `ios/` se generan durante el build y no deben añadirse manualmente al repositorio.

## Configuración preparada

- Nombre público: `Home Manager`.
- Identificador Android: `com.oscar.homemanager`.
- Bundle identifier iOS: `com.oscar.homemanager`.
- Perfiles Expo Build: `development`, `development-simulator`, `preview` y `production`.
- Preview Android genera APK instalable; producción genera AAB para Google Play e IPA para App Store Connect.
- La numeración interna de producción se incrementa remotamente.
- El envío Android queda como borrador en la pista interna para impedir una publicación accidental.

Los identificadores de Android e iOS deben confirmarse antes de crear la primera ficha en las tiendas; después no deben cambiarse.

## Proyecto Expo/EAS

El proyecto está vinculado a `@pingus2000/home-manager` mediante el `projectId` real guardado en `app.json`. Puede comprobarse desde `apps/mobile`:

```powershell
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest project:info
```

No debe ejecutarse de nuevo `eas init` salvo que se quiera trasladar deliberadamente la aplicación a otro proyecto Expo.

Configura `EXPO_PUBLIC_API_URL` en los entornos `development`, `preview` y `production` del panel de Expo. Preview y producción deben apuntar a una API pública mediante HTTPS. Las variables `EXPO_PUBLIC_*` forman parte del bundle y nunca deben contener secretos.

## Comprobación previa

Desde la raíz del repositorio:

```powershell
.\scripts\release\Test-MobileRelease.ps1 -ApiUrl https://api.tu-dominio.example
```

El script valida la URL, los identificadores, la configuración Expo, las dependencias, TypeScript, lint y las pruebas móviles.

`npm audit` no informa actualmente de vulnerabilidades críticas. Permanecen avisos moderados en dependencias de herramientas Expo/Jest; la corrección forzada propuesta por npm degradaría Expo a SDK 52 y no debe aplicarse. Hay que revisarlos cuando Expo publique versiones compatibles.

## Builds de prueba

```powershell
cd apps/mobile
npm run build:development
npm run build:preview:android
npm run build:preview:ios
```

El perfil de desarrollo incluye `expo-dev-client`, necesario para probar módulos nativos y notificaciones push. La distribución interna de iOS requiere registrar los dispositivos de prueba en la cuenta de Apple.

## Builds y envío a tiendas

Antes de construir producción, despliega la API HTTPS, prueba una restauración de backup y confirma que las políticas de privacidad describen cuenta, hogar, documentos, cámara, notificaciones y eliminación de datos.

```powershell
cd apps/mobile
npm run build:production
npm run submit:production
```

Para Android hay que crear primero la aplicación en Google Play Console y vincular una cuenta de servicio. Para iOS se necesita una suscripción Apple Developer y la aplicación en App Store Connect. Expo administra los certificados y perfiles de firma durante el flujo interactivo; no deben almacenarse claves en Git.

## Lista antes de revisión

- Probar registro, login, creación de hogar y aislamiento con dos usuarios reales.
- Probar cámara, adjuntos, descarga, SignalR, modo offline y notificaciones en dispositivos físicos.
- Confirmar icono, splash, nombre, versión y capturas en tamaños de teléfono y tableta.
- Preparar descripción, categoría, datos de contacto, URL de privacidad y cuestionarios de seguridad de datos.
- Revisar y completar `PRIVACY_POLICY_DRAFT.md`, publicar `ACCOUNT_DELETION.md` en una URL accesible y usar `STORE_LISTING.md` para las fichas.
- Publicar primero en Play Internal Testing y TestFlight.
- Revisar logs y salud de la API durante la prueba cerrada.
- Promover manualmente a producción solo después de aprobar la prueba cerrada.

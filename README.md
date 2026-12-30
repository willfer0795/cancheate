# Canchea

Marketplace y sistema de gestión para canchas de fútbol sintético. Un solo proyecto con API, web y app móvil.

| Carpeta | Qué es |
| --- | --- |
| `api/` | NestJS 11, Prisma 6 y PostgreSQL. Reglas de negocio, pagos, comisiones, liquidaciones e indicadores |
| `web/` | Angular 21. Sitio de jugadores, panel del complejo y administración de Canchea |
| `web/android`, `web/ios` | La misma web empaquetada como app con Capacitor 8 |

## Ponerlo en marcha

Necesitas Node.js 24. No hace falta instalar PostgreSQL: en desarrollo se usa uno incluido.

```powershell
npm run setup
```

```powershell
npm start
```

Abre <http://localhost:3000>. La primera vez se cargan datos de demostración. `npm run demo` los borra y los vuelve a crear.

### Cuentas de demostración

La contraseña de todas está en `api/.env.example` (`SEED_PASSWORD`).

| Correo | Rol |
| --- | --- |
| andres.vera@correo.com | Jugador |
| carla@gruposamanes.ec | Propietaria de Grupo Samanes |
| jorge@gruposamanes.ec | Administrador |
| lucia@gruposamanes.ec | Recepción |
| sofia@canchea.ec | Superadministradora |
| daniel@canchea.ec | Soporte |

Los correos que envía el sistema (códigos, avisos) se guardan en `api/.mail` mientras no configures un servidor SMTP.

## Reglas de reserva

- La búsqueda pide ciudad, sector (o todos), fecha y deporte. Al lanzamiento solo está activo Fútbol.
- Se reserva en pasos de 30 minutos, con un mínimo de 1 hora y un solo rango seguido. Todas las canchas de una reserva comparten horario. Aplica igual en el sitio y en el panel.
- El precio por hora se define por tipo de cancha: lunes a viernes y sábado y domingo, de día y desde las 18:00. Los precios especiales de Tarifas lo reemplazan en los días y horas que elijas.
- El anticipo va de 10 % a 100 %.
- Con más de una instalación, el equipo elige a cuál entrar. Cada persona ve solo las que tiene asignadas.

## Pruebas

```powershell
npm test
```

Cubren disponibilidad, reservas simultáneas, precios, anticipos, cancelaciones, permisos, comisiones y liquidaciones contra una base real aparte (puerto 5434).

## Indicadores (sección 16 del documento)

Están en Administración, Indicadores (`GET /api/admin/kpis?from&to`), con filtro de fechas y exportación. Los del complejo están en Panel, Reportes.

| Indicador | Cómo se calcula |
| --- | --- |
| Conversión a reserva | Visitantes que reservaron / visitantes que buscaron |
| Ocupación | Horas reservadas / horas abiertas, sin contar bloqueos |
| Conflictos evitados | Intentos de reservar una hora ya ocupada, rechazados por la base de datos |
| Jugadores que repiten | Jugadores con más de una reserva en línea / jugadores que reservaron |
| GMV | Valor de las reservas no canceladas, por fecha de juego |
| Renovación y churn | Facturas pagadas / emitidas, y suscripciones canceladas / activas |
| Calidad | Errores 5xx, tiempo de respuesta y disponibilidad medidos por la propia API |

## App móvil

1. Escribe la dirección de tu servidor en `web/src/app/core/server.ts`.
2. Ejecuta `npm run app:sync`.
3. Abre el proyecto con `npm run app:android` (Android Studio) o `npm run app:ios` (Mac con Xcode).

Para los avisos push agrega `web/android/app/google-services.json` (Firebase), la llave APNs en iOS y cambia `PUSH_READY` a `true`. Falta además conectar el envío en `api/src/modules/notifications.ts`.
Los enlaces `canchea://app/...` ya abren la app. Para los `https://` hay que publicar `assetlinks.json` y `apple-app-site-association` en el dominio final.

## Antes de salir a producción

- Pasarela de pagos: solo existe el modo de prueba. Hay que elegir proveedor (sección 12) e implementarlo junto a `sandbox` en `api/src/modules/engine.ts`.
- Variables de `api/.env.example`: `DATABASE_URL`, `APP_URL`, `JWT_SECRET` y `SMTP_URL`.
- Acceso con Google y Apple: los botones están, faltan las credenciales.
- Fotos: se guardan en `api/uploads`. Con más de un servidor conviene pasarlas a S3 o similar.
- Mapa: usa los servidores públicos de OpenStreetMap, que no son para tráfico alto.
- Términos y privacidad son borradores: deben pasar por un abogado (LOPDP).
- Las liquidaciones se calculan y aprueban aquí; la transferencia se hace en el banco.

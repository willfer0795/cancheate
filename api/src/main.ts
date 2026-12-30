import 'reflect-metadata';
import { ArgumentsHost, Catch, HttpException, Logger, Module } from '@nestjs/common';
import { BaseExceptionFilter, HttpAdapterHost, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { config, CoreModule, ROOT } from './core/core';
import { AdminModule } from './modules/admin';
import { AuthModule } from './modules/auth';
import { EngineModule } from './modules/engine';
import { MarketplaceModule } from './modules/marketplace';
import { NotificationsModule } from './modules/notifications';
import { OperationsModule } from './modules/operations';
import { PanelOpsModule } from './modules/panel-ops';
import { PanelSetupModule } from './modules/panel-setup';

@Module({ imports: [ThrottlerModule.forRoot([{ limit: 120, ttl: 60_000 }]), CoreModule, NotificationsModule, EngineModule, AuthModule, MarketplaceModule, PanelOpsModule, PanelSetupModule, AdminModule, OperationsModule] })
export class AppModule {}

/** Traduce errores de base de datos a respuestas claras y no filtra detalles internos. */
@Catch()
class ErrorFilter extends BaseExceptionFilter {
  private log = new Logger('Error');
  catch(e: any, host: ArgumentsHost) {
    if (e instanceof HttpException) return super.catch(e, host);
    const res = host.switchToHttp().getResponse(), req = host.switchToHttp().getRequest();
    const known: Record<string, [number, string]> = { P2023: [404, 'No encontramos lo que buscas'], P2025: [404, 'No encontramos lo que buscas'], P2002: [409, 'Ya existe un registro con esos datos'], P2003: [409, 'Ese registro está en uso'] };
    const [status, message] = known[e?.code] ?? (e?.type === 'entity.too.large' ? [413, 'El contenido es demasiado grande'] : e?.type === 'entity.parse.failed' ? [400, 'Solicitud no válida'] : [500, 'Algo falló de nuestro lado. Intenta de nuevo.']);
    if (status === 500) this.log.error(`${req.method} ${req.path}: ${e?.stack ?? e}`);
    res.status(status).json({ statusCode: status, message });
  }
}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, logger: process.env.QUIET ? ['error'] : ['log', 'warn', 'error'] });
  if (config.appUrl.startsWith('https')) app.set('trust proxy', 1);
  app.setGlobalPrefix('api');
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org'], connectSrc: ["'self'"], fontSrc: ["'self'"], scriptSrcAttr: ["'none'"], upgradeInsecureRequests: config.appUrl.startsWith('https') ? [] : null } },
    // Los mosaicos de OpenStreetMap exigen conocer el origen de la petición.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }, crossOriginResourcePolicy: { policy: 'cross-origin' },
  }));
  app.use(cookieParser());
  // Orígenes de la app nativa (Capacitor) y del servidor de desarrollo.
  app.enableCors({ origin: ['capacitor://localhost', 'https://localhost', ...(config.prod ? [] : ['http://localhost:4200', 'http://localhost'])], allowedHeaders: ['authorization', 'content-type', 'x-client', 'x-visitor'], credentials: true });
  app.useGlobalFilters(new ErrorFilter(app.get(HttpAdapterHost).httpAdapter));
  app.use('/uploads', express.static(config.uploads, { maxAge: '30d', immutable: true, index: false }));

  const web = path.join(ROOT, '..', 'web', 'dist', 'canchea', 'browser');
  if (existsSync(web)) {
    app.use(express.static(web, { index: false, setHeaders: (r, p) => r.setHeader('Cache-Control', /-[A-Z0-9]{8}\./.test(p) ? 'public, max-age=31536000, immutable' : 'no-cache') }));
    app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
      if (req.method !== 'GET' || /^\/(api|uploads)(\/|$)/.test(req.path) || path.extname(req.path)) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(web, 'index.html'));
    });
  }
  app.enableShutdownHooks();
  return app;
}

if (require.main === module) {
  void createApp().then(async (app) => { await app.listen(config.port); new Logger('Canchea').log(`Lista en http://localhost:${config.port}`); });
}

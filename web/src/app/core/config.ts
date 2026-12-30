import { Capacitor } from '@capacitor/core';
import { APP_SERVER } from './server';

/** En la web la API vive en el mismo dominio; la app instalada necesita la dirección completa. */
export const API_URL = Capacitor.isNativePlatform() ? APP_SERVER : '';
/** Dominio para enlaces compartidos. */
export const SITE_URL = Capacitor.isNativePlatform() ? APP_SERVER : location.origin;

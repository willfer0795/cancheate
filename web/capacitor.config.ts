import type { CapacitorConfig } from '@capacitor/cli';
import { APP_SERVER } from './src/app/core/server';

/** Con un servidor http (solo pruebas) hay que permitir tráfico sin cifrar; con https queda bloqueado. */
const http = APP_SERVER.startsWith('http:');

const config: CapacitorConfig = {
  appId: 'ec.canchea.app',
  appName: 'Canchea',
  webDir: 'dist/canchea/browser',
  backgroundColor: '#ffffff',
  server: { cleartext: http },
  android: { allowMixedContent: http },
  plugins: { PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] } },
};

export default config;

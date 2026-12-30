/**
 * Servidor que usa la app instalada (la web usa su propio dominio).
 * Cámbialo por la dirección https de tu servidor antes de publicar en las tiendas.
 * 10.0.2.2 es tu computadora vista desde el emulador de Android.
 */
export const APP_SERVER = 'http://10.0.2.2:3000';

/**
 * Avisos push. Ponlo en true cuando agregues android/app/google-services.json (Firebase) y la llave APNs en iOS:
 * sin esos archivos Android cierra la app al registrar el teléfono.
 */
export const PUSH_READY = false;

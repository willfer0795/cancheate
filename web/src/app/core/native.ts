/** Integración con el teléfono: enlaces, botón atrás, red, avisos y ubicación. */
import { NgZone } from '@angular/core';
import { Router } from '@angular/router';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { Network } from '@capacitor/network';
import { PushNotifications } from '@capacitor/push-notifications';
import { Share } from '@capacitor/share';
import { Api, store } from './api';
import { PUSH_READY } from './server';
import { Toast } from './ui';

export async function startNative(router: Router, api: Api, toast: Toast, zone: NgZone) {
  const go = (path: string) => zone.run(() => void router.navigateByUrl(path));
  await NativeApp.addListener('appUrlOpen', ({ url }) => { const u = new URL(url); go(`${u.pathname}${u.search}`); });
  await NativeApp.addListener('backButton', ({ canGoBack }) => {
    // Primero se cierra lo que esté abierto encima.
    const d = [...document.querySelectorAll('dialog[open]')].pop();
    if (d) d.dispatchEvent(new Event('cancel', { cancelable: true }));
    else if (canGoBack && router.url !== '/') history.back();
    else void NativeApp.exitApp();
  });
  await Network.addListener('networkStatusChange', (s) => zone.run(() => api.online.set(s.connected)));
  await PushNotifications.addListener('registration', ({ value }) => { api.deviceToken = value; if (api.user()) void api.post('/notifications/devices', { token: value, platform: Capacitor.getPlatform() }).catch(() => {}); });
  await PushNotifications.addListener('pushNotificationReceived', (n) => zone.run(() => { toast.show(n.title ?? 'Tienes un aviso nuevo'); void api.countUnread(); }));
  await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => { const l = notification.data?.link; if (typeof l === 'string' && l.startsWith('/')) go(l); });
  if (PUSH_READY && store.get('canchea_push') === '1') await PushNotifications.register().catch(() => {});
  if (!store.get('canchea_intro') && !api.user() && router.url === '/') go('/bienvenida');
}

/** Pide permiso y, si Firebase está configurado, registra el teléfono. */
export async function askPush() {
  const p = await PushNotifications.requestPermissions();
  if (p.receive !== 'granted') return false;
  store.set('canchea_push', '1');
  if (PUSH_READY) await PushNotifications.register();
  return true;
}
export async function locate() {
  const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 9000, maximumAge: 300_000 });
  return { lat: Math.round(p.coords.latitude * 1000) / 1000, lng: Math.round(p.coords.longitude * 1000) / 1000 };
}
/** Comparte con el menú del sistema; si no existe, copia el texto. */
export async function share(title: string, text: string, url: string): Promise<'shared' | 'copied' | 'no'> {
  try {
    if ((await Share.canShare()).value) { await Share.share({ title, text, url }); return 'shared'; }
    await navigator.clipboard.writeText(`${text} ${url}`);
    return 'copied';
  } catch { return 'no'; }
}

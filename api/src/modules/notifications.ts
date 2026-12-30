/** Avisos dentro de la app, correo y push. Los envíos salen por una bandeja (outbox) con reintentos. */
import { Body, Controller, Delete, Get, Global, HttpCode, Injectable, Logger, Module, Post } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { AuthUser, config, Db, LoggedIn, Me, ROOT, Tx, Z } from '../core/core';

export interface Notice { type: string; title: string; body: string; link?: string }

@Injectable()
export class Notifier {
  private log = new Logger('Avisos');
  private smtp = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;
  private busy = false;
  constructor(private db: Db) {}

  email(to: string, subject: string, text: string, tx: Tx = this.db) {
    return tx.outboxEvent.create({ data: { type: 'EMAIL', payload: { to, subject, text } } });
  }

  /** `pref` respeta lo que la persona eligió en Mi cuenta. */
  async user(userId: string, n: Notice, pref?: 'notifyChanges' | 'notifyReminder' | 'notifyLastMinute', tx: Tx = this.db) {
    const u = await tx.user.findUnique({ where: { id: userId }, include: { devices: true } });
    if (!u) return;
    await tx.notification.create({ data: { userId, ...n } });
    if (pref && !u[pref]) return;
    await this.email(u.email, n.title, `${n.body}${n.link ? `\n\n${config.appUrl}${n.link}` : ''}`, tx);
    if (u.devices.length) await tx.outboxEvent.create({ data: { type: 'PUSH', payload: { tokens: u.devices.map((d) => d.token), title: n.title, body: n.body, link: n.link ?? null } } });
  }

  /** Avisa al equipo con acceso a la instalación, según la configuración del negocio. */
  async team(orgId: string, facilityId: string, pref: 'notifyNewBooking' | 'notifyCancellation' | 'notifyTransfer', n: Notice, tx: Tx = this.db) {
    const org = await tx.organization.findUnique({ where: { id: orgId }, include: { members: { where: { status: 'ACTIVE', userId: { not: null } }, include: { access: true } } } });
    if (!org?.[pref]) return;
    for (const m of org.members) if (m.role === 'OWNER' || m.access.some((a) => a.facilityId === facilityId)) await this.user(m.userId!, n, 'notifyChanges', tx);
  }

  async flush() {
    if (this.busy) return;
    this.busy = true;
    try {
      const batch = await this.db.outboxEvent.findMany({ where: { processedAt: null, attempts: { lt: 5 } }, orderBy: { createdAt: 'asc' }, take: 50 });
      for (const e of batch) {
        try {
          if (e.type === 'EMAIL') await this.sendMail(e.id, e.payload as any);
          // El envío push necesita credenciales de Firebase/APNs; hasta tenerlas se deja constancia en el registro.
          else this.log.log(`Push pendiente de proveedor: ${(e.payload as any).title}`);
          await this.db.outboxEvent.update({ where: { id: e.id }, data: { processedAt: new Date(), attempts: { increment: 1 } } });
        } catch (err) {
          this.log.warn(`No se pudo enviar ${e.type}: ${(err as Error).message}`);
          await this.db.outboxEvent.update({ where: { id: e.id }, data: { attempts: { increment: 1 } } });
        }
      }
    } finally { this.busy = false; }
  }

  private async sendMail(id: string, m: { to: string; subject: string; text: string }) {
    if (this.smtp) { await this.smtp.sendMail({ from: config.mailFrom, ...m }); return; }
    if (config.prod) throw new Error('Falta configurar SMTP_URL');
    const dir = process.env.MAIL_DIR ?? path.join(ROOT, '.mail');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${id.slice(0, 4)}.txt`), `Para: ${m.to}\nAsunto: ${m.subject}\n\n${m.text}\n`);
  }
}

const deviceSchema = z.object({ token: z.string().min(8).max(500), platform: z.enum(['android', 'ios', 'web']) });

@Controller('notifications')
@LoggedIn()
export class NotificationsController {
  constructor(private db: Db) {}
  @Get()
  async list(@Me() me: AuthUser) {
    const [items, unread] = await Promise.all([
      this.db.notification.findMany({ where: { userId: me.id }, orderBy: { createdAt: 'desc' }, take: 60 }),
      this.db.notification.count({ where: { userId: me.id, readAt: null } }),
    ]);
    return { items, unread };
  }
  @Post('read') @HttpCode(204)
  async read(@Me() me: AuthUser) {
    await this.db.notification.updateMany({ where: { userId: me.id, readAt: null }, data: { readAt: new Date() } });
  }
  /** Alta o renovación del token del dispositivo. */
  @Post('devices') @HttpCode(204)
  async device(@Me() me: AuthUser, @Body(new Z(deviceSchema)) b: z.infer<typeof deviceSchema>) {
    await this.db.deviceToken.upsert({ where: { token: b.token }, create: { ...b, userId: me.id }, update: { userId: me.id, platform: b.platform } });
  }
  @Delete('devices') @HttpCode(204)
  async removeDevice(@Me() me: AuthUser, @Body() b: { token?: string }) {
    if (b?.token) await this.db.deviceToken.deleteMany({ where: { token: String(b.token), userId: me.id } });
  }
}

@Global()
@Module({ providers: [Notifier], controllers: [NotificationsController], exports: [Notifier] })
export class NotificationsModule {}

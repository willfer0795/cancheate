import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, Module, Param, Patch, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { User } from '@prisma/client';
import bcrypt from 'bcryptjs';
import type { Request, Response } from 'express';
import { randomBytes, randomInt } from 'node:crypto';
import { z } from 'zod';
import { Access, AuthUser, config, Db, found, LoggedIn, Me, sha, signAccess, Z, zEmail, zName, zPassword, zPhone } from '../core/core';
import { Notifier } from './notifications';

const COOKIE = 'canchea_rt';
const DAYS30 = 30 * 86400_000;
const DUMMY = bcrypt.hashSync('no-existe', 11);

const registerSchema = z.object({ name: zName, email: zEmail, phone: zPhone, password: zPassword, terms: z.literal(true, 'Acepta los términos para continuar') });
const loginSchema = z.object({ email: zEmail, password: z.string().min(1, 'Escribe tu contraseña').max(100) });
const codeSchema = z.object({ email: zEmail, code: z.string().regex(/^\d{6}$/, 'El código tiene 6 dígitos') });
const emailSchema = z.object({ email: zEmail });
const resetSchema = z.object({ token: z.string().min(20).max(200), password: zPassword });
const profileSchema = z.object({ name: zName, phone: zPhone, sector: z.string().max(60).nullable(), notifyChanges: z.boolean(), notifyReminder: z.boolean(), notifyLastMinute: z.boolean() }).partial();
const passwordSchema = z.object({ current: z.string().min(1).max(100), password: zPassword });

@Injectable()
export class AuthService {
  constructor(private db: Db, private notify: Notifier, private access: Access) {}

  async sendCode(user: User) {
    const last = await this.db.verificationCode.findFirst({ where: { userId: user.id, purpose: 'VERIFY' }, orderBy: { createdAt: 'desc' } });
    if (last && Date.now() - last.createdAt.getTime() < 45_000) return;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.db.verificationCode.updateMany({ where: { userId: user.id, purpose: 'VERIFY', usedAt: null }, data: { usedAt: new Date() } });
    await this.db.verificationCode.create({ data: { userId: user.id, purpose: 'VERIFY', codeHash: sha(user.id + code), expiresAt: new Date(Date.now() + 15 * 60_000) } });
    await this.notify.email(user.email, `${code} es tu código de Canchea`, `Hola, ${user.name}.\n\nTu código es ${code}. Vence en 15 minutos.\n\nSi no creaste esta cuenta, ignora este correo.`);
  }

  /** Une la cuenta con fichas de cliente e invitaciones que usan el mismo correo ya verificado. */
  async linkByEmail(user: { id: string; email: string; name: string }) {
    await this.db.customer.updateMany({ where: { email: user.email, userId: null }, data: { userId: user.id, linkedAt: new Date() } });
    await this.db.organizationMember.updateMany({ where: { email: user.email, userId: null, status: 'INVITED' }, data: { userId: user.id, name: user.name, status: 'ACTIVE' } });
  }

  async open(user: User, req: Request, res: Response) {
    if (!user.active) throw new ForbiddenException('Tu cuenta está inactiva. Escribe a soporte.');
    await this.linkByEmail(user);
    const refresh = randomBytes(40).toString('hex');
    const native = req.headers['x-client'] === 'app';
    const s = await this.db.session.create({ data: { userId: user.id, refreshHash: sha(refresh), userAgent: String(req.headers['user-agent'] ?? '').slice(0, 250), client: native ? 'app' : 'web', expiresAt: new Date(Date.now() + DAYS30) } });
    return this.reply(user, s.id, refresh, req, res);
  }

  private async reply(user: User, sid: string, refresh: string | null, req: Request, res: Response) {
    const accessToken = signAccess({ id: user.id, name: user.name, email: user.email, role: user.platformRole, sid });
    // La app nativa guarda el token en el almacén seguro del sistema; la web usa una cookie que JavaScript no puede leer.
    const native = req.headers['x-client'] === 'app';
    if (refresh && !native) res.cookie(COOKIE, refresh, { httpOnly: true, sameSite: 'strict', secure: config.appUrl.startsWith('https'), path: '/api/auth', maxAge: DAYS30 });
    return { accessToken, ...(native && refresh ? { refreshToken: refresh } : {}), user: await this.profile(user.id) };
  }

  async refresh(req: Request, res: Response) {
    const token = String(req.cookies?.[COOKIE] ?? (req.body as any)?.refreshToken ?? '');
    if (!token) throw new UnauthorizedException('Sin sesión');
    const h = sha(token);
    const s = await this.db.session.findFirst({ where: { OR: [{ refreshHash: h }, { prevHash: h }] }, include: { user: true } });
    if (!s || s.revokedAt || s.expiresAt < new Date() || !s.user.active) {
      res.clearCookie(COOKIE, { path: '/api/auth' });
      throw new UnauthorizedException({ message: 'Tu sesión venció', code: 'SESSION_EXPIRED' });
    }
    if (s.refreshHash !== h) {
      // Token ya usado: tolerable por unos segundos (dos pestañas a la vez); después se trata como robo.
      if (Date.now() - s.lastUsedAt.getTime() < 30_000) return this.reply(s.user, s.id, null, req, res);
      await this.db.session.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException('Cerramos la sesión por seguridad');
    }
    const next = randomBytes(40).toString('hex');
    const { count } = await this.db.session.updateMany({ where: { id: s.id, refreshHash: h }, data: { refreshHash: sha(next), prevHash: h, lastUsedAt: new Date(), expiresAt: new Date(Date.now() + DAYS30) } });
    return this.reply(s.user, s.id, count ? next : null, req, res);
  }

  async profile(id: string) {
    const u = found(await this.db.user.findUnique({ where: { id }, include: { memberships: { where: { status: 'ACTIVE' }, include: { org: { select: { id: true, name: true, onboardingStep: true } } } } } }));
    const support = u.platformRole === 'CUSTOMER' ? null : await this.db.supportSession.findFirst({ where: { userId: id, endedAt: null, expiresAt: { gt: new Date() } }, include: { org: { select: { id: true, name: true } } }, orderBy: { startedAt: 'desc' } });
    return {
      id: u.id, name: u.name, email: u.email, phone: u.phone, sector: u.sector, role: u.platformRole, createdAt: u.createdAt,
      notifyChanges: u.notifyChanges, notifyReminder: u.notifyReminder, notifyLastMinute: u.notifyLastMinute,
      orgs: u.memberships.map((m) => ({ id: m.org.id, name: m.org.name, role: m.role, onboarded: m.org.onboardingStep > 5 })),
      support: support ? { id: support.org.id, name: support.org.name } : null,
    };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private db: Db, private auth: AuthService, private notify: Notifier) {}

  @Post('register') @UseGuards(ThrottlerGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async register(@Body(new Z(registerSchema)) b: z.infer<typeof registerSchema>) {
    const existing = await this.db.user.findUnique({ where: { email: b.email } });
    if (existing) throw new ConflictException({ message: 'Ya hay una cuenta con ese correo. Inicia sesión.', field: 'email' });
    const user = await this.db.user.create({ data: { name: b.name, email: b.email, phone: b.phone, passwordHash: await bcrypt.hash(b.password, 11) } });
    await this.auth.sendCode(user);
    return { email: user.email };
  }

  @Post('verify') @HttpCode(200) @UseGuards(ThrottlerGuard) @Throttle({ default: { limit: 15, ttl: 60_000 } })
  async verify(@Body(new Z(codeSchema)) b: z.infer<typeof codeSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const bad = new BadRequestException('El código no es correcto o ya venció');
    const user = await this.db.user.findUnique({ where: { email: b.email } });
    const c = user && await this.db.verificationCode.findFirst({ where: { userId: user.id, purpose: 'VERIFY', usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    if (!user || !c || c.attempts >= 5) throw bad;
    if (c.codeHash !== sha(user.id + b.code)) {
      await this.db.verificationCode.update({ where: { id: c.id }, data: { attempts: { increment: 1 } } });
      throw bad;
    }
    await this.db.verificationCode.update({ where: { id: c.id }, data: { usedAt: new Date() } });
    return this.auth.open(await this.db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } }), req, res);
  }

  @Post('resend') @HttpCode(204) @UseGuards(ThrottlerGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async resend(@Body(new Z(emailSchema)) b: z.infer<typeof emailSchema>) {
    const user = await this.db.user.findUnique({ where: { email: b.email } });
    if (user && !user.emailVerifiedAt) await this.auth.sendCode(user);
  }

  @Post('login') @HttpCode(200) @UseGuards(ThrottlerGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body(new Z(loginSchema)) b: z.infer<typeof loginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.db.user.findUnique({ where: { email: b.email } });
    // Se compara siempre para no revelar por el tiempo de respuesta si el correo existe.
    const ok = await bcrypt.compare(b.password, user?.passwordHash ?? DUMMY);
    if (!user || !ok) throw new UnauthorizedException('El correo o la contraseña no coinciden');
    if (!user.emailVerifiedAt) {
      await this.auth.sendCode(user);
      throw new ForbiddenException({ message: 'Primero verifica tu correo', code: 'EMAIL_UNVERIFIED' });
    }
    return this.auth.open(user, req, res);
  }

  @Post('refresh') @HttpCode(200)
  refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) { return this.auth.refresh(req, res); }

  @Post('logout') @HttpCode(204) @LoggedIn()
  async logout(@Me() me: AuthUser, @Body() b: { deviceToken?: string }, @Res({ passthrough: true }) res: Response) {
    await this.db.session.updateMany({ where: { id: me.sid }, data: { revokedAt: new Date() } });
    if (b?.deviceToken) await this.db.deviceToken.deleteMany({ where: { token: String(b.deviceToken), userId: me.id } });
    res.clearCookie(COOKIE, { path: '/api/auth' });
  }

  @Post('forgot') @HttpCode(204) @UseGuards(ThrottlerGuard) @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async forgot(@Body(new Z(emailSchema)) b: z.infer<typeof emailSchema>) {
    const user = await this.db.user.findUnique({ where: { email: b.email } });
    if (!user?.active) return;
    const token = randomBytes(32).toString('hex');
    await this.db.verificationCode.create({ data: { userId: user.id, purpose: 'RESET', codeHash: sha(token), expiresAt: new Date(Date.now() + 3600_000) } });
    await this.notify.email(user.email, 'Crea una contraseña nueva', `Hola, ${user.name}.\n\nAbre este enlace para crear una contraseña nueva. Vence en 1 hora.\n${config.appUrl}/nueva-contrasena?token=${token}\n\nSi no lo pediste, ignora este correo.`);
  }

  @Post('reset') @HttpCode(204) @UseGuards(ThrottlerGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async reset(@Body(new Z(resetSchema)) b: z.infer<typeof resetSchema>) {
    const c = await this.db.verificationCode.findFirst({ where: { purpose: 'RESET', codeHash: sha(b.token), usedAt: null, expiresAt: { gt: new Date() } } });
    if (!c) throw new BadRequestException('El enlace ya venció. Pide uno nuevo.');
    const passwordHash = await bcrypt.hash(b.password, 11);
    await this.db.$transaction([
      this.db.verificationCode.updateMany({ where: { userId: c.userId, purpose: 'RESET' }, data: { usedAt: new Date() } }),
      this.db.user.update({ where: { id: c.userId }, data: { passwordHash, emailVerifiedAt: new Date() } }),
      this.db.session.updateMany({ where: { userId: c.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
  }

  @Get('me') @LoggedIn()
  me(@Me() me: AuthUser) { return this.auth.profile(me.id); }

  @Patch('me') @LoggedIn()
  async update(@Me() me: AuthUser, @Body(new Z(profileSchema)) b: z.infer<typeof profileSchema>) {
    await this.db.user.update({ where: { id: me.id }, data: b });
    return this.auth.profile(me.id);
  }

  @Post('password') @HttpCode(204) @LoggedIn()
  async password(@Me() me: AuthUser, @Body(new Z(passwordSchema)) b: z.infer<typeof passwordSchema>) {
    const u = found(await this.db.user.findUnique({ where: { id: me.id } }));
    if (!(await bcrypt.compare(b.current, u.passwordHash))) throw new BadRequestException({ message: 'La contraseña actual no es correcta', field: 'current' });
    await this.db.user.update({ where: { id: me.id }, data: { passwordHash: await bcrypt.hash(b.password, 11) } });
    await this.db.session.updateMany({ where: { userId: me.id, id: { not: me.sid }, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  @Get('sessions') @LoggedIn()
  async sessions(@Me() me: AuthUser) {
    const rows = await this.db.session.findMany({ where: { userId: me.id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastUsedAt: 'desc' } });
    return rows.map((s) => ({ id: s.id, client: s.client, userAgent: s.userAgent, lastUsedAt: s.lastUsedAt, current: s.id === me.sid }));
  }

  @Delete('sessions/:id') @HttpCode(204) @LoggedIn()
  async closeSession(@Me() me: AuthUser, @Param('id') id: string) {
    await this.db.session.updateMany({ where: { id, userId: me.id }, data: { revokedAt: new Date() } });
  }
}

@Module({ providers: [AuthService], controllers: [AuthController], exports: [AuthService] })
export class AuthModule {}

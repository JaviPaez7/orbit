import type { WorkspaceRole } from '@orbit/shared';
import { deriveWorkspaceKey, emailSchema, slugify } from '@orbit/shared';
import type { Prisma } from '@prisma/client';
import { isDemoAccount } from '../config/demo.js';
import { env } from '../config/env.js';
import { prisma } from '../db/client.js';
import { generateToken, hashPassword, hashToken, toHandle, verifyPassword } from '../lib/crypto.js';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  ReauthRequiredError,
  UnauthorizedError,
  isPrismaKnownError,
} from '../lib/errors.js';
import type { GoogleProfile } from '../lib/google.js';
import { userPublicSelect } from '../lib/guards.js';
import type { SessionUser } from '../types.js';

export interface IssuedSession {
  token: string;
  expiresAt: Date;
  user: SessionUser;
}

async function uniqueHandle(name: string, email: string): Promise<string> {
  const base = toHandle(name, email);
  let candidate = base;
  let attempt = 0;
  // Handles are unique across the whole instance because mentions are global-ish.
  while (await prisma.user.findUnique({ where: { handle: candidate }, select: { id: true } })) {
    attempt += 1;
    candidate = `${base}${attempt}`.slice(0, 32);
    if (attempt > 50) candidate = `${base}${Math.random().toString(36).slice(2, 6)}`;
  }
  return candidate;
}

async function uniqueWorkspaceSlug(name: string): Promise<string> {
  const base = slugify(name) || 'workspace';
  let candidate = base;
  let attempt = 0;
  while (await prisma.workspace.findUnique({ where: { slug: candidate }, select: { id: true } })) {
    attempt += 1;
    candidate = `${base}-${attempt}`;
  }
  return candidate;
}

export async function issueSession(
  userId: string,
  meta: { userAgent?: string; ip?: string },
): Promise<IssuedSession> {
  const token = generateToken(32);
  const expiresAt = new Date(Date.now() + env.sessionTtlMs);
  await prisma.session.create({
    data: {
      tokenHash: hashToken(token),
      userId,
      expiresAt,
      userAgent: meta.userAgent?.slice(0, 250) ?? null,
      ip: meta.ip?.slice(0, 60) ?? null,
    },
  });
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: userPublicSelect,
  });
  return { token, expiresAt, user };
}

export async function resolveSession(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, expiresAt: true, user: { select: userPublicSelect } },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() < Date.now()) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
    return null;
  }
  // Best-effort touch; failures must never break a request.
  void prisma.session
    .update({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
    .catch(() => undefined);
  return session.user as SessionUser;
}

export async function destroySession(token: string | undefined): Promise<void> {
  if (!token) return;
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

export async function destroyAllSessions(userId: string): Promise<void> {
  await prisma.session.deleteMany({ where: { userId } });
}

/** A new user always starts with a workspace of their own. */
async function createAccount(input: {
  email: string;
  name: string;
  passwordHash: string | null;
  googleId?: string;
  workspaceName?: string;
}): Promise<{ user: SessionUser; workspaceId: string }> {
  const { email, passwordHash, googleId } = input;
  const handle = await uniqueHandle(input.name, email);
  const workspaceName = input.workspaceName?.trim() || `${input.name.split(' ')[0]}'s Workspace`;

  return prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: { email, name: input.name.trim(), handle, passwordHash, googleId },
      select: userPublicSelect,
    });

    const slug = await uniqueWorkspaceSlug(workspaceName);
    const workspace = await tx.workspace.create({
      data: {
        name: workspaceName,
        slug,
        key: deriveWorkspaceKey(workspaceName),
        ownerId: created.id,
        logoColor: '#6366f1',
        issueCounter: 0,
      },
      select: { id: true },
    });

    await tx.workspaceMember.create({
      data: {
        workspaceId: workspace.id,
        userId: created.id,
        role: 'owner' satisfies WorkspaceRole,
      },
    });

    return { user: created as SessionUser, workspaceId: workspace.id };
  });
}

export async function registerUser(input: {
  email: string;
  name: string;
  password: string;
  workspaceName?: string;
  inviteToken?: string;
  userAgent?: string;
  ip?: string;
}): Promise<IssuedSession & { workspaceId: string | null }> {
  const email = emailSchema.parse(input.email);

  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw new ConflictError('An account with that email already exists');

  const { user, workspaceId } = await createAccount({
    email,
    name: input.name,
    passwordHash: await hashPassword(input.password),
    workspaceName: input.workspaceName,
  });

  const session = await issueSession(user.id, { userAgent: input.userAgent, ip: input.ip });
  return { ...session, workspaceId };
}

export async function authenticate(input: {
  email: string;
  password: string;
  userAgent?: string;
  ip?: string;
}): Promise<IssuedSession> {
  const email = emailSchema.parse(input.email);
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, passwordHash: true, deactivatedAt: true },
  });
  // Same message for unknown user and wrong password (no account enumeration).
  const invalid = new UnauthorizedError('Incorrect email or password');
  if (!user || user.deactivatedAt || !user.passwordHash) {
    // Still burn time so response timing does not leak account existence.
    await verifyPassword(
      input.password,
      '$2a$11$0000000000000000000000000000000000000000000000000000',
    );
    throw invalid;
  }
  const ok = await verifyPassword(input.password, user.passwordHash);
  if (!ok) throw invalid;
  return issueSession(user.id, { userAgent: input.userAgent, ip: input.ip });
}

/** Google says who the person is, but they cannot come in. */
export class GoogleSignInError extends Error {
  constructor(readonly code: 'unverified' | 'other-account' | 'deactivated' | 'demo-account') {
    super(`google sign-in refused: ${code}`);
  }
}

type GoogleOutcome = { userId: string; outcome: 'login' | 'created' | 'claimed' };

async function resolveGoogleUser(profile: GoogleProfile, email: string): Promise<GoogleOutcome> {
  // 1. This Google account has been here before. The id decides, not the email:
  //    the address may have changed at Google since then.
  const linked = await prisma.user.findUnique({
    where: { googleId: profile.googleId },
    select: { id: true, deactivatedAt: true },
  });
  if (linked) {
    if (linked.deactivatedAt) throw new GoogleSignInError('deactivated');
    return { userId: linked.id, outcome: 'login' };
  }

  // 2. Nobody uses that email: a new account without a password.
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, googleId: true, deactivatedAt: true },
  });
  if (!existing) {
    const name = profile.name.trim().slice(0, 80).trim() || email.split('@')[0]!.slice(0, 80);
    const { user } = await createAccount({
      email,
      name,
      passwordHash: null,
      googleId: profile.googleId,
    });
    return { userId: user.id, outcome: 'created' };
  }

  if (existing.deactivatedAt) throw new GoogleSignInError('deactivated');
  // Linked to another Google account: a recycled address must not inherit the
  // workspaces of whoever had it before.
  if (existing.googleId) throw new GoogleSignInError('other-account');

  // 3. Orbit never confirms emails, so that account may have been opened by
  //    someone else, waiting for the owner of the address to start using it.
  //    Google does prove who the owner is: they keep the account and every other
  //    way in is closed. Its workspaces stay, since it is most likely theirs.
  await prisma.$transaction([
    prisma.user.update({
      // The extra condition makes a simultaneous claim by someone else fail.
      where: { id: existing.id, AND: { googleId: null } },
      data: { googleId: profile.googleId, passwordHash: null },
    }),
    prisma.session.deleteMany({ where: { userId: existing.id } }),
    prisma.passwordResetToken.deleteMany({ where: { userId: existing.id } }),
  ]);
  return { userId: existing.id, outcome: 'claimed' };
}

/**
 * The Orbit account for a Google identity: the linked one, the one with the same
 * email or a new one. It never creates a second account for an email.
 */
export async function signInWithGoogle(profile: GoogleProfile): Promise<GoogleOutcome> {
  const parsed = emailSchema.safeParse(profile.email);
  if (!profile.emailVerified || !parsed.success) throw new GoogleSignInError('unverified');
  // The demo accounts are shared; the owner of that domain must not take one over.
  if (isDemoAccount(parsed.data)) throw new GoogleSignInError('demo-account');
  try {
    return await resolveGoogleUser(profile, parsed.data);
  } catch (error) {
    // Two first sign-ins at once (double click, two tabs): the slower one hits a
    // unique index, or finds the account already claimed, and gets it on retry.
    if (!isPrismaKnownError(error) || !['P2002', 'P2025'].includes(error.code)) throw error;
    return resolveGoogleUser(profile, parsed.data);
  }
}

/**
 * An account linked to Google is known to own its email. Letting it switch to
 * another one, which Orbit cannot confirm, would allow sitting on an address
 * that belongs to someone else.
 */
export async function assertEmailEditable(userId: string): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { googleId: true },
  });
  if (user.googleId) {
    throw new ForbiddenError('This account signs in with Google, so its email cannot be changed');
  }
}

export async function updateProfile(
  userId: string,
  input: {
    name?: string;
    email?: string;
    avatarUrl?: string | null;
    title?: string | null;
    timezone?: string | null;
  },
): Promise<SessionUser> {
  if (input.email) {
    const email = emailSchema.parse(input.email);
    const clash = await prisma.user.findFirst({
      where: { email, NOT: { id: userId } },
      select: { id: true },
    });
    if (clash) throw new ConflictError('That email is already in use');
  }

  const data: Prisma.UserUpdateInput = {};
  if (input.name !== undefined) data.name = input.name.trim();
  if (input.email !== undefined) data.email = emailSchema.parse(input.email);
  if (input.avatarUrl !== undefined) data.avatarUrl = input.avatarUrl;
  if (input.title !== undefined) data.title = input.title;
  if (input.timezone !== undefined) data.timezone = input.timezone;

  return (await prisma.user.update({
    where: { id: userId },
    data,
    select: userPublicSelect,
  })) as SessionUser;
}

/** How long a sign-in counts as proof of identity for accounts without a password. */
const RECENT_SIGN_IN_MS = 10 * 60 * 1000;

/**
 * Changes the password, or sets the first one for an account that signs in with
 * Google. The latter has nothing to type as confirmation, so it needs a recent
 * sign-in: exactly what someone who just found an unlocked laptop lacks.
 */
export async function changePassword(
  userId: string,
  currentPassword: string | undefined,
  newPassword: string,
  keepSessionToken?: string,
): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { passwordHash: true },
  });
  if (user.passwordHash) {
    const ok = await verifyPassword(currentPassword ?? '', user.passwordHash);
    if (!ok) throw new BadRequestError('Your current password is incorrect');
  } else {
    const session = await prisma.session.findUnique({
      where: { tokenHash: hashToken(keepSessionToken ?? '') },
      select: { createdAt: true },
    });
    if (!session || Date.now() - session.createdAt.getTime() > RECENT_SIGN_IN_MS) {
      throw new ReauthRequiredError();
    }
  }
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: await hashPassword(newPassword) },
  });
  // Sign out every other device, keep the caller signed in.
  await prisma.session.deleteMany({
    where: keepSessionToken
      ? { userId, NOT: { tokenHash: hashToken(keepSessionToken) } }
      : { userId },
  });
}

/**
 * Password reset. The raw token is returned exactly once so the caller can
 * deliver it (email in production, the API response in dev/demo mode).
 */
export async function requestPasswordReset(
  email: string,
): Promise<{ token: string; userId: string } | null> {
  const user = await prisma.user.findUnique({
    where: { email: emailSchema.parse(email) },
    select: { id: true },
  });
  if (!user) return null; // Caller responds identically either way.
  const token = generateToken(32);
  await prisma.passwordResetToken.create({
    data: {
      tokenHash: hashToken(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + env.resetTokenTtlMs),
    },
  });
  return { token, userId: user.id };
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, userId: true, expiresAt: true, usedAt: true },
  });
  if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
    throw new BadRequestError('That reset link is invalid or has expired');
  }
  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash: await hashPassword(newPassword) },
    }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.session.deleteMany({ where: { userId: record.userId } }),
  ]);
}

import type { FastifyRequest, FastifyReply } from 'fastify';
import { supabase, type UserRole, type FirmRole } from '../lib/supabase.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { 
      id: string; 
      email: string; 
      role: UserRole; 
      firm_id?: string | null; 
      firm_role?: FirmRole | null; 
      sid?: string;
    };
    user: { 
      id: string; 
      email: string; 
      role: UserRole; 
      firm_id?: string | null; 
      firm_role?: FirmRole | null; 
      sid?: string;
    };
  }
}

// Endpoints that a must-reset-password user is still allowed to call
const MUST_RESET_EXEMPT_PATHS = new Set([
  '/api/auth/change-password',
  '/api/auth/me',
]);

import { isTokenRevoked } from '../services/sessionRevocationService.js';

export function getRawAuthToken(request: FastifyRequest): string | null {
  const auth = request.headers.authorization;
  if (!auth) return null;
  return auth.replace(/^Bearer\s+/i, '').trim();
}

export async function authenticate(request: FastifyRequest, reply: FastifyReply) {
  try {
    await request.jwtVerify();
  } catch {
    return reply.status(401).send({ error: 'Unauthorized' });
  }

  // 1. Server-side session revocation & Single Active Device Policy validation
  const rawToken = getRawAuthToken(request);
  if (rawToken) {
    const payload = (request.user as any);
    const isRevoked = await isTokenRevoked(rawToken, request.user.id, payload?.iat, payload?.sid);
    if (isRevoked) {
      return reply.status(401).send({
        error: 'Your account was logged into from another device or your session has expired. You have been logged out on this device.',
        code: 'SESSION_REVOKED',
      });
    }
  }

  // 2. Authoritative Database Role, Firm & Account Verification
  let userRecord: any = null;
  
  // Try querying with firm columns if migration is applied
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id, role, firm_id, firm_role, must_reset_password')
      .eq('id', request.user.id)
      .maybeSingle();

    if (!error && data) {
      userRecord = data;
    }
  } catch {
    // Migration fallback below
  }

  // Fallback to base columns if firm columns do not exist yet in database
  if (!userRecord) {
    const { data: baseUser, error: baseErr } = await supabase
      .from('users')
      .select('id, role, must_reset_password')
      .eq('id', request.user.id)
      .maybeSingle();

    if (baseErr || !baseUser) {
      return reply.status(401).send({ error: 'User account not found or deactivated.' });
    }
    userRecord = {
      ...baseUser,
      firm_id: null,
      firm_role: null,
    };
  }

  // Authoritatively bind user role and tenant firm from trusted database
  request.user.role = userRecord.role;
  request.user.firm_id = userRecord.firm_id ?? null;
  request.user.firm_role = userRecord.firm_role ?? null;

  // 3. Server-side enforcement of forced password reset (HIGH-AUTH-02)
  if (!MUST_RESET_EXEMPT_PATHS.has(request.routeOptions?.url ?? request.url)) {
    if (userRecord.must_reset_password === true) {
      return reply.status(403).send({
        error: 'Password reset required. Please change your password before continuing.',
        mustResetPassword: true,
      });
    }
  }
}

export function requireRole(...roles: UserRole[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      return reply.status(403).send({ error: 'Forbidden: Insufficient privileges.' });
    }
    // Allow SUPER_ADMIN wherever ADMIN is required and vice-versa
    const effectiveRoles = new Set(roles);
    if (roles.includes('ADMIN')) effectiveRoles.add('SUPER_ADMIN');
    if (roles.includes('SUPER_ADMIN')) effectiveRoles.add('ADMIN');

    // Multi-tenant CA Firm role mappings:
    // When TEAM is required, FIRM_STAFF and FIRM_OWNER have team access
    if (roles.includes('TEAM')) {
      effectiveRoles.add('FIRM_STAFF');
      effectiveRoles.add('FIRM_OWNER');
    }

    if (!effectiveRoles.has(request.user.role)) {
      return reply.status(403).send({ error: 'Forbidden: Insufficient privileges.' });
    }
  };
}

export function requireSuperAdmin() {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const isSuperAdmin = request.user && (request.user.role === 'SUPER_ADMIN' || request.user.role === 'ADMIN');
    if (!isSuperAdmin) {
      return reply.status(403).send({ error: 'Forbidden: Super Admin access required.' });
    }
  };
}

export function requireFirm() {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) {
      return reply.status(403).send({ error: 'Forbidden: User is not associated with an active firm/tenant.' });
    }

    if (!request.user.firm_id) {
      const canAutoProvision =
        request.user.role === 'FIRM_OWNER' ||
        request.user.firm_role === 'FIRM_OWNER' ||
        request.user.role === 'ADMIN' ||
        request.user.role === 'SUPER_ADMIN';

      if (canAutoProvision) {
        try {
          const { data: userRow } = await supabase
            .from('users')
            .select('id, name, email, phone, business_name, gstin')
            .eq('id', request.user.id)
            .maybeSingle();

          if (userRow?.email) {
            const cleanEmail = userRow.email.toLowerCase();
            let { data: firmRow } = await supabase
              .from('firms')
              .select('id')
              .eq('email', cleanEmail)
              .maybeSingle();

            if (!firmRow) {
              const baseName = userRow.business_name || `${userRow.name || 'CA'} & Associates`;
              const slugBase = baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'ca-firm';
              const uniqueSlug = `${slugBase}-${userRow.id.slice(0, 6)}`;

              const insertRes = await supabase
                .from('firms')
                .insert({
                  name: baseName,
                  slug: uniqueSlug,
                  email: cleanEmail,
                  phone: userRow.phone || null,
                  gstin: userRow.gstin || null,
                  status: 'ACTIVE',
                })
                .select('id')
                .single();

              firmRow = insertRes.data;
            }

            if (firmRow?.id) {
              await supabase
                .from('users')
                .update({
                  firm_id: firmRow.id,
                  firm_role: request.user.firm_role || 'FIRM_OWNER',
                })
                .eq('id', request.user.id);

              request.user.firm_id = firmRow.id;
              if (!request.user.firm_role) request.user.firm_role = 'FIRM_OWNER';
            }
          }
        } catch {
          // Fall through to 403 below if auto-healing fails
        }
      }
    }

    if (!request.user.firm_id) {
      return reply.status(403).send({ error: 'Forbidden: User is not associated with an active firm/tenant.' });
    }
  };
}

export function requireFirmAdmin() {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const isFirmAdmin = 
      request.user?.role === 'FIRM_OWNER' || 
      request.user?.role === 'FIRM_PARTNER' || 
      request.user?.firm_role === 'FIRM_OWNER' || 
      request.user?.firm_role === 'FIRM_PARTNER' || 
      request.user?.role === 'ADMIN' ||
      request.user?.role === 'SUPER_ADMIN';

    if (!request.user || !isFirmAdmin) {
      return reply.status(403).send({ error: 'Forbidden: Firm Partner or Owner privileges required.' });
    }
  };
}

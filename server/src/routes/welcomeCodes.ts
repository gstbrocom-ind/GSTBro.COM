import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { supabase } from '../lib/supabase.js';
import { authenticate, requireRole } from '../middleware/auth.js';
import {
  getWelcomeCodesSummary,
  createWelcomeCodes,
  getWelcomeCodeById,
  deleteWelcomeCodeAndAccounts,
  verifyWelcomeCode,
} from '../services/welcomeCodeService.js';
import { sendOtp, verifyOtp } from '../services/otpService.js';
import { logActivity } from '../services/activityLogger.js';
import { OTP_VERIFY_RATE_LIMIT, HEAVY_DATA_RATE_LIMIT } from '../lib/rateLimiter.js';

export async function welcomeCodeRoutes(app: FastifyInstance) {
  // --------------------------------------------------------------------------
  // 1. PUBLIC: Verify Welcome Code before / during registration
  // --------------------------------------------------------------------------
  app.post(
    '/api/auth/welcome-codes/verify',
    { config: { rateLimit: OTP_VERIFY_RATE_LIMIT } },
    async (request, reply) => {
      const body = z
        .object({
          code: z.string().trim().min(1, 'Enter your Welcome Code'),
        })
        .strict()
        .parse(request.body);

      const res = await verifyWelcomeCode(body.code);
      if (!res.valid) {
        return reply.status(400).send({
          valid: false,
          error: res.error || 'Invalid or already used Welcome Code',
        });
      }

      return {
        valid: true,
        isCaFirm: res.isCaFirm || false,
        firmId: res.firmId,
        firmName: res.firmName,
        message: res.isCaFirm
          ? 'CA Firm Welcome Code verified! You can proceed to register your practice.'
          : res.firmName
          ? `Welcome Code confirmed! You are joining ${res.firmName}.`
          : 'Welcome Code verified! You can proceed with registration.',
      };
    }
  );

  // --------------------------------------------------------------------------
  // 2. ADMIN / SUPER ADMIN: List CA Firm Welcome Codes & statistics
  // --------------------------------------------------------------------------
  app.get(
    '/api/admin/welcome-codes',
    { preHandler: [authenticate, requireRole('ADMIN', 'SUPER_ADMIN')] },
    async () => {
      const summary = await getWelcomeCodesSummary({ targetRole: 'CA_FIRM' });
      return summary;
    }
  );

  // --------------------------------------------------------------------------
  // 3. ADMIN / SUPER ADMIN: Generate Welcome Codes for CA Firms Only
  // --------------------------------------------------------------------------
  app.post(
    '/api/admin/welcome-codes/generate',
    { preHandler: [authenticate, requireRole('ADMIN', 'SUPER_ADMIN')] },
    async (request, reply) => {
      const user = (request as any).user;
      const body = z
        .object({
          count: z.number().int().min(1).max(50).optional().default(1),
          length: z.number().int().min(5).max(10).optional().default(6),
          charset: z
            .enum(['UPPERCASE_ONLY', 'ALPHANUMERIC', 'NUMBERS_ONLY', 'SPECIAL_CHARS', 'CUSTOM'])
            .optional()
            .default('UPPERCASE_ONLY'),
          customCode: z.string().trim().min(4).max(16).optional(),
          targetRole: z.literal('CA_FIRM').optional().default('CA_FIRM'),
          firmName: z.string().trim().max(120).optional(),
          note: z.string().trim().max(250).optional(),
          expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
        })
        .strict()
        .parse(request.body);

      try {
        const result = await createWelcomeCodes(user?.id || 'admin', {
          count: body.count,
          length: body.length,
          charset: body.charset,
          customCode: body.customCode,
          targetRole: 'CA_FIRM', // Strictly CA_FIRM for Super Admin
          firmName: body.firmName,
          note: body.note,
          expiresInDays: body.expiresInDays,
        });

        return reply.status(201).send({
          success: true,
          count: result.count,
          codes: result.created,
          message: `Successfully generated ${result.count} unique CA Firm registration code(s)`,
        });
      } catch (err: any) {
        return reply.status(400).send({
          error: err.message || 'Failed to generate CA Firm welcome codes',
        });
      }
    }
  );

  // --------------------------------------------------------------------------
  // 4a. ADMIN / SUPER ADMIN: Request Email OTP to delete a Welcome Code
  // --------------------------------------------------------------------------
  app.post(
    '/api/admin/welcome-codes/:id/request-delete-otp',
    { preHandler: [authenticate, requireRole('ADMIN', 'SUPER_ADMIN')], config: { rateLimit: OTP_VERIFY_RATE_LIMIT } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const adminUser = (request as any).user;

      if (!adminUser?.email) {
        return reply.status(400).send({ error: 'Your Super Admin account does not have an email address configured.' });
      }

      const codeRecord = await getWelcomeCodeById(id);
      if (!codeRecord) {
        return reply.status(404).send({ error: 'Welcome code not found.' });
      }

      const otpRes = await sendOtp(adminUser.email, 'WELCOME_CODE_DELETE', request.ip);
      if (!otpRes.success) {
        return reply.status(429).send({
          error: otpRes.message,
          cooldownSeconds: otpRes.cooldownSeconds,
        });
      }

      const maskedEmail = adminUser.email.replace(/^(.{2}).*(@.*)$/, '$1***$2');
      return reply.send({
        success: true,
        email: maskedEmail,
        cooldownSeconds: otpRes.cooldownSeconds ?? 60,
        message: `Verification OTP sent to ${maskedEmail}`,
      });
    }
  );

  // --------------------------------------------------------------------------
  // 4b. ADMIN / SUPER ADMIN: Verify Email OTP & Delete Welcome Code + Accounts
  // --------------------------------------------------------------------------
  app.delete(
    '/api/admin/welcome-codes/:id',
    { preHandler: [authenticate, requireRole('ADMIN', 'SUPER_ADMIN')], config: { rateLimit: OTP_VERIFY_RATE_LIMIT } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const adminUser = (request as any).user;

      const bodyParsed = z
        .object({
          otp: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit email OTP to confirm deletion'),
        })
        .safeParse(request.body);

      if (!bodyParsed.success) {
        return reply.status(400).send({
          error: bodyParsed.error.issues[0]?.message || '6-digit email OTP is required for every code deletion.',
        });
      }

      const otpCheck = await verifyOtp(adminUser.email, bodyParsed.data.otp, 'WELCOME_CODE_DELETE', request.ip);
      if (!otpCheck.valid) {
        return reply.status(400).send({ error: otpCheck.message });
      }

      const result = await deleteWelcomeCodeAndAccounts(id);
      if (!result.found) {
        return reply.status(404).send({ error: 'Welcome code not found.' });
      }

      await logActivity(request, {
        actionType: 'DELETE',
        actionCategory: 'SECURITY',
        resourceType: 'welcome_code',
        resourceId: id,
        description: `Deleted welcome code ${result.code} and ${result.deletedAccountsCount} associated account(s) after email OTP verification`,
        details: {
          code: result.code,
          deletedFirmId: result.deletedFirmId,
          deletedAccountsCount: result.deletedAccountsCount,
        },
      }).catch(() => {});

      return reply.send({
        success: true,
        deletedFirmId: result.deletedFirmId,
        deletedAccountsCount: result.deletedAccountsCount,
        message:
          result.deletedAccountsCount > 0
            ? `Welcome code "${result.code}" and ${result.deletedAccountsCount} associated account(s) permanently deleted.`
            : `Welcome code "${result.code}" permanently deleted.`,
      });
    }
  );

  // --------------------------------------------------------------------------
  // 5. ADMIN / SUPER ADMIN: Update Welcome Code GET Hotline Phone Number
  // --------------------------------------------------------------------------
  app.patch(
    '/api/admin/welcome-codes/support-phone',
    { preHandler: [authenticate, requireRole('ADMIN', 'SUPER_ADMIN')] },
    async (request, reply) => {
      const body = z
        .object({
          supportPhone: z.string().trim().min(5).max(30),
        })
        .safeParse(request.body);

      if (!body.success) {
        return reply.status(400).send({ error: 'Valid phone number is required (5-30 characters)' });
      }

      const user = (request as any).user;
      const { error } = await supabase
        .from('site_settings')
        .upsert({
          key: 'welcome_code_support_phone',
          value: body.data.supportPhone,
          updated_at: new Date().toISOString(),
          updated_by: user.id,
        });

      if (error) {
        return reply.status(500).send({ error: 'Failed to update support phone number' });
      }

      return reply.send({ success: true, supportPhone: body.data.supportPhone });
    }
  );
}

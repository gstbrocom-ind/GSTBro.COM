import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { supabase } from '../lib/supabase.js';
import { authenticate, requireFirm, requireFirmAdmin } from '../middleware/auth.js';
import { hashPassword } from '../services/passwordService.js';
import { canAccessClient } from '../lib/authorization.js';
import { createWelcomeCodes, revokeWelcomeCode, getWelcomeCodesSummary, getAllWelcomeCodes } from '../services/welcomeCodeService.js';
import { parseRawClientNotes } from '../services/aiIntakeService.js';
import { generateCaOnboardingDocKit } from '../services/caDocumentTemplates.js';
import { getDriveService } from '../services/googleDrive.js';
import { google } from 'googleapis';
import { env } from '../config/env.js';
import { uploadToCloudinary } from '../services/cloudinaryService.js';

function extractDriveFolderId(input: string): string {
  const trimmed = input.trim();
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) return folderMatch[1];
  const idMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idMatch) return idMatch[1];
  return trimmed;
}

function getPlatformServiceAccountEmail(): string | null {
  try {
    if (!env.GOOGLE_SERVICE_ACCOUNT_JSON) return null;
    let raw = env.GOOGLE_SERVICE_ACCOUNT_JSON.trim();
    if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
      raw = raw.slice(1, -1).trim();
    }
    if (raw.startsWith('ey') && !raw.includes('{')) {
      raw = Buffer.from(raw, 'base64').toString('utf-8');
    }
    const parsed = JSON.parse(raw);
    return parsed?.client_email || null;
  } catch {
    return null;
  }
}

async function verifyDriveFolderAccess(opts: {
  authType: 'OAUTH' | 'SERVICE_ACCOUNT';
  rootFolderId: string;
  refreshToken?: string | null;
  serviceAccountJson?: string | null;
}): Promise<{ ok: boolean; folderName?: string; error?: string }> {
  try {
    if (opts.authType === 'SERVICE_ACCOUNT') {
      const jsonStr = opts.serviceAccountJson?.trim() || env.GOOGLE_SERVICE_ACCOUNT_JSON;
      if (!jsonStr) {
        return { ok: false, error: 'Google Service Account credentials are not configured on the server.' };
      }
      let raw = jsonStr;
      if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
        raw = raw.slice(1, -1).trim();
      }
      if (raw.startsWith('ey') && !raw.includes('{')) {
        raw = Buffer.from(raw, 'base64').toString('utf-8');
      }
      const credentials = JSON.parse(raw);
      if (typeof credentials.private_key === 'string') {
        credentials.private_key = credentials.private_key.replace(/\\n/g, '\n');
      }
      const auth = new google.auth.GoogleAuth({
        credentials,
        scopes: ['https://www.googleapis.com/auth/drive'],
      });
      const drive = google.drive({ version: 'v3', auth });
      const res = await drive.files.get({
        fileId: opts.rootFolderId,
        fields: 'id, name, mimeType',
        supportsAllDrives: true,
      });
      if (res.data.mimeType !== 'application/vnd.google-apps.folder') {
        return { ok: false, error: 'The provided Google Drive ID is not a folder.' };
      }
      return { ok: true, folderName: res.data.name || undefined };
    }

    // OAUTH mode
    if (!env.GOOGLE_OAUTH_CLIENT_ID || !env.GOOGLE_OAUTH_CLIENT_SECRET) {
      return { ok: false, error: 'Google OAuth Client ID/Secret is not configured on the server. Use Shared Folder (Service Account) mode instead.' };
    }
    if (!opts.refreshToken) {
      return { ok: false, error: 'Missing Google OAuth refresh token.' };
    }
    const oauth2Client = new google.auth.OAuth2(
      env.GOOGLE_OAUTH_CLIENT_ID,
      env.GOOGLE_OAUTH_CLIENT_SECRET,
      `${env.SITE_URL}/api/firm/drive/oauth/callback`
    );
    oauth2Client.setCredentials({ refresh_token: opts.refreshToken });
    const drive = google.drive({ version: 'v3', auth: oauth2Client });
    const res = await drive.files.get({
      fileId: opts.rootFolderId,
      fields: 'id, name, mimeType',
      supportsAllDrives: true,
    });
    if (res.data.mimeType !== 'application/vnd.google-apps.folder') {
      return { ok: false, error: 'The provided Google Drive ID is not a folder.' };
    }
    return { ok: true, folderName: res.data.name || undefined };
  } catch (err: any) {
    const msg = err?.response?.data?.error?.message || err?.message || 'Unable to access Google Drive folder';
    return { ok: false, error: msg };
  }
}

export const firmRoutes: FastifyPluginAsync = async (app) => {
  app.register(async (firmScope) => {
    firmScope.addHook('preHandler', authenticate);
    firmScope.addHook('preHandler', requireFirm());

    // 1. Get Firm Profile (For CA and team members)
    firmScope.get('/api/firm/profile', async (request, reply) => {
      const firmId = request.user.firm_id!;
      let { data: firm, error } = await supabase
        .from('firms')
        .select(`
          id, name, slug, email, phone, gstin, address, branding, status, 
          logo_url, frn_number, membership_number, stamp_signature_url, letterhead_url, brand_color, created_at
        `)
        .eq('id', firmId)
        .single();

      if (error && /column|schema cache/i.test(error.message)) {
        const fallback = await supabase
          .from('firms')
          .select('id, name, slug, email, phone, gstin, address, branding, status, created_at')
          .eq('id', firmId)
          .single();
        firm = fallback.data as any;
        error = fallback.error;
      }

      if (error || !firm) {
        return reply.status(404).send({ error: 'Firm profile not found' });
      }

      const b = (firm.branding && typeof firm.branding === 'object' ? firm.branding : {}) as Record<string, any>;
      const mergedFirm = {
        ...firm,
        logo_url: (firm as any).logo_url ?? b.logo_url ?? null,
        frn_number: (firm as any).frn_number ?? b.frn_number ?? null,
        membership_number: (firm as any).membership_number ?? b.membership_number ?? null,
        stamp_signature_url: (firm as any).stamp_signature_url ?? b.stamp_signature_url ?? null,
        letterhead_url: (firm as any).letterhead_url ?? b.letterhead_url ?? null,
        brand_color: (firm as any).brand_color ?? b.brand_color ?? '#2563eb',
      };
      return reply.send({ firm: mergedFirm });
    });

    // 2. Update Firm Profile (Firm Owner / Admin only)
    firmScope.put('/api/firm/profile', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        name: z.string().trim().min(2, 'Practice name must be at least 2 characters').optional().or(z.literal('')),
        email: z.string().trim().email('Please enter a valid practice email').optional().or(z.literal('')).nullable(),
        phone: z.string().trim().optional().or(z.literal('')).nullable(),
        gstin: z.string().trim().optional().or(z.literal('')).nullable(),
        address: z.string().trim().optional().or(z.literal('')).nullable(),
        branding: z.record(z.any()).optional(),
        logo_url: z.string().trim().optional().or(z.literal('')).nullable(),
        frn_number: z.string().trim().optional().or(z.literal('')).nullable(),
        membership_number: z.string().trim().optional().or(z.literal('')).nullable(),
        stamp_signature_url: z.string().trim().optional().or(z.literal('')).nullable(),
        letterhead_url: z.string().trim().optional().or(z.literal('')).nullable(),
        brand_color: z.string().trim().optional().or(z.literal('')).nullable(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: parsed.error.issues[0]?.message || 'Invalid firm branding or profile details',
        });
      }

      const raw = parsed.data;
      const { data: currentFirm } = await supabase
        .from('firms')
        .select('branding')
        .eq('id', firmId)
        .maybeSingle();

      const mergedBranding: Record<string, any> = {
        ...(currentFirm?.branding && typeof currentFirm.branding === 'object' ? currentFirm.branding : {}),
        ...(raw.branding || {}),
      };
      if (raw.logo_url !== undefined) mergedBranding.logo_url = raw.logo_url ? raw.logo_url.trim() : null;
      if (raw.frn_number !== undefined) mergedBranding.frn_number = raw.frn_number ? raw.frn_number.trim() : null;
      if (raw.membership_number !== undefined) mergedBranding.membership_number = raw.membership_number ? raw.membership_number.trim() : null;
      if (raw.stamp_signature_url !== undefined) mergedBranding.stamp_signature_url = raw.stamp_signature_url ? raw.stamp_signature_url.trim() : null;
      if (raw.letterhead_url !== undefined) mergedBranding.letterhead_url = raw.letterhead_url ? raw.letterhead_url.trim() : null;
      if (raw.brand_color !== undefined) mergedBranding.brand_color = raw.brand_color ? raw.brand_color.trim() : '#2563eb';

      const basePayload: Record<string, any> = {
        branding: mergedBranding,
        updated_at: new Date().toISOString(),
      };
      if (raw.name && raw.name.trim().length >= 2) basePayload.name = raw.name.trim();
      if (raw.email) basePayload.email = raw.email.trim();
      if (raw.phone !== undefined) basePayload.phone = raw.phone ? raw.phone.trim() : null;
      if (raw.gstin !== undefined) basePayload.gstin = raw.gstin ? raw.gstin.trim().toUpperCase() : null;
      if (raw.address !== undefined) basePayload.address = raw.address ? raw.address.trim() : null;

      const extendedPayload: Record<string, any> = { ...basePayload };
      if (raw.logo_url !== undefined) extendedPayload.logo_url = mergedBranding.logo_url;
      if (raw.frn_number !== undefined) extendedPayload.frn_number = mergedBranding.frn_number;
      if (raw.membership_number !== undefined) extendedPayload.membership_number = mergedBranding.membership_number;
      if (raw.stamp_signature_url !== undefined) extendedPayload.stamp_signature_url = mergedBranding.stamp_signature_url;
      if (raw.letterhead_url !== undefined) extendedPayload.letterhead_url = mergedBranding.letterhead_url;
      if (raw.brand_color !== undefined) extendedPayload.brand_color = mergedBranding.brand_color;

      let { data, error } = await supabase
        .from('firms')
        .update(extendedPayload)
        .eq('id', firmId)
        .select(`
          id, name, slug, email, phone, gstin, address, branding, status,
          logo_url, frn_number, membership_number, stamp_signature_url, letterhead_url, brand_color
        `)
        .single();

      if (error && /column|schema cache/i.test(error.message)) {
        const fallback = await supabase
          .from('firms')
          .update(basePayload)
          .eq('id', firmId)
          .select('id, name, slug, email, phone, gstin, address, branding, status')
          .single();
        data = fallback.data as any;
        error = fallback.error;
      }

      if (error || !data) {
        return reply.status(500).send({ error: error?.message || 'Failed to update firm profile' });
      }

      const b = (data.branding && typeof data.branding === 'object' ? data.branding : {}) as Record<string, any>;
      return reply.send({
        success: true,
        firm: {
          ...data,
          logo_url: (data as any).logo_url ?? b.logo_url ?? null,
          frn_number: (data as any).frn_number ?? b.frn_number ?? null,
          membership_number: (data as any).membership_number ?? b.membership_number ?? null,
          stamp_signature_url: (data as any).stamp_signature_url ?? b.stamp_signature_url ?? null,
          letterhead_url: (data as any).letterhead_url ?? b.letterhead_url ?? null,
          brand_color: (data as any).brand_color ?? b.brand_color ?? '#2563eb',
        },
      });
    });

    // 2a. Upload Firm Branding Asset (Logo / Stamp & Signature)
    firmScope.post('/api/firm/upload-asset', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const file = await request.file();
      if (!file) {
        return reply.status(400).send({ error: 'No file uploaded' });
      }
      const buffer = await file.toBuffer();
      try {
        const { url } = await uploadToCloudinary(buffer, {
          folder: `gstbro/firms/${firmId}`,
        });
        return reply.send({ success: true, url });
      } catch {
        const mime = file.mimetype || 'image/png';
        const base64 = `data:${mime};base64,${buffer.toString('base64')}`;
        return reply.send({ success: true, url: base64 });
      }
    });

    // ==========================================
    // TASKS & TO-DO SYSTEM WITH AUDIT TIMESTAMPS
    // ==========================================

    // 3. Get Firm Tasks (Filtered by status, client, or assigned staff)
    firmScope.get('/api/firm/tasks', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const isStaff =
        request.user.role === 'FIRM_STAFF' &&
        !['FIRM_OWNER', 'FIRM_PARTNER', 'FIRM_MANAGER'].includes(request.user.firm_role || '');
      const query = request.query as {
        status?: string;
        assigned_to?: string;
        client_id?: string;
      };

      let dbQuery = supabase
        .from('firm_tasks')
        .select(`
          *,
          client:client_id(id, name, business_name, gstin),
          assigned_user:assigned_to(id, name, email),
          creator:created_by(id, name),
          completer:completed_by(id, name)
        `)
        .eq('firm_id', firmId)
        .order('created_at', { ascending: false });

      // Strict Intra-Firm Segmentation: Article Clerk sees ONLY tasks assigned to them or created by them!
      if (isStaff) {
        dbQuery = dbQuery.or(`assigned_to.eq.${request.user.id},created_by.eq.${request.user.id}`);
      } else {
        if (query.assigned_to) {
          dbQuery = dbQuery.eq('assigned_to', query.assigned_to);
        }
      }

      if (query.status && query.status !== 'ALL') {
        dbQuery = dbQuery.eq('status', query.status);
      }
      if (query.client_id) {
        dbQuery = dbQuery.eq('client_id', query.client_id);
      }

      const { data, error } = await dbQuery;
      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ tasks: data || [] });
    });

    // 4. Create Task (Records created_by audit timestamp)
    firmScope.post('/api/firm/tasks', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const userId = request.user.id;

      const bodySchema = z.object({
        title: z.string().min(2),
        description: z.string().optional().nullable(),
        category: z.enum(['GST', 'INCOME_TAX', 'AUDIT', 'ROC', 'ACCOUNTING', 'OFFICE']).default('GST'),
        priority: z.enum(['URGENT', 'HIGH', 'NORMAL', 'LOW']).default('NORMAL'),
        status: z.enum(['TODO', 'IN_PROGRESS', 'REVIEW', 'COMPLETED', 'ARCHIVED']).default('TODO'),
        due_date: z.string().optional().nullable(),
        assigned_to: z.string().uuid().optional().nullable(),
        client_id: z.string().uuid().optional().nullable(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const isCompleted = parsed.data.status === 'COMPLETED';

      const { data, error } = await supabase
        .from('firm_tasks')
        .insert({
          firm_id: firmId,
          title: parsed.data.title,
          description: parsed.data.description || null,
          category: parsed.data.category,
          priority: parsed.data.priority,
          status: parsed.data.status,
          due_date: parsed.data.due_date || null,
          assigned_to: parsed.data.assigned_to || null,
          client_id: parsed.data.client_id || null,
          created_by: userId,
          completed_by: isCompleted ? userId : null,
          completed_at: isCompleted ? new Date().toISOString() : null,
        })
        .select(`
          *,
          client:client_id(id, name, business_name, gstin),
          assigned_user:assigned_to(id, name, email),
          creator:created_by(id, name),
          completer:completed_by(id, name)
        `)
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, task: data });
    });

    // 5. Update Task (Captures completion timestamp and completing user)
    firmScope.patch('/api/firm/tasks/:id', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const userId = request.user.id;
      const { id } = request.params as { id: string };

      const bodySchema = z.object({
        title: z.string().min(2).optional(),
        description: z.string().nullable().optional(),
        category: z.enum(['GST', 'INCOME_TAX', 'AUDIT', 'ROC', 'ACCOUNTING', 'OFFICE']).optional(),
        priority: z.enum(['URGENT', 'HIGH', 'NORMAL', 'LOW']).optional(),
        status: z.enum(['TODO', 'IN_PROGRESS', 'REVIEW', 'COMPLETED', 'ARCHIVED']).optional(),
        due_date: z.string().nullable().optional(),
        assigned_to: z.string().uuid().nullable().optional(),
        client_id: z.string().uuid().nullable().optional(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const updatePayload: Record<string, any> = {
        ...parsed.data,
        updated_at: new Date().toISOString(),
      };

      if (parsed.data.status === 'COMPLETED') {
        updatePayload.completed_at = new Date().toISOString();
        updatePayload.completed_by = userId;
      } else if (parsed.data.status) {
        updatePayload.completed_at = null;
        updatePayload.completed_by = null;
      }

      const { data, error } = await supabase
        .from('firm_tasks')
        .update(updatePayload)
        .eq('id', id)
        .eq('firm_id', firmId)
        .select(`
          *,
          client:client_id(id, name, business_name, gstin),
          assigned_user:assigned_to(id, name, email),
          creator:created_by(id, name),
          completer:completed_by(id, name)
        `)
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, task: data });
    });

    // 6. Delete Task
    firmScope.delete('/api/firm/tasks/:id', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };

      const { error } = await supabase
        .from('firm_tasks')
        .delete()
        .eq('id', id)
        .eq('firm_id', firmId);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true });
    });

    // 7. Recurring Task Rules
    firmScope.get('/api/firm/tasks/recurring-rules', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { data, error } = await supabase
        .from('firm_task_recurring_rules')
        .select('*')
        .eq('firm_id', firmId)
        .order('created_at', { ascending: false });

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ rules: data || [] });
    });

    firmScope.post('/api/firm/tasks/recurring-rules', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        rule_name: z.string().min(2),
        task_template_title: z.string().min(2),
        category: z.string().default('GST'),
        priority: z.enum(['URGENT', 'HIGH', 'NORMAL', 'LOW']).default('NORMAL'),
        days_before_due_date: z.number().int().min(1).max(30).default(5),
        target_due_date_category: z.string().default('GSTR-1'),
        auto_assign_to_client_staff: z.boolean().default(true),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const { data, error } = await supabase
        .from('firm_task_recurring_rules')
        .insert({
          firm_id: firmId,
          ...parsed.data,
          is_active: true,
        })
        .select('*')
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, rule: data });
    });

    firmScope.delete('/api/firm/tasks/recurring-rules/:id', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };

      const { error } = await supabase
        .from('firm_task_recurring_rules')
        .delete()
        .eq('id', id)
        .eq('firm_id', firmId);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true });
    });

    // 8. Auto-Generate Monthly Recurring Tasks for All Clients
    firmScope.post('/api/firm/tasks/generate-recurring', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const userId = request.user.id;
      const now = new Date();
      const currentPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

      // Get active rules
      const { data: rules } = await supabase
        .from('firm_task_recurring_rules')
        .select('*')
        .eq('firm_id', firmId)
        .eq('is_active', true);

      if (!rules || rules.length === 0) {
        return reply.send({ generatedCount: 0, message: 'No active recurring task rules configured' });
      }

      // Get clients of this firm
      const { data: clients } = await supabase
        .from('users')
        .select('id, name, business_name, assigned_staff_id')
        .eq('firm_id', firmId)
        .eq('role', 'CLIENT');

      if (!clients || clients.length === 0) {
        return reply.send({ generatedCount: 0, message: 'No clients onboarded under this firm' });
      }

      let generated = 0;
      for (const rule of rules) {
        for (const client of clients) {
          const title = `${rule.task_template_title} - ${client.business_name || client.name} (${currentPeriod})`;
          
          // Check if already created for this client & period
          const { data: existing } = await supabase
            .from('firm_tasks')
            .select('id')
            .eq('firm_id', firmId)
            .eq('client_id', client.id)
            .ilike('title', `%${client.business_name || client.name}%${currentPeriod}%`)
            .maybeSingle();

          if (!existing) {
            const dueDate = new Date();
            dueDate.setDate(dueDate.getDate() + (rule.days_before_due_date || 5));

            await supabase.from('firm_tasks').insert({
              firm_id: firmId,
              client_id: client.id,
              title,
              description: `Auto-generated monthly task for ${currentPeriod} as per rule "${rule.rule_name}".`,
              category: rule.category || 'GST',
              priority: rule.priority || 'NORMAL',
              status: 'TODO',
              due_date: dueDate.toISOString(),
              assigned_to: rule.auto_assign_to_client_staff ? client.assigned_staff_id : null,
              created_by: userId,
            });
            generated++;
          }
        }

        await supabase
          .from('firm_task_recurring_rules')
          .update({ last_generated_period: currentPeriod })
          .eq('id', rule.id);
      }

      return reply.send({ success: true, generatedCount: generated });
    });

    // ==========================================
    // STATUTORY DUE DATES & FIRM OVERRIDES
    // ==========================================

    // 9. Get Merged Statutory & Firm Overridden Due Dates
    firmScope.get('/api/firm/due-dates', async (request, reply) => {
      const firmId = request.user.firm_id!;

      const [statutoryRes, overridesRes] = await Promise.all([
        supabase.from('due_dates').select('*').order('due_date', { ascending: true }),
        supabase.from('firm_due_date_overrides').select('*').eq('firm_id', firmId),
      ]);

      const statutoryList = statutoryRes.data || [];
      const overridesMap = new Map((overridesRes.data || []).map((o) => [o.deadline_key, o]));

      const merged = statutoryList.map((item) => {
        const key = item.deadline_key || item.category;
        const override = overridesMap.get(key);
        if (override) {
          return {
            ...item,
            statutory_due_date: item.due_date,
            due_date: override.custom_due_date,
            is_overridden: true,
            override_reason: override.reason,
            override_id: override.id,
          };
        }
        return {
          ...item,
          is_overridden: false,
        };
      });

      return reply.send({ dueDates: merged });
    });

    // 10. Override Statutory Due Date for this Firm
    firmScope.post('/api/firm/due-dates/override', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const userId = request.user.id;

      const bodySchema = z.object({
        statutory_due_date_id: z.string().uuid().optional(),
        deadline_key: z.string().min(1),
        title: z.string().optional(),
        category: z.string().optional(),
        custom_due_date: z.string().min(10), // 'YYYY-MM-DD'
        reason: z.string().optional(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const { data, error } = await supabase
        .from('firm_due_date_overrides')
        .upsert(
          {
            firm_id: firmId,
            statutory_due_date_id: parsed.data.statutory_due_date_id || null,
            deadline_key: parsed.data.deadline_key,
            title: parsed.data.title || null,
            category: parsed.data.category || 'GST',
            custom_due_date: parsed.data.custom_due_date,
            reason: parsed.data.reason || null,
            created_by: userId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'firm_id,deadline_key' }
        )
        .select('*')
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, override: data });
    });

    // 11. Reset Due Date back to statutory default
    firmScope.delete('/api/firm/due-dates/override/:deadlineKey', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { deadlineKey } = request.params as { deadlineKey: string };

      const { error } = await supabase
        .from('firm_due_date_overrides')
        .delete()
        .eq('firm_id', firmId)
        .eq('deadline_key', deadlineKey);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true });
    });

    // ==========================================
    // CLIENT PIPELINE & COMPLIANCE BOARD
    // ==========================================

    // 12. List Firm Clients with filing stage and assigned staff
    firmScope.get('/api/firm/clients', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const isStaff =
        request.user.role === 'FIRM_STAFF' &&
        !['FIRM_OWNER', 'FIRM_PARTNER', 'FIRM_MANAGER'].includes(request.user.firm_role || '');

      // Auto-backfill any code-registered client whose firm_id wasn't linked during signup
      try {
        const allCodes = await getAllWelcomeCodes();
        const redeemedUserIds = allCodes
          .filter((c) => c.firm_id === firmId && c.used && c.used_by_user_id && c.target_role !== 'CA_FIRM')
          .map((c) => c.used_by_user_id as string);
        if (redeemedUserIds.length > 0) {
          await supabase
            .from('users')
            .update({ firm_id: firmId, updated_at: new Date().toISOString() })
            .in('id', redeemedUserIds)
            .is('firm_id', null)
            .eq('role', 'CLIENT');
        }
      } catch {
        // Non-fatal backfill
      }

      let query = supabase
        .from('users')
        .select(`
          id, name, email, phone, business_name, gstin, state, address,
          filing_stage, assigned_staff_id, team_group, created_at,
          assigned_staff:assigned_staff_id(id, name, email)
        `)
        .eq('firm_id', firmId)
        .eq('role', 'CLIENT');

      // Strict Intra-Firm Segmentation: Article Clerks can ONLY see clients assigned to them!
      if (isStaff) {
        query = query.eq('assigned_staff_id', request.user.id);
      } else {
        query = query.order('name', { ascending: true });
      }

      let { data, error } = await query;

      // Schema-safe fallback if FK join or extended columns aren't in schema cache
      if (error) {
        let fallbackQuery = supabase
          .from('users')
          .select('*')
          .eq('firm_id', firmId)
          .eq('role', 'CLIENT');
        if (isStaff) {
          fallbackQuery = fallbackQuery.eq('assigned_staff_id', request.user.id);
        } else {
          fallbackQuery = fallbackQuery.order('name', { ascending: true });
        }
        const fb = await fallbackQuery;
        data = fb.data as any;
        error = fb.error;

        if (!error && Array.isArray(data)) {
          const staffIds = Array.from(new Set(data.map((c: any) => c.assigned_staff_id).filter(Boolean)));
          let staffMap = new Map<string, { id: string; name: string; email: string }>();
          if (staffIds.length > 0) {
            const { data: staffRows } = await supabase
              .from('users')
              .select('id, name, email')
              .in('id', staffIds);
            for (const s of staffRows || []) {
              staffMap.set(s.id, s);
            }
          }
          data = data.map(({ password_hash, two_factor_secret, ...c }: any) => ({
            ...c,
            filing_stage: c.filing_stage || 'DATA_COLLECTION',
            team_group: c.team_group || 'General',
            assigned_staff: c.assigned_staff_id ? staffMap.get(c.assigned_staff_id) || null : null,
          }));
        }
      }

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ clients: data || [] });
    });

    // 13. Onboard New Client into Firm
    firmScope.post('/api/firm/clients', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        name: z.string().trim().min(2, 'Contact name must be at least 2 characters'),
        business_name: z.string().trim().optional(),
        email: z.string().trim().email('Please enter a valid client email address'),
        phone: z.string().trim().optional(),
        gstin: z.string().trim().optional(),
        state: z.string().trim().optional(),
        address: z.string().trim().optional(),
        password: z.string().min(8, 'Password must be at least 8 characters').max(128).optional(),
        must_reset_password: z.boolean().optional(),
        assigned_staff_id: z.preprocess(
          (val) => (val === '' ? null : val),
          z.string().uuid('Invalid assigned staff ID').optional().nullable()
        ),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        return reply.status(400).send({ error: firstIssue?.message || 'Invalid client details' });
      }

      const normalizedEmail = parsed.data.email.toLowerCase().trim();

      // Check if user already exists
      const { data: existingUser } = await supabase
        .from('users')
        .select('id, firm_id, role')
        .eq('email', normalizedEmail)
        .maybeSingle();

      if (existingUser) {
        if (existingUser.firm_id && existingUser.firm_id !== firmId) {
          return reply.status(409).send({ error: 'A user with this email is already registered with another firm.' });
        }
        if (existingUser.role && existingUser.role !== 'CLIENT') {
          return reply.status(409).send({ error: `This email belongs to an existing ${existingUser.role} account and cannot be converted into a client login.` });
        }

        const updatePayload: Record<string, unknown> = {
          firm_id: firmId,
          name: parsed.data.name,
          business_name: parsed.data.business_name || null,
          phone: parsed.data.phone || null,
          gstin: parsed.data.gstin || null,
          state: parsed.data.state || null,
          address: parsed.data.address || null,
          assigned_staff_id: parsed.data.assigned_staff_id ?? null,
        };
        if (parsed.data.password) {
          updatePayload.password_hash = await hashPassword(parsed.data.password);
          updatePayload.must_reset_password = parsed.data.must_reset_password ?? true;
        }

        const { data: updated, error: updateErr } = await supabase
          .from('users')
          .update(updatePayload)
          .eq('id', existingUser.id)
          .select('id, name, email, phone, business_name, gstin, filing_stage, assigned_staff_id')
          .single();

        if (updateErr) return reply.status(500).send({ error: updateErr.message });
        return reply.send({
          success: true,
          client: updated,
          alreadyExisted: true,
          temporaryPassword: parsed.data.password || undefined,
        });
      }

      // Create new client record with login credentials
      const initialPassword = parsed.data.password || 'Client@123456';
      const defaultPasswordHash = await hashPassword(initialPassword);
      const { data: newClient, error: insertErr } = await supabase
        .from('users')
        .insert({
          firm_id: firmId,
          email: normalizedEmail,
          name: parsed.data.name,
          business_name: parsed.data.business_name || null,
          phone: parsed.data.phone || null,
          gstin: parsed.data.gstin || null,
          state: parsed.data.state || null,
          address: parsed.data.address || null,
          role: 'CLIENT',
          firm_role: null,
          password_hash: defaultPasswordHash,
          email_verified: true,
          must_reset_password: parsed.data.must_reset_password ?? true,
          filing_stage: 'DATA_COLLECTION',
          assigned_staff_id: parsed.data.assigned_staff_id ?? null,
        })
        .select('id, name, email, phone, business_name, gstin, filing_stage, assigned_staff_id')
        .single();

      if (insertErr) {
        return reply.status(500).send({ error: insertErr.message });
      }
      return reply.send({
        success: true,
        client: newClient,
        temporaryPassword: initialPassword,
      });
    });

    // 14. Update Client Filing Stage or Assigned Staff
    firmScope.patch('/api/firm/clients/:id', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };

      const bodySchema = z.object({
        filing_stage: z.enum(['DATA_COLLECTION', 'RECON_IN_PROGRESS', 'CA_REVIEW', 'FILED']).optional(),
        assigned_staff_id: z.string().uuid().nullable().optional(),
        business_name: z.string().optional(),
        gstin: z.string().optional(),
        phone: z.string().optional(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      let { data, error } = await supabase
        .from('users')
        .update({
          ...parsed.data,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('firm_id', firmId)
        .select(`
          id, name, email, phone, business_name, gstin, state,
          filing_stage, assigned_staff_id,
          assigned_staff:assigned_staff_id(id, name, email)
        `)
        .single();

      if (error && /column|relationship|schema cache/i.test(error.message)) {
        const fbUpdate: Record<string, any> = { updated_at: new Date().toISOString() };
        if (parsed.data.assigned_staff_id !== undefined) fbUpdate.assigned_staff_id = parsed.data.assigned_staff_id;
        if (parsed.data.business_name !== undefined) fbUpdate.business_name = parsed.data.business_name;
        if (parsed.data.gstin !== undefined) fbUpdate.gstin = parsed.data.gstin;
        if (parsed.data.phone !== undefined) fbUpdate.phone = parsed.data.phone;
        const fb = await supabase
          .from('users')
          .update(fbUpdate)
          .eq('id', id)
          .eq('firm_id', firmId)
          .select('id, name, email, phone, business_name, gstin, state, assigned_staff_id')
          .single();
        data = fb.data as any;
        error = fb.error;
      }

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, client: data });
    });

    // 14b. Delete Client from Firm (Partner/Manager Only)
    firmScope.delete('/api/firm/clients/:id', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };

      // 1. Fetch client to ensure belongs to this firm
      const { data: client, error: clientErr } = await supabase
        .from('users')
        .select('id, name, email, business_name')
        .eq('id', id)
        .eq('firm_id', firmId)
        .maybeSingle();

      if (clientErr || !client) {
        return reply.status(404).send({ error: 'Client not found in your firm' });
      }

      // 2. Cascade delete client data for this firm
      await supabase.from('firm_client_access_logs').delete().eq('client_id', id);
      await supabase.from('client_documents').delete().eq('user_id', id).eq('firm_id', firmId);
      await supabase.from('firm_tasks').delete().eq('client_id', id).eq('firm_id', firmId);
      await supabase.from('firm_task_recurring_rules').delete().eq('client_id', id).eq('firm_id', firmId);
      await supabase.from('client_gst_data').delete().eq('user_id', id).eq('firm_id', firmId);
      await supabase.from('cases').delete().eq('user_id', id).eq('firm_id', firmId);
      await supabase.from('client_messages').delete().eq('client_id', id).eq('firm_id', firmId);

      // 3. Delete user account
      const { error: delErr } = await supabase
        .from('users')
        .delete()
        .eq('id', id)
        .eq('firm_id', firmId);

      if (delErr) {
        return reply.status(500).send({ error: delErr.message });
      }

      return reply.send({ success: true, message: `Client "${client.business_name || client.name}" removed successfully.` });
    });

    // ==========================================
    // TEAM & ARTICLE WORKLOAD MANAGEMENT
    // ==========================================

    // 15. Get Team Members with assigned client count
    firmScope.get('/api/firm/team', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const isStaff =
        request.user.role === 'FIRM_STAFF' &&
        !['FIRM_OWNER', 'FIRM_PARTNER', 'FIRM_MANAGER'].includes(request.user.firm_role || '');

      let teamQuery = supabase
        .from('users')
        .select('id, name, email, phone, role, firm_role, team_group, icai_membership_no, icai_membership_type, cop_number, partner_designation, created_at')
        .eq('firm_id', firmId)
        .in('role', ['TEAM', 'FIRM_STAFF', 'FIRM_PARTNER', 'FIRM_OWNER', 'ADMIN']);

      // If Article Clerk, they only see themselves and Practice Partners/Managers (for escalation/contact)
      if (isStaff) {
        teamQuery = teamQuery.or(`id.eq.${request.user.id},firm_role.eq.FIRM_OWNER,firm_role.eq.FIRM_PARTNER,firm_role.eq.FIRM_MANAGER,role.eq.FIRM_OWNER,role.eq.FIRM_PARTNER`);
      }

      let [teamRes, clientsRes] = await Promise.all([
        teamQuery.order('name', { ascending: true }),
        supabase
          .from('users')
          .select('id, assigned_staff_id')
          .eq('firm_id', firmId)
          .eq('role', 'CLIENT'),
      ]);

      // Schema-safe fallback if optional ICAI columns or FIRM_PARTNER enum aren't in schema cache
      if (teamRes.error) {
        const fbRes = await supabase
          .from('users')
          .select('*')
          .eq('firm_id', firmId)
          .neq('role', 'CLIENT')
          .order('name', { ascending: true });
        if (!fbRes.error && Array.isArray(fbRes.data)) {
          const sanitized = fbRes.data.map(({ password_hash, two_factor_secret, ...u }: any) => u);
          const rows = isStaff
            ? sanitized.filter(
                (u: any) =>
                  u.id === request.user.id ||
                  ['FIRM_OWNER', 'FIRM_PARTNER', 'FIRM_MANAGER'].includes(u.firm_role) ||
                  ['FIRM_OWNER', 'FIRM_PARTNER'].includes(u.role)
              )
            : sanitized;
          teamRes = { data: rows, error: null } as any;
        } else {
          teamRes = fbRes as any;
        }
      }

      if (teamRes.error) {
        return reply.status(500).send({ error: teamRes.error.message });
      }

      const clientCounts: Record<string, number> = {};
      (clientsRes.data || []).forEach((c) => {
        if (c.assigned_staff_id) {
          clientCounts[c.assigned_staff_id] = (clientCounts[c.assigned_staff_id] || 0) + 1;
        }
      });

      const team = (teamRes.data || []).map((m) => ({
        ...m,
        assignedClientsCount: clientCounts[m.id] || 0,
      }));

      return reply.send({ team });
    });

    // 16. Invite / Add Team Member (Partner / Article / Manager)
    firmScope.post('/api/firm/team/invite', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        name: z.string().trim().min(2, 'Full name must be at least 2 characters'),
        email: z.string().trim().email('Please enter a valid email address'),
        phone: z.string().trim().optional().nullable(),
        firm_role: z.enum(['FIRM_PARTNER', 'FIRM_MANAGER', 'FIRM_STAFF']).default('FIRM_STAFF'),
        team_group: z.string().trim().default('General'),
        password: z.string().min(8, 'Password must be at least 8 characters').max(128).optional().or(z.literal('')),
        icai_membership_no: z.string().trim().optional().nullable(),
        icai_membership_type: z.enum(['FCA', 'ACA']).optional().nullable(),
        cop_number: z.string().trim().optional().nullable(),
        partner_designation: z.string().trim().optional().nullable(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        return reply.status(400).send({ error: firstIssue?.message || 'Invalid team member details' });
      }

      const normalizedEmail = parsed.data.email.toLowerCase().trim();

      const { data: existingUser } = await supabase
        .from('users')
        .select('id, firm_id, role')
        .eq('email', normalizedEmail)
        .maybeSingle();

      if (existingUser) {
        if (existingUser.firm_id && existingUser.firm_id !== firmId) {
          return reply.status(409).send({ error: 'This email is already registered with another firm.' });
        }
        return reply.status(409).send({ error: 'An account with this email already exists in your practice. Use Reset Password if they need new credentials.' });
      }

      const isPartner = parsed.data.firm_role === 'FIRM_PARTNER';
      const role = isPartner ? 'FIRM_PARTNER' : 'FIRM_STAFF';
      const initialPassword =
        parsed.data.password && parsed.data.password.trim().length >= 8
          ? parsed.data.password.trim()
          : isPartner
          ? 'Partner@123456'
          : 'Staff@123456';
      const passwordHash = await hashPassword(initialPassword);

      const basePayload = {
        firm_id: firmId,
        name: parsed.data.name,
        email: normalizedEmail,
        phone: parsed.data.phone || null,
        role: role,
        firm_role: parsed.data.firm_role,
        team_group: isPartner ? 'Executive Partners' : parsed.data.team_group,
        password_hash: passwordHash,
        email_verified: true,
        must_reset_password: true,
      };

      let { data, error } = await supabase
        .from('users')
        .insert({
          ...basePayload,
          icai_membership_no: parsed.data.icai_membership_no || null,
          icai_membership_type: parsed.data.icai_membership_type || null,
          cop_number: parsed.data.cop_number || null,
          partner_designation: parsed.data.partner_designation || null,
        })
        .select('id, name, email, phone, role, firm_role, team_group, icai_membership_no, icai_membership_type, cop_number, partner_designation, created_at')
        .single();

      // Fallback if optional ICAI columns or FIRM_PARTNER enum are not yet migrated
      if (error && /column|schema cache|invalid input value for enum/i.test(error.message)) {
        const fallbackRole = isPartner && /enum/i.test(error.message) ? 'FIRM_STAFF' : role;
        const retry = await supabase
          .from('users')
          .insert({ ...basePayload, role: fallbackRole })
          .select('id, name, email, phone, role, firm_role, team_group, created_at')
          .single();
        data = retry.data as any;
        error = retry.error;
      }

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, member: data, temporaryPassword: initialPassword });
    });

    // 16b. Update Team Member Role / Group (Partner / Owner only)
    firmScope.patch('/api/firm/team/:id/role', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };
      const bodySchema = z.object({
        firm_role: z.enum(['FIRM_PARTNER', 'FIRM_MANAGER', 'FIRM_STAFF']),
        team_group: z.string().trim().optional(),
      });
      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid role' });
      }
      if (id === request.user.id) {
        return reply.status(400).send({ error: 'You cannot change your own role.' });
      }

      const { data: target } = await supabase
        .from('users')
        .select('id, role, firm_role')
        .eq('id', id)
        .eq('firm_id', firmId)
        .maybeSingle();

      if (!target) {
        return reply.status(404).send({ error: 'Team member not found in your firm.' });
      }
      if (target.role === 'FIRM_OWNER' || target.firm_role === 'FIRM_OWNER') {
        return reply.status(403).send({ error: 'Firm Owner role cannot be modified.' });
      }

      const nextRole = parsed.data.firm_role === 'FIRM_PARTNER' ? 'FIRM_PARTNER' : 'FIRM_STAFF';
      const updateFields: Record<string, any> = {
        role: nextRole,
        firm_role: parsed.data.firm_role,
      };
      if (parsed.data.team_group) {
        updateFields.team_group = parsed.data.team_group;
      }

      const { data: updated, error } = await supabase
        .from('users')
        .update(updateFields)
        .eq('id', id)
        .eq('firm_id', firmId)
        .select('id, name, email, phone, role, firm_role, team_group')
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, member: updated });
    });

    // 16a. Reset Password for any Client, Staff, or Partner in this Firm
    firmScope.post('/api/firm/users/:id/reset-password', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };
      const bodySchema = z.object({
        newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128).optional(),
      });
      const parsed = bodySchema.safeParse(request.body || {});
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid password' });
      }

      const { data: targetUser } = await supabase
        .from('users')
        .select('id, name, email, role, firm_id')
        .eq('id', id)
        .eq('firm_id', firmId)
        .maybeSingle();

      if (!targetUser) {
        return reply.status(404).send({ error: 'User not found in your firm.' });
      }

      const tempPassword =
        parsed.data.newPassword ||
        `GstBro@${Math.random().toString(36).slice(2, 8).toUpperCase()}9`;
      const passwordHash = await hashPassword(tempPassword);

      const { error } = await supabase
        .from('users')
        .update({ password_hash: passwordHash, must_reset_password: true })
        .eq('id', id)
        .eq('firm_id', firmId);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({
        success: true,
        user: { id: targetUser.id, name: targetUser.name, email: targetUser.email, role: targetUser.role },
        temporaryPassword: tempPassword,
      });
    });

    // 16b. Handover Client Portfolio & Tasks between Staff Members (Partner/Admin Only)
    firmScope.post('/api/firm/team/handover', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        fromStaffId: z.string().uuid(),
        toStaffId: z.string().uuid(),
        notes: z.string().optional(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const { fromStaffId, toStaffId, notes } = parsed.data;
      if (fromStaffId === toStaffId) {
        return reply.status(400).send({ error: 'Cannot handover to the same staff member.' });
      }

      // Reassign clients
      const { data: updatedClients, error: clientErr } = await supabase
        .from('users')
        .update({ assigned_staff_id: toStaffId, updated_at: new Date().toISOString() })
        .eq('firm_id', firmId)
        .eq('assigned_staff_id', fromStaffId)
        .select('id');

      if (clientErr) return reply.status(500).send({ error: clientErr.message });

      // Reassign pending tasks
      const { data: updatedTasks, error: taskErr } = await supabase
        .from('firm_tasks')
        .update({ assigned_to: toStaffId, updated_at: new Date().toISOString() })
        .eq('firm_id', firmId)
        .eq('assigned_to', fromStaffId)
        .neq('status', 'COMPLETED')
        .select('id');

      if (taskErr) return reply.status(500).send({ error: taskErr.message });

      // Insert audit log
      await supabase.from('firm_client_access_logs').insert({
        firm_id: firmId,
        user_id: request.user.id,
        client_id: toStaffId,
        action: 'HANDOVER',
        notes: `Portfolio handover from ${fromStaffId} to ${toStaffId}. Transferred ${updatedClients?.length || 0} clients and ${updatedTasks?.length || 0} pending tasks. Note: ${notes || 'None'}`,
      });

      return reply.send({
        success: true,
        transferredClientsCount: updatedClients?.length || 0,
        transferredTasksCount: updatedTasks?.length || 0,
      });
    });

    // 16b2. Delete / Remove Team Member from Firm (Partner/Manager Only)
    firmScope.delete('/api/firm/team/:id', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };

      // Prevent self-deletion
      if (id === request.user.id) {
        return reply.status(400).send({ error: 'You cannot delete your own account from the firm.' });
      }

      // 1. Fetch member to ensure belongs to this firm
      const { data: member, error: memberErr } = await supabase
        .from('users')
        .select('id, name, email, role, firm_role')
        .eq('id', id)
        .eq('firm_id', firmId)
        .maybeSingle();

      if (memberErr || !member) {
        return reply.status(404).send({ error: 'Team member not found in your firm.' });
      }

      // Prevent non-partners from deleting a firm owner or partner
      if (member.role === 'FIRM_OWNER' || member.firm_role === 'FIRM_OWNER' || member.role === 'FIRM_PARTNER' || member.firm_role === 'FIRM_PARTNER') {
        const callerIsOwnerOrPartner = 
          request.user.role === 'FIRM_OWNER' || 
          request.user.firm_role === 'FIRM_OWNER' ||
          request.user.role === 'FIRM_PARTNER' || 
          request.user.firm_role === 'FIRM_PARTNER' ||
          request.user.role === 'ADMIN';

        if (!callerIsOwnerOrPartner) {
          return reply.status(403).send({ error: 'Only a Firm Partner or Owner can manage partner accounts.' });
        }
      }

      // 2. Unassign clients assigned to this member
      await supabase
        .from('users')
        .update({ assigned_staff_id: null, updated_at: new Date().toISOString() })
        .eq('firm_id', firmId)
        .eq('assigned_staff_id', id);

      // 3. Unassign tasks assigned to this member
      await supabase
        .from('firm_tasks')
        .update({ assigned_to: null, updated_at: new Date().toISOString() })
        .eq('firm_id', firmId)
        .eq('assigned_to', id);

      // 4. Remove from chat groups and to-dos
      await supabase.from('firm_chat_group_members').delete().eq('user_id', id);
      await supabase.from('firm_user_todos').delete().eq('user_id', id);

      // 5. Delete user record
      const { error: delErr } = await supabase
        .from('users')
        .delete()
        .eq('id', id)
        .eq('firm_id', firmId);

      if (delErr) {
        return reply.status(500).send({ error: delErr.message });
      }

      return reply.send({ success: true, message: `Team member "${member.name}" removed successfully.` });
    });

    // 16c. Client Data Access Audit Log
    firmScope.post('/api/firm/audit/log-access', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        clientId: z.string().uuid(),
        action: z.string().min(2),
        resourceType: z.string().optional(),
        resourceId: z.string().optional(),
        notes: z.string().optional(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      await supabase.from('firm_client_access_logs').insert({
        firm_id: firmId,
        user_id: request.user.id,
        client_id: parsed.data.clientId,
        action: parsed.data.action,
        resource_type: parsed.data.resourceType || null,
        resource_id: parsed.data.resourceId || null,
        notes: parsed.data.notes || null,
        ip_address: request.ip,
      });

      return reply.send({ success: true });
    });

    // 16d. Get Access Audit Logs (Partner / Admin Only)
    firmScope.get('/api/firm/audit/access-logs', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { data, error } = await supabase
        .from('firm_client_access_logs')
        .select(`
          id, action, resource_type, resource_id, notes, ip_address, created_at,
          user:user_id(id, name, email, firm_role),
          client:client_id(id, name, business_name)
        `)
        .eq('firm_id', firmId)
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ logs: data || [] });
    });

    // ==========================================
    // DIGITAL SIGNATURE (DSC) TRACKER
    // ==========================================

    // 17. Get DSC Tokens
    firmScope.get('/api/firm/dsc-tokens', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { data, error } = await supabase
        .from('firm_dsc_tokens')
        .select(`
          *,
          client:client_id(id, name, business_name)
        `)
        .eq('firm_id', firmId)
        .order('expiry_date', { ascending: true });

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ tokens: data || [] });
    });

    // 18. Add DSC Token
    firmScope.post('/api/firm/dsc-tokens', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        holder_name: z.string().min(2),
        designation: z.string().optional(),
        pan_or_din: z.string().optional(),
        expiry_date: z.string().min(10), // 'YYYY-MM-DD'
        token_type: z.string().default('CLASS_3'),
        storage_location: z.string().optional(),
        notes: z.string().optional(),
        client_id: z.string().uuid().nullable().optional(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const { data, error } = await supabase
        .from('firm_dsc_tokens')
        .insert({
          firm_id: firmId,
          ...parsed.data,
        })
        .select(`
          *,
          client:client_id(id, name, business_name)
        `)
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, token: data });
    });

    // 19. Delete DSC Token
    firmScope.delete('/api/firm/dsc-tokens/:id', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };

      const { error } = await supabase
        .from('firm_dsc_tokens')
        .delete()
        .eq('id', id)
        .eq('firm_id', firmId);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true });
    });

    // ==========================================
    // GOOGLE DRIVE BYOD & DOCUMENT ROUTING
    // ==========================================

    // 20. Get Google Drive BYOD Config & Service Account Info
    firmScope.get('/api/firm/drive', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { data, error } = await supabase
        .from('firm_drive_configs')
        .select('id, auth_type, root_folder_id, root_folder_name, is_connected, updated_at')
        .eq('firm_id', firmId)
        .maybeSingle();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({
        driveConfig: data || { is_connected: false },
        platformServiceAccountEmail: getPlatformServiceAccountEmail(),
        oauthConfigured: Boolean(env.GOOGLE_OAUTH_CLIENT_ID && env.GOOGLE_OAUTH_CLIENT_SECRET),
      });
    });

    // 21. Configure / Connect Google Drive BYOD (Verifies live Drive folder access)
    firmScope.post('/api/firm/drive', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        authType: z.enum(['OAUTH', 'SERVICE_ACCOUNT']),
        rootFolderId: z.string().trim().min(5, 'Please enter a valid Google Drive Folder ID or URL'),
        rootFolderName: z.string().trim().optional(),
        refreshToken: z.string().trim().optional(),
        serviceAccountJson: z.string().trim().optional(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid Google Drive configuration' });
      }

      const folderId = extractDriveFolderId(parsed.data.rootFolderId);
      const verify = await verifyDriveFolderAccess({
        authType: parsed.data.authType,
        rootFolderId: folderId,
        refreshToken: parsed.data.refreshToken || null,
        serviceAccountJson: parsed.data.serviceAccountJson || null,
      });

      if (!verify.ok) {
        return reply.status(400).send({
          error: `Google Drive verification failed: ${verify.error}. Make sure the folder is shared with the Service Account email (Editor access).`,
        });
      }

      const { data, error } = await supabase
        .from('firm_drive_configs')
        .upsert(
          {
            firm_id: firmId,
            auth_type: parsed.data.authType,
            root_folder_id: folderId,
            root_folder_name: parsed.data.rootFolderName?.trim() || verify.folderName || 'GSTBro Firm Drive',
            refresh_token_encrypted: parsed.data.refreshToken || null,
            service_account_json_encrypted: parsed.data.serviceAccountJson || null,
            is_connected: true,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'firm_id' }
        )
        .select('id, auth_type, root_folder_id, root_folder_name, is_connected, updated_at')
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, driveConfig: data });
    });

    // 21b. Test Existing Google Drive BYOD Connection
    firmScope.post('/api/firm/drive/test', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { data: cfg, error } = await supabase
        .from('firm_drive_configs')
        .select('*')
        .eq('firm_id', firmId)
        .maybeSingle();

      if (error || !cfg || !cfg.root_folder_id) {
        return reply.status(404).send({ error: 'Google Drive is not configured for this firm yet.' });
      }

      const verify = await verifyDriveFolderAccess({
        authType: cfg.auth_type,
        rootFolderId: cfg.root_folder_id,
        refreshToken: cfg.refresh_token_encrypted,
        serviceAccountJson: cfg.service_account_json_encrypted,
      });

      if (!verify.ok) {
        return reply.status(400).send({ error: verify.error || 'Drive connection test failed' });
      }
      return reply.send({ success: true, folderName: verify.folderName || cfg.root_folder_name, folderId: cfg.root_folder_id });
    });

    // 21c. Disconnect Google Drive BYOD
    firmScope.delete('/api/firm/drive', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { error } = await supabase
        .from('firm_drive_configs')
        .update({
          is_connected: false,
          refresh_token_encrypted: null,
          service_account_json_encrypted: null,
          updated_at: new Date().toISOString(),
        })
        .eq('firm_id', firmId);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true });
    });

    // 21d. Google OAuth2 URL generator (when GOOGLE_OAUTH_CLIENT_ID is configured)
    firmScope.get('/api/firm/drive/oauth/url', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      if (!env.GOOGLE_OAUTH_CLIENT_ID || !env.GOOGLE_OAUTH_CLIENT_SECRET) {
        return reply.status(400).send({
          error: 'Google OAuth Client ID/Secret is not configured on the server. Please use the Shared Folder (Service Account) tab to link your Google Drive immediately.',
        });
      }
      const oauth2Client = new google.auth.OAuth2(
        env.GOOGLE_OAUTH_CLIENT_ID,
        env.GOOGLE_OAUTH_CLIENT_SECRET,
        `${env.SITE_URL}/api/firm/drive/oauth/callback`
      );
      const url = oauth2Client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: ['https://www.googleapis.com/auth/drive.file', 'https://www.googleapis.com/auth/drive.metadata.readonly'],
        state: request.user.firm_id!,
      });
      return reply.send({ url });
    });

    // 22. Get Document Routing Rules
    firmScope.get('/api/firm/routing-rules', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { data, error } = await supabase
        .from('firm_document_routing_rules')
        .select('*')
        .eq('firm_id', firmId)
        .order('priority', { ascending: false });

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ rules: data || [] });
    });

    // 23. Create Document Routing Rule
    firmScope.post('/api/firm/routing-rules', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        category: z.enum(['SALES', 'PURCHASES', 'BANK', 'FILED_RETURNS', 'NOTICES', 'CLIENT_DOCS', 'CUSTOM']),
        ruleName: z.string().min(2),
        customFolderName: z.string().optional(),
        targetPathTemplate: z.string().min(1),
        googleFolderId: z.string().optional(),
        autoCreateSubfolders: z.boolean().default(true),
        priority: z.number().default(0),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const { data, error } = await supabase
        .from('firm_document_routing_rules')
        .insert({
          firm_id: firmId,
          category: parsed.data.category,
          rule_name: parsed.data.ruleName,
          custom_folder_name: parsed.data.customFolderName || null,
          target_path_template: parsed.data.targetPathTemplate,
          google_folder_id: parsed.data.googleFolderId || null,
          auto_create_subfolders: parsed.data.autoCreateSubfolders,
          priority: parsed.data.priority,
          is_active: true,
        })
        .select('*')
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, rule: data });
    });

    // 24. Delete Document Routing Rule
    firmScope.delete('/api/firm/routing-rules/:id', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };

      const { error } = await supabase
        .from('firm_document_routing_rules')
        .delete()
        .eq('id', id)
        .eq('firm_id', firmId);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true });
    });

    // ==========================================
    // ROLE PERMISSIONS MANAGER (5-LEVEL HIERARCHY)
    // ==========================================

    // 25. Get Firm Role Permissions Matrix
    firmScope.get('/api/firm/permissions', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { data: firm, error } = await supabase
        .from('firms')
        .select('permissions, branding')
        .eq('id', firmId)
        .single();

      if (error && /column|schema cache/i.test(error.message)) {
        const fallback = await supabase
          .from('firms')
          .select('branding')
          .eq('id', firmId)
          .single();
        if (fallback.error || !fallback.data) {
          return reply.status(500).send({ error: 'Failed to load permissions' });
        }
        const b = (fallback.data.branding && typeof fallback.data.branding === 'object' ? fallback.data.branding : {}) as Record<string, any>;
        return reply.send({ permissions: b.role_permissions || {} });
      }

      if (error || !firm) {
        return reply.status(500).send({ error: 'Failed to load permissions' });
      }

      const b = (firm.branding && typeof firm.branding === 'object' ? firm.branding : {}) as Record<string, any>;
      return reply.send({ permissions: firm.permissions || b.role_permissions || {} });
    });

    // 26. Update Firm Role Permissions (Partner / Admin Only)
    firmScope.put('/api/firm/permissions', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        permissions: z.record(z.record(z.boolean())),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      let { data, error } = await supabase
        .from('firms')
        .update({
          permissions: parsed.data.permissions,
          updated_at: new Date().toISOString(),
        })
        .eq('id', firmId)
        .select('permissions')
        .single();

      if (error && /column|schema cache/i.test(error.message)) {
        const { data: currentFirm } = await supabase
          .from('firms')
          .select('branding')
          .eq('id', firmId)
          .maybeSingle();
        const nextBranding = {
          ...(currentFirm?.branding && typeof currentFirm.branding === 'object' ? currentFirm.branding : {}),
          role_permissions: parsed.data.permissions,
        };
        const fallback = await supabase
          .from('firms')
          .update({ branding: nextBranding, updated_at: new Date().toISOString() })
          .eq('id', firmId)
          .select('branding')
          .single();
        if (fallback.error) {
          return reply.status(500).send({ error: fallback.error.message });
        }
        return reply.send({ success: true, permissions: parsed.data.permissions });
      }

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, permissions: data?.permissions ?? parsed.data.permissions });
    });

    // ==========================================
    // IN-WEBSITE MESSAGING & QUERY SUITE (REPLACING WHATSAPP)
    // ==========================================

    // 27. Get Client Conversation Messages / Internal Notes
    firmScope.get('/api/firm/messages', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const query = request.query as {
        clientId: string;
        threadType?: 'CLIENT_EXTERNAL' | 'INTERNAL_TEAM_NOTE';
        category?: string;
        status?: string;
      };

      if (!query.clientId) {
        return reply.status(400).send({ error: 'clientId query parameter is required' });
      }

      const isClient = request.user.role === 'CLIENT';
      if (isClient) {
        // Clients can ONLY access their own external messages
        if (query.clientId !== request.user.id || query.threadType === 'INTERNAL_TEAM_NOTE') {
          return reply.status(403).send({ error: 'Forbidden' });
        }
      } else {
        // Staff/Article access check
        const hasAccess = await canAccessClient(request.user, query.clientId);
        if (!hasAccess) {
          return reply.status(403).send({ error: 'Forbidden: You do not have access to this client.' });
        }
      }

      let dbQuery = supabase
        .from('client_messages')
        .select(`
          id, client_user_id, sender_user_id, message, created_at, read_at,
          thread_type, category, attachment_url, attachment_name, attachment_type,
          status, resolved_by, resolved_at,
          sender:sender_user_id(id, name, email, role, firm_role)
        `)
        .eq('client_user_id', query.clientId)
        .order('created_at', { ascending: true });

      // If client requests, force thread_type = CLIENT_EXTERNAL
      if (isClient) {
        dbQuery = dbQuery.eq('thread_type', 'CLIENT_EXTERNAL');
      } else if (query.threadType) {
        dbQuery = dbQuery.eq('thread_type', query.threadType);
      }

      if (query.category) {
        dbQuery = dbQuery.eq('category', query.category);
      }
      if (query.status) {
        dbQuery = dbQuery.eq('status', query.status);
      }

      const { data, error } = await dbQuery;
      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ messages: data || [] });
    });

    // 28. Post In-Website Message or Private Team Note
    firmScope.post('/api/firm/messages', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const isClient = request.user.role === 'CLIENT';

      const bodySchema = z.object({
        clientId: z.string().uuid(),
        message: z.string().min(1),
        threadType: z.enum(['CLIENT_EXTERNAL', 'INTERNAL_TEAM_NOTE']).default('CLIENT_EXTERNAL'),
        category: z.enum(['GENERAL', 'MONTHLY_DOCS', 'ITC_RECON', 'NOTICE_REPLY', 'BILLING']).default('GENERAL'),
        attachmentUrl: z.string().optional().nullable(),
        attachmentName: z.string().optional().nullable(),
        attachmentType: z.string().optional().nullable(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      if (isClient) {
        if (parsed.data.clientId !== request.user.id || parsed.data.threadType === 'INTERNAL_TEAM_NOTE') {
          return reply.status(403).send({ error: 'Clients cannot post internal team notes.' });
        }
      } else {
        const hasAccess = await canAccessClient(request.user, parsed.data.clientId);
        if (!hasAccess) {
          return reply.status(403).send({ error: 'Forbidden: You do not have access to this client.' });
        }
      }

      const { data, error } = await supabase
        .from('client_messages')
        .insert({
          firm_id: firmId,
          client_user_id: parsed.data.clientId,
          sender_user_id: request.user.id,
          message: parsed.data.message,
          thread_type: parsed.data.threadType,
          category: parsed.data.category,
          attachment_url: parsed.data.attachmentUrl || null,
          attachment_name: parsed.data.attachmentName || null,
          attachment_type: parsed.data.attachmentType || null,
          status: 'OPEN',
        })
        .select(`
          id, client_user_id, sender_user_id, message, created_at, read_at,
          thread_type, category, attachment_url, attachment_name, attachment_type,
          status,
          sender:sender_user_id(id, name, email, role, firm_role)
        `)
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true, message: data });
    });

    // 29. Resolve Client Query Thread
    firmScope.patch('/api/firm/messages/:id/resolve', async (request, reply) => {
      const { id } = request.params as { id: string };

      const { data, error } = await supabase
        .from('client_messages')
        .update({
          status: 'RESOLVED',
          resolved_by: request.user.id,
          resolved_at: new Date().toISOString(),
        })
        .eq('id', id)
        .select('id, status, resolved_at')
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }
      return reply.send({ success: true, message: data });
    });

    // ==========================================
    // PRE-FILING 5-POINT SIGN-OFF CHECKLIST
    // ==========================================

    // 30. Get Pre-Filing Checklist
    firmScope.get('/api/firm/checklists', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const query = request.query as {
        clientId: string;
        period: string;
        returnType?: string;
      };

      if (!query.clientId || !query.period) {
        return reply.status(400).send({ error: 'clientId and period are required' });
      }

      const { data, error } = await supabase
        .from('pre_filing_checklists')
        .select(`
          *,
          approver:approved_by(id, name, email, role, firm_role)
        `)
        .eq('firm_id', firmId)
        .eq('client_id', query.clientId)
        .eq('period', query.period)
        .eq('return_type', query.returnType || 'GSTR-3B')
        .maybeSingle();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ checklist: data || null });
    });

    // 31. Update & Sign-off Pre-Filing Checklist
    firmScope.put('/api/firm/checklists', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const bodySchema = z.object({
        clientId: z.string().uuid(),
        period: z.string().min(6), // 'YYYY-MM'
        returnType: z.enum(['GSTR-1', 'GSTR-3B', 'IFF', 'CMP-08', 'GSTR-9']).default('GSTR-3B'),
        itc2bReconciled: z.boolean().default(false),
        rcmChecked: z.boolean().default(false),
        outwardEwayMatched: z.boolean().default(false),
        cashLedgerVerified: z.boolean().default(false),
        clientDraftApproved: z.boolean().default(false),
        notes: z.string().optional().nullable(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const allApproved =
        parsed.data.itc2bReconciled &&
        parsed.data.rcmChecked &&
        parsed.data.outwardEwayMatched &&
        parsed.data.cashLedgerVerified &&
        parsed.data.clientDraftApproved;

      const { data, error } = await supabase
        .from('pre_filing_checklists')
        .upsert(
          {
            firm_id: firmId,
            client_id: parsed.data.clientId,
            period: parsed.data.period,
            return_type: parsed.data.returnType,
            itc_2b_reconciled: parsed.data.itc2bReconciled,
            rcm_checked: parsed.data.rcmChecked,
            outward_eway_matched: parsed.data.outwardEwayMatched,
            cash_ledger_verified: parsed.data.cashLedgerVerified,
            client_draft_approved: parsed.data.clientDraftApproved,
            notes: parsed.data.notes || null,
            approved_by: allApproved ? request.user.id : null,
            approved_at: allApproved ? new Date().toISOString() : null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'client_id,period,return_type' }
        )
        .select(`
          *,
          approver:approved_by(id, name, email, role, firm_role)
        `)
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true, checklist: data });
    });

    // ==========================================
    // FIRM USAGE & METERING ESTIMATE
    // ==========================================

    // 25. Get Firm Active Client Meter
    firmScope.get('/api/firm/usage', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const now = new Date();
      const currentPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const periodStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

      const [clientsCountRes, activeClientsRes, usageRecord] = await Promise.all([
        supabase.from('users').select('id', { count: 'exact', head: true }).eq('firm_id', firmId).eq('role', 'CLIENT'),
        supabase.from('client_gst_data').select('client_user_id', { count: 'exact', head: false }).eq('firm_id', firmId).gte('updated_at', periodStart),
        supabase.from('firm_monthly_usage').select('*').eq('firm_id', firmId).eq('billing_period', currentPeriod).maybeSingle(),
      ]);

      const totalClients = clientsCountRes.count || 0;
      const activeClientIds = new Set((activeClientsRes.data || []).map((r) => r.client_user_id));
      const activeClientsCount = usageRecord.data?.active_clients_count || activeClientIds.size;
      const ratePerClient = Number(usageRecord.data?.rate_per_active_client || 149);
      const subtotal = activeClientsCount * ratePerClient;
      const gst = subtotal * 0.18;
      const total = subtotal + gst;

      return reply.send({
        billingPeriod: currentPeriod,
        totalClients,
        activeClientsCount,
        inactiveClientsCount: Math.max(0, totalClients - activeClientsCount),
        ratePerActiveClient: ratePerClient,
        subtotalInr: subtotal,
        gstInr: gst,
        totalInr: total,
        invoiceStatus: usageRecord.data?.invoice_status || 'PENDING',
      });
    });

    // ==========================================
    // 26. CLIENT MILESTONES CRM (BIRTHDAYS & INCORPORATION DAYS)
    // ==========================================

    // List milestones (with upcoming celebrations filter)
    firmScope.get('/api/firm/milestones', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const isStaff =
        request.user.role === 'FIRM_STAFF' &&
        !['FIRM_OWNER', 'FIRM_PARTNER', 'FIRM_MANAGER'].includes(request.user.firm_role || '');
      const { clientId } = request.query as { clientId?: string };

      let query = supabase
        .from('client_milestones')
        .select(`
          *,
          client:client_id(id, name, business_name, email, phone, assigned_staff_id)
        `)
        .eq('firm_id', firmId)
        .order('milestone_date', { ascending: true });

      if (clientId) {
        query = query.eq('client_id', clientId);
      }

      const { data, error } = await query;
      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      let results = data || [];

      // If staff, segment to only milestones of clients assigned to this staff member
      if (isStaff) {
        results = results.filter((m: any) => m.client && m.client.assigned_staff_id === request.user.id);
      }

      return reply.send({ milestones: results });
    });

    // Create client milestone
    firmScope.post('/api/firm/milestones', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const schema = z.object({
        clientId: z.string().uuid(),
        milestoneType: z.enum(['BIRTHDAY', 'INCORPORATION_DAY', 'GST_ANNIVERSARY', 'CUSTOM']),
        title: z.string().min(2),
        milestoneDate: z.string(),
        contactPerson: z.string().optional(),
        contactPhone: z.string().optional(),
        contactEmail: z.string().optional(),
        notes: z.string().optional(),
      });

      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Validation failed', details: parsed.error.issues });
      }

      const hasAccess = await canAccessClient(request.user, parsed.data.clientId);
      if (!hasAccess) {
        return reply.status(403).send({ error: 'Forbidden: Access denied to this client' });
      }

      const { data, error } = await supabase
        .from('client_milestones')
        .insert({
          firm_id: firmId,
          client_id: parsed.data.clientId,
          milestone_type: parsed.data.milestoneType,
          title: parsed.data.title,
          milestone_date: parsed.data.milestoneDate,
          contact_person: parsed.data.contactPerson || null,
          contact_phone: parsed.data.contactPhone || null,
          contact_email: parsed.data.contactEmail || null,
          notes: parsed.data.notes || null,
        })
        .select()
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true, milestone: data });
    });

    // Delete milestone
    firmScope.delete('/api/firm/milestones/:id', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };

      const { error } = await supabase
        .from('client_milestones')
        .delete()
        .eq('id', id)
        .eq('firm_id', firmId);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true });
    });

    // Record greeting sent (audit trail)
    firmScope.post('/api/firm/milestones/:id/greet', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };
      const currentYear = new Date().getFullYear();

      const { data, error } = await supabase
        .from('client_milestones')
        .update({
          last_greeted_year: currentYear,
          last_greeted_at: new Date().toISOString(),
          last_greeted_by: request.user.id,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('firm_id', firmId)
        .select()
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true, milestone: data });
    });

    // ==========================================
    // 27. PERSONAL STICKY TO-DO SCRATCHPAD
    // ==========================================

    // Get personal to-dos for logged-in user
    firmScope.get('/api/firm/todos', async (request, reply) => {
      const userId = request.user.id;

      const { data, error } = await supabase
        .from('firm_user_todos')
        .select('*')
        .eq('user_id', userId)
        .order('is_completed', { ascending: true })
        .order('created_at', { ascending: false });

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ todos: data || [] });
    });

    // Create personal to-do
    firmScope.post('/api/firm/todos', async (request, reply) => {
      const userId = request.user.id;
      const firmId = request.user.firm_id || null;

      const schema = z.object({
        title: z.string().min(1),
        priority: z.enum(['URGENT', 'HIGH', 'NORMAL', 'LOW']).default('NORMAL'),
        dueDate: z.string().optional(),
      });

      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Validation failed', details: parsed.error.issues });
      }

      const { data, error } = await supabase
        .from('firm_user_todos')
        .insert({
          user_id: userId,
          firm_id: firmId,
          title: parsed.data.title,
          priority: parsed.data.priority,
          due_date: parsed.data.dueDate || null,
        })
        .select()
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true, todo: data });
    });

    // Toggle completion status
    firmScope.patch('/api/firm/todos/:id/toggle', async (request, reply) => {
      const userId = request.user.id;
      const { id } = request.params as { id: string };

      const { data: existing, error: fetchErr } = await supabase
        .from('firm_user_todos')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .single();

      if (fetchErr || !existing) {
        return reply.status(404).send({ error: 'To-do item not found' });
      }

      const nextState = !existing.is_completed;
      const { data, error } = await supabase
        .from('firm_user_todos')
        .update({
          is_completed: nextState,
          completed_at: nextState ? new Date().toISOString() : null,
        })
        .eq('id', id)
        .eq('user_id', userId)
        .select()
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true, todo: data });
    });

    // Delete personal to-do
    firmScope.delete('/api/firm/todos/:id', async (request, reply) => {
      const userId = request.user.id;
      const { id } = request.params as { id: string };

      const { error } = await supabase
        .from('firm_user_todos')
        .delete()
        .eq('id', id)
        .eq('user_id', userId);

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true });
    });

    // ==========================================
    // 28. PRACTICE CHAT GROUPS & TEAM DIRECT MESSAGING
    // ==========================================

    // Get chat groups for firm
    firmScope.get('/api/firm/groups', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const userId = request.user.id;

      const { data: groups, error } = await supabase
        .from('firm_chat_groups')
        .select(`
          *,
          members:firm_chat_group_members(user_id, role, joined_at)
        `)
        .eq('firm_id', firmId)
        .order('created_at', { ascending: false });

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      // Filter groups: Broadcast/Internal groups are visible to all firm users; Custom groups require membership
      const accessibleGroups = (groups || []).filter((g: any) => {
        if (g.group_type === 'BROADCAST' || g.group_type === 'INTERNAL_TEAM') return true;
        return (g.members || []).some((m: any) => m.user_id === userId);
      });

      return reply.send({ groups: accessibleGroups });
    });

    // Create a new practice group
    firmScope.post('/api/firm/groups', async (request, reply) => {
      const firmId = request.user.firm_id!;
      const userId = request.user.id;

      const schema = z.object({
        name: z.string().min(2).max(100),
        description: z.string().optional(),
        groupType: z.enum(['INTERNAL_TEAM', 'CLIENT_GROUP', 'BROADCAST']).default('INTERNAL_TEAM'),
        memberUserIds: z.array(z.string().uuid()).optional(),
      });

      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Validation failed', details: parsed.error.issues });
      }

      const { data: group, error } = await supabase
        .from('firm_chat_groups')
        .insert({
          firm_id: firmId,
          name: parsed.data.name,
          description: parsed.data.description || null,
          group_type: parsed.data.groupType,
          created_by: userId,
        })
        .select()
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      // Add creator as ADMIN
      const membersToInsert = [{ group_id: group.id, user_id: userId, role: 'ADMIN' }];

      // Add selected members
      const extraMemberIds = (parsed.data.memberUserIds || []).filter((id) => id !== userId);
      for (const mId of extraMemberIds) {
        membersToInsert.push({ group_id: group.id, user_id: mId, role: 'MEMBER' });
      }

      await supabase.from('firm_chat_group_members').insert(membersToInsert);

      return reply.send({ success: true, group });
    });

    // Get group messages
    firmScope.get('/api/firm/groups/:id/messages', async (request, reply) => {
      const { id } = request.params as { id: string };

      const { data, error } = await supabase
        .from('client_messages')
        .select(`
          *,
          sender:sender_user_id(id, name, email, role, firm_role)
        `)
        .eq('group_id', id)
        .order('created_at', { ascending: true });

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ messages: data || [] });
    });

    // Post message to group
    firmScope.post('/api/firm/groups/:id/messages', async (request, reply) => {
      const { id } = request.params as { id: string };
      const userId = request.user.id;
      const userRole = request.user.role;

      const schema = z.object({
        message: z.string().min(1),
        attachmentUrl: z.string().url().optional(),
        attachmentName: z.string().optional(),
        attachmentType: z.string().optional(),
      });

      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Validation failed', details: parsed.error.issues });
      }

      const { data, error } = await supabase
        .from('client_messages')
        .insert({
          group_id: id,
          sender_user_id: userId,
          sender_role: userRole,
          message: parsed.data.message,
          attachment_url: parsed.data.attachmentUrl || null,
          attachment_name: parsed.data.attachmentName || null,
          attachment_type: parsed.data.attachmentType || null,
          thread_type: 'INTERNAL_TEAM_NOTE',
        })
        .select(`
          *,
          sender:sender_user_id(id, name, email, role, firm_role)
        `)
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true, message: data });
    });

    // 1-to-1 Direct Team Messages between two firm members
    firmScope.get('/api/firm/team/direct-messages/:targetUserId', async (request, reply) => {
      const userId = request.user.id;
      const { targetUserId } = request.params as { targetUserId: string };

      const { data, error } = await supabase
        .from('client_messages')
        .select(`
          *,
          sender:sender_user_id(id, name, email, role, firm_role)
        `)
        .or(`and(sender_user_id.eq.${userId},recipient_user_id.eq.${targetUserId}),and(sender_user_id.eq.${targetUserId},recipient_user_id.eq.${userId})`)
        .order('created_at', { ascending: true });

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ messages: data || [] });
    });

    // Send 1-to-1 Direct Team Message
    firmScope.post('/api/firm/team/direct-messages/:targetUserId', async (request, reply) => {
      const userId = request.user.id;
      const userRole = request.user.role;
      const { targetUserId } = request.params as { targetUserId: string };

      const schema = z.object({
        message: z.string().min(1),
        attachmentUrl: z.string().url().optional(),
        attachmentName: z.string().optional(),
        attachmentType: z.string().optional(),
      });

      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: 'Validation failed', details: parsed.error.issues });
      }

      const { data, error } = await supabase
        .from('client_messages')
        .insert({
          recipient_user_id: targetUserId,
          sender_user_id: userId,
          sender_role: userRole,
          message: parsed.data.message,
          attachment_url: parsed.data.attachmentUrl || null,
          attachment_name: parsed.data.attachmentName || null,
          attachment_type: parsed.data.attachmentType || null,
          thread_type: 'INTERNAL_TEAM_NOTE',
        })
        .select(`
          *,
          sender:sender_user_id(id, name, email, role, firm_role)
        `)
        .single();

      if (error) {
        return reply.status(500).send({ error: error.message });
      }

      return reply.send({ success: true, message: data });
    });

    // ==========================================
    // FIRM CLIENT WELCOME CODES (CA FIRM PRACTICE)
    // ==========================================

    // 29. List Client Welcome Codes for this Firm
    firmScope.get('/api/firm/welcome-codes', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const summary = await getWelcomeCodesSummary({ firmId });
      return reply.send(summary);
    });

    // 30. Generate Client Welcome Codes for this Firm
    firmScope.post('/api/firm/welcome-codes/generate', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const user = request.user;

      const bodySchema = z
        .object({
          count: z.coerce.number().int().min(1).max(50).optional().default(1),
          length: z.coerce.number().int().min(5).max(10).optional().default(6),
          charset: z
            .enum(['UPPERCASE_ONLY', 'ALPHANUMERIC', 'NUMBERS_ONLY', 'SPECIAL_CHARS', 'CUSTOM'])
            .optional()
            .default('UPPERCASE_ONLY'),
          customCode: z.string().trim().min(4, 'Custom code must be at least 4 characters').max(16).optional().or(z.literal('')).nullable(),
          note: z.string().trim().max(250).optional().or(z.literal('')).nullable(),
          expiresInDays: z.coerce.number().int().min(1).max(365).nullable().optional(),
        })
        .strict();

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({
          error: parsed.error.issues[0]?.message || 'Invalid welcome code options',
        });
      }
      const body = parsed.data;

      // Fetch firm name for invite branding
      const { data: firm } = await supabase
        .from('firms')
        .select('name')
        .eq('id', firmId)
        .maybeSingle();

      try {
        const result = await createWelcomeCodes(user.id, {
          count: body.count,
          length: body.length,
          charset: body.charset,
          customCode: body.customCode || undefined,
          targetRole: 'CLIENT',
          firmId,
          firmName: firm?.name,
          note: body.note || undefined,
          expiresInDays: body.expiresInDays,
        });

        return reply.status(201).send({
          success: true,
          count: result.count,
          codes: result.created,
          message: `Successfully generated ${result.count} client invite code(s)`,
        });
      } catch (err: any) {
        return reply.status(400).send({
          error: err.message || 'Failed to generate client invite codes',
        });
      }
    });

    // 31. Revoke / Delete Client Welcome Code for this Firm
    firmScope.delete('/api/firm/welcome-codes/:id', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const { id } = request.params as { id: string };

      // Ensure code belongs to caller's firm (by firm_id or creator membership in this firm)
      const allCodes = await getAllWelcomeCodes();
      const code = allCodes.find((c) => c.id === id || c.code === id);

      if (!code) {
        return reply.status(404).send({ error: 'Invite code not found' });
      }

      let belongsToFirm = code.firm_id === firmId;
      if (!belongsToFirm && code.created_by) {
        const { data: creator } = await supabase
          .from('users')
          .select('firm_id')
          .eq('id', code.created_by)
          .maybeSingle();
        if (creator?.firm_id === firmId) {
          belongsToFirm = true;
        }
      }

      if (!belongsToFirm) {
        return reply.status(404).send({ error: 'Invite code not found in your firm' });
      }

      await revokeWelcomeCode(code.id);
      return reply.send({ success: true, message: 'Client invite code revoked successfully' });
    });

    // ==========================================
    // DAY-ONE AI CLIENT ONBOARDING SUITE
    // ==========================================

    // 32. AI Parse Raw Chat/Notes into Structured Client Intake
    firmScope.post('/api/firm/ai-intake/parse', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const bodySchema = z.object({
        rawText: z.string().min(5, 'Please provide client notes or message text').max(15000),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const intakeData = parseRawClientNotes(parsed.data.rawText);
      return reply.send({
        success: true,
        data: intakeData,
      });
    });

    // 33. Execute 1-Click Day-One Onboarding (Create Client + Docs + Code + Drive + Tasks)
    firmScope.post('/api/firm/ai-intake/execute', { preHandler: [requireFirmAdmin()] }, async (request, reply) => {
      const firmId = request.user.firm_id!;
      const user = request.user;

      const bodySchema = z.object({
        tradeName: z.string().min(2),
        legalName: z.string().optional(),
        contactPerson: z.string().min(2),
        email: z.string().email(),
        phone: z.string().min(10),
        gstin: z.string().optional(),
        pan: z.string().optional(),
        state: z.string().optional(),
        stateCode: z.string().optional(),
        address: z.string().optional(),
        constitutionType: z.string().optional().default('PROPRIETORSHIP'),
        services: z.array(z.string()).default(['GSTR_1', 'GSTR_3B', 'RECONCILIATION_2B']),
        agreedMonthlyFee: z.number().min(0).default(3000),
        assignedStaffId: z.string().uuid().nullable().optional(),
        signingPartnerId: z.string().uuid().nullable().optional(),
        previousAuditor: z.string().optional(),
        customWelcomeCode: z.string().optional(),
        notes: z.string().optional(),
      });

      const parsed = bodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message || 'Invalid permissions matrix' });
      }

      const d = parsed.data;

      // 1. Fetch practice details for document generation
      const { data: firm } = await supabase
        .from('firms')
        .select('*')
        .eq('id', firmId)
        .maybeSingle();

      const firmName = firm?.name || 'Chartered Accountants Practice';

      // 2. Check if client user already exists or provision a new one
      let clientUser: any = null;
      const cleanEmail = d.email.toLowerCase().trim();
      const cleanPhone = d.phone.replace(/[^0-9]/g, '').slice(-10);

      const { data: existingUser } = await supabase
        .from('users')
        .select('id, email, phone, name, business_name, firm_id')
        .or(`email.eq.${cleanEmail},phone.eq.${cleanPhone}`)
        .maybeSingle();

      if (existingUser) {
        // If already in this firm, update details
        await supabase
          .from('users')
          .update({
            firm_id: firmId,
            name: d.contactPerson,
            business_name: d.tradeName,
            gstin: d.gstin || null,
            state: d.state || null,
            state_code: d.stateCode || null,
            address: d.address || null,
            assigned_staff_id: d.assignedStaffId || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingUser.id);
        clientUser = { ...existingUser, business_name: d.tradeName, name: d.contactPerson };
      } else {
        // Generate random secure password for initial account creation
        const randomPin = Math.floor(100000 + Math.random() * 900000);
        const tempPassword = `Client@${randomPin}`;
        const passwordHash = await hashPassword(tempPassword);

        const { data: newUser, error: createErr } = await supabase
          .from('users')
          .insert({
            firm_id: firmId,
            name: d.contactPerson,
            email: cleanEmail,
            phone: cleanPhone,
            role: 'CLIENT',
            business_name: d.tradeName,
            gstin: d.gstin || null,
            state: d.state || null,
            state_code: d.stateCode || null,
            address: d.address || null,
            password_hash: passwordHash,
            email_verified: true,
            must_reset_password: true,
            assigned_staff_id: d.assignedStaffId || null,
          })
          .select('id, name, email, phone, business_name, role, firm_id')
          .single();

        if (createErr || !newUser) {
          return reply.status(500).send({ error: createErr?.message || 'Failed to create client record' });
        }
        clientUser = newUser;
      }

      // 3. Generate Firm-Scoped Practice Welcome / Invite Code
      let welcomeCode = d.customWelcomeCode?.trim().toUpperCase();
      try {
        const codeResult = await createWelcomeCodes(user.id, {
          count: 1,
          targetRole: 'CLIENT',
          firmId,
          firmName,
          customCode: welcomeCode || undefined,
          note: `Day-One Intake: ${d.tradeName} (${d.contactPerson})`,
          expiresInDays: 30,
        });
        if (codeResult.created && codeResult.created.length > 0) {
          welcomeCode = codeResult.created[0].code;
        }
      } catch (err: any) {
        request.log.warn({ err }, 'Welcome code auto-generation warning in day-one intake');
        if (!welcomeCode) {
          welcomeCode = `GST-${Math.floor(1000 + Math.random() * 9000)}`;
        }
      }

      // 4. Provision Google Drive Folder structure if Drive service is available
      let driveFolderUrl: string | undefined = undefined;
      try {
        const drive = getDriveService();
        if (drive) {
          const folderInfo = await drive.createClientFolder(
            clientUser.id,
            d.tradeName || clientUser.name,
            user.id
          );
          if (folderInfo && (folderInfo as any).webViewLink) {
            driveFolderUrl = (folderInfo as any).webViewLink;
          }
        }
      } catch (err) {
        request.log.warn({ err }, 'Drive folder creation skipped/failed during day-one intake');
      }

      // 5. Seed Initial Statutory Compliance Tasks (GSTR-1, GSTR-2B, GSTR-3B)
      const now = new Date();
      const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      const gstr1DueDate = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), 11);
      const gstr2bDueDate = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), 14);
      const gstr3bDueDate = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), 20);

      const assignedToId = d.assignedStaffId || user.id;

      const initialTasks = [
        {
          firm_id: firmId,
          client_id: clientUser.id,
          title: `GSTR-1 Monthly Outward Filing — ${d.tradeName}`,
          description: `Collect sales register and e-way bills for ${d.tradeName}. Verify B2B invoices and file Form GSTR-1 by 11th.`,
          category: 'GST',
          priority: 'HIGH',
          status: 'TODO',
          due_date: gstr1DueDate.toISOString(),
          assigned_to: assignedToId,
          created_by: user.id,
        },
        {
          firm_id: firmId,
          client_id: clientUser.id,
          title: `GSTR-2B Automated ITC Reconciliation — ${d.tradeName}`,
          description: `Download GSTR-2B for the period and reconcile against purchase register to protect eligible Input Tax Credit.`,
          category: 'GST',
          priority: 'NORMAL',
          status: 'TODO',
          due_date: gstr2bDueDate.toISOString(),
          assigned_to: assignedToId,
          created_by: user.id,
        },
        {
          firm_id: firmId,
          client_id: clientUser.id,
          title: `GSTR-3B Summary Return & Tax Offset — ${d.tradeName}`,
          description: `Compute net cash tax liability, verify ITC ledger balance, and file Form GSTR-3B by 20th.`,
          category: 'GST',
          priority: 'HIGH',
          status: 'TODO',
          due_date: gstr3bDueDate.toISOString(),
          assigned_to: assignedToId,
          created_by: user.id,
        },
      ];

      try {
        await supabase.from('firm_tasks').insert(initialTasks);
      } catch (err) {
        request.log.warn({ err }, 'Initial tasks creation error during day-one intake');
      }

      // 6. Resolve Signing Partner for Statutory Documents
      let signingPartner: any = null;
      if (d.signingPartnerId) {
        const { data: pData } = await supabase
          .from('users')
          .select('id, name, icai_membership_no, icai_membership_type, cop_number, partner_designation')
          .eq('id', d.signingPartnerId)
          .eq('firm_id', firmId)
          .maybeSingle();
        if (pData) signingPartner = pData;
      }

      const partnerName = signingPartner?.name || (user as any).name || firmName || 'Managing Partner';
      const membershipNumber = signingPartner?.icai_membership_no || (user as any).icai_membership_no || firm?.membership_number;
      const membershipType = signingPartner?.icai_membership_type || (user as any).icai_membership_type;
      const copNumber = signingPartner?.cop_number || (user as any).cop_number;
      const partnerDesignation = signingPartner?.partner_designation || (user as any).partner_designation;

      // Generate Complete Statutory Document Kit
      const docKit = generateCaOnboardingDocKit({
        firmName,
        firmAddress: firm?.address,
        firmEmail: firm?.email,
        firmPhone: firm?.phone,
        partnerName,
        membershipNumber,
        membershipType,
        copNumber,
        partnerDesignation,
        clientTradeName: d.tradeName,
        clientLegalName: d.legalName || d.tradeName,
        clientContactPerson: d.contactPerson,
        clientGstin: d.gstin,
        clientPan: d.pan,
        clientPhone: cleanPhone,
        clientEmail: cleanEmail,
        clientAddress: d.address,
        state: d.state,
        constitutionType: d.constitutionType,
        services: d.services,
        monthlyRetainerFee: d.agreedMonthlyFee,
        welcomeCode,
        clientPortalUrl: 'https://gstbro.com/login',
        driveFolderUrl,
        previousAuditorName: d.previousAuditor,
      });

      // 7. Format WhatsApp direct click link
      const whatsappText = encodeURIComponent(docKit.whatsappWelcomeDraft);
      const whatsappUrl = `https://wa.me/91${cleanPhone}?text=${whatsappText}`;

      return reply.status(201).send({
        success: true,
        message: `Client "${d.tradeName}" onboarded successfully via Day-One AI Kit!`,
        client: clientUser,
        welcomeCode,
        whatsappUrl,
        driveFolderUrl,
        documentKit: docKit,
      });
    });
  });
};

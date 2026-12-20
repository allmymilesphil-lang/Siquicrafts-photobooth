import { z } from 'zod';

export const ADMIN_ROLES = ['owner', 'manager', 'operator'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

/**
 * Role permissions. Owner: everything. Manager: runs events and the booth, cannot manage accounts.
 * Operator: launches the booth and views status only.
 */
export const PERMISSIONS = {
  'booth.launch': ['owner', 'manager', 'operator'],
  'booth.view': ['owner', 'manager', 'operator'],
  'mode.change': ['owner', 'manager'],
  'events.manage': ['owner', 'manager'],
  'templates.manage': ['owner', 'manager'],
  'sessions.delete': ['owner', 'manager'],
  'products.manage': ['owner', 'manager'],
  'devices.manage': ['owner', 'manager'],
  'settings.manage': ['owner'],
  'users.manage': ['owner']
} as const satisfies Record<string, readonly AdminRole[]>;
export type Permission = keyof typeof PERMISSIONS;

export function can(role: AdminRole | null | undefined, permission: Permission): boolean {
  return !!role && (PERMISSIONS[permission] as readonly AdminRole[]).includes(role);
}

const password = z
  .string()
  .min(10, 'Password must be at least 10 characters')
  .max(128, 'Password must be at most 128 characters');
const pin = z.string().regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits');

export const firstRunSetupSchema = z.object({
  displayName: z.string().trim().min(1, 'Name is required').max(80),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._-]{3,32}$/, 'Username: 3 to 32 letters, numbers, dots, dashes or underscores'),
  password,
  kioskExitPin: pin,
  boothName: z.string().trim().min(1, 'Booth name is required').max(80)
});
export type FirstRunSetupInput = z.infer<typeof firstRunSetupSchema>;

export const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required')
});

export const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: password });
export const changeKioskPinSchema = z.object({ currentPassword: z.string().min(1), newPin: pin });

export const createUserSchema = z.object({
  displayName: z.string().trim().min(1, 'Name is required').max(80),
  username: firstRunSetupSchema.shape.username,
  password,
  role: z.enum(ADMIN_ROLES)
});

export interface AdminUser {
  id: string;
  displayName: string;
  username: string;
  role: AdminRole;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface AuthState {
  setupComplete: boolean;
  user: AdminUser | null;
}

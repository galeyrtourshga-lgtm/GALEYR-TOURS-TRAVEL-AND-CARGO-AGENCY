export type UserStatus = 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';

export interface AuthUserProfile {
  id: number;
  uid: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string;
  roleId: number;
  roleName: string;
  roleSlug: string;
  branchId: number | null;
  branchName: string | null;
  hasAllBranches: boolean;
  status: UserStatus;
  permissions: string[];
  sessionId: number;
  mfaEnabled?: boolean;
}

export interface BranchRecord {
  id: number;
  code: string;
  name: string;
  city: string;
  region: string;
  country: string;
  phone: string;
  email: string;
  address: string;
  managerName: string;
  isMain: boolean;
  isActive: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface PermissionRecord {
  id: number;
  code: string;
  module: string;
  action: string;
  description: string;
}

export interface RoleRecord {
  id: number;
  name: string;
  slug: string;
  description: string;
  isSystem: boolean;
  hasAllBranches: boolean;
  permissions: string[];
}

export interface UserRecord {
  id: number;
  uid: string | null;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string;
  roleId: number;
  roleName: string;
  roleSlug: string;
  branchId: number | null;
  branchName: string | null;
  status: UserStatus;
  hasAllBranches: boolean;
  lastLoginAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface SessionRecord {
  id: number;
  userId: number;
  userFullName: string;
  userEmail: string;
  ipAddress: string;
  userAgent: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface CompanySettingsRecord {
  id: number;
  singletonKey: string;
  companyName: string;
  tagline: string;
  phonePrimary: string;
  phoneSecondary: string;
  whatsapp: string;
  email: string;
  website: string;
  address: string;
  city: string;
  country: string;
  defaultCurrency: string;
  defaultLanguage: string;
  taxRate: string;
  logoUrl: string;
  stampUrl: string;
  signatureUrl: string;
  version: number;
}

export interface DocumentSettingsRecord {
  id: number;
  singletonKey: string;
  receiptFooterEn: string;
  receiptFooterSo: string;
  invoiceFooterEn: string;
  invoiceFooterSo: string;
  waybillTerms: string;
  showSomaliLabels: boolean;
  receiptPaperSize: 'A5' | 'A4';
  version: number;
}

export type NumberingEntity =
  | 'CUSTOMER'
  | 'CARGO'
  | 'REGISTRATION'
  | 'INVOICE'
  | 'RECEIPT'
  | 'PAYMENT'
  | 'DELIVERY'
  | 'EXPENSE'
  | 'TICKET'
  | 'TRANSFER';

export interface NumberingSettingRecord {
  id: number;
  entity: NumberingEntity;
  prefix: string;
  padding: number;
  nextNumber: number;
  resetYearly: boolean;
  updatedAt: string;
}

export interface AuditLogRecord {
  id: number;
  userId: number | null;
  userFullName: string | null;
  userEmail: string | null;
  branchId: number | null;
  module: string;
  action: string;
  entityType: string;
  entityId: number | null;
  oldValues: unknown;
  newValues: unknown;
  ipAddress: string;
  createdAt: string;
}

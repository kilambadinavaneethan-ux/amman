import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import {
  collection,
  doc,
  Timestamp,
  writeBatch,
} from "firebase/firestore";
import {
  deleteObject,
  getDownloadURL,
  getMetadata,
  listAll,
  ref,
  uploadString,
} from "firebase/storage";
import { Platform } from "react-native";
import { storage } from "../config/firebase";
import { getDocsOfflineSafe } from "../utils/offlineHelpers";

// ─── Constants & Paths ───────────────────────────────────────────────────────

export const APP_VERSION = "1.0.0";
export const BACKUP_VERSION = 3;
export const BACKUP_DIR_NAME = "HollowBlockBusiness/Backups";
export const DEFAULT_RETENTION_MAX = 10;
export const ACTIVITY_LOGS_STORAGE_KEY = "data_mgmt_activity_logs_v2";
export const RETENTION_STORAGE_KEY = "backup_retention_max";

export const STORAGE_KEYS = {
  autoBackupEnabled: "backup_auto_enabled",
  autoBackupFrequency: "backup_auto_frequency",
  lastAutoBackup: "backup_last_auto_ts",
  pinEnabled: "backup_pin_enabled",
  pinValue: "backup_pin_value",
  retentionLimit: "backup_retention_max",
};

// ─── Types ───────────────────────────────────────────────────────────────────

export type CollectionCategory =
  | "Core Business"
  | "Workforce & Payroll"
  | "Expenses & Ledger"
  | "Delivery & Logistics"
  | "Operations & Stock"
  | "Automations & Reminders"
  | "Media & System";

export interface CollectionConfig {
  key: string;
  collectionName: string;
  label: string;
  category: CollectionCategory;
  icon: string;
}

export interface BackupRecord {
  id: string;
  projectId: string;
  projectName: string;
  timestamp: string;
  fileName: string;
  fileUri: string;
  fileSize: number;
}

export interface LocalBackupFileInfo {
  name: string;
  uri: string;
  size: number;
  modificationTime: number;
}

export interface CloudBackupFileInfo {
  name: string;
  fullPath: string;
  size: number;
  timeCreated: string;
  updated: string;
}

export interface BackupValidationResult {
  valid: boolean;
  message: string;
  collectionsFound: string[];
  totalRecords: number;
  checksumStatus: "match" | "mismatch" | "legacy_missing";
  appVersion?: string;
  backupVersion?: number;
  createdAt?: string;
  parsedData?: any;
}

export interface ProgressCallback {
  (currentStep: number, totalSteps: number, message: string): void;
}

// ─── 38 Database Collections Definition ─────────────────────────────────────

export const BACKUP_COLLECTIONS: CollectionConfig[] = [
  // Core Business
  { key: "customers", collectionName: "customers", label: "Customers", category: "Core Business", icon: "people-alt" },
  { key: "items", collectionName: "items", label: "Inventory Items", category: "Core Business", icon: "inventory-2" },
  { key: "orders", collectionName: "orders", label: "Orders", category: "Core Business", icon: "shopping-cart" },
  { key: "payments", collectionName: "payments", label: "Customer Payments", category: "Core Business", icon: "account-balance-wallet" },
  { key: "profitTransactions", collectionName: "profitTransactions", label: "Profit Transactions", category: "Core Business", icon: "trending-up" },
  { key: "profitSummary", collectionName: "profitSummary", label: "Profit Summaries", category: "Core Business", icon: "analytics" },
  { key: "users", collectionName: "users", label: "User Profiles & Business Settings", category: "Core Business", icon: "business" },

  // Expenses & Ledger
  { key: "expenses", collectionName: "expenses", label: "Expenses", category: "Expenses & Ledger", icon: "receipt-long" },
  { key: "expensePayments", collectionName: "expense_payments", label: "Expense Payments", category: "Expenses & Ledger", icon: "monetization-on" },
  { key: "expenseBudgets", collectionName: "expense_budgets", label: "Expense Budgets", category: "Expenses & Ledger", icon: "pie-chart" },
  { key: "recurringExpenses", collectionName: "recurring_expenses", label: "Recurring Expenses", category: "Expenses & Ledger", icon: "autorenew" },
  { key: "fundAccounts", collectionName: "fund_accounts", label: "Fund Accounts (Bank/Cash/UPI)", category: "Expenses & Ledger", icon: "account-balance" },
  { key: "fundTransactions", collectionName: "fund_transactions", label: "Fund Transactions & Movements", category: "Expenses & Ledger", icon: "swap-horiz" },
  { key: "customerBonuses", collectionName: "customerBonuses", label: "Customer Commissions & Rebates", category: "Expenses & Ledger", icon: "loyalty" },
  { key: "otherBonuses", collectionName: "otherBonuses", label: "Goodwill & Other Bonuses", category: "Expenses & Ledger", icon: "card-giftcard" },

  // Workforce & Payroll
  { key: "workers", collectionName: "workers", label: "Workers", category: "Workforce & Payroll", icon: "engineering" },
  { key: "workerAttendance", collectionName: "workerAttendance", label: "Worker Attendance", category: "Workforce & Payroll", icon: "event-available" },
  { key: "workerPayments", collectionName: "workerPayments", label: "Worker Payments", category: "Workforce & Payroll", icon: "payments" },
  { key: "workerBonuses", collectionName: "workerBonuses", label: "Worker Bonuses & Incentives", category: "Workforce & Payroll", icon: "stars" },
  { key: "contractWorkers", collectionName: "contractWorkers", label: "Contract Workers", category: "Workforce & Payroll", icon: "handshake" },
  { key: "contractPayments", collectionName: "contractPayments", label: "Contract Worker Payments", category: "Workforce & Payroll", icon: "receipt" },

  // Delivery & Logistics
  { key: "deliveryPartners", collectionName: "deliveryPartners", label: "Delivery Partners", category: "Delivery & Logistics", icon: "local-shipping" },
  { key: "deliveryTrips", collectionName: "deliveryTrips", label: "Delivery Trips", category: "Delivery & Logistics", icon: "alt-route" },
  { key: "deliveryPayments", collectionName: "deliveryPayments", label: "Delivery Payments", category: "Delivery & Logistics", icon: "price-check" },
  { key: "deliveryPartnerBonuses", collectionName: "deliveryPartnerBonuses", label: "Delivery Partner Bonuses", category: "Delivery & Logistics", icon: "loyalty" },
  { key: "moneyCollectors", collectionName: "moneyCollectors", label: "Money Collectors", category: "Delivery & Logistics", icon: "account-balance" },

  // Operations & Stock
  { key: "rawMaterialSuppliers", collectionName: "raw_material_suppliers", label: "Raw Material Suppliers", category: "Operations & Stock", icon: "storefront" },
  { key: "rawMaterialLogs", collectionName: "raw_material_logs", label: "Raw Material Logs", category: "Operations & Stock", icon: "layers" },
  { key: "crusherContacts", collectionName: "crusherContacts", label: "Crusher Contacts", category: "Operations & Stock", icon: "terrain" },
  { key: "itemStockLogs", collectionName: "item_stock_logs", label: "Item Stock Logs", category: "Operations & Stock", icon: "add-shopping-cart" },

  // Automations & Reminders
  { key: "automations", collectionName: "automations", label: "Automation Configurations", category: "Automations & Reminders", icon: "settings-suggest" },
  { key: "automationAttendanceLogs", collectionName: "automation_attendance_logs", label: "Automatic Attendance Logs", category: "Automations & Reminders", icon: "history-toggle-off" },
  { key: "alarms", collectionName: "alarms", label: "Alarms & Reminders", category: "Automations & Reminders", icon: "alarm" },

  // Media & System
  { key: "visitingCards", collectionName: "visiting_cards", label: "Visiting Cards Storage", category: "Media & System", icon: "badge" },
  { key: "supportTickets", collectionName: "supportTickets", label: "Support Tickets", category: "Media & System", icon: "help-outline" },
  { key: "notifications", collectionName: "notifications", label: "System Notifications", category: "Media & System", icon: "notifications" },
  { key: "appSettings", collectionName: "app_settings", label: "App Settings & GST Parameters", category: "Media & System", icon: "tune" },
  { key: "notificationSettings", collectionName: "notification_settings", label: "Notification Preferences", category: "Media & System", icon: "notifications-active" },
];

export const BACKUP_CATEGORIES: { name: CollectionCategory; icon: string; keys: string[] }[] = [
  { name: "Core Business", icon: "business", keys: ["customers", "items", "orders", "payments", "users", "profitTransactions", "profitSummary"] },
  { name: "Expenses & Ledger", icon: "receipt-long", keys: ["expenses", "expensePayments", "expenseBudgets", "recurringExpenses", "fundAccounts", "fundTransactions", "customerBonuses", "otherBonuses"] },
  { name: "Workforce & Payroll", icon: "people", keys: ["workers", "workerAttendance", "workerPayments", "workerBonuses", "contractWorkers", "contractPayments"] },
  { name: "Delivery & Logistics", icon: "local-shipping", keys: ["deliveryPartners", "deliveryTrips", "deliveryPayments", "deliveryPartnerBonuses", "moneyCollectors"] },
  { name: "Operations & Stock", icon: "inventory", keys: ["rawMaterialSuppliers", "rawMaterialLogs", "crusherContacts", "itemStockLogs"] },
  { name: "Automations & Reminders", icon: "settings-suggest", keys: ["automations", "automationAttendanceLogs", "alarms"] },
  { name: "Media & System", icon: "analytics", keys: ["visitingCards", "supportTickets", "notifications", "appSettings", "notificationSettings"] },
];

// ─── Directory Management ───────────────────────────────────────────────────

export function getBackupDirectoryUri(): string {
  const docDir = FileSystem.documentDirectory || "";
  return `${docDir}${BACKUP_DIR_NAME}/`;
}

export async function ensureBackupDirectoryExists(): Promise<string> {
  const dirUri = getBackupDirectoryUri();
  const dirInfo = await FileSystem.getInfoAsync(dirUri);
  if (!dirInfo.exists) {
    await FileSystem.makeDirectoryAsync(dirUri, { intermediates: true });
  }
  return dirUri;
}

// ─── Cryptographic & Formatting Utilities ───────────────────────────────────

/**
 * Generates an integer checksum hex string from string content.
 */
export function generateChecksum(data: string): string {
  let hash = 0;
  for (let i = 0; i < data.length; i++) {
    const ch = data.charCodeAt(i);
    hash = ((hash << 5) - hash + ch) | 0;
  }
  return Math.abs(hash).toString(16).padStart(8, "0");
}

/**
 * Reversible XOR cipher for local PIN protection.
 */
export function xorCipher(text: string, key: string): string {
  if (!key) return text;
  const result: string[] = [];
  for (let i = 0; i < text.length; i++) {
    result.push(String.fromCharCode(text.charCodeAt(i) ^ key.charCodeAt(i % key.length)));
  }
  return result.join("");
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes === 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(ts: number | string): string {
  const d = new Date(ts);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${String(d.getDate()).padStart(2, "0")} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatTime(ts: number | string): string {
  const d = new Date(ts);
  let hours = d.getHours();
  const mins = String(d.getMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${String(hours).padStart(2, "0")}:${mins} ${ampm}`;
}

/**
 * Deep recursive date normalizer converting ISO strings and {seconds, nanoseconds} to Firestore Timestamps.
 */
export const convertDates = (obj: any): any => {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === "string") {
    const isoDateReg = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
    if (isoDateReg.test(obj)) {
      const d = new Date(obj);
      if (!isNaN(d.getTime())) {
        return Timestamp.fromDate(d);
      }
    }
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) => convertDates(item));
  }

  if (typeof obj === "object") {
    if (
      typeof obj.seconds === "number" &&
      typeof obj.nanoseconds === "number" &&
      Object.keys(obj).length === 2
    ) {
      return new Timestamp(obj.seconds, obj.nanoseconds);
    }
    if (
      typeof obj._seconds === "number" &&
      typeof obj._nanoseconds === "number"
    ) {
      return new Timestamp(obj._seconds, obj._nanoseconds);
    }

    const newObj: any = {};
    for (const key of Object.keys(obj)) {
      newObj[key] = convertDates(obj[key]);
    }
    return newObj;
  }

  return obj;
};

// ─── Activity Log Helper ────────────────────────────────────────────────────

export async function logBackupActivity(
  action: "export" | "import" | "wipe" | "cleanup",
  title: string,
  details: string,
  count?: number
): Promise<void> {
  try {
    const newItem = {
      id: `act_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      action,
      title,
      details,
      timestamp: new Date().toISOString(),
      count,
    };
    const stored = await AsyncStorage.getItem(ACTIVITY_LOGS_STORAGE_KEY);
    const existing = stored ? JSON.parse(stored) : [];
    const updated = [newItem, ...existing].slice(0, 30);
    await AsyncStorage.setItem(ACTIVITY_LOGS_STORAGE_KEY, JSON.stringify(updated));
  } catch (_e) {
    // ignore
  }
}

// ─── Local Backup Listing & Management ──────────────────────────────────────

export async function listLocalBackups(): Promise<LocalBackupFileInfo[]> {
  try {
    const dirUri = await ensureBackupDirectoryExists();
    const files = await FileSystem.readDirectoryAsync(dirUri);
    const result: LocalBackupFileInfo[] = [];

    for (const name of files) {
      if (name.endsWith(".json") || name.endsWith(".csv")) {
        const fileUri = `${dirUri}${name}`;
        const info = (await FileSystem.getInfoAsync(fileUri)) as any;
        result.push({
          name,
          uri: fileUri,
          size: info.size || 0,
          modificationTime: info.modificationTime ? info.modificationTime * 1000 : Date.now(),
        });
      }
    }

    result.sort((a, b) => b.modificationTime - a.modificationTime);
    return result;
  } catch (_e) {
    return [];
  }
}

export async function deleteLocalBackupFile(fileUri: string): Promise<boolean> {
  try {
    await FileSystem.deleteAsync(fileUri, { idempotent: true });
    return true;
  } catch (_e) {
    return false;
  }
}

export async function pruneLocalBackups(maxKeep: number = DEFAULT_RETENTION_MAX): Promise<number> {
  try {
    const backups = await listLocalBackups();
    const jsonBackups = backups.filter((b) => b.name.endsWith(".json"));
    if (jsonBackups.length <= maxKeep) return 0;

    const toDelete = jsonBackups.slice(maxKeep);
    for (const item of toDelete) {
      await FileSystem.deleteAsync(item.uri, { idempotent: true });
    }
    return toDelete.length;
  } catch (_e) {
    return 0;
  }
}

// ─── Backup Creation Engine ─────────────────────────────────────────────────

export interface CreateBackupOptions {
  dbInstance: any;
  selectedCollectionKeys?: string[];
  pin?: string;
  isAuto?: boolean;
  onProgress?: ProgressCallback;
}

export async function createFullBackup(
  options: CreateBackupOptions
): Promise<{ success: boolean; backup?: LocalBackupFileInfo; error?: string; totalRecords?: number }> {
  const { dbInstance, selectedCollectionKeys, pin, onProgress } = options;

  try {
    onProgress?.(1, 4, "Preparing Collections & Preferences...");

    const activeConfigs = BACKUP_COLLECTIONS.filter((c) =>
      !selectedCollectionKeys || selectedCollectionKeys.includes(c.key)
    );

    // Collect safe AsyncStorage values (avoid auth session tokens)
    const asyncStorageData: Record<string, string | null> = {};
    try {
      const allKeys = await AsyncStorage.getAllKeys();
      const safeKeys = allKeys.filter(
        (k) =>
          !k.startsWith("data_mgmt_activity_logs") &&
          !k.includes("firebase:authUser") &&
          !k.includes("@firebase_auth") &&
          !k.includes("user_token")
      );
      if (safeKeys.length > 0) {
        const pairs = await AsyncStorage.multiGet(safeKeys);
        pairs.forEach(([k, v]) => {
          asyncStorageData[k] = v;
        });
      }
    } catch (e) {
      console.warn("AsyncStorage export warning:", e);
    }

    const backupData: Record<string, any> = {
      _meta: {
        appVersion: APP_VERSION,
        backupVersion: BACKUP_VERSION,
        createdAt: new Date().toISOString(),
        platform: Platform.OS,
        collectionsCount: activeConfigs.length,
        selectedKeys: activeConfigs.map((c) => c.key),
        collectionSummary: {},
      },
      _asyncStorage: asyncStorageData,
    };

    onProgress?.(2, 4, "Reading Firestore Tables...");
    let totalRecords = 0;

    for (let i = 0; i < activeConfigs.length; i++) {
      const config = activeConfigs[i];
      try {
        const colRef = collection(dbInstance, config.collectionName);
        const snapshot = await getDocsOfflineSafe(colRef);
        const docs: Record<string, any>[] = [];
        snapshot.forEach((d: any) => docs.push({ id: d.id, ...d.data() }));

        backupData[config.key] = docs;
        backupData._meta.collectionSummary[config.key] = docs.length;
        totalRecords += docs.length;
      } catch (_colErr) {
        backupData[config.key] = [];
        backupData._meta.collectionSummary[config.key] = 0;
      }
    }

    backupData._meta.totalRecords = totalRecords;

    onProgress?.(3, 4, "Encrypting & Writing Snapshot to Disk...");
    const dirUri = await ensureBackupDirectoryExists();

    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const timeStr = `${String(now.getHours()).padStart(2, "0")}-${String(now.getMinutes()).padStart(2, "0")}`;
    const filename = `BusinessBackup_${dateStr}_${timeStr}.json`;

    let dataString = JSON.stringify(backupData, null, 2);
    const checksum = generateChecksum(dataString);
    backupData._meta.checksum = checksum;
    dataString = JSON.stringify(backupData, null, 2);

    if (pin) {
      dataString = xorCipher(dataString, pin);
    }

    const fileUri = `${dirUri}${filename}`;
    await FileSystem.writeAsStringAsync(fileUri, dataString, {
      encoding: FileSystem.EncodingType.UTF8,
    });

    // Prune old backups per retention setting
    const retentionLimitStr = await AsyncStorage.getItem(RETENTION_STORAGE_KEY);
    const maxRetention = retentionLimitStr ? parseInt(retentionLimitStr, 10) : DEFAULT_RETENTION_MAX;
    await pruneLocalBackups(maxRetention);

    const fileInfo = (await FileSystem.getInfoAsync(fileUri)) as any;
    const backupResult: LocalBackupFileInfo = {
      name: filename,
      uri: fileUri,
      size: fileInfo.size || dataString.length,
      modificationTime: fileInfo.modificationTime ? fileInfo.modificationTime * 1000 : Date.now(),
    };

    onProgress?.(4, 4, "Backup Completed Successfully ✔");
    await logBackupActivity(
      "export",
      "Created Full Backup",
      `Exported ${totalRecords} records across ${activeConfigs.length} collections`,
      totalRecords
    );

    return { success: true, backup: backupResult, totalRecords };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to create database backup." };
  }
}

// ─── CSV Export Engine ──────────────────────────────────────────────────────

export async function exportCollectionsToCSV(
  dbInstance: any,
  selectedKeys?: string[],
  onProgress?: ProgressCallback
): Promise<{ success: boolean; file?: LocalBackupFileInfo; error?: string; totalRecords?: number }> {
  try {
    onProgress?.(1, 3, "Gathering Tables for Spreadsheet...");
    const activeConfigs = BACKUP_COLLECTIONS.filter((c) =>
      !selectedKeys || selectedKeys.includes(c.key)
    );

    let csvContent = "";
    let totalRecords = 0;

    for (let i = 0; i < activeConfigs.length; i++) {
      const config = activeConfigs[i];
      onProgress?.(2, 3, `Exporting ${config.label} (${i + 1}/${activeConfigs.length})...`);

      const snap = await getDocsOfflineSafe(collection(dbInstance, config.collectionName));
      if (snap.empty) continue;

      const docs: Record<string, any>[] = [];
      snap.forEach((d: any) => docs.push({ id: d.id, ...d.data() }));
      totalRecords += docs.length;

      const allKeys = new Set<string>();
      docs.forEach((d) => Object.keys(d).forEach((k) => allKeys.add(k)));
      const headers = Array.from(allKeys);

      csvContent += `\n=== TABLE: ${config.label} (${config.collectionName}) ===\n`;
      csvContent += headers.map((h) => `"${h.replace(/"/g, '""')}"`).join(",") + "\n";
      docs.forEach((d) => {
        const row = headers.map((h) => {
          const val = d[h];
          if (val === null || val === undefined) return "";
          const str = typeof val === "object" ? JSON.stringify(val) : String(val);
          return `"${str.replace(/"/g, '""')}"`;
        });
        csvContent += row.join(",") + "\n";
      });
    }

    onProgress?.(3, 3, "Saving CSV Spreadsheet...");
    const dirUri = await ensureBackupDirectoryExists();
    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const timeStr = `${String(now.getHours()).padStart(2, "0")}-${String(now.getMinutes()).padStart(2, "0")}`;
    const filename = `BusinessReport_${dateStr}_${timeStr}.csv`;

    const fileUri = `${dirUri}${filename}`;
    await FileSystem.writeAsStringAsync(fileUri, csvContent, {
      encoding: FileSystem.EncodingType.UTF8,
    });

    const fileInfo = (await FileSystem.getInfoAsync(fileUri)) as any;
    const fileResult: LocalBackupFileInfo = {
      name: filename,
      uri: fileUri,
      size: fileInfo.size || csvContent.length,
      modificationTime: fileInfo.modificationTime ? fileInfo.modificationTime * 1000 : Date.now(),
    };

    await logBackupActivity(
      "export",
      "Exported CSV Report",
      `Exported ${totalRecords} records across ${activeConfigs.length} collections`,
      totalRecords
    );

    return { success: true, file: fileResult, totalRecords };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to export CSV report." };
  }
}

// ─── Validation & Parsing Engine ────────────────────────────────────────────

export function validateBackupContent(rawContent: string, pin?: string): BackupValidationResult {
  try {
    let content = rawContent;
    if (pin) {
      content = xorCipher(content, pin);
    }

    let parsed: any;
    try {
      parsed = JSON.parse(content);
    } catch {
      return {
        valid: false,
        message: "File is not a valid JSON database backup or PIN is incorrect.",
        collectionsFound: [],
        totalRecords: 0,
        checksumStatus: "mismatch",
      };
    }

    if (!parsed || typeof parsed !== "object") {
      return {
        valid: false,
        message: "Invalid backup format.",
        collectionsFound: [],
        totalRecords: 0,
        checksumStatus: "mismatch",
      };
    }

    // Find all collections that exist in the file
    const collectionsFound: string[] = [];
    let totalRecords = 0;

    BACKUP_COLLECTIONS.forEach((c) => {
      const records = parsed[c.key] || parsed[c.collectionName];
      if (Array.isArray(records) && records.length > 0) {
        collectionsFound.push(c.key);
        totalRecords += records.length;
      }
    });

    if (collectionsFound.length === 0) {
      return {
        valid: false,
        message: "No recognized database tables found in this file.",
        collectionsFound: [],
        totalRecords: 0,
        checksumStatus: "mismatch",
      };
    }

    // Checksum verification
    let checksumStatus: "match" | "mismatch" | "legacy_missing" = "legacy_missing";
    if (parsed._meta && parsed._meta.checksum) {
      const savedChecksum = parsed._meta.checksum;
      const copy = { ...parsed };
      delete copy._meta.checksum;
      const recomputed = generateChecksum(JSON.stringify(copy, null, 2));

      if (recomputed === savedChecksum) {
        checksumStatus = "match";
      } else {
        // Try without null, 2 formatting
        const recomputedCompact = generateChecksum(JSON.stringify(copy));
        if (recomputedCompact === savedChecksum) {
          checksumStatus = "match";
        } else {
          checksumStatus = "mismatch";
        }
      }
    }

    return {
      valid: true,
      message: "",
      collectionsFound,
      totalRecords,
      checksumStatus,
      appVersion: parsed._meta?.appVersion,
      backupVersion: parsed._meta?.backupVersion,
      createdAt: parsed._meta?.createdAt,
      parsedData: parsed,
    };
  } catch (err: any) {
    return {
      valid: false,
      message: err?.message || "Failed to parse backup content.",
      collectionsFound: [],
      totalRecords: 0,
      checksumStatus: "mismatch",
    };
  }
}

// ─── Restore Engine ─────────────────────────────────────────────────────────

export interface RestoreOptions {
  dbInstance: any;
  backupData: any;
  mode: "merge" | "replace";
  selectedCollectionKeys: string[];
  onProgress?: ProgressCallback;
}

export async function restoreBackupData(
  options: RestoreOptions
): Promise<{ success: boolean; totalRestored: number; error?: string }> {
  const { dbInstance, backupData, mode, selectedCollectionKeys, onProgress } = options;

  try {
    onProgress?.(1, 4, "Preparing Collections for Restoration...");

    const targetConfigs = BACKUP_COLLECTIONS.filter(
      (c) =>
        selectedCollectionKeys.includes(c.key) &&
        ((backupData[c.key] && Array.isArray(backupData[c.key])) ||
          (backupData[c.collectionName] && Array.isArray(backupData[c.collectionName])))
    );

    if (targetConfigs.length === 0) {
      return { success: false, totalRestored: 0, error: "No matching collections selected." };
    }

    // If replace mode, clear existing collections
    if (mode === "replace") {
      onProgress?.(2, 4, "Wiping Selected Collections for Clean Replace...");
      for (const config of targetConfigs) {
        const snap = await getDocsOfflineSafe(collection(dbInstance, config.collectionName));
        if (!snap.empty) {
          const batchLimit = 500;
          const allDocs = snap.docs;
          for (let i = 0; i < allDocs.length; i += batchLimit) {
            const batch = writeBatch(dbInstance);
            allDocs.slice(i, i + batchLimit).forEach((d: any) => batch.delete(d.ref));
            await batch.commit();
          }
        }
      }
    }

    onProgress?.(3, 4, "Restoring Records into Firestore...");
    let totalRestored = 0;

    for (let i = 0; i < targetConfigs.length; i++) {
      const config = targetConfigs[i];
      const records = backupData[config.key] || backupData[config.collectionName];
      if (!records || records.length === 0) continue;

      onProgress?.(
        3,
        4,
        `Restoring ${config.label} (${i + 1}/${targetConfigs.length})...`
      );

      const batchLimit = 500;
      for (let j = 0; j < records.length; j += batchLimit) {
        const batch = writeBatch(dbInstance);
        const chunk = records.slice(j, j + batchLimit);

        chunk.forEach((record: any) => {
          const { id, _docId, ...rest } = record;
          const docId = id || _docId;
          const docRef = docId
            ? doc(dbInstance, config.collectionName, String(docId))
            : doc(collection(dbInstance, config.collectionName));
          const cleaned = convertDates(rest);
          batch.set(docRef, cleaned, { merge: mode === "merge" });
          totalRestored++;
        });

        await batch.commit();
      }
    }

    // Safely restore AsyncStorage values if present
    if (backupData._asyncStorage && typeof backupData._asyncStorage === "object") {
      const pairs: [string, string][] = [];
      for (const [k, v] of Object.entries(backupData._asyncStorage)) {
        if (
          v !== null &&
          typeof v === "string" &&
          !k.startsWith("data_mgmt_activity_logs") &&
          !k.includes("firebase:authUser") &&
          !k.includes("@firebase_auth")
        ) {
          pairs.push([k, v]);
        }
      }
      if (pairs.length > 0) {
        try {
          await AsyncStorage.multiSet(pairs);
        } catch (_e) {
          // ignore
        }
      }
    }

    onProgress?.(4, 4, "Restoration Complete ✔");
    await logBackupActivity(
      "import",
      `Restored Backup (${mode === "replace" ? "Clean Replace" : "Smart Merge"})`,
      `Restored ${totalRestored} documents across ${targetConfigs.length} collections`,
      totalRestored
    );

    return { success: true, totalRestored };
  } catch (err: any) {
    return { success: false, totalRestored: 0, error: err?.message || "Restoration failed." };
  }
}

// ─── Firebase Storage Cloud Operations ──────────────────────────────────────

export async function uploadBackupToCloud(
  localFileUri: string,
  fileName: string,
  userId: string
): Promise<{ success: boolean; cloudPath?: string; error?: string }> {
  try {
    const content = await FileSystem.readAsStringAsync(localFileUri, {
      encoding: FileSystem.EncodingType.UTF8,
    });
    const cloudPath = `backups/${userId}/${fileName}`;
    const storageRef = ref(storage, cloudPath);

    await uploadString(storageRef, content, "raw", {
      contentType: fileName.endsWith(".csv") ? "text/csv" : "application/json",
    });

    await logBackupActivity("export", "Cloud Backup Sync", `Uploaded "${fileName}" to Firebase Storage`);
    return { success: true, cloudPath };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to upload to Firebase Storage." };
  }
}

export async function listCloudBackups(userId: string): Promise<CloudBackupFileInfo[]> {
  try {
    const listRef = ref(storage, `backups/${userId}`);
    const res = await listAll(listRef);
    const result: CloudBackupFileInfo[] = [];

    for (const itemRef of res.items) {
      try {
        const meta = await getMetadata(itemRef);
        result.push({
          name: itemRef.name,
          fullPath: itemRef.fullPath,
          size: meta.size || 0,
          timeCreated: meta.timeCreated,
          updated: meta.updated,
        });
      } catch {
        result.push({
          name: itemRef.name,
          fullPath: itemRef.fullPath,
          size: 0,
          timeCreated: new Date().toISOString(),
          updated: new Date().toISOString(),
        });
      }
    }

    result.sort(
      (a, b) => new Date(b.timeCreated).getTime() - new Date(a.timeCreated).getTime()
    );
    return result;
  } catch (_e) {
    return [];
  }
}

export async function downloadCloudBackup(
  cloudPath: string,
  fileName: string
): Promise<{ success: boolean; localUri?: string; error?: string }> {
  try {
    const storageRef = ref(storage, cloudPath);
    const downloadUrl = await getDownloadURL(storageRef);
    const dirUri = await ensureBackupDirectoryExists();
    const localUri = `${dirUri}${fileName}`;

    const res = await fetch(downloadUrl);
    if (!res.ok) throw new Error(`Download failed with status ${res.status}`);
    const content = await res.text();

    await FileSystem.writeAsStringAsync(localUri, content, {
      encoding: FileSystem.EncodingType.UTF8,
    });

    return { success: true, localUri };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to download cloud backup." };
  }
}

export async function deleteCloudBackup(
  cloudPath: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const storageRef = ref(storage, cloudPath);
    await deleteObject(storageRef);
    await logBackupActivity("cleanup", "Deleted Cloud Backup", `Removed remote file "${cloudPath}"`);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to delete cloud backup." };
  }
}

// ─── Legacy Backward Compatibility Layer ────────────────────────────────────

/**
 * Legacy API compatibility for `app/_layout.jsx` and older callers.
 */
export async function createDatabaseBackup(
  dbInstance: any,
  config: { projectId: string; projectName?: string }
): Promise<{ success: boolean; backup?: BackupRecord; error?: string }> {
  try {
    const res = await createFullBackup({
      dbInstance,
      isAuto: true,
    });

    if (!res.success || !res.backup) {
      return { success: false, error: res.error || "Failed to create database backup." };
    }

    const legacyRecord: BackupRecord = {
      id: `backup_${Date.now()}`,
      projectId: config.projectId,
      projectName: config.projectName || config.projectId,
      timestamp: formatDate(res.backup.modificationTime) + " " + formatTime(res.backup.modificationTime),
      fileName: res.backup.name,
      fileUri: res.backup.uri,
      fileSize: res.backup.size,
    };

    return { success: true, backup: legacyRecord };
  } catch (e: any) {
    return { success: false, error: e?.message || "Legacy backup execution error." };
  }
}

export async function loadBackupsList(): Promise<BackupRecord[]> {
  const localList = await listLocalBackups();
  return localList.map((f) => ({
    id: f.name,
    projectId: "hollow-block-app",
    projectName: "Hollow Block App",
    timestamp: formatDate(f.modificationTime) + " " + formatTime(f.modificationTime),
    fileName: f.name,
    fileUri: f.uri,
    fileSize: f.size,
  }));
}

export async function deleteBackupFile(id: string): Promise<boolean> {
  const localList = await listLocalBackups();
  const target = localList.find((f) => f.name === id || f.uri.includes(id));
  if (target) {
    return deleteLocalBackupFile(target.uri);
  }
  return false;
}

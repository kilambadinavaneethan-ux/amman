import AsyncStorage from '@react-native-async-storage/async-storage';
import { EncodingType, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { Alert, Platform } from 'react-native';
import { roundCurrency } from '../../../utils/currency';
import { getAttendanceWage } from '../../../utils/ledgerCalculations';
import { db, normalizeDateValue } from '../../config/firebase';
import {
  formatCurrency,
  formatCurrencyCompact,
  formatDate,
  formatDateShort,
  getDateRangeForPeriod,
  type ReportPeriod,
} from './salesReportService';

export {
  formatCurrency,
  formatCurrencyCompact,
  formatDate,
  formatDateShort,
  getDateRangeForPeriod,
  type ReportPeriod,
};

export type ProductionLogSourceFilter =
  | 'all'
  | 'stock_output'
  | 'worker_shifts'
  | 'material_used'
  | 'wastage';

export type ProductionTrendGranularity = 'day' | 'month' | 'quarter' | 'year';

export interface ProductionReportFilter {
  period: ReportPeriod;
  customStartDate?: Date | null;
  customEndDate?: Date | null;
  searchQuery?: string;
  sourceFilter?: ProductionLogSourceFilter;
  productId?: string;
}

export interface ProductionReportConfig {
  monthlyUnitTarget: number;
  defaultPeriod: ReportPeriod;
  includeWastageInReports: boolean;
  includeTimeBasedLaborInCost: boolean;
  customFooterNote: string;
}

export const DEFAULT_PRODUCTION_REPORT_CONFIG: ProductionReportConfig = {
  monthlyUnitTarget: 50000,
  defaultPeriod: 'this_month',
  includeWastageInReports: true,
  includeTimeBasedLaborInCost: false,
  customFooterNote:
    'Production output, raw material usage, and worker shifts reconciled from operational logs.',
};

const STORAGE_KEY_PRODUCTION_CONFIG = '@production_report_config_v1';

export interface ProductionMetrics {
  netUnitsProduced: number;
  grossUnitsAdded: number;
  rollbackUnits: number;
  totalBagsProduced: number;
  totalShiftsCount: number;
  activeProductionDays: number;
  avgDailyUnits: number;
  estOutputValue: number;
  totalMaterialCost: number;
  totalMaterialQtyUsed: number;
  directLaborCost: number;
  totalProductionCost: number;
  costPerUnit: number;
  estGrossMargin: number;
  estMarginPercent: number;
  unitsDispatched: number;
  netInventoryDelta: number;
  productionCoverageRatio: number;
  wastageUnitsGenerated: number;
  wastageUnitsReversed: number;
  netWastageUnits: number;
  estWastageValue: number;
  currentFinishedStockUnits: number;
  currentFinishedStockValue: number;
  priorPeriodUnits: number;
  growthPercent: number;
}

export interface ProductProductionSummary {
  itemId: string;
  itemName: string;
  rateType: string;
  unitsPerBag: number;
  grossUnitsAdded: number;
  rollbackUnits: number;
  netUnitsProduced: number;
  bagsEquivalent: number;
  entriesCount: number;
  unitsDispatched: number;
  netBalanceInPeriod: number;
  currentStock: number;
  sellingRate: number;
  costPrice: number;
  estOutputValue: number;
  sharePercent: number;
  status: string;
  slotsCount: number;
  mfgSlotQty: number;
}

export interface WorkerProductionSummary {
  workerId: string;
  workerName: string;
  role: string;
  billingSystem: string;
  bagsProduced: number;
  estUnitsProduced: number;
  shiftCount: number;
  presentCount: number;
  halfDayCount: number;
  autoShiftCount: number;
  overtimeHours: number;
  totalWages: number;
  avgBagsPerShift: number;
  costPerBag: number;
  sharePercent: number;
}

export interface MaterialConsumptionSummary {
  materialId: string;
  materialName: string;
  unit: string;
  qtyConsumed: number;
  autoDeductedQty: number;
  manualUsedQty: number;
  entriesCount: number;
  unitCost: number;
  totalCost: number;
  currentStock: number;
  reorderLevel: number;
  stockStatus: 'healthy' | 'low' | 'out';
  sharePercent: number;
}

export interface WastageProductionSummary {
  itemId: string;
  itemName: string;
  rawMaterialId?: string;
  unit: string;
  unitsAdded: number;
  unitsSoldOrOut: number;
  netUnitsGenerated: number;
  currentStock: number;
  sellingRate: number;
  estRecoveryValue: number;
}

export interface ProductionTrendProductItem {
  itemId: string;
  itemName: string;
  netUnits: number;
  bagsEquivalent: number;
  estValue: number;
  entriesCount: number;
  sharePercent: number;
}

export interface ProductionTrendPoint {
  key: string;
  label: string;
  subLabel: string;
  unitsProduced: number;
  grossUnitsAdded: number;
  rollbackUnits: number;
  bagsProduced: number;
  materialUsedQty: number;
  laborCost: number;
  materialCost: number;
  estOutputValue: number;
  entriesCount: number;
  productSummaries: ProductionTrendProductItem[];
}

export interface UnifiedProductionLog {
  id: string;
  sourceCategory: Exclude<ProductionLogSourceFilter, 'all'>;
  title: string;
  subtitle: string;
  date: Date;
  timestamp: number;
  quantity: number;
  unit: string;
  amount: number;
  isPositive: boolean;
  isRollback?: boolean;
  notes: string;
  createdBy?: string;
  itemId?: string;
  workerId?: string;
  materialId?: string;
  meta?: Record<string, any>;
}

export interface ProductionReportData {
  filter: ProductionReportFilter;
  startDate: Date;
  endDate: Date;
  formattedDateRange: string;
  activeUnitsPerBag: number;
  metrics: ProductionMetrics;
  productSummaries: ProductProductionSummary[];
  workerSummaries: WorkerProductionSummary[];
  materialSummaries: MaterialConsumptionSummary[];
  wastageSummaries: WastageProductionSummary[];
  dailyTrends: ProductionTrendPoint[];
  monthlyTrends: ProductionTrendPoint[];
  quarterlyTrends: ProductionTrendPoint[];
  yearlyTrends: ProductionTrendPoint[];
  unifiedLogs: UnifiedProductionLog[];
}

const PRODUCTION_STOCK_TYPES = new Set([
  'production',
  'production_adjustment',
  'production_rollback',
]);

function roundQty(val: number): number {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 1000) / 1000;
}

function resolveDateSafe(primary: unknown, fallback?: unknown): Date {
  const raw = primary ?? fallback;
  if (!raw) return new Date(0);
  const parsed = normalizeDateValue(raw);
  return isNaN(parsed.getTime()) ? new Date(0) : parsed;
}

function isWastageCatalogItem(item: any): boolean {
  if (!item) return false;
  return Boolean(item.isWastage) || String(item.category || '').trim().toLowerCase() === 'wastage';
}

function isWorkerMirroredStockNote(notes: unknown): boolean {
  const n = String(notes || '').toLowerCase();
  return (
    n.includes('by worker') ||
    n.includes('attendance log edit for worker') ||
    n.includes('production rollback')
  );
}

function resolveSellingRate(item: any): number {
  return Number(item?.sellingRate ?? item?.sellingPrice ?? item?.rate ?? 0);
}

function getBucketDescriptors(d: Date, granularity: ProductionTrendGranularity) {
  const year = d.getFullYear();
  const month = d.getMonth();
  const day = d.getDate();
  const quarter = Math.floor(month / 3) + 1;

  if (granularity === 'day') {
    const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    const subLabel = `${day} ${d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}`;
    return { key, label, subLabel };
  }
  if (granularity === 'month') {
    const key = `${year}-${String(month + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    const subLabel = d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    return { key, label, subLabel };
  }
  if (granularity === 'quarter') {
    const key = `${year}-Q${quarter}`;
    const range =
      quarter === 1 ? 'Jan–Mar' : quarter === 2 ? 'Apr–Jun' : quarter === 3 ? 'Jul–Sep' : 'Oct–Dec';
    const label = `Q${quarter} ${year} (${range})`;
    const subLabel = `Quarter ${quarter} • ${year}`;
    return { key, label, subLabel };
  }
  const key = `${year}`;
  return {
    key,
    label: `Year ${year}`,
    subLabel: `Calendar Year ${year}`,
  };
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  return `"${String(value).replace(/"/g, '""')}"`;
}

/**
 * Computes comprehensive Production Report metrics, rankings, trends, and unified logs
 * from Firestore item_stock_logs, workerAttendance, raw_material_logs, items, and orders.
 */
export function computeProductionReportData(params: {
  items: any[];
  itemStockLogs: any[];
  workers: any[];
  workerAttendance: any[];
  rawMaterialLogs: any[];
  orders: any[];
  filter: ProductionReportFilter;
  config?: ProductionReportConfig;
}): ProductionReportData {
  const {
    items = [],
    itemStockLogs = [],
    workers = [],
    workerAttendance = [],
    rawMaterialLogs = [],
    orders = [],
    filter,
    config = DEFAULT_PRODUCTION_REPORT_CONFIG,
  } = params;

  const { startDate, endDate, priorStartDate, priorEndDate } = getDateRangeForPeriod(
    filter.period,
    filter.customStartDate,
    filter.customEndDate
  );

  const startMs = startDate.getTime();
  const endMs = endDate.getTime();
  const priorStartMs = priorStartDate.getTime();
  const priorEndMs = priorEndDate.getTime();

  // Build item and worker lookup maps
  const itemById: Record<string, any> = {};
  const itemByNameLower: Record<string, any> = {};
  const finishedProducts: any[] = [];
  const rawMaterials: any[] = [];
  const wastageItems: any[] = [];

  items.forEach((itm) => {
    if (!itm) return;
    if (itm.id) itemById[String(itm.id)] = itm;
    if (itm.itemName) itemByNameLower[String(itm.itemName).trim().toLowerCase()] = itm;

    if (itm.itemType === 'raw_material') {
      rawMaterials.push(itm);
    } else if (isWastageCatalogItem(itm)) {
      wastageItems.push(itm);
    } else {
      finishedProducts.push(itm);
    }
  });

  const activeFinishedProduct =
    finishedProducts.find((p) => (p.status || 'Active') === 'Active') || finishedProducts[0] || null;
  const activeUnitsPerBag =
    Number(activeFinishedProduct?.unitsPerBag) > 0
      ? Number(activeFinishedProduct.unitsPerBag)
      : 50;

  const workerById: Record<string, any> = {};
  workers.forEach((w) => {
    if (w?.id) workerById[String(w.id)] = w;
  });

  const resolveCatalogItem = (itemId?: unknown, itemName?: unknown) => {
    if (itemId && itemById[String(itemId)]) return itemById[String(itemId)];
    if (itemName) {
      const found = itemByNameLower[String(itemName).trim().toLowerCase()];
      if (found) return found;
    }
    return null;
  };

  // Current finished goods stock snapshot
  let currentFinishedStockUnits = 0;
  let currentFinishedStockValue = 0;
  finishedProducts.forEach((p) => {
    const stock = Number(p.openingStock !== undefined ? p.openingStock : p.stock || 0);
    const rate = resolveSellingRate(p);
    currentFinishedStockUnits += stock;
    currentFinishedStockValue += stock * rate;
  });

  // Initialize trend bucket maps for all 4 granularities
  type MutableTrendBucket = ProductionTrendPoint & {
    _prodMap: Record<string, ProductionTrendProductItem>;
  };

  const trendMaps: Record<ProductionTrendGranularity, Record<string, MutableTrendBucket>> = {
    day: {},
    month: {},
    quarter: {},
    year: {},
  };

  const ensureTrendBucket = (
    granularity: ProductionTrendGranularity,
    d: Date
  ): MutableTrendBucket => {
    const { key, label, subLabel } = getBucketDescriptors(d, granularity);
    const map = trendMaps[granularity];
    if (!map[key]) {
      map[key] = {
        key,
        label,
        subLabel,
        unitsProduced: 0,
        grossUnitsAdded: 0,
        rollbackUnits: 0,
        bagsProduced: 0,
        materialUsedQty: 0,
        laborCost: 0,
        materialCost: 0,
        estOutputValue: 0,
        entriesCount: 0,
        productSummaries: [],
        _prodMap: {},
      };
    }
    return map[key];
  };

  // Accumulators
  let priorPeriodUnits = 0;
  let netUnitsProduced = 0;
  let grossUnitsAdded = 0;
  let rollbackUnits = 0;
  let estOutputValue = 0;
  let wastageUnitsGenerated = 0;
  let wastageUnitsReversed = 0;

  const activeDayKeys = new Set<string>();
  const workerStockLoggedDayKeys = new Set<string>();
  const productMap: Record<string, ProductProductionSummary> = {};
  const wastageMap: Record<string, WastageProductionSummary> = {};
  const unifiedLogs: UnifiedProductionLog[] = [];

  // Seed productMap with finished products that have catalog presence or production activity
  const ensureProductSummary = (itemId: string, fallbackName: string, catalogItem?: any) => {
    if (!productMap[itemId]) {
      const cat = catalogItem || resolveCatalogItem(itemId, fallbackName);
      const uPerBag = Number(cat?.unitsPerBag) > 0 ? Number(cat.unitsPerBag) : 50;
      const slots = Array.isArray(cat?.openingStockSlots) ? cat.openingStockSlots : [];
      const mfgSlot = slots.length > 1 ? slots[slots.length - 1] : null;
      const currentStock = Number(cat?.openingStock !== undefined ? cat.openingStock : cat?.stock || 0);
      const sellingRate = resolveSellingRate(cat);
      const costPrice = Number(cat?.costPrice ?? 0);

      productMap[itemId] = {
        itemId,
        itemName: cat?.itemName || fallbackName || 'Product Item',
        rateType: cat?.rateType || 'piece',
        unitsPerBag: uPerBag,
        grossUnitsAdded: 0,
        rollbackUnits: 0,
        netUnitsProduced: 0,
        bagsEquivalent: 0,
        entriesCount: 0,
        unitsDispatched: 0,
        netBalanceInPeriod: 0,
        currentStock,
        sellingRate,
        costPrice,
        estOutputValue: 0,
        sharePercent: 0,
        status: cat?.status || 'Active',
        slotsCount: slots.length,
        mfgSlotQty: Number(mfgSlot?.quantity || 0),
      };
    }
    return productMap[itemId];
  };

  const recordProductionOutput = (entry: {
    dt: Date;
    ms: number;
    delta: number;
    itemId: string;
    itemName: string;
    sellingRate: number;
    unitsPerBag: number;
    catalogItem?: any;
  }) => {
    const { dt, ms, delta, itemId, itemName, sellingRate, unitsPerBag, catalogItem } = entry;
    if (delta === 0) return;

    if (filter.period !== 'all_time' && ms >= priorStartMs && ms <= priorEndMs) {
      priorPeriodUnits = roundQty(priorPeriodUnits + delta);
    }

    if (ms < startMs || ms > endMs) return;

    const entryValue = roundCurrency(delta * sellingRate);

    netUnitsProduced = roundQty(netUnitsProduced + delta);
    estOutputValue = roundCurrency(estOutputValue + entryValue);
    if (delta > 0) {
      grossUnitsAdded = roundQty(grossUnitsAdded + delta);
    } else {
      rollbackUnits = roundQty(rollbackUnits + Math.abs(delta));
    }

    const dayKey = getBucketDescriptors(dt, 'day').key;
    activeDayKeys.add(dayKey);

    const prod = ensureProductSummary(itemId, itemName, catalogItem);
    prod.netUnitsProduced = roundQty(prod.netUnitsProduced + delta);
    if (delta > 0) {
      prod.grossUnitsAdded = roundQty(prod.grossUnitsAdded + delta);
    } else {
      prod.rollbackUnits = roundQty(prod.rollbackUnits + Math.abs(delta));
    }
    prod.entriesCount += 1;
    prod.estOutputValue = roundCurrency(prod.estOutputValue + entryValue);
    prod.bagsEquivalent = roundQty(prod.netUnitsProduced / prod.unitsPerBag);

    (['day', 'month', 'quarter', 'year'] as ProductionTrendGranularity[]).forEach((g) => {
      const bucket = ensureTrendBucket(g, dt);
      bucket.unitsProduced = roundQty(bucket.unitsProduced + delta);
      if (delta > 0) {
        bucket.grossUnitsAdded = roundQty(bucket.grossUnitsAdded + delta);
      } else {
        bucket.rollbackUnits = roundQty(bucket.rollbackUnits + Math.abs(delta));
      }
      bucket.estOutputValue = roundCurrency(bucket.estOutputValue + entryValue);
      bucket.entriesCount += 1;

      if (!bucket._prodMap[itemId]) {
        bucket._prodMap[itemId] = {
          itemId,
          itemName,
          netUnits: 0,
          bagsEquivalent: 0,
          estValue: 0,
          entriesCount: 0,
          sharePercent: 0,
        };
      }
      bucket._prodMap[itemId].netUnits = roundQty(bucket._prodMap[itemId].netUnits + delta);
      bucket._prodMap[itemId].bagsEquivalent = roundQty(
        bucket._prodMap[itemId].netUnits / unitsPerBag
      );
      bucket._prodMap[itemId].estValue = roundCurrency(
        bucket._prodMap[itemId].estValue + entryValue
      );
      bucket._prodMap[itemId].entriesCount += 1;
    });
  };

  const ensureWastageSummary = (itemId: string, fallbackName: string, catalogItem?: any) => {
    if (!wastageMap[itemId]) {
      const cat = catalogItem || resolveCatalogItem(itemId, fallbackName);
      const currentStock = Number(cat?.openingStock !== undefined ? cat.openingStock : cat?.stock || 0);
      const sellingRate = Number(cat?.sellingRate ?? cat?.sellingPrice ?? 0);
      wastageMap[itemId] = {
        itemId,
        itemName: cat?.itemName || fallbackName || 'Wastage Item',
        rawMaterialId: cat?.rawMaterialId,
        unit: cat?.rateType || 'bag',
        unitsAdded: 0,
        unitsSoldOrOut: 0,
        netUnitsGenerated: 0,
        currentStock,
        sellingRate,
        estRecoveryValue: 0,
      };
    }
    return wastageMap[itemId];
  };

  // Pre-seed wastage items so existing wastage stock shows cleanly if active
  wastageItems.forEach((w) => {
    if (w.status !== 'Inactive' || Number(w.openingStock || 0) > 0) {
      ensureWastageSummary(String(w.id), w.itemName, w);
    }
  });

  // 1. Process item_stock_logs (production outputs, adjustments, rollbacks, and wastage)
  itemStockLogs.forEach((log) => {
    if (!log) return;
    const dt = resolveDateSafe(log.date, log.createdAt);
    const ms = dt.getTime();
    if (!ms) return;

    const logType = String(log.type || '').toLowerCase();
    const catItem = resolveCatalogItem(log.itemId, log.itemName);
    const isWastageLog =
      logType === 'wastage_in' ||
      logType === 'wastage_out' ||
      isWastageCatalogItem(catItem);

    const isRawLog =
      String(log.itemType || catItem?.itemType || '').toLowerCase() === 'raw_material';

    if (isRawLog) return;

    if (PRODUCTION_STOCK_TYPES.has(logType) && !isWastageLog) {
      if (filter.productId && String(log.itemId || '') !== filter.productId) {
        return;
      }

      const delta = roundQty(Number(log.quantity || 0));
      if (delta === 0) return;

      const dayKey = getBucketDescriptors(dt, 'day').key;
      if (isWorkerMirroredStockNote(log.notes)) {
        workerStockLoggedDayKeys.add(dayKey);
      }

      const itemId = String(log.itemId || catItem?.id || log.itemName || 'unknown_product');
      const itemName = String(catItem?.itemName || log.itemName || 'Product');
      const sellingRate = resolveSellingRate(catItem);
      const uPerBag = Number(catItem?.unitsPerBag) > 0 ? Number(catItem.unitsPerBag) : 50;

      recordProductionOutput({
        dt,
        ms,
        delta,
        itemId,
        itemName,
        sellingRate,
        unitsPerBag: uPerBag,
        catalogItem: catItem,
      });

      if (ms < startMs || ms > endMs) return;

      const entryValue = roundCurrency(delta * sellingRate);
      const isRollback = logType === 'production_rollback' || delta < 0;
      const labelPrefix =
        logType === 'production_rollback'
          ? 'Production Rollback'
          : logType === 'production_adjustment'
            ? 'Production Adjustment'
            : 'Production Output';

      unifiedLogs.push({
        id: `stk-${log.id || `${itemId}-${ms}`}`,
        sourceCategory: 'stock_output',
        title: `${itemName} — ${labelPrefix}`,
        subtitle: `Stock: ${Number(log.previousStock ?? 0).toLocaleString('en-IN')} → ${Number(log.newStock ?? 0).toLocaleString('en-IN')} ${catItem?.rateType || 'units'}`,
        date: dt,
        timestamp: ms,
        quantity: delta,
        unit: catItem?.rateType || 'units',
        amount: Math.abs(entryValue),
        isPositive: delta >= 0,
        isRollback,
        notes: String(log.notes || '').trim(),
        createdBy: log.createdBy ? String(log.createdBy) : undefined,
        itemId,
        meta: {
          rawLog: log,
          previousStock: Number(log.previousStock ?? 0),
          newStock: Number(log.newStock ?? 0),
          logType,
        },
      });
    } else if (isWastageLog && (logType === 'wastage_in' || logType === 'wastage_out')) {
      if (ms < startMs || ms > endMs) return;

      const absQty = roundQty(Math.abs(Number(log.quantity || 0)));
      if (absQty === 0) return;

      const itemId = String(log.itemId || catItem?.id || log.itemName || 'wastage_item');
      const itemName = String(catItem?.itemName || log.itemName || 'Wastage');
      const sellingRate = Number(catItem?.sellingRate ?? catItem?.sellingPrice ?? 0);
      const isIn = logType === 'wastage_in';

      if (isIn) {
        wastageUnitsGenerated = roundQty(wastageUnitsGenerated + absQty);
      } else {
        wastageUnitsReversed = roundQty(wastageUnitsReversed + absQty);
      }

      const wSum = ensureWastageSummary(itemId, itemName, catItem);
      if (isIn) {
        wSum.unitsAdded = roundQty(wSum.unitsAdded + absQty);
      } else {
        wSum.unitsSoldOrOut = roundQty(wSum.unitsSoldOrOut + absQty);
      }
      wSum.netUnitsGenerated = roundQty(wSum.unitsAdded - wSum.unitsSoldOrOut);
      wSum.estRecoveryValue = roundCurrency(
        Math.max(0, wSum.netUnitsGenerated) * wSum.sellingRate
      );

      unifiedLogs.push({
        id: `wst-${log.id || `${itemId}-${ms}`}`,
        sourceCategory: 'wastage',
        title: `${itemName} — ${isIn ? 'Wastage Generated' : 'Wastage Adjusted'}`,
        subtitle: `Stock: ${Number(log.previousStock ?? 0)} → ${Number(log.newStock ?? 0)} ${wSum.unit}`,
        date: dt,
        timestamp: ms,
        quantity: isIn ? absQty : -absQty,
        unit: wSum.unit,
        amount: roundCurrency(absQty * sellingRate),
        isPositive: isIn,
        isRollback: !isIn,
        notes: String(log.notes || '').trim(),
        itemId,
        meta: { rawLog: log, logType },
      });
    }
  });

  // 2. Process orders to compute dispatched units per product in the same timeframe
  let unitsDispatched = 0;
  orders.forEach((o) => {
    if (!o) return;
    const statusLower = String(o.status || '').toLowerCase();
    if (statusLower === 'cancelled' || o.isCancelled) return;

    const dt = resolveDateSafe(o.orderedDate, o.createdAt || o.date);
    const ms = dt.getTime();
    if (!ms || ms < startMs || ms > endMs) return;

    const orderItems: any[] =
      Array.isArray(o.items) && o.items.length > 0
        ? o.items
        : o.itemId || o.itemName
          ? [{ itemId: o.itemId, itemName: o.itemName, quantity: o.quantity || 0 }]
          : [];

    orderItems.forEach((itm) => {
      const cat = resolveCatalogItem(itm.itemId || itm.id, itm.itemName || itm.name);
      if (cat && (cat.itemType === 'raw_material' || isWastageCatalogItem(cat))) return;

      const itemId = String(itm.itemId || itm.id || cat?.id || itm.itemName || itm.name || '');
      if (filter.productId && itemId !== filter.productId) return;

      const qty = roundQty(Number(itm.quantity ?? itm.qty ?? 0));
      if (qty <= 0) return;

      unitsDispatched = roundQty(unitsDispatched + qty);

      if (itemId) {
        const prod = ensureProductSummary(
          itemId,
          String(itm.itemName || itm.name || cat?.itemName || 'Product'),
          cat
        );
        prod.unitsDispatched = roundQty(prod.unitsDispatched + qty);
      }
    });
  });

  // 3. Process workerAttendance for worker productivity, bags produced, and direct labor cost
  let totalBagsProduced = 0;
  let totalShiftsCount = 0;
  let directLaborCost = 0;
  const workerMap: Record<string, WorkerProductionSummary> = {};
  const fallbackProductId = String(activeFinishedProduct?.id || 'finished_production');
  const fallbackProductName = String(
    activeFinishedProduct?.itemName || 'Finished Production'
  );
  const fallbackSellingRate = resolveSellingRate(activeFinishedProduct);

  workerAttendance.forEach((att) => {
    if (!att || att.status === 'absent') return;
    const dt = resolveDateSafe(att.createdAt, att.date);
    const ms = dt.getTime();
    if (!ms) return;

    const bags = roundQty(Number(att.piecesProduced || 0));
    const dayKey = getBucketDescriptors(dt, 'day').key;
    const shouldDeriveUnitsFromAttendance =
      bags > 0 &&
      !workerStockLoggedDayKeys.has(dayKey) &&
      (!filter.productId || fallbackProductId === filter.productId);

    if (shouldDeriveUnitsFromAttendance) {
      recordProductionOutput({
        dt,
        ms,
        delta: roundQty(bags * activeUnitsPerBag),
        itemId: fallbackProductId,
        itemName: fallbackProductName,
        sellingRate: fallbackSellingRate,
        unitsPerBag: activeUnitsPerBag,
        catalogItem: activeFinishedProduct,
      });
    }

    if (ms < startMs || ms > endMs) return;

    const workerId = String(att.workerId || 'unknown_worker');
    const worker = workerById[workerId];
    const billingSystem = String(
      att.billingSystem || worker?.billingSystem || 'Time-Based'
    );
    const otHours = Number(att.overtimeHours || 0);
    const wage = roundCurrency(getAttendanceWage(att, worker));

    const isPieceRateShift = billingSystem === 'Piece-Rate' || bags > 0;
    const countsForLaborCost =
      config.includeTimeBasedLaborInCost || isPieceRateShift;

    if (countsForLaborCost) {
      directLaborCost = roundCurrency(directLaborCost + wage);
    }

    // Track workers who produced bags or are Piece-Rate (plus time-based if setting enabled)
    if (!isPieceRateShift && !config.includeTimeBasedLaborInCost) {
      return;
    }

    totalBagsProduced = roundQty(totalBagsProduced + bags);
    totalShiftsCount += 1;
    activeDayKeys.add(dayKey);

    if (!workerMap[workerId]) {
      workerMap[workerId] = {
        workerId,
        workerName: worker?.name || att.workerName || 'Worker',
        role: worker?.role || 'Production Worker',
        billingSystem,
        bagsProduced: 0,
        estUnitsProduced: 0,
        shiftCount: 0,
        presentCount: 0,
        halfDayCount: 0,
        autoShiftCount: 0,
        overtimeHours: 0,
        totalWages: 0,
        avgBagsPerShift: 0,
        costPerBag: 0,
        sharePercent: 0,
      };
    }

    const ws = workerMap[workerId];
    ws.bagsProduced = roundQty(ws.bagsProduced + bags);
    ws.estUnitsProduced = roundQty(ws.bagsProduced * activeUnitsPerBag);
    ws.shiftCount += 1;
    if (att.status === 'half-day') ws.halfDayCount += 1;
    else ws.presentCount += 1;
    if (att.createdAutomatically) ws.autoShiftCount += 1;
    ws.overtimeHours = roundQty(ws.overtimeHours + otHours);
    ws.totalWages = roundCurrency(ws.totalWages + wage);
    ws.avgBagsPerShift = ws.shiftCount > 0 ? roundQty(ws.bagsProduced / ws.shiftCount) : 0;
    ws.costPerBag = ws.bagsProduced > 0 ? roundCurrency(ws.totalWages / ws.bagsProduced) : 0;

    // Trend updates for bags & labor cost
    (['day', 'month', 'quarter', 'year'] as ProductionTrendGranularity[]).forEach((g) => {
      const bucket = ensureTrendBucket(g, dt);
      bucket.bagsProduced = roundQty(bucket.bagsProduced + bags);
      if (countsForLaborCost) {
        bucket.laborCost = roundCurrency(bucket.laborCost + wage);
      }
    });

    unifiedLogs.push({
      id: `att-${att.id || `${workerId}-${ms}`}`,
      sourceCategory: 'worker_shifts',
      title: `${ws.workerName} — ${bags > 0 ? `${bags} bag(s) produced` : att.status === 'half-day' ? 'Half-Day Shift' : 'Present Shift'}`,
      subtitle: `${billingSystem}${att.createdAutomatically ? ' • Auto' : ''} • Est. ${roundQty(bags * activeUnitsPerBag).toLocaleString('en-IN')} units`,
      date: dt,
      timestamp: ms,
      quantity: bags,
      unit: 'bags',
      amount: wage,
      isPositive: true,
      notes: String(att.notes || '').trim(),
      workerId,
      meta: {
        rawAttendance: att,
        status: att.status,
        overtimeHours: otHours,
        estUnits: roundQty(bags * activeUnitsPerBag),
      },
    });
  });

  // 4. Process raw_material_logs (consumption used in production)
  let totalMaterialCost = 0;
  let totalMaterialQtyUsed = 0;
  const materialMap: Record<string, MaterialConsumptionSummary> = {};

  rawMaterialLogs.forEach((log) => {
    if (!log) return;
    if (String(log.type || '').toLowerCase() !== 'consumption') return;

    const dt = resolveDateSafe(log.date, log.createdAt);
    const ms = dt.getTime();
    if (!ms || ms < startMs || ms > endMs) return;

    const qty = roundQty(Math.abs(Number(log.quantity || 0)));
    if (qty <= 0) return;

    const matId = String(log.materialId || log.itemId || log.materialName || 'unknown_material');
    const matItem = resolveCatalogItem(matId, log.materialName);
    const matName = String(matItem?.itemName || log.materialName || 'Raw Material');
    const unit = String(log.unit || matItem?.rateType || 'units');
    const unitCost = Number(log.costPerUnit ?? log.rate ?? matItem?.costPrice ?? 0);
    const logCost = roundCurrency(
      log.totalCost !== undefined && Number(log.totalCost) > 0
        ? Number(log.totalCost)
        : qty * unitCost
    );
    const isAuto =
      Boolean(log.attendanceId) || String(log.notes || '').includes('Auto-deduction');

    totalMaterialQtyUsed = roundQty(totalMaterialQtyUsed + qty);
    totalMaterialCost = roundCurrency(totalMaterialCost + logCost);

    if (!materialMap[matId]) {
      const currStock = Number(
        matItem?.openingStock !== undefined ? matItem.openingStock : matItem?.stock || 0
      );
      const reorderLevel = Number(
        matItem?.reorderLevel !== undefined ? matItem.reorderLevel : 5
      );
      const stockStatus: 'healthy' | 'low' | 'out' =
        currStock <= 0 ? 'out' : currStock <= reorderLevel ? 'low' : 'healthy';

      materialMap[matId] = {
        materialId: matId,
        materialName: matName,
        unit,
        qtyConsumed: 0,
        autoDeductedQty: 0,
        manualUsedQty: 0,
        entriesCount: 0,
        unitCost: roundCurrency(unitCost),
        totalCost: 0,
        currentStock: currStock,
        reorderLevel,
        stockStatus,
        sharePercent: 0,
      };
    }

    const msItem = materialMap[matId];
    msItem.qtyConsumed = roundQty(msItem.qtyConsumed + qty);
    if (isAuto) {
      msItem.autoDeductedQty = roundQty(msItem.autoDeductedQty + qty);
    } else {
      msItem.manualUsedQty = roundQty(msItem.manualUsedQty + qty);
    }
    msItem.entriesCount += 1;
    msItem.totalCost = roundCurrency(msItem.totalCost + logCost);
    msItem.unitCost = msItem.qtyConsumed > 0 ? roundCurrency(msItem.totalCost / msItem.qtyConsumed) : unitCost;

    (['day', 'month', 'quarter', 'year'] as ProductionTrendGranularity[]).forEach((g) => {
      const bucket = ensureTrendBucket(g, dt);
      bucket.materialUsedQty = roundQty(bucket.materialUsedQty + qty);
      bucket.materialCost = roundCurrency(bucket.materialCost + logCost);
    });

    unifiedLogs.push({
      id: `rmc-${log.id || `${matId}-${ms}`}`,
      sourceCategory: 'material_used',
      title: `${matName} — Used in Production`,
      subtitle: `${isAuto ? 'Auto-deducted (Worker Production)' : 'Manual Consumption'} • ${qty} ${unit}`,
      date: dt,
      timestamp: ms,
      quantity: -qty,
      unit,
      amount: logCost,
      isPositive: false,
      notes: String(log.notes || '').trim(),
      materialId: matId,
      meta: { rawLog: log, isAuto },
    });
  });

  // Finalize Product Summaries
  const productSummaries = Object.values(productMap)
    .map((p) => ({
      ...p,
      netBalanceInPeriod: roundQty(p.netUnitsProduced - p.unitsDispatched),
      sharePercent:
        netUnitsProduced > 0
          ? Math.max(0, (p.netUnitsProduced / netUnitsProduced) * 100)
          : 0,
    }))
    .sort((a, b) => b.netUnitsProduced - a.netUnitsProduced || b.unitsDispatched - a.unitsDispatched);

  // Finalize Worker Summaries
  const workerSummaries = Object.values(workerMap)
    .map((w) => ({
      ...w,
      sharePercent:
        totalBagsProduced > 0 ? (w.bagsProduced / totalBagsProduced) * 100 : 0,
    }))
    .sort((a, b) => b.bagsProduced - a.bagsProduced || b.totalWages - a.totalWages);

  // Finalize Material Summaries
  const materialSummaries = Object.values(materialMap)
    .map((m) => ({
      ...m,
      sharePercent:
        totalMaterialQtyUsed > 0 ? (m.qtyConsumed / totalMaterialQtyUsed) * 100 : 0,
    }))
    .sort((a, b) => b.qtyConsumed - a.qtyConsumed || b.totalCost - a.totalCost);

  // Finalize Wastage Summaries
  const wastageSummaries = Object.values(wastageMap)
    .map((w) => ({
      ...w,
      estRecoveryValue: roundCurrency(
        (w.netUnitsGenerated > 0 ? w.netUnitsGenerated : w.currentStock) * w.sellingRate
      ),
    }))
    .sort((a, b) => b.netUnitsGenerated - a.netUnitsGenerated || b.currentStock - a.currentStock);

  const netWastageUnits = roundQty(wastageUnitsGenerated - wastageUnitsReversed);
  const estWastageValue = roundCurrency(
    wastageSummaries.reduce(
      (sum, w) => sum + Math.max(0, w.netUnitsGenerated) * w.sellingRate,
      0
    )
  );

  const totalProductionCost = roundCurrency(totalMaterialCost + directLaborCost);
  const costPerUnit =
    netUnitsProduced > 0 ? roundCurrency(totalProductionCost / netUnitsProduced) : 0;
  const estGrossMargin = roundCurrency(estOutputValue - totalProductionCost);
  const estMarginPercent =
    estOutputValue > 0 ? (estGrossMargin / estOutputValue) * 100 : 0;

  const netInventoryDelta = roundQty(netUnitsProduced - unitsDispatched);
  const productionCoverageRatio =
    unitsDispatched > 0
      ? (netUnitsProduced / unitsDispatched) * 100
      : netUnitsProduced > 0
        ? 100
        : 0;

  const activeProductionDays = activeDayKeys.size;
  const avgDailyUnits =
    activeProductionDays > 0 ? roundQty(netUnitsProduced / activeProductionDays) : 0;

  const growthPercent =
    filter.period === 'all_time'
      ? 0
      : priorPeriodUnits > 0
        ? ((netUnitsProduced - priorPeriodUnits) / priorPeriodUnits) * 100
        : netUnitsProduced > 0
          ? 100
          : 0;

  // Finalize Trend Series
  const finalizeTrends = (
    map: Record<string, MutableTrendBucket>
  ): ProductionTrendPoint[] => {
    return Object.values(map)
      .map(({ _prodMap, ...tp }) => {
        const itemsList = Object.values(_prodMap)
          .map((pi) => ({
            ...pi,
            sharePercent:
              tp.unitsProduced > 0 ? Math.max(0, (pi.netUnits / tp.unitsProduced) * 100) : 0,
          }))
          .sort((a, b) => b.netUnits - a.netUnits);
        return {
          ...tp,
          productSummaries: itemsList,
        };
      })
      .sort((a, b) => a.key.localeCompare(b.key));
  };

  // Filter unifiedLogs by search & sourceFilter
  const searchLower = (filter.searchQuery || '').trim().toLowerCase();
  const sourceFilter = filter.sourceFilter || 'all';

  const filteredLogs = unifiedLogs
    .filter((entry) => {
      if (sourceFilter !== 'all' && entry.sourceCategory !== sourceFilter) return false;
      if (searchLower) {
        const hay = `${entry.title} ${entry.subtitle} ${entry.notes} ${entry.createdBy || ''}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    })
    .sort((a, b) => b.timestamp - a.timestamp);

  const formattedDateRange =
    filter.period === 'today'
      ? `Today (${formatDate(startDate)})`
      : filter.period === 'yesterday'
        ? `Yesterday (${formatDate(startDate)})`
        : `${formatDate(startDate)} – ${formatDate(endDate)}`;

  return {
    filter,
    startDate,
    endDate,
    formattedDateRange,
    activeUnitsPerBag,
    metrics: {
      netUnitsProduced,
      grossUnitsAdded,
      rollbackUnits,
      totalBagsProduced,
      totalShiftsCount,
      activeProductionDays,
      avgDailyUnits,
      estOutputValue,
      totalMaterialCost,
      totalMaterialQtyUsed,
      directLaborCost,
      totalProductionCost,
      costPerUnit,
      estGrossMargin,
      estMarginPercent,
      unitsDispatched,
      netInventoryDelta,
      productionCoverageRatio,
      wastageUnitsGenerated,
      wastageUnitsReversed,
      netWastageUnits,
      estWastageValue,
      currentFinishedStockUnits,
      currentFinishedStockValue,
      priorPeriodUnits,
      growthPercent,
    },
    productSummaries,
    workerSummaries,
    materialSummaries,
    wastageSummaries,
    dailyTrends: finalizeTrends(trendMaps.day),
    monthlyTrends: finalizeTrends(trendMaps.month),
    quarterlyTrends: finalizeTrends(trendMaps.quarter),
    yearlyTrends: finalizeTrends(trendMaps.year),
    unifiedLogs: filteredLogs,
  };
}

/**
 * Generates an executive A4 HTML Production Report suitable for PDF export or printing.
 */
export function generateProductionReportHtml(
  reportData: ProductionReportData,
  company: any = {},
  config: ProductionReportConfig = DEFAULT_PRODUCTION_REPORT_CONFIG
): string {
  const {
    metrics,
    productSummaries,
    workerSummaries,
    materialSummaries,
    wastageSummaries,
    unifiedLogs,
    formattedDateRange,
  } = reportData;

  const companyName = company.businessName || company.name || 'Business Suite Enterprise';
  const companyPhone = company.phone || company.mobile || '';
  const companyEmail = company.email || '';
  const companyAddress = company.address || '';

  const productRowsHtml =
    productSummaries.length > 0
      ? productSummaries
          .slice(0, 15)
          .map(
            (p, idx) => `
      <tr>
        <td style="text-align:center; color:#64748B; font-weight:600;">${idx + 1}</td>
        <td>
          <div style="font-weight:700; color:#0F172A;">${escapeHtml(p.itemName)}</div>
          <div style="font-size:10px; color:#64748B;">${p.unitsPerBag} pcs/bag • Stock: ${p.currentStock.toLocaleString('en-IN')}</div>
        </td>
        <td style="text-align:center; font-weight:700; color:#059669;">${p.netUnitsProduced.toLocaleString('en-IN')}</td>
        <td style="text-align:center; font-weight:600; color:#475569;">${p.bagsEquivalent.toLocaleString('en-IN')}</td>
        <td style="text-align:center; font-weight:600; color:#2563EB;">${p.unitsDispatched.toLocaleString('en-IN')}</td>
        <td style="text-align:right; font-weight:700; color:#0F172A;">${formatCurrency(p.estOutputValue)}</td>
        <td style="text-align:right; font-weight:600; color:#64748B;">${p.sharePercent.toFixed(1)}%</td>
      </tr>
    `
          )
          .join('')
      : `<tr><td colspan="7" style="text-align:center; padding:14px; color:#64748B;">No finished product production logged in this period.</td></tr>`;

  const workerRowsHtml =
    workerSummaries.length > 0
      ? workerSummaries
          .slice(0, 15)
          .map(
            (w, idx) => `
      <tr>
        <td style="text-align:center; color:#64748B; font-weight:600;">${idx + 1}</td>
        <td>
          <div style="font-weight:700; color:#0F172A;">${escapeHtml(w.workerName)}</div>
          <div style="font-size:10px; color:#64748B;">${escapeHtml(w.role)} • ${escapeHtml(w.billingSystem)}</div>
        </td>
        <td style="text-align:center; font-weight:600;">${w.shiftCount}</td>
        <td style="text-align:center; font-weight:700; color:#059669;">${w.bagsProduced.toLocaleString('en-IN')}</td>
        <td style="text-align:center; font-weight:600; color:#2563EB;">${w.estUnitsProduced.toLocaleString('en-IN')}</td>
        <td style="text-align:right; font-weight:700; color:#0F172A;">${formatCurrency(w.totalWages)}</td>
        <td style="text-align:right; font-weight:600; color:#64748B;">${w.sharePercent.toFixed(1)}%</td>
      </tr>
    `
          )
          .join('')
      : `<tr><td colspan="7" style="text-align:center; padding:14px; color:#64748B;">No worker production shifts recorded in this period.</td></tr>`;

  const materialRowsHtml =
    materialSummaries.length > 0
      ? materialSummaries
          .slice(0, 15)
          .map(
            (m, idx) => `
      <tr>
        <td style="text-align:center; color:#64748B; font-weight:600;">${idx + 1}</td>
        <td style="font-weight:700; color:#0F172A;">${escapeHtml(m.materialName)}</td>
        <td style="text-align:center; font-weight:700; color:#D97706;">${m.qtyConsumed.toLocaleString('en-IN')} ${escapeHtml(m.unit)}</td>
        <td style="text-align:center; font-weight:600; color:#475569;">${m.autoDeductedQty.toLocaleString('en-IN')} / ${m.manualUsedQty.toLocaleString('en-IN')}</td>
        <td style="text-align:center; font-weight:600;">${m.currentStock.toLocaleString('en-IN')} ${escapeHtml(m.unit)}</td>
        <td style="text-align:right; font-weight:700; color:#0F172A;">${formatCurrency(m.totalCost)}</td>
      </tr>
    `
          )
          .join('')
      : `<tr><td colspan="6" style="text-align:center; padding:14px; color:#64748B;">No raw material consumption recorded in this period.</td></tr>`;

  const wastageSectionHtml =
    config.includeWastageInReports && wastageSummaries.length > 0
      ? `
    <div class="section-title" style="color:#B45309; border-bottom-color:#FDE68A;">
      <span>♻️ Wastage & Scrap Tracking (${metrics.netWastageUnits.toLocaleString('en-IN')} units net)</span>
    </div>
    <table>
      <thead>
        <tr>
          <th style="width:34px; text-align:center;">#</th>
          <th>Wastage Product</th>
          <th style="text-align:center;">Generated</th>
          <th style="text-align:center;">Adjusted / Out</th>
          <th style="text-align:center;">Current Stock</th>
          <th style="text-align:right;">Est. Value</th>
        </tr>
      </thead>
      <tbody>
        ${wastageSummaries
          .map(
            (w, idx) => `
          <tr>
            <td style="text-align:center; color:#64748B; font-weight:600;">${idx + 1}</td>
            <td style="font-weight:700; color:#0F172A;">${escapeHtml(w.itemName)}</td>
            <td style="text-align:center; font-weight:700; color:#D97706;">+${w.unitsAdded.toLocaleString('en-IN')} ${escapeHtml(w.unit)}</td>
            <td style="text-align:center; color:#64748B;">${w.unitsSoldOrOut.toLocaleString('en-IN')}</td>
            <td style="text-align:center; font-weight:600;">${w.currentStock.toLocaleString('en-IN')} ${escapeHtml(w.unit)}</td>
            <td style="text-align:right; font-weight:700; color:#059669;">${formatCurrency(w.estRecoveryValue)}</td>
          </tr>
        `
          )
          .join('')}
      </tbody>
    </table>
  `
      : '';

  const logRowsHtml =
    unifiedLogs.length > 0
      ? unifiedLogs
          .slice(0, 25)
          .map(
            (l, idx) => `
      <tr>
        <td style="text-align:center; color:#64748B; font-weight:600;">${idx + 1}</td>
        <td style="font-size:10px; color:#475569;">${formatDate(l.date)}</td>
        <td>
          <div style="font-weight:700; color:#0F172A;">${escapeHtml(l.title)}</div>
          <div style="font-size:10px; color:#64748B;">${escapeHtml(l.subtitle)}${l.notes ? ` • ${escapeHtml(l.notes)}` : ''}</div>
        </td>
        <td style="text-align:right; font-weight:700; color:${l.isPositive ? '#059669' : '#DC2626'};">
          ${l.quantity > 0 ? `+${l.quantity.toLocaleString('en-IN')}` : l.quantity.toLocaleString('en-IN')} ${escapeHtml(l.unit)}
        </td>
        <td style="text-align:right; font-weight:600; color:#0F172A;">${l.amount > 0 ? formatCurrency(l.amount) : '-'}</td>
      </tr>
    `
          )
          .join('')
      : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Production Report - ${escapeHtml(companyName)}</title>
  <style>
    @page { margin: 14mm; size: A4 portrait; }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
    body { background: #FFFFFF; color: #0F172A; font-size: 11.5px; line-height: 1.45; padding: 16px; }
    .header-card { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 14px; border-bottom: 2px solid #E2E8F0; margin-bottom: 18px; }
    .company-name { font-size: 21px; font-weight: 800; color: #065F46; letter-spacing: -0.4px; }
    .company-sub { color: #64748B; font-size: 10.5px; margin-top: 2px; }
    .report-badge { background: #ECFDF5; border: 1px solid #A7F3D0; border-radius: 8px; padding: 8px 14px; text-align: right; }
    .report-title { font-size: 15px; font-weight: 800; color: #047857; text-transform: uppercase; letter-spacing: 0.4px; }
    .report-date { font-size: 10.5px; font-weight: 600; color: #475569; margin-top: 2px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 16px; }
    .kpi-card { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 11px; }
    .kpi-card.highlight { background: #ECFDF5; border-color: #A7F3D0; }
    .kpi-card.info { background: #EFF6FF; border-color: #BFDBFE; }
    .kpi-card.warn { background: #FFFBEB; border-color: #FDE68A; }
    .kpi-label { font-size: 9.5px; font-weight: 700; color: #64748B; text-transform: uppercase; letter-spacing: 0.4px; margin-bottom: 3px; }
    .kpi-value { font-size: 17px; font-weight: 800; color: #0F172A; }
    .kpi-sub { font-size: 9.5px; font-weight: 600; margin-top: 3px; color: #475569; }
    .section-title { font-size: 13px; font-weight: 800; color: #1E293B; margin: 16px 0 8px 0; display: flex; justify-content: space-between; border-bottom: 1.5px solid #F1F5F9; padding-bottom: 5px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 10.5px; }
    th { background: #F1F5F9; color: #334155; font-weight: 700; text-transform: uppercase; font-size: 9.5px; padding: 7px 9px; border: 1px solid #E2E8F0; text-align: left; }
    td { padding: 7px 9px; border: 1px solid #E2E8F0; color: #334155; vertical-align: middle; }
    tr:nth-child(even) td { background: #F8FAFC; }
    .footer { margin-top: 24px; border-top: 1px solid #E2E8F0; padding-top: 12px; display: flex; justify-content: space-between; align-items: flex-end; color: #64748B; font-size: 10px; }
    .sign-box { text-align: center; width: 170px; }
    .sign-line { border-top: 1px solid #94A3B8; margin-top: 36px; padding-top: 4px; font-weight: 700; color: #334155; }
  </style>
</head>
<body>
  <div class="header-card">
    <div>
      <div class="company-name">${escapeHtml(companyName)}</div>
      ${companyAddress ? `<div class="company-sub">${escapeHtml(companyAddress)}</div>` : ''}
      ${companyPhone || companyEmail ? `<div class="company-sub">${escapeHtml(companyPhone)}${companyPhone && companyEmail ? ' | ' : ''}${escapeHtml(companyEmail)}</div>` : ''}
    </div>
    <div class="report-badge">
      <div class="report-title">Production Analytics Report</div>
      <div class="report-date">Period: ${escapeHtml(formattedDateRange)}</div>
      <div class="report-date">Generated: ${escapeHtml(formatDate(new Date()))}</div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi-card highlight">
      <div class="kpi-label">Net Units Produced</div>
      <div class="kpi-value" style="color:#047857;">${metrics.netUnitsProduced.toLocaleString('en-IN')}</div>
      <div class="kpi-sub" style="color:${metrics.growthPercent >= 0 ? '#15803D' : '#B91C1C'};">
        ${metrics.growthPercent >= 0 ? '▲' : '▼'} ${Math.abs(metrics.growthPercent).toFixed(1)}% vs prior
      </div>
    </div>
    <div class="kpi-card info">
      <div class="kpi-label">Bags & Shifts</div>
      <div class="kpi-value" style="color:#1D4ED8;">${metrics.totalBagsProduced.toLocaleString('en-IN')} <span style="font-size:12px;">bags</span></div>
      <div class="kpi-sub">${metrics.totalShiftsCount} shifts • ${metrics.activeProductionDays} active days</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Est. Output Value</div>
      <div class="kpi-value">${formatCurrency(metrics.estOutputValue)}</div>
      <div class="kpi-sub">Avg ${metrics.avgDailyUnits.toLocaleString('en-IN')} units/active day</div>
    </div>
    <div class="kpi-card warn">
      <div class="kpi-label">Production Cost</div>
      <div class="kpi-value" style="color:#B45309;">${formatCurrency(metrics.totalProductionCost)}</div>
      <div class="kpi-sub">Cost/Unit: ${formatCurrency(metrics.costPerUnit)}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Material Cost</th>
        <th>Direct Labor</th>
        <th>Est. Gross Margin</th>
        <th>Sold / Dispatched</th>
        <th>Net Stock Delta</th>
        <th>Current Finished Stock</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="text-align:center; font-weight:700; color:#D97706;">${formatCurrency(metrics.totalMaterialCost)}</td>
        <td style="text-align:center; font-weight:700; color:#2563EB;">${formatCurrency(metrics.directLaborCost)}</td>
        <td style="text-align:center; font-weight:700; color:${metrics.estGrossMargin >= 0 ? '#059669' : '#DC2626'};">${formatCurrency(metrics.estGrossMargin)} (${metrics.estMarginPercent.toFixed(1)}%)</td>
        <td style="text-align:center; font-weight:700;">${metrics.unitsDispatched.toLocaleString('en-IN')} units</td>
        <td style="text-align:center; font-weight:700; color:${metrics.netInventoryDelta >= 0 ? '#059669' : '#DC2626'};">${metrics.netInventoryDelta >= 0 ? '+' : ''}${metrics.netInventoryDelta.toLocaleString('en-IN')}</td>
        <td style="text-align:center; font-weight:700;">${metrics.currentFinishedStockUnits.toLocaleString('en-IN')} units</td>
      </tr>
    </tbody>
  </table>

  <div class="section-title">
    <span>🏭 Product Production Breakdown</span>
    <span style="font-size:10.5px; font-weight:600; color:#64748B;">${productSummaries.length} Products</span>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:34px; text-align:center;">#</th>
        <th>Product</th>
        <th style="text-align:center;">Produced</th>
        <th style="text-align:center;">Bags Eq.</th>
        <th style="text-align:center;">Dispatched</th>
        <th style="text-align:right;">Est. Value</th>
        <th style="text-align:right;">Share</th>
      </tr>
    </thead>
    <tbody>${productRowsHtml}</tbody>
  </table>

  <div class="section-title">
    <span>👷 Worker Production Output & Wages</span>
    <span style="font-size:10.5px; font-weight:600; color:#64748B;">${workerSummaries.length} Workers</span>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:34px; text-align:center;">#</th>
        <th>Worker</th>
        <th style="text-align:center;">Shifts</th>
        <th style="text-align:center;">Bags</th>
        <th style="text-align:center;">Est. Units</th>
        <th style="text-align:right;">Wages</th>
        <th style="text-align:right;">Share</th>
      </tr>
    </thead>
    <tbody>${workerRowsHtml}</tbody>
  </table>

  <div class="section-title">
    <span>🧱 Raw Material Consumption</span>
    <span style="font-size:10.5px; font-weight:600; color:#64748B;">${materialSummaries.length} Materials</span>
  </div>
  <table>
    <thead>
      <tr>
        <th style="width:34px; text-align:center;">#</th>
        <th>Material</th>
        <th style="text-align:center;">Consumed</th>
        <th style="text-align:center;">Auto / Manual</th>
        <th style="text-align:center;">Current Stock</th>
        <th style="text-align:right;">Est. Cost</th>
      </tr>
    </thead>
    <tbody>${materialRowsHtml}</tbody>
  </table>

  ${wastageSectionHtml}

  ${
    logRowsHtml
      ? `<div class="section-title">
          <span>📋 Recent Production Ledger (First ${Math.min(25, unifiedLogs.length)} of ${unifiedLogs.length})</span>
        </div>
        <table>
          <thead>
            <tr>
              <th style="width:34px; text-align:center;">#</th>
              <th>Date</th>
              <th>Activity</th>
              <th style="text-align:right;">Qty</th>
              <th style="text-align:right;">Value / Cost</th>
            </tr>
          </thead>
          <tbody>${logRowsHtml}</tbody>
        </table>`
      : ''
  }

  <div class="footer">
    <div style="max-width:62%;">
      <p style="font-weight:600; color:#334155;">${escapeHtml(config.customFooterNote)}</p>
      <p style="margin-top:4px;">Generated automatically via Business Suite Management App.</p>
    </div>
    <div class="sign-box">
      <div class="sign-line">Production Supervisor</div>
    </div>
  </div>
</body>
</html>`;
}

async function shareOrNotifyFile(fileUri: string, options: Sharing.SharingOptions, fallbackMsg: string): Promise<boolean> {
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(fileUri, options);
    return true;
  }
  Alert.alert('Export Ready', fallbackMsg);
  return true;
}

/**
 * Exports and shares Production Report as PDF using Expo SDK 58 File/Paths + Print + Sharing.
 */
export async function exportProductionReportPdf(
  reportData: ProductionReportData,
  company: any = {},
  config: ProductionReportConfig = DEFAULT_PRODUCTION_REPORT_CONFIG
): Promise<boolean> {
  try {
    const html = generateProductionReportHtml(reportData, company, config);
    if (Platform.OS === 'web') {
      await Print.printAsync({ html });
      return true;
    }

    const printResult = await Print.printToFileAsync({ html, base64: true });
    const filename = `ProductionReport_${reportData.filter.period}_${Date.now()}.pdf`;
    const targetFile = new File(Paths.cache, filename);

    if (printResult.base64) {
      await targetFile.write(printResult.base64, { encoding: EncodingType.Base64 });
    } else if (printResult.uri) {
      await new File(printResult.uri).copy(targetFile, { overwrite: true });
    }

    return await shareOrNotifyFile(
      targetFile.uri,
      {
        UTI: '.pdf',
        mimeType: 'application/pdf',
        dialogTitle: `Share Production Report (${reportData.formattedDateRange})`,
      },
      `PDF saved at: ${targetFile.uri}`
    );
  } catch (error: any) {
    console.error('Error generating production PDF report:', error);
    Alert.alert('Export Failed', error?.message || 'Could not generate PDF report');
    return false;
  }
}

/**
 * Directly prints Production Report.
 */
export async function printProductionReport(
  reportData: ProductionReportData,
  company: any = {},
  config: ProductionReportConfig = DEFAULT_PRODUCTION_REPORT_CONFIG
): Promise<boolean> {
  try {
    const html = generateProductionReportHtml(reportData, company, config);
    await Print.printAsync({ html });
    return true;
  } catch (error: any) {
    console.error('Error printing production report:', error);
    Alert.alert('Print Error', error?.message || 'Could not print production report');
    return false;
  }
}

/**
 * Exports Production Report as a multi-section CSV file.
 */
export async function exportProductionReportCsv(
  reportData: ProductionReportData,
  company: any = {},
  config: ProductionReportConfig = DEFAULT_PRODUCTION_REPORT_CONFIG
): Promise<boolean> {
  try {
    const {
      metrics,
      productSummaries,
      workerSummaries,
      materialSummaries,
      wastageSummaries,
      unifiedLogs,
      formattedDateRange,
    } = reportData;
    const companyName = company.businessName || company.name || 'Business Suite';

    const lines: string[] = [];
    lines.push(`${escapeCsvCell('PRODUCTION REPORT')},${escapeCsvCell(companyName)}`);
    lines.push(`${escapeCsvCell('Period')},${escapeCsvCell(formattedDateRange)}`);
    lines.push(`${escapeCsvCell('Generated At')},${escapeCsvCell(new Date().toLocaleString('en-IN'))}`);
    lines.push('');

    lines.push(escapeCsvCell('EXECUTIVE SUMMARY'));
    lines.push(`${escapeCsvCell('Net Units Produced')},${metrics.netUnitsProduced}`);
    lines.push(`${escapeCsvCell('Gross Units Added')},${metrics.grossUnitsAdded}`);
    lines.push(`${escapeCsvCell('Production Rollbacks')},${metrics.rollbackUnits}`);
    lines.push(`${escapeCsvCell('Bags Produced (Worker Shifts)')},${metrics.totalBagsProduced}`);
    lines.push(`${escapeCsvCell('Active Production Days')},${metrics.activeProductionDays}`);
    lines.push(`${escapeCsvCell('Avg Daily Output (Units)')},${metrics.avgDailyUnits}`);
    lines.push(`${escapeCsvCell('Est. Output Value (INR)')},${metrics.estOutputValue.toFixed(2)}`);
    lines.push(`${escapeCsvCell('Raw Material Cost (INR)')},${metrics.totalMaterialCost.toFixed(2)}`);
    lines.push(`${escapeCsvCell('Direct Labor Cost (INR)')},${metrics.directLaborCost.toFixed(2)}`);
    lines.push(`${escapeCsvCell('Total Production Cost (INR)')},${metrics.totalProductionCost.toFixed(2)}`);
    lines.push(`${escapeCsvCell('Cost Per Unit (INR)')},${metrics.costPerUnit.toFixed(2)}`);
    lines.push(`${escapeCsvCell('Est. Gross Margin (INR)')},${metrics.estGrossMargin.toFixed(2)}`);
    lines.push(`${escapeCsvCell('Units Sold / Dispatched')},${metrics.unitsDispatched}`);
    lines.push(`${escapeCsvCell('Net Inventory Delta (Produced - Sold)')},${metrics.netInventoryDelta}`);
    lines.push('');

    lines.push(escapeCsvCell('PRODUCT PRODUCTION BREAKDOWN'));
    lines.push(
      [
        '#',
        'Product Name',
        'Units/Bag',
        'Gross Added',
        'Rollbacks',
        'Net Produced',
        'Bags Eq.',
        'Dispatched',
        'Current Stock',
        'Est. Value (INR)',
        'Share %',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    productSummaries.forEach((p, idx) => {
      lines.push(
        [
          idx + 1,
          escapeCsvCell(p.itemName),
          p.unitsPerBag,
          p.grossUnitsAdded,
          p.rollbackUnits,
          p.netUnitsProduced,
          p.bagsEquivalent,
          p.unitsDispatched,
          p.currentStock,
          p.estOutputValue.toFixed(2),
          `${p.sharePercent.toFixed(2)}%`,
        ].join(',')
      );
    });
    lines.push('');

    lines.push(escapeCsvCell('WORKER PRODUCTIVITY'));
    lines.push(
      [
        '#',
        'Worker Name',
        'Role',
        'Billing System',
        'Shifts',
        'Bags Produced',
        'Est. Units',
        'Wages (INR)',
        'Avg Bags/Shift',
        'Cost/Bag (INR)',
        'Share %',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    workerSummaries.forEach((w, idx) => {
      lines.push(
        [
          idx + 1,
          escapeCsvCell(w.workerName),
          escapeCsvCell(w.role),
          escapeCsvCell(w.billingSystem),
          w.shiftCount,
          w.bagsProduced,
          w.estUnitsProduced,
          w.totalWages.toFixed(2),
          w.avgBagsPerShift,
          w.costPerBag.toFixed(2),
          `${w.sharePercent.toFixed(2)}%`,
        ].join(',')
      );
    });
    lines.push('');

    lines.push(escapeCsvCell('RAW MATERIAL CONSUMPTION'));
    lines.push(
      [
        '#',
        'Material Name',
        'Unit',
        'Qty Consumed',
        'Auto Deducted',
        'Manual Used',
        'Current Stock',
        'Total Cost (INR)',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    materialSummaries.forEach((m, idx) => {
      lines.push(
        [
          idx + 1,
          escapeCsvCell(m.materialName),
          escapeCsvCell(m.unit),
          m.qtyConsumed,
          m.autoDeductedQty,
          m.manualUsedQty,
          m.currentStock,
          m.totalCost.toFixed(2),
        ].join(',')
      );
    });

    if (config.includeWastageInReports && wastageSummaries.length > 0) {
      lines.push('');
      lines.push(escapeCsvCell('WASTAGE & SCRAP TRACKING'));
      lines.push(
        ['#', 'Wastage Item', 'Unit', 'Generated', 'Adjusted/Out', 'Current Stock', 'Est. Value (INR)']
          .map(escapeCsvCell)
          .join(',')
      );
      wastageSummaries.forEach((w, idx) => {
        lines.push(
          [
            idx + 1,
            escapeCsvCell(w.itemName),
            escapeCsvCell(w.unit),
            w.unitsAdded,
            w.unitsSoldOrOut,
            w.currentStock,
            w.estRecoveryValue.toFixed(2),
          ].join(',')
        );
      });
    }

    lines.push('');
    lines.push(escapeCsvCell('UNIFIED PRODUCTION LOGS'));
    lines.push(
      ['Date', 'Category', 'Activity', 'Details', 'Quantity', 'Unit', 'Amount (INR)', 'Notes']
        .map(escapeCsvCell)
        .join(',')
    );
    unifiedLogs.forEach((l) => {
      lines.push(
        [
          escapeCsvCell(formatDate(l.date)),
          escapeCsvCell(l.sourceCategory),
          escapeCsvCell(l.title),
          escapeCsvCell(l.subtitle),
          l.quantity,
          escapeCsvCell(l.unit),
          l.amount.toFixed(2),
          escapeCsvCell(l.notes),
        ].join(',')
      );
    });

    const csvContent = lines.join('\n');
    if (Platform.OS === 'web') {
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Production_Report_${reportData.filter.period}_${Date.now()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return true;
    }

    const filename = `Production_Report_${reportData.filter.period}_${Date.now()}.csv`;
    const csvFile = new File(Paths.document, filename);
    await csvFile.write(csvContent, { encoding: EncodingType.UTF8 });

    return await shareOrNotifyFile(
      csvFile.uri,
      {
        UTI: 'public.comma-separated-values-text',
        mimeType: 'text/csv',
        dialogTitle: `Share Production CSV (${formattedDateRange})`,
      },
      `CSV saved to ${csvFile.uri}`
    );
  } catch (error: any) {
    console.error('Error generating production CSV:', error);
    Alert.alert('CSV Export Failed', error?.message || 'Could not create CSV file');
    return false;
  }
}

/**
 * Formats a concise WhatsApp-ready Production Report summary.
 */
export function formatProductionReportWhatsApp(
  reportData: ProductionReportData,
  company: any = {},
  config: ProductionReportConfig = DEFAULT_PRODUCTION_REPORT_CONFIG
): string {
  const {
    metrics,
    productSummaries,
    workerSummaries,
    materialSummaries,
    formattedDateRange,
  } = reportData;
  const companyName = company.businessName || company.name || 'Our Business';

  const topProducts = productSummaries
    .slice(0, 3)
    .map(
      (p, i) =>
        `  ${i + 1}. *${p.itemName}*: ${p.netUnitsProduced.toLocaleString('en-IN')} units (${formatCurrency(p.estOutputValue)})`
    )
    .join('\n');

  const topWorkers = workerSummaries
    .slice(0, 3)
    .map(
      (w, i) =>
        `  ${i + 1}. *${w.workerName}*: ${w.bagsProduced.toLocaleString('en-IN')} bags (${w.shiftCount} shifts)`
    )
    .join('\n');

  const topMaterials = materialSummaries
    .slice(0, 3)
    .map(
      (m, i) =>
        `  ${i + 1}. *${m.materialName}*: ${m.qtyConsumed.toLocaleString('en-IN')} ${m.unit} (${formatCurrency(m.totalCost)})`
    )
    .join('\n');

  let text = `🏭 *PRODUCTION REPORT - ${companyName.toUpperCase()}*\n`;
  text += `📅 *Period:* ${formattedDateRange}\n`;
  text += `━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `🧱 *Net Produced:* ${metrics.netUnitsProduced.toLocaleString('en-IN')} units\n`;
  text += `🎒 *Worker Output:* ${metrics.totalBagsProduced.toLocaleString('en-IN')} bags (${metrics.totalShiftsCount} shifts)\n`;
  text += `💰 *Est. Output Value:* ${formatCurrency(metrics.estOutputValue)}\n`;
  text += `🧾 *Prod. Cost:* ${formatCurrency(metrics.totalProductionCost)} (${formatCurrency(metrics.costPerUnit)}/unit)\n`;
  text += `   • Material: ${formatCurrency(metrics.totalMaterialCost)} | Labor: ${formatCurrency(metrics.directLaborCost)}\n`;
  text += `🚚 *Sold vs Produced:* ${metrics.unitsDispatched.toLocaleString('en-IN')} sold (Net: ${metrics.netInventoryDelta >= 0 ? '+' : ''}${metrics.netInventoryDelta.toLocaleString('en-IN')})\n`;

  if (config.includeWastageInReports && metrics.netWastageUnits > 0) {
    text += `♻️ *Wastage Generated:* ${metrics.netWastageUnits.toLocaleString('en-IN')} units (${formatCurrency(metrics.estWastageValue)})\n`;
  }

  if (topProducts) {
    text += `\n🏆 *TOP PRODUCED ITEMS:*\n${topProducts}\n`;
  }
  if (topWorkers) {
    text += `\n👷 *TOP PRODUCER WORKERS:*\n${topWorkers}\n`;
  }
  if (topMaterials) {
    text += `\n🧱 *MATERIALS CONSUMED:*\n${topMaterials}\n`;
  }

  text += `━━━━━━━━━━━━━━━━━━━━━\n`;
  text += `📈 *Output Growth:* ${metrics.growthPercent >= 0 ? '▲ +' : '▼ '}${metrics.growthPercent.toFixed(1)}% vs prior period\n`;
  text += `_Generated via Business Suite App_`;

  return text;
}

/**
 * Loads Production Report Configuration from AsyncStorage and Firestore.
 */
export async function loadProductionReportConfig(): Promise<ProductionReportConfig> {
  try {
    const local = await AsyncStorage.getItem(STORAGE_KEY_PRODUCTION_CONFIG);
    let parsed = local ? JSON.parse(local) : null;

    try {
      const snap = await getDoc(doc(db, 'app_settings', 'production_report_config'));
      if (snap.exists()) {
        parsed = { ...DEFAULT_PRODUCTION_REPORT_CONFIG, ...parsed, ...snap.data() };
      }
    } catch {
      // offline fallback
    }

    return parsed
      ? { ...DEFAULT_PRODUCTION_REPORT_CONFIG, ...parsed }
      : DEFAULT_PRODUCTION_REPORT_CONFIG;
  } catch {
    return DEFAULT_PRODUCTION_REPORT_CONFIG;
  }
}

/**
 * Saves Production Report Configuration to AsyncStorage and Firestore.
 */
export async function saveProductionReportConfig(
  config: ProductionReportConfig
): Promise<boolean> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY_PRODUCTION_CONFIG, JSON.stringify(config));
    try {
      await setDoc(doc(db, 'app_settings', 'production_report_config'), config, {
        merge: true,
      });
    } catch {
      // ignore offline errors; AsyncStorage keeps local state
    }
    return true;
  } catch (error) {
    console.error('Error saving production report config:', error);
    return false;
  }
}

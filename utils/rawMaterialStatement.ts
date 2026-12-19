import { normalizeDateValue } from "../src/config/firebase";
import type { DateInput, InventoryItem, RawMaterialPurchase } from "../src/types/models";
import { roundCurrency } from "./currency";

export type RawMaterialDatePreset = "all" | "today" | "week" | "month" | "year" | "custom";
export type RawMaterialTypeFilter = "all" | "purchase" | "consumption" | "sale" | "adjustment" | "rollback";

export interface RawMaterialStatementEntry {
  id: string;
  source: "raw_material_logs" | "item_stock_logs" | "synthetic";
  type: "opening" | "purchase" | "consumption" | "sale" | "adjustment" | "rollback";
  label: string;
  date: Date;
  timestamp: number;
  inQty: number;
  outQty: number;
  stockDelta: number;
  previousStock: number;
  runningStock: number;
  costPerUnit: number;
  totalCost: number;
  amountPaid: number;
  remainingBalance: number;
  supplierId?: string | null;
  supplierName?: string | null;
  notes: string;
  editable: boolean;
  originalLog?: any;
}

export interface RawMaterialDailySummaryRow {
  dateKey: string;
  dateObj: Date;
  formattedDate: string;
  entryCount: number;
  inQty: number;
  outQty: number;
  purchaseCost: number;
  amountPaid: number;
  closingStock: number;
}

export interface RawMaterialStatementSummary {
  openingStock: number;
  totalInQty: number;
  totalOutQty: number;
  netChange: number;
  closingStock: number;
  totalPurchaseCost: number;
  totalAmountPaid: number;
  totalSupplierDue: number;
  estConsumptionCost: number;
  entryCount: number;
}

export function roundStockQty(val: number): number {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

function resolveLogDate(raw: DateInput, fallback?: DateInput): Date {
  const d = normalizeDateValue(raw || fallback || new Date());
  if (!d || isNaN(d.getTime())) return new Date();
  return d;
}

function formatDayKey(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function getRawMaterialDateBounds(
  preset: RawMaterialDatePreset,
  customStart?: Date | null,
  customEnd?: Date | null
): { startMs: number | null; endMs: number | null } {
  const now = new Date();

  if (preset === "today") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
    return { startMs: start, endMs: end };
  }

  if (preset === "week") {
    const dayOfWeek = now.getDay();
    const diffToMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday, 0, 0, 0, 0);
    const endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
    return { startMs: startDate.getTime(), endMs: endDate.getTime() };
  }

  if (preset === "month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).getTime();
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999).getTime();
    return { startMs: start, endMs: end };
  }

  if (preset === "year") {
    const start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0).getTime();
    const end = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999).getTime();
    return { startMs: start, endMs: end };
  }

  if (preset === "custom") {
    let startMs: number | null = null;
    let endMs: number | null = null;
    if (customStart) {
      const s = new Date(customStart);
      s.setHours(0, 0, 0, 0);
      startMs = s.getTime();
    }
    if (customEnd) {
      const e = new Date(customEnd);
      e.setHours(23, 59, 59, 999);
      endMs = e.getTime();
    }
    return { startMs, endMs };
  }

  return { startMs: null, endMs: null };
}

/**
 * Builds the full chronological Raw Material Account Statement (oldest -> newest)
 * with reconciled Opening Stock and Running Stock Balance on every row.
 */
export function buildRawMaterialStatement(params: {
  material: InventoryItem | Record<string, any> | null | undefined;
  materialLogs: RawMaterialPurchase[];
  itemStockLogs?: any[];
}): RawMaterialStatementEntry[] {
  const { material, materialLogs = [], itemStockLogs = [] } = params;
  if (!material?.id) return [];

  const unitCostFallback = Number(material.costPrice || 0);
  const currentStock = roundStockQty(
    Number(material.openingStock !== undefined ? material.openingStock : material.stock || 0)
  );

  const rawEntries: Omit<RawMaterialStatementEntry, "previousStock" | "runningStock">[] = [];

  // 1. Process raw_material_logs (authoritative source for purchases & production consumptions)
  (materialLogs || []).forEach((log: any) => {
    const logMaterialId = log?.materialId ?? log?.itemId;
    if (!logMaterialId || logMaterialId !== material.id) return;

    const dt = resolveLogDate(log.date, log.createdAt);
    const typeLower = String(log.type || "").toLowerCase();
    const qty = roundStockQty(Math.abs(Number(log.quantity || 0)));

    if (typeLower === "purchase") {
      const costPerUnit = Number(log.costPerUnit ?? log.rate ?? unitCostFallback);
      const totalCost = roundCurrency(
        log.totalCost !== undefined ? Number(log.totalCost) : qty * costPerUnit
      );
      const amountPaid = roundCurrency(
        log.amountPaid !== undefined ? Number(log.amountPaid) : totalCost
      );
      const remainingBalance = roundCurrency(
        log.remainingBalance !== undefined
          ? Number(log.remainingBalance)
          : Math.max(0, totalCost - amountPaid)
      );

      rawEntries.push({
        id: log.id,
        source: "raw_material_logs",
        type: "purchase",
        label: "Purchase Intake (Stock In)",
        date: dt,
        timestamp: dt.getTime(),
        inQty: qty,
        outQty: 0,
        stockDelta: qty,
        costPerUnit: roundCurrency(costPerUnit),
        totalCost,
        amountPaid,
        remainingBalance,
        supplierId: log.supplierId || null,
        supplierName: log.supplierName || null,
        notes: String(log.notes || "").trim(),
        editable: true,
        originalLog: log,
      });
    } else if (typeLower === "consumption") {
      if (qty <= 0) return;
      rawEntries.push({
        id: log.id,
        source: "raw_material_logs",
        type: "consumption",
        label: "Used in Production (Stock Out)",
        date: dt,
        timestamp: dt.getTime(),
        inQty: 0,
        outQty: qty,
        stockDelta: -qty,
        costPerUnit: roundCurrency(unitCostFallback),
        totalCost: roundCurrency(qty * unitCostFallback),
        amountPaid: 0,
        remainingBalance: 0,
        supplierId: null,
        supplierName: null,
        notes: String(log.notes || "").trim(),
        editable: !log.attendanceId,
        originalLog: log,
      });
    } else if (typeLower === "adjustment") {
      const signedQty = roundStockQty(Number(log.quantity || 0));
      rawEntries.push({
        id: log.id,
        source: "raw_material_logs",
        type: "adjustment",
        label: "Stock Adjustment",
        date: dt,
        timestamp: dt.getTime(),
        inQty: signedQty > 0 ? signedQty : 0,
        outQty: signedQty < 0 ? Math.abs(signedQty) : 0,
        stockDelta: signedQty,
        costPerUnit: roundCurrency(unitCostFallback),
        totalCost: 0,
        amountPaid: 0,
        remainingBalance: 0,
        supplierId: null,
        supplierName: null,
        notes: String(log.notes || "").trim(),
        editable: false,
        originalLog: log,
      });
    }
  });

  // 2. Include manual adjustments and initial registration from item_stock_logs (avoiding duplicates)
  let hasExplicitInitialLog = false;
  (itemStockLogs || []).forEach((sLog: any) => {
    if (sLog?.itemId && sLog.itemId !== material.id) return;

    const sType = String(sLog.type || "").toLowerCase();
    const sNotes = String(sLog.notes || "");

    // Skip logs mirrored from raw_material_logs or worker attendance auto-deductions
    if (sType === "purchase" || sType === "consumption") return;
    if (sType === "adjustment" && sNotes.includes("Auto-deduction")) return;
    if (
      sType === "rollback" &&
      (sLog.origin === "raw_material_log_delete" ||
        sNotes.startsWith("Deleted raw material transaction:") ||
        sNotes.startsWith("Deleted raw material consumption log"))
    ) {
      return;
    }

    const dt = resolveLogDate(sLog.date, sLog.createdAt);
    const signedQty = roundStockQty(Number(sLog.quantity || 0));
    if (sType === "initial") {
      hasExplicitInitialLog = true;
      if (signedQty === 0) return;
      rawEntries.push({
        id: `stock-${sLog.id}`,
        source: "item_stock_logs",
        type: "opening",
        label: "Opening Stock Registered",
        date: dt,
        timestamp: dt.getTime(),
        inQty: signedQty > 0 ? signedQty : 0,
        outQty: signedQty < 0 ? Math.abs(signedQty) : 0,
        stockDelta: signedQty,
        costPerUnit: roundCurrency(unitCostFallback),
        totalCost: roundCurrency(Math.abs(signedQty) * unitCostFallback),
        amountPaid: 0,
        remainingBalance: 0,
        supplierId: null,
        supplierName: null,
        notes: sNotes || "Initial stock registration",
        editable: false,
        originalLog: sLog,
      });
    } else if (sType === "sale" && signedQty !== 0) {
      const saleRate = Number((material as any).sellingRate || (material as any).sellingPrice || unitCostFallback);
      rawEntries.push({
        id: `stock-${sLog.id}`,
        source: "item_stock_logs",
        type: "sale",
        label: "Billed Sale",
        date: dt,
        timestamp: dt.getTime(),
        inQty: signedQty > 0 ? signedQty : 0,
        outQty: signedQty < 0 ? Math.abs(signedQty) : 0,
        stockDelta: signedQty,
        costPerUnit: roundCurrency(saleRate),
        totalCost: roundCurrency(Math.abs(signedQty) * saleRate),
        amountPaid: 0,
        remainingBalance: 0,
        supplierId: null,
        supplierName: null,
        notes: sNotes || "Order sale",
        editable: false,
        originalLog: sLog,
      });
    } else if (sType === "rollback" && signedQty !== 0) {
      rawEntries.push({
        id: `stock-${sLog.id}`,
        source: "item_stock_logs",
        type: "rollback",
        label: "Order / Stock Rollback",
        date: dt,
        timestamp: dt.getTime(),
        inQty: signedQty > 0 ? signedQty : 0,
        outQty: signedQty < 0 ? Math.abs(signedQty) : 0,
        stockDelta: signedQty,
        costPerUnit: roundCurrency(unitCostFallback),
        totalCost: 0,
        amountPaid: 0,
        remainingBalance: 0,
        supplierId: null,
        supplierName: null,
        notes: sNotes || "Order / stock rollback",
        editable: false,
        originalLog: sLog,
      });
    } else if (sType === "adjustment" && signedQty !== 0) {
      rawEntries.push({
        id: `stock-${sLog.id}`,
        source: "item_stock_logs",
        type: "adjustment",
        label: signedQty > 0 ? "Manual Stock Increase" : "Manual Stock Reduction",
        date: dt,
        timestamp: dt.getTime(),
        inQty: signedQty > 0 ? signedQty : 0,
        outQty: signedQty < 0 ? Math.abs(signedQty) : 0,
        stockDelta: signedQty,
        costPerUnit: roundCurrency(unitCostFallback),
        totalCost: 0,
        amountPaid: 0,
        remainingBalance: 0,
        supplierId: null,
        supplierName: null,
        notes: sNotes || "Manual adjustment in settings",
        editable: false,
        originalLog: sLog,
      });
    }
  });

  // Sort chronologically (oldest first)
  rawEntries.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    if (a.type === "opening" && b.type !== "opening") return -1;
    if (b.type === "opening" && a.type !== "opening") return 1;
    return String(a.id).localeCompare(String(b.id));
  });

  // Reconcile unallocated opening balance so final runningStock == currentStock
  const totalLoggedDelta = roundStockQty(
    rawEntries.reduce((sum, e) => sum + Number(e.stockDelta || 0), 0)
  );
  const unallocatedOpening = roundStockQty(currentStock - totalLoggedDelta);

  if (
    Math.abs(unallocatedOpening) > 0.001 ||
    (!hasExplicitInitialLog && rawEntries.length > 0 && unallocatedOpening > 0)
  ) {
    const createdDt = material.createdAt
      ? resolveLogDate(material.createdAt)
      : rawEntries.length > 0
        ? new Date(rawEntries[0].timestamp - 1000)
        : new Date();
    const earliestTs =
      rawEntries.length > 0 ? Math.min(createdDt.getTime(), rawEntries[0].timestamp - 1000) : createdDt.getTime();
    const openingDate = new Date(earliestTs);

    rawEntries.unshift({
      id: `opening-${material.id}`,
      source: "synthetic",
      type: "opening",
      label: "Opening Stock Balance",
      date: openingDate,
      timestamp: earliestTs,
      inQty: unallocatedOpening > 0 ? unallocatedOpening : 0,
      outQty: unallocatedOpening < 0 ? Math.abs(unallocatedOpening) : 0,
      stockDelta: unallocatedOpening,
      costPerUnit: roundCurrency(unitCostFallback),
      totalCost: roundCurrency(Math.max(0, unallocatedOpening) * unitCostFallback),
      amountPaid: 0,
      remainingBalance: 0,
      supplierId: null,
      supplierName: null,
      notes: "Reconciled opening stock balance",
      editable: false,
    });
  }

  let running = 0;
  return rawEntries.map((entry) => {
    const prev = running;
    running = roundStockQty(running + entry.stockDelta);
    return {
      ...entry,
      previousStock: prev,
      runningStock: running,
    };
  });
}

/**
 * Filters chronological statement entries by date period, type, and search query,
 * while computing exact opening/closing stock and financial totals for the filtered view.
 */
export function filterRawMaterialStatement(params: {
  chronologicalEntries: RawMaterialStatementEntry[];
  currentStock: number;
  datePreset: RawMaterialDatePreset;
  customStart?: Date | null;
  customEnd?: Date | null;
  typeFilter: RawMaterialTypeFilter;
  searchQuery: string;
}): {
  filteredChronological: RawMaterialStatementEntry[];
  summary: RawMaterialStatementSummary;
  dailySummaries: RawMaterialDailySummaryRow[];
} {
  const {
    chronologicalEntries = [],
    currentStock = 0,
    datePreset,
    customStart,
    customEnd,
    typeFilter,
    searchQuery,
  } = params;

  const { startMs, endMs } = getRawMaterialDateBounds(datePreset, customStart, customEnd);

  // 1. Entries within date range
  const dateFiltered = chronologicalEntries.filter((entry) => {
    if (startMs !== null && entry.timestamp < startMs) return false;
    if (endMs !== null && entry.timestamp > endMs) return false;
    return true;
  });

  // Determine exact Period Opening & Closing stock from chronological balance
  let periodOpeningStock = 0;
  let periodClosingStock = currentStock;

  if (datePreset === "all") {
    const openingEntry = chronologicalEntries.find((e) => e.type === "opening");
    periodOpeningStock = openingEntry ? openingEntry.runningStock : 0;
    periodClosingStock =
      chronologicalEntries.length > 0
        ? chronologicalEntries[chronologicalEntries.length - 1].runningStock
        : currentStock;
  } else if (dateFiltered.length > 0) {
    periodOpeningStock = dateFiltered[0].previousStock;
    periodClosingStock = dateFiltered[dateFiltered.length - 1].runningStock;
  } else if (startMs !== null) {
    const beforeStart = chronologicalEntries.filter((e) => e.timestamp < startMs);
    periodOpeningStock =
      beforeStart.length > 0 ? beforeStart[beforeStart.length - 1].runningStock : 0;
    periodClosingStock = periodOpeningStock;
  }

  // 2. Apply Type & Search filters
  const q = (searchQuery || "").trim().toLowerCase();
  const filteredChronological = dateFiltered.filter((entry) => {
    if (typeFilter !== "all" && entry.type !== typeFilter) return false;
    if (q) {
      const matchLabel = entry.label.toLowerCase().includes(q);
      const matchNotes = (entry.notes || "").toLowerCase().includes(q);
      const matchSupplier = (entry.supplierName || "").toLowerCase().includes(q);
      const matchQty = String(entry.inQty || entry.outQty || "").includes(q);
      const matchCost = String(entry.totalCost || "").includes(q);
      if (!matchLabel && !matchNotes && !matchSupplier && !matchQty && !matchCost) {
        return false;
      }
    }
    return true;
  });

  // 3. Compute KPI summary over visible entries (excluding opening entry from In/Out movement sums when preset === 'all')
  let totalInQty = 0;
  let totalOutQty = 0;
  let totalPurchaseCost = 0;
  let totalAmountPaid = 0;
  let totalSupplierDue = 0;
  let estConsumptionCost = 0;

  filteredChronological.forEach((e) => {
    if (e.type === "opening") return;
    totalInQty = roundStockQty(totalInQty + e.inQty);
    totalOutQty = roundStockQty(totalOutQty + e.outQty);
    if (e.type === "purchase") {
      totalPurchaseCost = roundCurrency(totalPurchaseCost + e.totalCost);
      totalAmountPaid = roundCurrency(totalAmountPaid + e.amountPaid);
      totalSupplierDue = roundCurrency(totalSupplierDue + e.remainingBalance);
    } else if (e.type === "consumption") {
      estConsumptionCost = roundCurrency(estConsumptionCost + e.totalCost);
    }
  });

  // 4. Build Daily Rollup Summary (oldest -> newest)
  const dayMap = new Map<string, RawMaterialDailySummaryRow>();
  filteredChronological.forEach((e) => {
    const dKey = formatDayKey(e.date);
    if (!dayMap.has(dKey)) {
      const dObj = new Date(e.date.getFullYear(), e.date.getMonth(), e.date.getDate());
      dayMap.set(dKey, {
        dateKey: dKey,
        dateObj: dObj,
        formattedDate: dObj.toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        }),
        entryCount: 0,
        inQty: 0,
        outQty: 0,
        purchaseCost: 0,
        amountPaid: 0,
        closingStock: e.runningStock,
      });
    }
    const row = dayMap.get(dKey)!;
    row.entryCount += 1;
    if (e.type !== "opening") {
      row.inQty = roundStockQty(row.inQty + e.inQty);
      row.outQty = roundStockQty(row.outQty + e.outQty);
    }
    if (e.type === "purchase") {
      row.purchaseCost = roundCurrency(row.purchaseCost + e.totalCost);
      row.amountPaid = roundCurrency(row.amountPaid + e.amountPaid);
    }
    row.closingStock = e.runningStock;
  });

  const dailySummaries = Array.from(dayMap.values()).sort(
    (a, b) => a.dateObj.getTime() - b.dateObj.getTime()
  );

  return {
    filteredChronological,
    summary: {
      openingStock: periodOpeningStock,
      totalInQty,
      totalOutQty,
      netChange: roundStockQty(periodClosingStock - periodOpeningStock),
      closingStock: periodClosingStock,
      totalPurchaseCost,
      totalAmountPaid,
      totalSupplierDue,
      estConsumptionCost,
      entryCount: filteredChronological.length,
    },
    dailySummaries,
  };
}

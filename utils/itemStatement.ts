import { normalizeDateValue } from "../src/config/firebase";
import type { DateInput, InventoryItem, RawMaterialPurchase } from "../src/types/models";
import { roundCurrency } from "./currency";
import {
  buildRawMaterialStatement,
  filterRawMaterialStatement,
  getRawMaterialDateBounds,
  RawMaterialDatePreset,
  roundStockQty,
} from "./rawMaterialStatement";

export type ItemStatementDatePreset = RawMaterialDatePreset;

export interface ItemStatementEntry {
  id: string;
  source: "item_stock_logs" | "raw_material_logs" | "synthetic";
  type: string;
  label: string;
  date: Date;
  timestamp: number;
  inQty: number;
  outQty: number;
  stockDelta: number;
  previousStock: number;
  runningStock: number;
  unitValue: number;
  totalValue: number;
  costPerUnit: number;
  totalCost: number;
  amountPaid: number;
  remainingBalance: number;
  supplierName?: string | null;
  createdBy?: string | null;
  notes: string;
  editable: boolean;
  originalLog?: any;
}

export interface ItemStatementDailyRow {
  dateKey: string;
  dateObj: Date;
  formattedDate: string;
  entryCount: number;
  inQty: number;
  outQty: number;
  value: number;
  closingStock: number;
}

export interface ItemStatementSummary {
  openingStock: number;
  totalInQty: number;
  totalOutQty: number;
  netChange: number;
  closingStock: number;
  totalProduction: number;
  totalSales: number;
  totalPurchaseCost: number;
  totalAmountPaid: number;
  totalSupplierDue: number;
  estSalesValue: number;
  closingStockValue: number;
  entryCount: number;
}

const LOG_LABELS: Record<string, string> = {
  initial: "Opening Stock Registered",
  opening: "Opening Stock Balance",
  production: "Production Output",
  production_adjustment: "Production Adjustment",
  production_rollback: "Production Rollback",
  sale: "Billed Sale",
  purchase: "Purchase Intake",
  consumption: "Used in Production",
  adjustment: "Manual Audit Adjustment",
  rollback: "Order / Stock Rollback",
};

function resolveDate(raw: DateInput, fallback?: DateInput): Date {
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

/**
 * Builds the chronological Item Account Statement (oldest -> newest) for both
 * Finished Products and Raw Materials with reconciled Opening & Running Stock Balance.
 */
export function buildItemAccountStatement(params: {
  item: InventoryItem | Record<string, any> | null | undefined;
  stockLogs: any[];
  rawMaterialLogs?: RawMaterialPurchase[];
}): ItemStatementEntry[] {
  const { item, stockLogs = [], rawMaterialLogs = [] } = params;
  if (!item?.id) return [];

  const isRawMaterial = item.itemType === "raw_material";
  const sellingRate = Number(item.sellingRate || item.sellingPrice || 0);
  const costPrice = Number(item.costPrice || 0);
  const currentStock = roundStockQty(
    Number(item.openingStock !== undefined ? item.openingStock : item.stock || 0)
  );

  // Scope logs strictly to the active item/material ID to prevent cross-item mixing
  const scopedStockLogs = (stockLogs || []).filter(
    (log: any) => !log?.itemId || log.itemId === item.id
  );
  const scopedRawMaterialLogs = (rawMaterialLogs || []).filter(
    (log: any) => (log?.materialId ?? log?.itemId) === item.id
  );

  // If this item is a raw material and has raw_material_logs, combine via buildRawMaterialStatement
  // while keeping editable flags aligned with item_stock_logs if needed.
  if (isRawMaterial && scopedRawMaterialLogs.length > 0) {
    const rmEntries = buildRawMaterialStatement({
      material: item,
      materialLogs: scopedRawMaterialLogs,
      itemStockLogs: scopedStockLogs,
    });
    return rmEntries.map((e) => {
      const isSale = e.type === "sale";
      const fallbackRate = isSale ? (sellingRate || costPrice) : costPrice;
      return {
        id: e.id,
        source: e.source,
        type: e.type,
        label: e.label,
        date: e.date,
        timestamp: e.timestamp,
        inQty: e.inQty,
        outQty: e.outQty,
        stockDelta: e.stockDelta,
        previousStock: e.previousStock,
        runningStock: e.runningStock,
        unitValue: e.costPerUnit || fallbackRate,
        totalValue: e.totalCost || roundCurrency(Math.abs(e.stockDelta) * fallbackRate),
        costPerUnit: e.costPerUnit,
        totalCost: e.totalCost,
        amountPaid: e.amountPaid,
        remainingBalance: e.remainingBalance,
        supplierName: e.supplierName || null,
        createdBy: e.originalLog?.createdBy || null,
        notes: e.notes,
        editable: false,
        originalLog: e.originalLog,
      };
    });
  }

  const rawEntries: Omit<ItemStatementEntry, "previousStock" | "runningStock">[] = [];
  let hasInitialLog = false;

  scopedStockLogs.forEach((log: any) => {
    const dt = resolveDate(log.date, log.createdAt);
    const typeKey = String(log.type || "adjustment").toLowerCase();
    const signedQty = roundStockQty(Number(log.quantity || 0));
    if (typeKey === "initial") {
      hasInitialLog = true;
    }

    const isSale = typeKey === "sale";
    const unitVal = isSale
      ? sellingRate
      : isRawMaterial
        ? costPrice
        : sellingRate > 0
          ? sellingRate
          : costPrice;
    const estVal = roundCurrency(Math.abs(signedQty) * unitVal);

    rawEntries.push({
      id: log.id,
      source: "item_stock_logs",
      type: typeKey,
      label: LOG_LABELS[typeKey] || typeKey.toUpperCase(),
      date: dt,
      timestamp: dt.getTime(),
      inQty: signedQty > 0 ? signedQty : 0,
      outQty: signedQty < 0 ? Math.abs(signedQty) : 0,
      stockDelta: signedQty,
      unitValue: roundCurrency(unitVal),
      totalValue: estVal,
      costPerUnit: isRawMaterial ? roundCurrency(costPrice) : 0,
      totalCost: isRawMaterial && signedQty > 0 ? roundCurrency(signedQty * costPrice) : 0,
      amountPaid: 0,
      remainingBalance: 0,
      supplierName: null,
      createdBy: log.createdBy || null,
      notes: String(log.notes || "").trim(),
      editable: typeKey !== "initial",
      originalLog: log,
    });
  });

  // Sort chronologically (oldest -> newest)
  rawEntries.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    if (a.type === "initial" && b.type !== "initial") return -1;
    if (b.type === "initial" && a.type !== "initial") return 1;
    return String(a.id).localeCompare(String(b.id));
  });

  const totalLoggedDelta = roundStockQty(
    rawEntries.reduce((sum, e) => sum + Number(e.stockDelta || 0), 0)
  );
  const unallocatedOpening = roundStockQty(currentStock - totalLoggedDelta);

  if (
    Math.abs(unallocatedOpening) > 0.001 ||
    (!hasInitialLog && rawEntries.length > 0 && unallocatedOpening > 0)
  ) {
    const createdDt = item.createdAt
      ? resolveDate(item.createdAt)
      : rawEntries.length > 0
        ? new Date(rawEntries[0].timestamp - 1000)
        : new Date();
    const earliestTs =
      rawEntries.length > 0
        ? Math.min(createdDt.getTime(), rawEntries[0].timestamp - 1000)
        : createdDt.getTime();
    const openingDate = new Date(earliestTs);
    const unitVal = isRawMaterial ? costPrice : sellingRate || costPrice;

    rawEntries.unshift({
      id: `opening-${item.id}`,
      source: "synthetic",
      type: "initial",
      label: "Opening Stock Balance",
      date: openingDate,
      timestamp: earliestTs,
      inQty: unallocatedOpening > 0 ? unallocatedOpening : 0,
      outQty: unallocatedOpening < 0 ? Math.abs(unallocatedOpening) : 0,
      stockDelta: unallocatedOpening,
      unitValue: roundCurrency(unitVal),
      totalValue: roundCurrency(Math.abs(unallocatedOpening) * unitVal),
      costPerUnit: isRawMaterial ? roundCurrency(costPrice) : 0,
      totalCost: 0,
      amountPaid: 0,
      remainingBalance: 0,
      supplierName: null,
      createdBy: null,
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
 * Filters chronological Item Account Statement entries and computes KPI & daily rollups.
 */
export function filterItemAccountStatement(params: {
  item: InventoryItem | Record<string, any> | null | undefined;
  chronologicalEntries: ItemStatementEntry[];
  currentStock: number;
  datePreset: ItemStatementDatePreset;
  customStart?: Date | null;
  customEnd?: Date | null;
  typeFilter: string;
  directionFilter: string;
  searchQuery: string;
}): {
  filteredChronological: ItemStatementEntry[];
  summary: ItemStatementSummary;
  dailySummaries: ItemStatementDailyRow[];
} {
  const {
    item,
    chronologicalEntries = [],
    currentStock = 0,
    datePreset,
    customStart,
    customEnd,
    typeFilter = "All",
    directionFilter = "All",
    searchQuery = "",
  } = params;

  const { startMs, endMs } = getRawMaterialDateBounds(datePreset, customStart, customEnd);

  // If raw_material using rawMaterialStatement source and no direction filter conflict, reuse bounds logic consistently
  const dateFiltered = chronologicalEntries.filter((entry) => {
    if (startMs !== null && entry.timestamp < startMs) return false;
    if (endMs !== null && entry.timestamp > endMs) return false;
    return true;
  });

  let periodOpeningStock = 0;
  let periodClosingStock = currentStock;

  if (datePreset === "all") {
    const initEntry = chronologicalEntries.find(
      (e) => e.type === "initial" || e.type === "opening"
    );
    periodOpeningStock = initEntry ? initEntry.runningStock : 0;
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

  const normType = String(typeFilter || "All").toLowerCase();
  const normDir = String(directionFilter || "All").toLowerCase();
  const q = (searchQuery || "").trim().toLowerCase();

  const filteredChronological = dateFiltered.filter((entry) => {
    if (normType !== "all") {
      if (normType === "production") {
        if (
          entry.type !== "production" &&
          entry.type !== "production_adjustment" &&
          entry.type !== "production_rollback"
        ) {
          return false;
        }
      } else if (normType === "rollback") {
        if (entry.type !== "rollback" && entry.type !== "production_rollback") {
          return false;
        }
      } else if (entry.type !== normType) {
        return false;
      }
    }

    if (normDir === "inflow" && entry.stockDelta <= 0) return false;
    if (normDir === "outflow" && entry.stockDelta >= 0) return false;

    if (q) {
      const matchLabel = entry.label.toLowerCase().includes(q);
      const matchType = entry.type.toLowerCase().includes(q);
      const matchNotes = (entry.notes || "").toLowerCase().includes(q);
      const matchSupplier = (entry.supplierName || "").toLowerCase().includes(q);
      const matchUser = (entry.createdBy || "").toLowerCase().includes(q);
      const matchQty = String(entry.stockDelta || "").includes(q);
      if (
        !matchLabel &&
        !matchType &&
        !matchNotes &&
        !matchSupplier &&
        !matchUser &&
        !matchQty
      ) {
        return false;
      }
    }

    return true;
  });

  let totalInQty = 0;
  let totalOutQty = 0;
  let totalProduction = 0;
  let totalSales = 0;
  let totalPurchaseCost = 0;
  let totalAmountPaid = 0;
  let totalSupplierDue = 0;
  let estSalesValue = 0;

  filteredChronological.forEach((e) => {
    if (e.type !== "initial" && e.type !== "opening") {
      totalInQty = roundStockQty(totalInQty + e.inQty);
      totalOutQty = roundStockQty(totalOutQty + e.outQty);
    }

    if (e.type === "production" || e.type === "production_adjustment") {
      if (e.stockDelta > 0) totalProduction = roundStockQty(totalProduction + e.stockDelta);
    } else if (e.type === "sale") {
      if (e.stockDelta < 0) {
        const sold = Math.abs(e.stockDelta);
        totalSales = roundStockQty(totalSales + sold);
        estSalesValue = roundCurrency(estSalesValue + e.totalValue);
      }
    } else if (e.type === "purchase") {
      totalPurchaseCost = roundCurrency(totalPurchaseCost + e.totalCost);
      totalAmountPaid = roundCurrency(totalAmountPaid + e.amountPaid);
      totalSupplierDue = roundCurrency(totalSupplierDue + e.remainingBalance);
    }
  });

  const dayMap = new Map<string, ItemStatementDailyRow>();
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
        value: 0,
        closingStock: e.runningStock,
      });
    }
    const row = dayMap.get(dKey)!;
    row.entryCount += 1;
    if (e.type !== "initial" && e.type !== "opening") {
      row.inQty = roundStockQty(row.inQty + e.inQty);
      row.outQty = roundStockQty(row.outQty + e.outQty);
    }
    row.value = roundCurrency(row.value + (e.totalCost > 0 ? e.totalCost : e.type === "sale" ? e.totalValue : 0));
    row.closingStock = e.runningStock;
  });

  const dailySummaries = Array.from(dayMap.values()).sort(
    (a, b) => a.dateObj.getTime() - b.dateObj.getTime()
  );

  const isRaw = item?.itemType === "raw_material";
  const unitVal = isRaw
    ? Number(item?.costPrice || 0)
    : Number(item?.sellingRate || item?.sellingPrice || item?.costPrice || 0);

  return {
    filteredChronological,
    summary: {
      openingStock: periodOpeningStock,
      totalInQty,
      totalOutQty,
      netChange: roundStockQty(periodClosingStock - periodOpeningStock),
      closingStock: periodClosingStock,
      totalProduction,
      totalSales,
      totalPurchaseCost,
      totalAmountPaid,
      totalSupplierDue,
      estSalesValue,
      closingStockValue: roundCurrency(periodClosingStock * unitVal),
      entryCount: filteredChronological.length,
    },
    dailySummaries,
  };
}

export { filterRawMaterialStatement };

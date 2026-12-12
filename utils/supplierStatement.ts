import { normalizeDateValue } from "../src/config/firebase";
import type { DateInput, RawMaterialPurchase, RawMaterialSupplier } from "../src/types/models";
import { roundCurrency } from "./currency";
import { getRawMaterialDateBounds, type RawMaterialDatePreset } from "./rawMaterialStatement";

export type SupplierStatementDatePreset = RawMaterialDatePreset;
export type SupplierStatementTypeFilter =
  | "all"
  | "purchase"
  | "payment"
  | "order"
  | "adjustment";
export type SupplierStatementDirectionFilter = "all" | "credit" | "debit";

export interface SupplierStatementEntry {
  id: string;
  source: "raw_material_logs" | "orders" | "synthetic";
  type: "opening" | "purchase" | "payment" | "order" | "adjustment";
  title: string;
  subtitle: string;
  materialName?: string | null;
  quantity?: number;
  unit?: string;
  rate?: number;
  date: Date;
  timestamp: number;
  creditAmount: number; // Increases balance owed to supplier (+Due)
  debitAmount: number; // Decreases balance owed / increases advance (-Paid / Offset)
  netEffect: number; // creditAmount - debitAmount
  previousBalance: number;
  runningBalance: number; // > 0 Owed/Due, < 0 Advance Credit, 0 Settled
  purchaseTotalCost: number;
  purchasePaid: number;
  purchaseRemaining: number;
  orderId?: string;
  orderTotal?: number;
  orderPaid?: number;
  orderBalanceDue?: number;
  paymentMethod?: string | null;
  notes: string;
  isSynthetic?: boolean;
  balanceType?: "owed" | "advance";
  editable: boolean;
  deletable: boolean;
  originalLog?: any;
}

export interface SupplierStatementDailyRow {
  dateKey: string;
  dateObj: Date;
  formattedDate: string;
  entryCount: number;
  creditTotal: number;
  debitTotal: number;
  netEffect: number;
  closingBalance: number;
}

export interface SupplierStatementSummary {
  openingBalance: number;
  totalCredit: number;
  totalDebit: number;
  totalPurchasesCost: number;
  totalPaidAtPurchase: number;
  totalDirectPayouts: number;
  totalOrderOffsets: number;
  totalOrdersGrossValue: number;
  totalAdjustmentsNet: number;
  netChange: number;
  closingBalance: number;
  entryCount: number;
  purchaseCount: number;
  paymentCount: number;
  orderCount: number;
}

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

export function isSupplierOrderMatch(order: any, supplierId: string): boolean {
  if (!order || !supplierId) return false;
  const status = String(order.status || "").toLowerCase();
  if (status === "cancelled" || Boolean(order.unavailableToDeliver)) return false;
  const cid = order.customerId;
  return (
    cid === supplierId ||
    cid === `sup_${supplierId}` ||
    cid === `supplier_${supplierId}`
  );
}

/**
 * Builds a chronological double-entry Supplier Account Statement (oldest -> newest)
 * combining material purchases, direct payouts, brick order offsets, adjustments,
 * and reconciled opening balance.
 */
export function buildSupplierStatement(params: {
  supplier: RawMaterialSupplier | Record<string, any> | null | undefined;
  logs: RawMaterialPurchase[];
  orders?: any[];
}): SupplierStatementEntry[] {
  const { supplier, logs = [], orders = [] } = params;
  if (!supplier?.id) return [];

  const sId = supplier.id;
  const rawEntries: Omit<SupplierStatementEntry, "previousBalance" | "runningBalance">[] = [];

  // 1. Ledger transactions from raw_material_logs scoped strictly to supplier.id
  (logs || []).forEach((log: any) => {
    if (!log || log.supplierId !== sId) return;
    const dt = resolveDate(log.date, log.createdAt);
    const tType = String(log.type || "").toLowerCase();

    if (tType === "purchase") {
      const qty = Number(log.quantity || 0);
      const rate = roundCurrency(Number(log.costPerUnit ?? log.rate ?? 0));
      const totalCost = roundCurrency(
        log.totalCost !== undefined ? Number(log.totalCost) : qty * rate
      );
      const amountPaid = roundCurrency(
        log.amountPaid !== undefined ? Number(log.amountPaid) : 0
      );
      const remainingBalance = roundCurrency(
        log.remainingBalance !== undefined
          ? Number(log.remainingBalance)
          : Math.max(0, totalCost - amountPaid)
      );
      // Use exact effective paid credit offset when remainingBalance differs slightly
      const effectivePaid = roundCurrency(Math.max(0, totalCost - remainingBalance));

      rawEntries.push({
        id: log.id,
        source: "raw_material_logs",
        type: "purchase",
        title: `Purchase: ${log.materialName || "Raw Material"}`,
        subtitle:
          qty > 0
            ? `${qty} ${log.unit || "units"}${rate > 0 ? ` @ ${rate}` : ""}`
            : (log.materialName ? "Direct Billed Entry" : "Material Purchase"),
        materialName: log.materialName || null,
        quantity: qty,
        unit: log.unit || "",
        rate,
        date: dt,
        timestamp: dt.getTime(),
        creditAmount: totalCost,
        debitAmount: effectivePaid,
        netEffect: roundCurrency(totalCost - effectivePaid),
        purchaseTotalCost: totalCost,
        purchasePaid: amountPaid,
        purchaseRemaining: remainingBalance,
        paymentMethod: log.paymentMethod || null,
        notes: String(log.notes || "").trim(),
        editable: true,
        deletable: true,
        originalLog: log,
      });
    } else if (tType === "payment") {
      const amt = roundCurrency(Math.abs(Number(log.amount || 0)));
      const isAdvancePayment = Boolean(
        (log as any).isAdvance ||
        log.materialName === "Supplier Advance" ||
        String(log.notes || "").toLowerCase().includes("advance")
      );
      rawEntries.push({
        id: log.id,
        source: "raw_material_logs",
        type: "payment",
        title: isAdvancePayment ? "Advance Payment" : "Balance Payment",
        subtitle: log.paymentMethod ? `Via ${log.paymentMethod}` : (isAdvancePayment ? "Supplier Advance Credit" : "Direct Supplier Payout"),
        date: dt,
        timestamp: dt.getTime(),
        creditAmount: 0,
        debitAmount: amt,
        netEffect: -amt,
        purchaseTotalCost: 0,
        purchasePaid: 0,
        purchaseRemaining: 0,
        paymentMethod: log.paymentMethod || null,
        notes: String(log.notes || "").trim(),
        editable: true,
        deletable: true,
        originalLog: log,
      });
    } else if (tType === "opening") {
      const rawAmt = Number(log.amount || 0);
      const isAdvance = log.balanceType === "advance" || rawAmt < 0;
      const absAmt = roundCurrency(Math.abs(rawAmt));
      rawEntries.push({
        id: log.id,
        source: "raw_material_logs",
        type: "opening",
        title: "Opening Outstanding Balance",
        subtitle: isAdvance ? "Initial Advance Credit" : "Initial Balance Owed",
        date: dt,
        timestamp: dt.getTime(),
        creditAmount: isAdvance ? 0 : absAmt,
        debitAmount: isAdvance ? absAmt : 0,
        netEffect: isAdvance ? -absAmt : absAmt,
        purchaseTotalCost: 0,
        purchasePaid: 0,
        purchaseRemaining: 0,
        notes: String(log.notes || "").trim(),
        balanceType: isAdvance ? "advance" : "owed",
        isSynthetic: Boolean(log.isSynthetic),
        editable: false,
        deletable: !log.isSynthetic,
        originalLog: log,
      });
    } else if (tType === "adjustment") {
      const rawAmt = Number(log.amount || 0);
      const absAmt = roundCurrency(Math.abs(rawAmt));
      const isPayable = rawAmt >= 0;
      rawEntries.push({
        id: log.id,
        source: "raw_material_logs",
        type: "adjustment",
        title: "Balance Adjustment",
        subtitle: isPayable ? "Payable Adjustment (+Due)" : "Credit Adjustment (-Due)",
        date: dt,
        timestamp: dt.getTime(),
        creditAmount: isPayable ? absAmt : 0,
        debitAmount: isPayable ? 0 : absAmt,
        netEffect: isPayable ? absAmt : -absAmt,
        purchaseTotalCost: 0,
        purchasePaid: 0,
        purchaseRemaining: 0,
        notes: String(log.notes || "").trim(),
        editable: false,
        deletable: true,
        originalLog: log,
      });
    }
  });

  // 2. Product / Brick Orders offset for this supplier
  (orders || []).forEach((o: any) => {
    if (!isSupplierOrderMatch(o, sId)) return;
    const dt = resolveDate(o.createdAt || o.orderedDate, o.date);
    const total = roundCurrency(Number(o.total || 0));
    const paid = roundCurrency(Number(o.paidAmount || 0));
    const balDue =
      o.balanceDue !== undefined && o.balanceDue !== null
        ? roundCurrency(Number(o.balanceDue))
        : roundCurrency(Math.max(0, total - paid));
    // Orders sold on account to a supplier offset/reduce what the business owes the supplier
    const orderOffset = balDue > 0 ? balDue : paid === 0 ? total : 0;

    rawEntries.push({
      id: `order-${o.id}`,
      source: "orders",
      type: "order",
      title: `Order #${String(o.id || "").slice(-6).toUpperCase()} • ${o.itemName || "Brick Order"}`,
      subtitle: `${o.quantity ? `${o.quantity} pcs` : "Order"}${paid > 0 ? ` • Cash Paid: ${paid}` : ""}`,
      materialName: o.itemName || "Brick Order",
      quantity: Number(o.quantity || 0),
      date: dt,
      timestamp: dt.getTime(),
      creditAmount: 0,
      debitAmount: orderOffset,
      netEffect: -orderOffset,
      purchaseTotalCost: 0,
      purchasePaid: 0,
      purchaseRemaining: 0,
      orderId: o.id,
      orderTotal: total,
      orderPaid: paid,
      orderBalanceDue: balDue,
      notes: String(o.notes || o.description || "").trim(),
      editable: false,
      deletable: false,
      originalLog: o,
    });
  });

  // 3. Reconcile Opening Balance if not explicitly stored as an opening log
  const hasOpeningLog = rawEntries.some((e) => e.type === "opening");
  if (!hasOpeningLog) {
    const storedBal = roundCurrency(Number(supplier.balance || 0));
    const storedOpening =
      supplier.openingBalance !== undefined && supplier.openingBalance !== null
        ? roundCurrency(Number(supplier.openingBalance))
        : null;
    const netTransacted = roundCurrency(
      rawEntries.reduce((sum, e) => sum + e.netEffect, 0)
    );
    const unallocatedDiff = roundCurrency(storedBal - netTransacted);

    let effectiveOpening = 0;
    if (storedOpening !== null && Math.abs(storedOpening) > 0.01) {
      effectiveOpening = storedOpening;
    } else if (Math.abs(unallocatedDiff) > 0.01) {
      effectiveOpening = unallocatedDiff;
    }

    if (Math.abs(effectiveOpening) > 0.01) {
      const createdDt = resolveDate(supplier.createdAt);
      const earliestTs =
        rawEntries.length > 0
          ? Math.min(createdDt.getTime(), Math.min(...rawEntries.map((r) => r.timestamp)) - 1000)
          : createdDt.getTime() - 1000;
      const isAdvance = effectiveOpening < 0;
      const absOpening = roundCurrency(Math.abs(effectiveOpening));

      rawEntries.unshift({
        id: `opening-${sId}`,
        source: "synthetic",
        type: "opening",
        title: "Opening Outstanding Balance",
        subtitle: isAdvance ? "Initial Advance Credit" : "Initial Balance Owed",
        date: new Date(earliestTs),
        timestamp: earliestTs,
        creditAmount: isAdvance ? 0 : absOpening,
        debitAmount: isAdvance ? absOpening : 0,
        netEffect: isAdvance ? -absOpening : absOpening,
        purchaseTotalCost: 0,
        purchasePaid: 0,
        purchaseRemaining: 0,
        notes: "Opening Balance recorded at profile creation",
        balanceType: isAdvance ? "advance" : "owed",
        isSynthetic: true,
        editable: false,
        deletable: false,
      });
    }
  }

  // Sort chronologically (oldest -> newest)
  rawEntries.sort((a, b) => {
    if (a.type === "opening" && b.type !== "opening") return -1;
    if (b.type === "opening" && a.type !== "opening") return 1;
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    if (a.type === "purchase" && b.type !== "purchase") return -1;
    if (b.type === "purchase" && a.type !== "purchase") return 1;
    return String(a.id).localeCompare(String(b.id));
  });

  let running = 0;
  return rawEntries.map((entry) => {
    const prev = running;
    running = roundCurrency(running + entry.netEffect);
    return {
      ...entry,
      previousBalance: prev,
      runningBalance: running,
    };
  });
}

/**
 * Filters chronological Supplier Account Statement entries and computes KPI & daily summaries.
 */
export function filterSupplierStatement(params: {
  chronologicalEntries: SupplierStatementEntry[];
  currentBalance: number;
  datePreset: SupplierStatementDatePreset;
  customStart?: Date | null;
  customEnd?: Date | null;
  typeFilter: SupplierStatementTypeFilter;
  directionFilter: SupplierStatementDirectionFilter;
  searchQuery: string;
}): {
  filteredChronological: SupplierStatementEntry[];
  summary: SupplierStatementSummary;
  dailySummaries: SupplierStatementDailyRow[];
} {
  const {
    chronologicalEntries = [],
    currentBalance = 0,
    datePreset,
    customStart,
    customEnd,
    typeFilter = "all",
    directionFilter = "all",
    searchQuery = "",
  } = params;

  const { startMs, endMs } = getRawMaterialDateBounds(datePreset, customStart, customEnd);

  const dateFiltered = chronologicalEntries.filter((entry) => {
    if (startMs !== null && entry.timestamp < startMs) return false;
    if (endMs !== null && entry.timestamp > endMs) return false;
    return true;
  });

  let periodOpeningBalance = 0;
  let periodClosingBalance = roundCurrency(currentBalance);

  if (datePreset === "all") {
    const openingEntry = chronologicalEntries.find((e) => e.type === "opening");
    periodOpeningBalance = openingEntry ? openingEntry.runningBalance : 0;
    periodClosingBalance =
      chronologicalEntries.length > 0
        ? chronologicalEntries[chronologicalEntries.length - 1].runningBalance
        : roundCurrency(currentBalance);
  } else if (dateFiltered.length > 0) {
    periodOpeningBalance = dateFiltered[0].previousBalance;
    periodClosingBalance = dateFiltered[dateFiltered.length - 1].runningBalance;
  } else if (startMs !== null) {
    const beforeStart = chronologicalEntries.filter((e) => e.timestamp < startMs);
    periodOpeningBalance =
      beforeStart.length > 0 ? beforeStart[beforeStart.length - 1].runningBalance : 0;
    periodClosingBalance = periodOpeningBalance;
  }

  const q = (searchQuery || "").trim().toLowerCase();
  const filteredChronological = dateFiltered.filter((entry) => {
    if (typeFilter !== "all" && entry.type !== typeFilter) return false;
    if (directionFilter === "credit" && entry.creditAmount <= 0) return false;
    if (directionFilter === "debit" && entry.debitAmount <= 0) return false;

    if (q) {
      const matchTitle = entry.title.toLowerCase().includes(q);
      const matchSub = entry.subtitle.toLowerCase().includes(q);
      const matchNotes = (entry.notes || "").toLowerCase().includes(q);
      const matchMat = (entry.materialName || "").toLowerCase().includes(q);
      const matchOrder = (entry.orderId || "").toLowerCase().includes(q);
      const matchCredit = entry.creditAmount > 0 && String(entry.creditAmount).includes(q);
      const matchDebit = entry.debitAmount > 0 && String(entry.debitAmount).includes(q);
      if (
        !matchTitle &&
        !matchSub &&
        !matchNotes &&
        !matchMat &&
        !matchOrder &&
        !matchCredit &&
        !matchDebit
      ) {
        return false;
      }
    }
    return true;
  });

  let totalCredit = 0;
  let totalDebit = 0;
  let totalPurchasesCost = 0;
  let totalPaidAtPurchase = 0;
  let totalDirectPayouts = 0;
  let totalOrderOffsets = 0;
  let totalOrdersGrossValue = 0;
  let totalAdjustmentsNet = 0;
  let purchaseCount = 0;
  let paymentCount = 0;
  let orderCount = 0;

  filteredChronological.forEach((e) => {
    if (e.type === "opening") return;

    totalCredit = roundCurrency(totalCredit + e.creditAmount);
    totalDebit = roundCurrency(totalDebit + e.debitAmount);

    if (e.type === "purchase") {
      purchaseCount += 1;
      totalPurchasesCost = roundCurrency(totalPurchasesCost + e.purchaseTotalCost);
      totalPaidAtPurchase = roundCurrency(totalPaidAtPurchase + e.debitAmount);
    } else if (e.type === "payment") {
      paymentCount += 1;
      totalDirectPayouts = roundCurrency(totalDirectPayouts + e.debitAmount);
    } else if (e.type === "order") {
      orderCount += 1;
      totalOrderOffsets = roundCurrency(totalOrderOffsets + e.debitAmount);
      totalOrdersGrossValue = roundCurrency(totalOrdersGrossValue + Number(e.orderTotal || 0));
    } else if (e.type === "adjustment") {
      totalAdjustmentsNet = roundCurrency(totalAdjustmentsNet + e.netEffect);
    }
  });

  const dayMap = new Map<string, SupplierStatementDailyRow>();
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
        creditTotal: 0,
        debitTotal: 0,
        netEffect: 0,
        closingBalance: e.runningBalance,
      });
    }
    const row = dayMap.get(dKey)!;
    row.entryCount += 1;
    if (e.type !== "opening") {
      row.creditTotal = roundCurrency(row.creditTotal + e.creditAmount);
      row.debitTotal = roundCurrency(row.debitTotal + e.debitAmount);
      row.netEffect = roundCurrency(row.netEffect + e.netEffect);
    }
    row.closingBalance = e.runningBalance;
  });

  const dailySummaries = Array.from(dayMap.values()).sort(
    (a, b) => a.dateObj.getTime() - b.dateObj.getTime()
  );

  return {
    filteredChronological,
    summary: {
      openingBalance: periodOpeningBalance,
      totalCredit,
      totalDebit,
      totalPurchasesCost,
      totalPaidAtPurchase,
      totalDirectPayouts,
      totalOrderOffsets,
      totalOrdersGrossValue,
      totalAdjustmentsNet,
      netChange: roundCurrency(periodClosingBalance - periodOpeningBalance),
      closingBalance: periodClosingBalance,
      entryCount: filteredChronological.length,
      purchaseCount,
      paymentCount,
      orderCount,
    },
    dailySummaries,
  };
}

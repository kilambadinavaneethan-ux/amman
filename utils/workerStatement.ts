import { normalizeDateValue } from "../src/config/firebase";
import type { DateInput, Worker } from "../src/types/models";
import { roundCurrency } from "./currency";
import { getAttendanceUnitRate, getAttendanceWage } from "./ledgerCalculations";
import { getRawMaterialDateBounds, type RawMaterialDatePreset } from "./rawMaterialStatement";

export type WorkerStatementDatePreset = RawMaterialDatePreset;
export type WorkerStatementTypeFilter =
  | "all"
  | "attendance"
  | "loading"
  | "payment"
  | "bonus"
  | "order";
export type WorkerStatementDirectionFilter = "all" | "credit" | "debit";

export type WorkerStatementEntryKind =
  | "attendance"
  | "loading"
  | "unloading"
  | "payment"
  | "bonus"
  | "order"
  | "order_payment";

export interface WorkerStatementEntry {
  id: string;
  source: "workerAttendance" | "orders" | "workerPayments" | "workerBonuses" | "payments";
  type: WorkerStatementEntryKind;
  title: string;
  subtitle: string;
  date: Date;
  timestamp: number;
  creditAmount: number; // +Wages earned / Advance repaid
  debitAmount: number; // -Wages paid / Advance given
  netEffect: number; // creditAmount - debitAmount on Wage Balance
  bonusAmount: number; // Separate bonus incentive (tracked cleanly outside wage due)
  orderTotal: number;
  orderPaid: number;
  orderDue: number;
  bagsProduced: number;
  status?: string;
  method?: string;
  notes: string;
  previousBalance: number;
  runningBalance: number; // > 0 Pending Due to Worker, < 0 Advance Paid
  editable: boolean;
  editTargetType?: "attendance" | "payment" | "bonus";
  originalLog?: any;
}

export interface WorkerStatementDailyRow {
  dateKey: string;
  dateObj: Date;
  formattedDate: string;
  entryCount: number;
  creditTotal: number;
  debitTotal: number;
  bonusTotal: number;
  netEffect: number;
  bagsProduced: number;
  closingBalance: number;
}

export interface WorkerStatementSummary {
  openingBalance: number;
  totalEarned: number;
  totalAttendanceWages: number;
  totalLoadingWages: number;
  totalUnloadingWages: number;
  totalPaid: number;
  totalBonuses: number;
  totalOrderValue: number;
  totalOrderDue: number;
  totalOrderPayments: number;
  totalBagsProduced: number;
  netChange: number;
  closingBalance: number;
  entryCount: number;
  shiftCount: number;
  payoutCount: number;
  bonusCount: number;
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

function isWorkerPaymentMatch(p: any, worker: any): boolean {
  if (!p || !worker?.id) return false;
  const targetIdStr = String(worker.id).trim();
  const wIdStr = p.workerId !== undefined ? String(p.workerId).trim() : "";
  if (
    wIdStr === targetIdStr ||
    wIdStr === `worker_${targetIdStr}` ||
    wIdStr === `w_${targetIdStr}` ||
    `worker_${wIdStr}` === targetIdStr ||
    `w_${wIdStr}` === targetIdStr
  ) {
    return true;
  }
  const workerName = String(worker.name || "").trim().toLowerCase();
  if (
    workerName &&
    p.workerName &&
    String(p.workerName).trim().toLowerCase() === workerName &&
    (!p.workerId || p.workerId === "undefined")
  ) {
    return true;
  }
  return false;
}

function isWorkerOrderCustomerMatch(customerId: any, workerId: string): boolean {
  if (!customerId || !workerId) return false;
  const cid = String(customerId);
  const wid = String(workerId);
  return cid === wid || cid === `worker_${wid}` || cid === `w_${wid}`;
}

/**
 * Builds the complete chronological Worker Account Statement (oldest -> newest)
 * combining attendance shifts, loading/unloading wages, payouts, bonuses, and brick orders/payments.
 */
export function buildWorkerStatement(params: {
  worker: Worker | Record<string, any> | null | undefined;
  attendanceLogs: any[];
  paymentLogs: any[];
  bonusLogs: any[];
  orders: any[];
  orderPaymentLogs?: any[];
}): WorkerStatementEntry[] {
  const {
    worker,
    attendanceLogs = [],
    paymentLogs = [],
    bonusLogs = [],
    orders = [],
    orderPaymentLogs = [],
  } = params;

  if (!worker?.id) return [];
  const wId = String(worker.id);
  const isPieceRate = worker.billingSystem === "Piece-Rate";
  const rawEntries: Omit<WorkerStatementEntry, "previousBalance" | "runningBalance">[] = [];

  // 1. Attendance & Production Shifts
  (attendanceLogs || []).forEach((att: any) => {
    if (!att || String(att.workerId || "") !== wId) return;
    const dt = resolveDate(att.createdAt, att.date);
    const isAbsent = att.status === "absent";
    const wage = isAbsent ? 0 : roundCurrency(getAttendanceWage(att, worker as Worker));
    const unitRate = getAttendanceUnitRate(att, worker as Worker);
    const pieces = Number(att.piecesProduced || 0);
    const otHours = Number(att.overtimeHours || 0);

    let title = "Shift: Absent";
    let subtitle = "Marked Absent";

    if (!isAbsent) {
      if (isPieceRate) {
        title = `Production Shift`;
        subtitle = `${pieces} bag(s) @ ₹${unitRate}/bag`;
      } else {
        title = att.status === "half-day" ? "Shift: Half-Day" : "Shift: Present";
        const baseWage = att.status === "half-day" ? unitRate / 2 : unitRate;
        subtitle = `@ ₹${baseWage}`;
        if (otHours > 0) {
          subtitle += ` + ${otHours}h OT`;
        }
      }
    }

    rawEntries.push({
      id: `att-${att.id}`,
      source: "workerAttendance",
      type: "attendance",
      title,
      subtitle,
      date: dt,
      timestamp: dt.getTime(),
      creditAmount: wage,
      debitAmount: 0,
      netEffect: wage,
      bonusAmount: 0,
      orderTotal: 0,
      orderPaid: 0,
      orderDue: 0,
      bagsProduced: isAbsent ? 0 : pieces,
      status: att.status,
      notes: String(att.notes || "").trim(),
      editable: true,
      editTargetType: "attendance",
      originalLog: att,
    });
  });

  // 2. Loading & Unloading Wages from Orders
  (orders || []).forEach((o: any) => {
    if (!o) return;
    const dt = resolveDate(o.createdAt, o.orderedDate || o.date);
    const orderTag = `#${String(o.id || "").slice(-6).toUpperCase()}`;

    if (String(o.loadingWorkerId || "") === wId) {
      const charge = roundCurrency(Number(o.loadingCharge || 0));
      if (charge > 0) {
        rawEntries.push({
          id: `load-${o.id}`,
          source: "orders",
          type: "loading",
          title: `Loading: Order ${orderTag}`,
          subtitle: `${o.customerName || "Customer"}${o.quantity ? ` • ${o.quantity} pcs` : ""}`,
          date: dt,
          timestamp: dt.getTime(),
          creditAmount: charge,
          debitAmount: 0,
          netEffect: charge,
          bonusAmount: 0,
          orderTotal: 0,
          orderPaid: 0,
          orderDue: 0,
          bagsProduced: 0,
          notes: String(o.notes || "").trim(),
          editable: false,
          originalLog: o,
        });
      }
    }

    if (String(o.unloadingWorkerId || "") === wId) {
      const charge = roundCurrency(Number(o.unloadingCharge || 0));
      if (charge > 0) {
        rawEntries.push({
          id: `unload-${o.id}`,
          source: "orders",
          type: "unloading",
          title: `Unloading: Order ${orderTag}`,
          subtitle: `${o.customerName || "Customer"}${o.quantity ? ` • ${o.quantity} pcs` : ""}`,
          date: dt,
          timestamp: dt.getTime(),
          creditAmount: charge,
          debitAmount: 0,
          netEffect: charge,
          bonusAmount: 0,
          orderTotal: 0,
          orderPaid: 0,
          orderDue: 0,
          bagsProduced: 0,
          notes: String(o.notes || "").trim(),
          editable: false,
          originalLog: o,
        });
      }
    }
  });

  // 3. Direct Wage / Advance Payouts
  (paymentLogs || []).forEach((p: any) => {
    if (!isWorkerPaymentMatch(p, worker)) return;
    const dt = resolveDate(p.createdAt, p.date || p.paymentDate);
    const rawAmt = Number(p.amount ?? p.paidAmount ?? p.totalAmount ?? 0);
    const isRepay = rawAmt < 0;
    const absAmt = roundCurrency(Math.abs(rawAmt));
    const method = p.method || p.paymentMethod || "Cash";

    rawEntries.push({
      id: `pay-${p.id}`,
      source: "workerPayments",
      type: "payment",
      title: isRepay ? "Advance Repaid" : "Wage Payment",
      subtitle: `Via ${method}`,
      date: dt,
      timestamp: dt.getTime(),
      creditAmount: isRepay ? absAmt : 0,
      debitAmount: isRepay ? 0 : absAmt,
      netEffect: isRepay ? absAmt : -absAmt,
      bonusAmount: 0,
      orderTotal: 0,
      orderPaid: 0,
      orderDue: 0,
      bagsProduced: 0,
      method,
      notes: String(p.notes || "").trim(),
      editable: true,
      editTargetType: "payment",
      originalLog: p,
    });
  });

  // 4. Separate Worker Bonuses (displayed in statement without skewing Wage Balance)
  (bonusLogs || []).forEach((b: any) => {
    if (!b || (b.workerId && String(b.workerId) !== wId)) return;
    const amt = roundCurrency(Number(b.amount || 0));
    if (amt <= 0) return;
    const dt = resolveDate(b.createdAt, b.date);

    rawEntries.push({
      id: `bonus-${b.id}`,
      source: "workerBonuses",
      type: "bonus",
      title: `Bonus: ${b.reason || "Performance Bonus"}`,
      subtitle: "Separate Bonus Reward",
      date: dt,
      timestamp: dt.getTime(),
      creditAmount: 0,
      debitAmount: 0,
      netEffect: 0,
      bonusAmount: amt,
      orderTotal: 0,
      orderPaid: 0,
      orderDue: 0,
      bagsProduced: 0,
      notes: String(b.notes || "").trim(),
      editable: true,
      editTargetType: "bonus",
      originalLog: b,
    });
  });

  // 5. Worker Product / Brick Orders
  (orders || []).forEach((o: any) => {
    if (!o || !isWorkerOrderCustomerMatch(o.customerId, wId)) return;
    const status = String(o.status || "").toLowerCase();
    if (status === "cancelled" || Boolean(o.unavailableToDeliver)) return;
    const dt = resolveDate(o.createdAt, o.orderedDate || o.date);
    const total = roundCurrency(Number(o.total || 0));
    const paid = roundCurrency(Number(o.paidAmount || 0));
    const due =
      o.balanceDue !== undefined && o.balanceDue !== null
        ? roundCurrency(Number(o.balanceDue))
        : roundCurrency(Math.max(0, total - paid));
    const orderTag = `#${String(o.id || "").slice(-6).toUpperCase()}`;

    rawEntries.push({
      id: `order-${o.id}`,
      source: "orders",
      type: "order",
      title: `Brick Order ${orderTag}`,
      subtitle: `${o.itemName || "Bricks"}${o.quantity ? ` • ${o.quantity} pcs` : ""} (Paid ${paid} / Due ${due})`,
      date: dt,
      timestamp: dt.getTime(),
      creditAmount: 0,
      debitAmount: 0,
      netEffect: 0,
      bonusAmount: 0,
      orderTotal: total,
      orderPaid: paid,
      orderDue: due,
      bagsProduced: 0,
      notes: String(o.notes || o.description || "").trim(),
      editable: false,
      originalLog: o,
    });
  });

  // 6. Order Payment Records from `payments` collection
  (orderPaymentLogs || []).forEach((op: any) => {
    if (!op || !isWorkerOrderCustomerMatch(op.customerId, wId)) return;
    const amt = roundCurrency(Number(op.amount || 0));
    if (amt <= 0) return;
    const dt = resolveDate(op.createdAt, op.date || op.paymentDate);
    const method = op.paymentMethod || op.method || "Cash";

    rawEntries.push({
      id: `opay-${op.id}`,
      source: "payments",
      type: "order_payment",
      title: "Order Payment",
      subtitle: `Paid ₹${amt.toLocaleString("en-IN")} via ${method}`,
      date: dt,
      timestamp: dt.getTime(),
      creditAmount: 0,
      debitAmount: 0,
      netEffect: 0,
      bonusAmount: 0,
      orderTotal: 0,
      orderPaid: amt,
      orderDue: 0,
      bagsProduced: 0,
      method,
      notes: String(op.notes || "").trim(),
      editable: false,
      originalLog: op,
    });
  });

  // Sort chronologically (oldest -> newest)
  rawEntries.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    if (a.type === "attendance" && b.type === "payment") return -1;
    if (a.type === "payment" && b.type === "attendance") return 1;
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
 * Filters chronological Worker Account Statement entries by date, type, direction, and search
 * and calculates period-accurate Opening Balance, Closing Balance, and Daily Summaries.
 */
export function filterWorkerStatement(params: {
  chronologicalEntries: WorkerStatementEntry[];
  datePreset: WorkerStatementDatePreset;
  customStart?: Date | null;
  customEnd?: Date | null;
  typeFilter: WorkerStatementTypeFilter;
  directionFilter: WorkerStatementDirectionFilter;
  searchQuery: string;
}): {
  filteredChronological: WorkerStatementEntry[];
  summary: WorkerStatementSummary;
  dailySummaries: WorkerStatementDailyRow[];
} {
  const {
    chronologicalEntries = [],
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
  let periodClosingBalance = 0;

  if (datePreset === "all") {
    periodOpeningBalance = 0;
    periodClosingBalance =
      chronologicalEntries.length > 0
        ? chronologicalEntries[chronologicalEntries.length - 1].runningBalance
        : 0;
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
    if (typeFilter !== "all") {
      if (typeFilter === "loading") {
        if (entry.type !== "loading" && entry.type !== "unloading") return false;
      } else if (typeFilter === "order") {
        if (entry.type !== "order" && entry.type !== "order_payment") return false;
      } else if (entry.type !== typeFilter) {
        return false;
      }
    }

    if (directionFilter === "credit" && entry.creditAmount <= 0) return false;
    if (directionFilter === "debit" && entry.debitAmount <= 0) return false;

    if (q) {
      const matchTitle = entry.title.toLowerCase().includes(q);
      const matchSub = entry.subtitle.toLowerCase().includes(q);
      const matchNotes = (entry.notes || "").toLowerCase().includes(q);
      const matchMethod = (entry.method || "").toLowerCase().includes(q);
      const matchAmt =
        (entry.creditAmount > 0 && String(entry.creditAmount).includes(q)) ||
        (entry.debitAmount > 0 && String(entry.debitAmount).includes(q)) ||
        (entry.bonusAmount > 0 && String(entry.bonusAmount).includes(q)) ||
        (entry.orderTotal > 0 && String(entry.orderTotal).includes(q));
      if (!matchTitle && !matchSub && !matchNotes && !matchMethod && !matchAmt) {
        return false;
      }
    }
    return true;
  });

  let totalEarned = 0;
  let totalAttendanceWages = 0;
  let totalLoadingWages = 0;
  let totalUnloadingWages = 0;
  let totalPaid = 0;
  let totalBonuses = 0;
  let totalOrderValue = 0;
  let totalOrderDue = 0;
  let totalOrderPayments = 0;
  let totalBagsProduced = 0;
  let shiftCount = 0;
  let payoutCount = 0;
  let bonusCount = 0;
  let orderCount = 0;

  filteredChronological.forEach((e) => {
    totalEarned = roundCurrency(totalEarned + e.creditAmount);
    totalPaid = roundCurrency(totalPaid + e.debitAmount);

    if (e.type === "attendance") {
      shiftCount += 1;
      totalAttendanceWages = roundCurrency(totalAttendanceWages + e.creditAmount);
      totalBagsProduced += Number(e.bagsProduced || 0);
    } else if (e.type === "loading") {
      totalLoadingWages = roundCurrency(totalLoadingWages + e.creditAmount);
    } else if (e.type === "unloading") {
      totalUnloadingWages = roundCurrency(totalUnloadingWages + e.creditAmount);
    } else if (e.type === "payment") {
      payoutCount += 1;
    } else if (e.type === "bonus") {
      bonusCount += 1;
      totalBonuses = roundCurrency(totalBonuses + e.bonusAmount);
    } else if (e.type === "order") {
      orderCount += 1;
      totalOrderValue = roundCurrency(totalOrderValue + e.orderTotal);
      totalOrderDue = roundCurrency(totalOrderDue + e.orderDue);
    } else if (e.type === "order_payment") {
      totalOrderPayments = roundCurrency(totalOrderPayments + e.orderPaid);
    }
  });

  const dayMap = new Map<string, WorkerStatementDailyRow>();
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
        bonusTotal: 0,
        netEffect: 0,
        bagsProduced: 0,
        closingBalance: e.runningBalance,
      });
    }
    const row = dayMap.get(dKey)!;
    row.entryCount += 1;
    row.creditTotal = roundCurrency(row.creditTotal + e.creditAmount);
    row.debitTotal = roundCurrency(row.debitTotal + e.debitAmount);
    row.bonusTotal = roundCurrency(row.bonusTotal + e.bonusAmount);
    row.netEffect = roundCurrency(row.netEffect + e.netEffect);
    row.bagsProduced += Number(e.bagsProduced || 0);
    row.closingBalance = e.runningBalance;
  });

  const dailySummaries = Array.from(dayMap.values()).sort(
    (a, b) => a.dateObj.getTime() - b.dateObj.getTime()
  );

  return {
    filteredChronological,
    summary: {
      openingBalance: periodOpeningBalance,
      totalEarned,
      totalAttendanceWages,
      totalLoadingWages,
      totalUnloadingWages,
      totalPaid,
      totalBonuses,
      totalOrderValue,
      totalOrderDue,
      totalOrderPayments,
      totalBagsProduced,
      netChange: roundCurrency(periodClosingBalance - periodOpeningBalance),
      closingBalance: periodClosingBalance,
      entryCount: filteredChronological.length,
      shiftCount,
      payoutCount,
      bonusCount,
      orderCount,
    },
    dailySummaries,
  };
}

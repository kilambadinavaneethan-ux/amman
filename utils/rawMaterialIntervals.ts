import { normalizeDateValue } from "../src/config/firebase";
import { DateInput, RawMaterialPurchase, WorkerAttendance } from "../src/types/models";

export interface PurchaseIntervalResult {
  formatted: string;
  unit: string;
  subtext: string;
  fullSubtext: string;
  workingDays: number | null;
  lastQty?: number | null;
  currentQty?: number | null;
}

export interface MaterialIntervalSummary {
  formatted: string;
  unit: string;
  subtext: string;
  daysNumber: number | null;
  lastQty?: number | null;
  currentQty?: number | null;
}

export interface AveragePurchaseOptions {
  strictWorkingDaysOnly?: boolean;
}

/**
 * Formats a Firestore timestamp / Date / string into a local YYYY-MM-DD key.
 */
export function formatIntervalDateKey(dateVal: DateInput): string {
  if (!dateVal) return "";
  const d = normalizeDateValue(dateVal);
  if (!d || isNaN(d.getTime())) return "";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Builds the Set of local YYYY-MM-DD calendar keys where at least one worker
 * was marked present or half-day (excluding absent-only days).
 */
export function buildPresentedDatesSet(workerAttendance: WorkerAttendance[] = []): Set<string> {
  const dates = new Set<string>();
  (workerAttendance || []).forEach((att) => {
    if (att.status && String(att.status).trim().toLowerCase() !== "absent") {
      const key = formatIntervalDateKey(att.createdAt || att.date);
      if (key) {
        dates.add(key);
      }
    }
  });
  return dates;
}

function groupPurchasesByMaterial(
  logs: RawMaterialPurchase[] = []
): Record<string, RawMaterialPurchase[]> {
  const purchasesByMaterial: Record<string, RawMaterialPurchase[]> = {};
  (logs || []).forEach((log) => {
    if (log.type === "purchase" && log.materialId) {
      if (!purchasesByMaterial[log.materialId]) {
        purchasesByMaterial[log.materialId] = [];
      }
      purchasesByMaterial[log.materialId].push(log);
    }
  });
  return purchasesByMaterial;
}

function extractSortedPurchaseEntries(
  logs: RawMaterialPurchase[] = []
): Array<{ ts: number; qty: number }> {
  return (logs || [])
    .filter((log) => log.type === "purchase")
    .map((log) => {
      const raw = log.date || log.createdAt;
      if (!raw) return null;
      let ts: number | null = null;
      if (raw instanceof Date) ts = raw.getTime();
      else if (typeof raw === "object" && raw !== null && typeof (raw as any).toDate === "function") {
        ts = (raw as any).toDate().getTime();
      } else {
        const d = new Date(raw as string | number);
        ts = isNaN(d.getTime()) ? null : d.getTime();
      }
      if (ts === null || !Number.isFinite(ts)) return null;
      const parsedQty = Number(log.quantity ?? 0);
      return {
        ts,
        qty: Number.isFinite(parsedQty) ? parsedQty : 0,
      };
    })
    .filter((item): item is { ts: number; qty: number } => item !== null)
    .sort((a, b) => a.ts - b.ts);
}

function extractSortedPurchaseTimestamps(logs: RawMaterialPurchase[] = []): number[] {
  return extractSortedPurchaseEntries(logs).map((entry) => entry.ts);
}

function countActiveDaysBetween(
  startMs: number,
  endMs: number,
  hasAttendanceData: boolean,
  presentedDates: Set<string>
): { activeDays: number; isSameDay: boolean } {
  const startDate = new Date(startMs);
  startDate.setHours(0, 0, 0, 0);
  const endDate = new Date(endMs);
  endDate.setHours(0, 0, 0, 0);
  const isSameDay = startDate.getTime() === endDate.getTime();

  if (isSameDay) {
    return { activeDays: 0, isSameDay: true };
  }

  let intervalDays = 0;
  if (hasAttendanceData) {
    const curr = new Date(startDate);
    while (curr < endDate) {
      const key = formatIntervalDateKey(curr);
      if (presentedDates.has(key)) {
        intervalDays++;
      }
      curr.setDate(curr.getDate() + 1);
    }
  } else {
    intervalDays = Math.max(0, Math.round((endMs - startMs) / (1000 * 60 * 60 * 24)));
  }

  const safeDays = Number.isFinite(intervalDays) && intervalDays > 0 ? intervalDays : 0;
  return { activeDays: safeDays, isSameDay: false };
}

function buildIntervalResultFromTimestamps(
  startMs: number,
  endMs: number,
  hasAttendanceData: boolean,
  presentedDates: Set<string>,
  spanDescription: string
): PurchaseIntervalResult {
  const { activeDays, isSameDay } = countActiveDaysBetween(
    startMs,
    endMs,
    hasAttendanceData,
    presentedDates
  );

  const isZeroActiveDays = activeDays === 0;
  const formatted = isZeroActiveDays ? (isSameDay ? "Same Day" : "0") : `${activeDays}`;
  const unit = isZeroActiveDays
    ? isSameDay
      ? ""
      : "Active Days"
    : activeDays === 1
      ? "Day"
      : "Days";
  const subtext = isZeroActiveDays
    ? isSameDay
      ? "Same-day purchases"
      : hasAttendanceData
        ? "0 active worker days"
        : "< 1 day span"
    : hasAttendanceData
      ? `${activeDays} working ${activeDays === 1 ? "day" : "days"}`
      : spanDescription;
  const fullSubtext = isZeroActiveDays
    ? isSameDay
      ? "Both purchases logged on same day"
      : hasAttendanceData
        ? `0 worker-present days (${spanDescription.toLowerCase()})`
        : "Purchases occurred less than 1 calendar day apart"
    : hasAttendanceData
      ? `${spanDescription} (${activeDays} working ${activeDays === 1 ? "day" : "days"})`
      : spanDescription;

  return {
    formatted,
    unit,
    subtext,
    fullSubtext,
    workingDays: activeDays,
  };
}

/**
 * Computes Last - Current purchase intervals keyed by materialId, guarded against
 * 0 worker-present days and same-day purchases.
 */
export function computePurchaseIntervalMap(
  logs: RawMaterialPurchase[] = [],
  workerAttendance: WorkerAttendance[] = [],
  presentedDates: Set<string>
): Record<string, PurchaseIntervalResult> {
  const hasAttendanceData = (workerAttendance || []).length > 0;
  const purchasesByMaterial = groupPurchasesByMaterial(logs);

  const result: Record<string, PurchaseIntervalResult> = {};

  Object.keys(purchasesByMaterial).forEach((matId) => {
    const entries = extractSortedPurchaseEntries(purchasesByMaterial[matId]);

    if (entries.length === 0) {
      result[matId] = {
        formatted: "N/A",
        unit: "",
        subtext: "No purchases logged",
        fullSubtext: "No purchases logged",
        workingDays: null,
        lastQty: null,
        currentQty: null,
      };
      return;
    }

    if (entries.length === 1) {
      result[matId] = {
        formatted: "1",
        unit: "Purchase",
        subtext: "Only 1 purchase logged",
        fullSubtext: "Only 1 purchase logged",
        workingDays: null,
        lastQty: null,
        currentQty: entries[0].qty,
      };
      return;
    }

    const prevEntry = entries[entries.length - 2];
    const currEntry = entries[entries.length - 1];
    result[matId] = {
      ...buildIntervalResultFromTimestamps(
        prevEntry.ts,
        currEntry.ts,
        hasAttendanceData,
        presentedDates,
        "Between last 2 purchases"
      ),
      lastQty: prevEntry.qty,
      currentQty: currEntry.qty,
    };
  });

  return result;
}

/**
 * Computes the Before Last purchase working-day interval (between the 3rd-last
 * and 2nd-last purchase) keyed by materialId.
 */
export function computeBeforeLastIntervalMap(
  logs: RawMaterialPurchase[] = [],
  workerAttendance: WorkerAttendance[] = [],
  presentedDates: Set<string>
): Record<string, PurchaseIntervalResult> {
  const hasAttendanceData = (workerAttendance || []).length > 0;
  const purchasesByMaterial = groupPurchasesByMaterial(logs);

  const result: Record<string, PurchaseIntervalResult> = {};

  Object.keys(purchasesByMaterial).forEach((matId) => {
    const entries = extractSortedPurchaseEntries(purchasesByMaterial[matId]);

    if (entries.length === 0) {
      result[matId] = {
        formatted: "N/A",
        unit: "",
        subtext: "No purchases logged",
        fullSubtext: "No purchases logged",
        workingDays: null,
        lastQty: null,
        currentQty: null,
      };
      return;
    }

    if (entries.length < 3) {
      result[matId] = {
        formatted: "N/A",
        unit: "",
        subtext: "Need 3+ purchases",
        fullSubtext: "Log at least 3 purchases to compare the previous interval",
        workingDays: null,
        lastQty: null,
        currentQty: null,
      };
      return;
    }

    const beforeLastEntry = entries[entries.length - 3];
    const prevEntry = entries[entries.length - 2];
    result[matId] = {
      ...buildIntervalResultFromTimestamps(
        beforeLastEntry.ts,
        prevEntry.ts,
        hasAttendanceData,
        presentedDates,
        "Before last interval"
      ),
      lastQty: beforeLastEntry.qty,
      currentQty: prevEntry.qty,
    };
  });

  return result;
}

/**
 * Computes average worker-present purchase interval across all purchases for one material,
 * safely guarding against 0 active days, 0 intervals, or same-day purchases.
 */
export function computeMaterialAveragePurchaseDays(
  materialLogs: RawMaterialPurchase[] = [],
  workerAttendance: WorkerAttendance[] = [],
  presentedDates: Set<string>,
  options?: AveragePurchaseOptions
): MaterialIntervalSummary {
  const purchaseLogs = (materialLogs || []).filter((log) => log.type === "purchase");
  if (purchaseLogs.length === 0) {
    return {
      formatted: "N/A",
      unit: "",
      subtext: "No purchases logged",
      daysNumber: null,
    };
  }

  const timestamps = extractSortedPurchaseTimestamps(purchaseLogs);
  if (timestamps.length === 0) {
    return {
      formatted: "N/A",
      unit: "",
      subtext: "No purchase dates",
      daysNumber: null,
    };
  }

  const hasAttendanceData = (workerAttendance || []).length > 0;
  const useAttendanceOnly = hasAttendanceData || Boolean(options?.strictWorkingDaysOnly);

  if (timestamps.length === 1) {
    if (useAttendanceOnly) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const { activeDays: presentedSince } = countActiveDaysBetween(
        timestamps[0],
        today.getTime(),
        true,
        presentedDates
      );
      const isBoughtToday = formatIntervalDateKey(timestamps[0]) === formatIntervalDateKey(today);
      return {
        formatted: "1",
        unit: "Purchase",
        subtext:
          presentedSince === 0
            ? isBoughtToday
              ? "Bought today"
              : "0 working days ago"
            : presentedSince === 1
              ? "1 working day ago"
              : `${presentedSince} working days ago`,
        daysNumber: null,
      };
    }

    const daysSince = Math.max(0, Math.floor((Date.now() - timestamps[0]) / (1000 * 60 * 60 * 24)));
    return {
      formatted: "1",
      unit: "Purchase",
      subtext:
        daysSince === 0 ? "Bought today" : daysSince === 1 ? "Bought 1 day ago" : `Bought ${daysSince}d ago`,
      daysNumber: null,
    };
  }

  const firstPurchase = timestamps[0];
  const lastPurchase = timestamps[timestamps.length - 1];
  const intervalsCount = Math.max(0, timestamps.length - 1);
  const { activeDays: totalPresentedDays, isSameDay: isSameDaySpan } = countActiveDaysBetween(
    firstPurchase,
    lastPurchase,
    useAttendanceOnly,
    presentedDates
  );

  let avgDays = 0;
  if (intervalsCount > 0 && !isSameDaySpan) {
    if (useAttendanceOnly) {
      avgDays = totalPresentedDays / intervalsCount;
    } else {
      const totalSpanDays = Math.max(0, (lastPurchase - firstPurchase) / (1000 * 60 * 60 * 24));
      avgDays = totalSpanDays / intervalsCount;
    }
  }

  if (!Number.isFinite(avgDays) || avgDays < 0) {
    avgDays = 0;
  }

  let displayVal = "";
  let unitVal = "Days";
  if (avgDays === 0) {
    if (isSameDaySpan) {
      displayVal = "Same Day";
      unitVal = "";
    } else {
      displayVal = "0";
      unitVal = "Active Days";
    }
  } else if (avgDays < 1) {
    displayVal = avgDays.toFixed(1);
    unitVal = "Day";
  } else if (avgDays < 10) {
    displayVal = avgDays.toFixed(1);
    unitVal = "Days";
  } else {
    displayVal = `${Math.round(avgDays)}`;
    unitVal = "Days";
  }

  const subtext =
    avgDays === 0
      ? isSameDaySpan
        ? `${timestamps.length} purchases on same day`
        : useAttendanceOnly
          ? hasAttendanceData
            ? `0 active worker days across ${timestamps.length} purchases`
            : `0 worker working days across ${timestamps.length} purchases`
          : `Less than 1 calendar day across ${timestamps.length} purchases`
      : useAttendanceOnly
        ? `Avg across ${timestamps.length} purchases (${totalPresentedDays} working ${totalPresentedDays === 1 ? "day" : "days"})`
        : `Avg across ${timestamps.length} purchases`;

  return {
    formatted: displayVal,
    unit: unitVal,
    subtext,
    daysNumber: avgDays,
  };
}

/**
 * Computes average worker-present purchase days keyed by materialId.
 */
export function computeAveragePurchaseDaysMap(
  logs: RawMaterialPurchase[] = [],
  workerAttendance: WorkerAttendance[] = [],
  presentedDates: Set<string>,
  options?: AveragePurchaseOptions
): Record<string, MaterialIntervalSummary> {
  const purchasesByMaterial = groupPurchasesByMaterial(logs);
  const result: Record<string, MaterialIntervalSummary> = {};

  Object.keys(purchasesByMaterial).forEach((matId) => {
    result[matId] = computeMaterialAveragePurchaseDays(
      purchasesByMaterial[matId],
      workerAttendance,
      presentedDates,
      options
    );
  });

  return result;
}

/**
 * Computes Last - Current purchase working-day interval for one material.
 */
export function computeMaterialLastPurchaseInterval(
  materialLogs: RawMaterialPurchase[] = [],
  workerAttendance: WorkerAttendance[] = [],
  presentedDates: Set<string>
): MaterialIntervalSummary {
  const purchaseLogs = (materialLogs || []).filter((log) => log.type === "purchase");
  if (purchaseLogs.length === 0) {
    return {
      formatted: "N/A",
      unit: "",
      subtext: "No purchases logged",
      daysNumber: null,
    };
  }

  const entries = extractSortedPurchaseEntries(purchaseLogs);
  if (entries.length === 0) {
    return {
      formatted: "N/A",
      unit: "",
      subtext: "No purchase dates",
      daysNumber: null,
      lastQty: null,
      currentQty: null,
    };
  }

  if (entries.length === 1) {
    return {
      formatted: "1",
      unit: "Purchase",
      subtext: "Only 1 purchase logged",
      daysNumber: null,
      lastQty: null,
      currentQty: entries[0].qty,
    };
  }

  const hasAttendanceData = (workerAttendance || []).length > 0;
  const prevEntry = entries[entries.length - 2];
  const latestEntry = entries[entries.length - 1];
  const prevPurchase = prevEntry.ts;
  const latestPurchase = latestEntry.ts;
  const { activeDays: intervalDays, isSameDay } = countActiveDaysBetween(
    prevPurchase,
    latestPurchase,
    hasAttendanceData,
    presentedDates
  );

  let displayVal = "";
  let unitVal = "Days";
  if (intervalDays === 0) {
    if (isSameDay) {
      displayVal = "Same Day";
      unitVal = "";
    } else {
      displayVal = "0";
      unitVal = "Active Days";
    }
  } else if (intervalDays === 1) {
    displayVal = "1";
    unitVal = "Day";
  } else {
    displayVal = `${intervalDays}`;
    unitVal = "Days";
  }

  const subtext =
    intervalDays === 0
      ? isSameDay
        ? "Both purchases logged on same day"
        : hasAttendanceData
          ? "0 worker-present days between last 2 purchases"
          : "Same-day or < 1 calendar day span"
      : hasAttendanceData
        ? `Between last 2 purchases (${intervalDays} working ${intervalDays === 1 ? "day" : "days"})`
        : "Between last 2 purchases";

  return {
    formatted: displayVal,
    unit: unitVal,
    subtext,
    daysNumber: intervalDays,
    lastQty: prevEntry.qty,
    currentQty: latestEntry.qty,
  };
}


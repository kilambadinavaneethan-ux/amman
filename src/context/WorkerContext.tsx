import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  onSnapshot,
  query,
  runTransaction,
  Timestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useDeferredInit } from "../../hooks/useDeferredInit";
import { db, normalizeDateValue } from "../config/firebase";
import { syncWastageStockOnConsumption } from "../services/wastageService";
import type { Worker, WorkerAttendance } from "../types/models";
import { getDocsOfflineSafe } from "../utils/offlineHelpers";
import { roundCurrency } from "../../utils/currency";
import { getAttendanceUnitRate, getAttendanceWage } from "../../utils/ledgerCalculations";

export type RawMaterialCheckResult =
  | { ok: true }
  | {
    ok: false;
    error: "insufficient_stock" | "low_stock";
    materialName: string;
    required: number;
    available: number;
    threshold?: number;
  };

export type BulkAttendanceResult =
  | string[]
  | { error: string; message: string; stockInfo: RawMaterialCheckResult }
  | null;

export interface WorkerContextType {
  workers: Worker[];
  loading: boolean;
  todayAttendance: WorkerAttendance[];
  allAttendance: WorkerAttendance[];
  loadingAttendance: boolean;
  addWorker: (workerData: Partial<Worker> & Record<string, any>) => Promise<string | null>;
  updateWorker: (
    workerId: string,
    workerData: Partial<Worker> & Record<string, any>,
  ) => Promise<boolean>;
  deleteWorker: (workerId: string) => Promise<boolean>;
  logAttendance: (
    workerId: string,
    attendanceData: Partial<WorkerAttendance> & Record<string, any>,
  ) => Promise<string | null>;
  bulkLogAttendance: (
    entries: Record<string, any>[],
    targetDate?: Date,
  ) => Promise<BulkAttendanceResult>;
  resetTodayAttendance: () => Promise<boolean>;
  logPayment: (
    workerId: string,
    paymentData: Record<string, any>,
  ) => Promise<string | null>;
  logBonus: (workerId: string, bonusData: Record<string, any>) => Promise<string | null>;
  editTodayAttendance: (
    workerId: string,
    newAttendanceData: Partial<WorkerAttendance> & Record<string, any>,
    workerType?: string,
    targetDate?: Date,
  ) => Promise<string | null>;
  deleteAttendance: (
    attendanceId: string,
    attendanceData?: Partial<WorkerAttendance> & Record<string, any>,
  ) => Promise<boolean>;
  editAttendance: (
    attendanceId: string,
    newAttendanceData: Partial<WorkerAttendance> & Record<string, any>,
    oldAttendanceData: Partial<WorkerAttendance> & Record<string, any>,
  ) => Promise<boolean>;
  deleteWorkerPayment: (
    paymentId: string,
    paymentData?: Record<string, any>,
  ) => Promise<boolean>;
  editWorkerPayment: (
    paymentId: string,
    newPaymentData: Record<string, any>,
    oldPaymentData: Record<string, any>,
  ) => Promise<boolean>;
  deleteWorkerBonus: (
    bonusId: string,
    bonusData?: Record<string, any>,
  ) => Promise<boolean>;
  editWorkerBonus: (
    bonusId: string,
    newBonusData: Record<string, any>,
    oldBonusData?: Record<string, any>,
  ) => Promise<boolean>;
  adjustRawMaterialBags: (pieces: number, isUndo?: boolean) => Promise<void>;
  syncRawMaterialBagsForAttendance: (
    attendanceId: string | null,
    newPieces: number,
    oldPieces?: number,
    targetDate?: Date,
    options?: { deleteLogs?: boolean; syncDate?: boolean },
  ) => Promise<void>;
}

export const WorkerContext = createContext<WorkerContextType>({
  workers: [],
  loading: true,
  todayAttendance: [],
  allAttendance: [],
  loadingAttendance: true,
  addWorker: async () => null,
  updateWorker: async () => false,
  deleteWorker: async () => false,
  logAttendance: async () => null,
  bulkLogAttendance: async () => null,
  resetTodayAttendance: async () => false,
  logPayment: async () => null,
  logBonus: async () => null,
  editTodayAttendance: async () => null,
  deleteAttendance: async () => false,
  editAttendance: async () => false,
  deleteWorkerPayment: async () => false,
  editWorkerPayment: async () => false,
  deleteWorkerBonus: async () => false,
  editWorkerBonus: async () => false,
  adjustRawMaterialBags: async () => { },
  syncRawMaterialBagsForAttendance: async () => { },
});

function formatLocalDateKey(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function getTodayDateString(): string {
  return formatLocalDateKey(new Date());
}

const SCHEDULER_LOCK_TIMEOUT_MS = 2 * 60 * 1000;

async function findExistingAttendanceDocsForDay(
  workerId: string,
  targetDate: Date,
): Promise<any[]> {
  const targetDayStart = new Date(targetDate);
  targetDayStart.setHours(0, 0, 0, 0);
  const targetDayEnd = new Date(targetDate);
  targetDayEnd.setHours(23, 59, 59, 999);

  const q = query(
    collection(db, "workerAttendance"),
    where("workerId", "==", workerId),
  );
  const snapAll = await getDocsOfflineSafe(q);
  return snapAll.docs.filter((d: any) => {
    const data = d.data();
    const rawDate = data.createdAt ?? data.date;
    if (!rawDate) return false;
    const dt = normalizeDateValue(rawDate);
    return dt >= targetDayStart && dt <= targetDayEnd;
  });
}

function parseTimeToMinutes(time: unknown): number | null {
  if (!time || typeof time !== "string") return null;
  const normalized = time.trim().toUpperCase();

  // Check 12-hour AM/PM format: e.g. 9:00 AM, 09:00 AM, 2:30 PM
  const match12 = normalized.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (match12) {
    let hour = Number(match12[1]);
    const minute = Number(match12[2]);
    const period = match12[3];
    if (hour === 12) {
      hour = period === "AM" ? 0 : 12;
    } else if (period === "PM") {
      hour += 12;
    }
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return hour * 60 + minute;
    }
  }

  // Check 24-hour HH:MM format: e.g. 09:00, 14:30, 20:00
  const match24 = normalized.match(/^(\d{1,2}):(\d{2})$/);
  if (match24) {
    const hour = Number(match24[1]);
    const minute = Number(match24[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return hour * 60 + minute;
    }
  }

  return null;
}

function isSchedulerDueToday(config: Record<string, any> | null): boolean {
  if (!config || !config.enabled) return false;
  const today = getTodayDateString();

  if (
    !config.scheduleType ||
    config.scheduleType === "everyday" ||
    config.scheduleType === "daily"
  ) {
    return true;
  }

  if (config.scheduleType === "one-time") {
    return config.oneTimeDate === today;
  }

  if (config.scheduleType === "repeat") {
    const startDate = config.startDate || today;
    const endDate = config.endDate || "";
    if (today < startDate) return false;
    if (endDate && today > endDate) return false;
    const dayIndex = new Date().getDay();
    if (!Array.isArray(config.repeatDays) || config.repeatDays.length === 0) {
      return true;
    }
    return config.repeatDays.includes(dayIndex);
  }

  return false;
}

function hasSchedulerAlreadyRunToday(config: Record<string, any> | null): boolean {
  if (!config) return false;
  return config.lastRunDate === getTodayDateString();
}

async function getActiveFinishedProduct(): Promise<Record<string, any> | null> {
  try {
    const q = query(collection(db, "items"), where("userId", "==", "default_user"));
    const snap = await getDocsOfflineSafe(q);
    const activeProductDoc = snap.docs.find((d: any) => {
      const data = d.data();
      return data.itemType !== "raw_material" && (data.status || "Active") === "Active";
    });
    if (activeProductDoc) {
      return { id: activeProductDoc.id, ...activeProductDoc.data() };
    }
  } catch {
    // Ignore product lookup error
  }
  return null;
}

async function checkRawMaterialStock(pieces: number): Promise<RawMaterialCheckResult> {
  try {
    const settingsRef = doc(db, "automations", "default_user_settings");
    const settingsSnap = await getDoc(settingsRef);
    if (!settingsSnap.exists() || !settingsSnap.data().autoDeductBagsEnabled) {
      return { ok: true };
    }
    const itemsSnap = await getDocsOfflineSafe(
      query(
        collection(db, "items"),
        where("itemType", "==", "raw_material"),
        where("rateType", "==", "bag"),
      ),
    );
    for (const rmDoc of itemsSnap.docs) {
      const rmData = rmDoc.data();
      const currentStock = Number(
        rmData.openingStock !== undefined ? rmData.openingStock : rmData.stock || 0,
      );
      const lowStockThreshold = Number(rmData.lowStockThreshold || 0);
      if (currentStock < pieces) {
        return {
          ok: false,
          error: "insufficient_stock",
          materialName: rmData.itemName || "Raw Material",
          required: pieces,
          available: currentStock,
        };
      }
      if (lowStockThreshold > 0 && currentStock - pieces < lowStockThreshold) {
        return {
          ok: false,
          error: "low_stock",
          materialName: rmData.itemName || "Raw Material",
          required: pieces,
          available: currentStock,
          threshold: lowStockThreshold,
        };
      }
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

async function updateProductStockAndSlots(
  activeProduct: Record<string, any>,
  stockChange: number,
): Promise<{ currentStock: number; newStock: number } | null> {
  try {
    const currentStock = Number(
      activeProduct.openingStock !== undefined
        ? activeProduct.openingStock
        : activeProduct.stock || 0,
    );
    const newStock = Math.max(0, currentStock + stockChange);
    let updatedSlots: Record<string, any>[] = Array.isArray(
      activeProduct.openingStockSlots,
    )
      ? activeProduct.openingStockSlots.map((s: Record<string, any>) => ({ ...s }))
      : [];

    if (updatedSlots.length > 0) {
      const totalSlots = updatedSlots.length;
      const lastIdx = totalSlots - 1;
      const currentQty = Number(updatedSlots[lastIdx].quantity || 0);
      const newQty = currentQty + stockChange;

      if (newQty >= 0) {
        updatedSlots[lastIdx].quantity = newQty;
      } else {
        updatedSlots[lastIdx].quantity = 0;
        let deficit = Math.abs(newQty);
        for (let i = totalSlots - 2; i >= 0 && deficit > 0; i--) {
          const q = Number(updatedSlots[i].quantity || 0);
          if (q <= deficit) {
            deficit -= q;
            updatedSlots[i].quantity = 0;
          } else {
            updatedSlots[i].quantity = q - deficit;
            deficit = 0;
          }
        }
      }

      const total = updatedSlots.length;
      updatedSlots = updatedSlots.map((s, idx) => ({
        ...s,
        slotName:
          s.slotName && !String(s.slotName).startsWith("Slot ")
            ? s.slotName
            : `Slot ${idx + 1}`,
        slotType: idx === 0 ? "-" : idx === total - 1 && total > 1 ? "+" : "o",
      }));
    }

    const productRef = doc(db, "items", activeProduct.id);
    await updateDoc(productRef, {
      openingStock: newStock,
      openingStockSlots: updatedSlots,
      updatedAt: new Date(),
    });

    return { currentStock, newStock };
  } catch (e) {
    console.error("Error updating product stock and slots:", e);
    return null;
  }
}

function computeWorkerDayWage(
  worker: Worker,
  status: string,
  piecesProduced: number,
  overtimeHours: number,
  customRate?: number,
): number {
  let dayWage = 0;
  if (worker.billingSystem === "Piece-Rate") {
    if (status !== "absent") {
      const rate = customRate !== undefined && !isNaN(customRate) ? customRate : Number(worker.pieceRate || 0);
      dayWage = piecesProduced * rate;
    }
  } else {
    const dailyWage = customRate !== undefined && !isNaN(customRate) ? customRate : Number(worker.dailyWage || 0);
    const overtimeRate = Number(worker.overtimeRate || (dailyWage > 0 ? dailyWage / 8 : 0));

    if (status === "present" || status === "half-day") {
      dayWage = status === "half-day" ? dailyWage / 2 : dailyWage;
      dayWage += overtimeHours * overtimeRate;
    }
  }
  return roundCurrency(dayWage);
}

async function claimSchedulerRunForToday(today: string): Promise<boolean> {
  try {
    const schedRef = doc(db, "automations", "attendance_scheduler");
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(schedRef);
      if (!snap.exists()) return false;
      const data = snap.data();
      if (!data.enabled) return false;
      if (!isSchedulerDueToday(data)) return false;
      if (data.lastRunDate === today) return false;

      const triggerMinutes = parseTimeToMinutes(data.triggerTime || "09:00 AM");
      if (triggerMinutes === null) return false;
      const now = new Date();
      if (now.getHours() * 60 + now.getMinutes() < triggerMinutes) return false;

      const nowMs = Date.now();
      const runningStartedAt = Number(data.runningStartedAt || 0);
      if (
        data.runningDate === today &&
        runningStartedAt > 0 &&
        nowMs - runningStartedAt < SCHEDULER_LOCK_TIMEOUT_MS
      ) {
        return false;
      }

      tx.update(schedRef, {
        runningDate: today,
        runningStartedAt: nowMs,
        updatedAt: new Date(),
      });
      return true;
    });
  } catch (err) {
    console.warn("Could not claim automatic attendance scheduler lock:", err);
    return false;
  }
}

async function releaseSchedulerLock(): Promise<void> {
  try {
    const schedRef = doc(db, "automations", "attendance_scheduler");
    await updateDoc(schedRef, {
      runningDate: null,
      runningStartedAt: null,
      updatedAt: new Date(),
    });
  } catch (err) {
    console.warn("Could not release automatic attendance scheduler lock:", err);
  }
}

async function recordSchedulerRun(
  config: Record<string, any>,
  createdEntries: number,
): Promise<boolean> {
  try {
    const today = getTodayDateString();
    const skippedCount = Array.isArray(config.workerIds)
      ? Math.max(0, config.workerIds.length - createdEntries)
      : 0;

    const schedRef = doc(db, "automations", "attendance_scheduler");
    await updateDoc(schedRef, {
      lastRunDate: today,
      lastRunTime: config.triggerTime || "09:00 AM",
      runningDate: null,
      runningStartedAt: null,
      updatedAt: new Date(),
    });

    await addDoc(collection(db, "automation_attendance_logs"), {
      userId: "default_user",
      date: today,
      time: config.triggerTime || "09:00 AM",
      workerCount: createdEntries,
      skippedCount,
      defaultStatus: config.defaultStatus || "present",
      statusText: config.saveAttendance ? "Completed" : "Draft Saved",
      isAutomatic: true,
      schedulerType: config.scheduleType,
      createdAt: new Date(),
    });
    return true;
  } catch (err) {
    console.error("Failed to record automatic attendance scheduler run:", err);
    return false;
  }
}

export function WorkerProvider({ children }: { children: ReactNode }) {
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [todayAttendance, setTodayAttendance] = useState<WorkerAttendance[]>([]);
  const [allAttendance, setAllAttendance] = useState<WorkerAttendance[]>([]);
  const [loadingAttendance, setLoadingAttendance] = useState<boolean>(true);
  const [attendanceSchedulerConfig, setAttendanceSchedulerConfig] = useState<Record<
    string,
    any
  > | null>(null);

  const workersRef = useRef<Worker[]>(workers);
  useEffect(() => {
    workersRef.current = workers;
  }, [workers]);

  const allAttendanceRef = useRef<WorkerAttendance[]>(allAttendance);
  useEffect(() => {
    allAttendanceRef.current = allAttendance;
  }, [allAttendance]);

  const todayAttendanceRef = useRef<WorkerAttendance[]>(todayAttendance);
  useEffect(() => {
    todayAttendanceRef.current = todayAttendance;
  }, [todayAttendance]);

  const schedulerConfigRef = useRef<Record<string, any> | null>(attendanceSchedulerConfig);
  useEffect(() => {
    schedulerConfigRef.current = attendanceSchedulerConfig;
  }, [attendanceSchedulerConfig]);

  const inFlightAttendanceKeysRef = useRef<Set<string>>(new Set());
  const isSchedulerRunningRef = useRef<boolean>(false);
  const blockedSchedulerKeyRef = useRef<string | null>(null);
  const lastCompletedSchedulerDateRef = useRef<string | null>(null);
  const hasLoadedWorkersRef = useRef<boolean>(false);
  const hasLoadedAttendanceRef = useRef<boolean>(false);

  // Defer Firestore listeners to reduce startup load
  const _deferReady = useDeferredInit();

  useEffect(() => {
    if (!_deferReady) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const workersCollection = collection(db, "workers");

    const unsubscribe = onSnapshot(
      workersCollection,
      (snapshot) => {
        const dbWorkers = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          return {
            id: docSnap.id,
            name: String(data.name || ""),
            ...data,
            createdAt: normalizeDateValue(data.createdAt),
            joinDate: normalizeDateValue(data.joinDate, data.createdAt),
          } as Worker & { createdAt: Date };
        });

        dbWorkers.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

        workersRef.current = dbWorkers;
        hasLoadedWorkersRef.current = true;
        setWorkers(dbWorkers);
        setLoading(false);
      },
      () => {
        setLoading(false);
      },
    );

    return () => unsubscribe();
  }, [_deferReady]);

  // Real-time listener for all attendance records
  useEffect(() => {
    if (!_deferReady) {
      setLoadingAttendance(false);
      return;
    }
    const attCol = collection(db, "workerAttendance");

    const unsubscribe = onSnapshot(
      attCol,
      (snapshot) => {
        const records = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            workerId: String(data.workerId || ""),
            status: String(data.status || "present"),
            ...data,
            createdAt: normalizeDateValue(data.createdAt),
          } as WorkerAttendance & { createdAt: Date };
        });
        records.sort(
          (a, b) =>
            (b.createdAt instanceof Date ? b.createdAt.getTime() : 0) -
            (a.createdAt instanceof Date ? a.createdAt.getTime() : 0),
        );
        allAttendanceRef.current = records;
        setAllAttendance(records);

        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date();
        todayEnd.setHours(23, 59, 59, 999);

        const todays = records.filter((r) => {
          const dt =
            r.createdAt instanceof Date ? r.createdAt : normalizeDateValue(r.createdAt);
          return dt >= todayStart && dt <= todayEnd;
        });

        todayAttendanceRef.current = todays;
        hasLoadedAttendanceRef.current = true;
        setTodayAttendance(todays);
        setLoadingAttendance(false);
      },
      () => {
        setLoadingAttendance(false);
      },
    );

    return () => unsubscribe();
  }, [_deferReady]);

  useEffect(() => {
    const schedRef = doc(db, "automations", "attendance_scheduler");
    const unsubscribe = onSnapshot(
      schedRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          schedulerConfigRef.current = data;
          setAttendanceSchedulerConfig(data);
        } else {
          schedulerConfigRef.current = null;
          setAttendanceSchedulerConfig(null);
        }
      },
      () => { },
    );

    return () => unsubscribe();
  }, []);

  const syncProductStockLogForAttendance = useCallback(
    async (
      attendanceId: string | null,
      activeProduct: Record<string, any> | null,
      totalPieces: number,
      stockDelta: number,
      currentStock: number,
      newStock: number,
      logDate?: Date,
      options?: { deleteLogs?: boolean; syncDate?: boolean },
    ): Promise<void> => {
      try {
        const effectiveDate = logDate ? normalizeDateValue(logDate) : new Date();
        const shouldDelete = !!options?.deleteLogs;
        const shouldSyncDate = !!options?.syncDate;

        if (attendanceId) {
          const snap = await getDocsOfflineSafe(
            query(
              collection(db, "item_stock_logs"),
              where("attendanceId", "==", attendanceId),
            ),
          );
          const prodLogs = snap.docs.filter(
            (d: any) => d.data().itemType !== "raw_material",
          );

          if (shouldDelete) {
            for (const pDoc of prodLogs) {
              await deleteDoc(doc(db, "item_stock_logs", pDoc.id));
            }
            return;
          }

          if (prodLogs.length > 0 && activeProduct) {
            const firstDoc = prodLogs[0];
            for (let i = 1; i < prodLogs.length; i++) {
              await deleteDoc(doc(db, "item_stock_logs", prodLogs[i].id));
            }
            const unitsPerBag = Number(
              activeProduct.unitsPerBag !== undefined ? activeProduct.unitsPerBag : 50,
            );
            const totalUnits = Math.max(0, totalPieces * unitsPerBag);
            const updatePayload: Record<string, any> = {
              quantity: totalUnits,
              type: "production",
              newStock,
              notes:
                totalPieces > 0
                  ? `Production entry: ${totalPieces} bags by worker`
                  : "Production rolled back (worker marked absent)",
              updatedAt: new Date(),
            };
            if (shouldSyncDate) {
              updatePayload.date = effectiveDate;
            }
            await updateDoc(doc(db, "item_stock_logs", firstDoc.id), updatePayload);
            return;
          }

          // No existing linked product stock log (e.g., new attendance or legacy doc)
          if (activeProduct && stockDelta !== 0) {
            await addDoc(collection(db, "item_stock_logs"), {
              itemId: activeProduct.id,
              itemName: activeProduct.itemName || "Product",
              itemType: activeProduct.itemType || "product",
              attendanceId,
              type: stockDelta > 0 ? "production" : "production_adjustment",
              quantity: stockDelta,
              previousStock: currentStock,
              newStock,
              notes:
                totalPieces > 0
                  ? `Production entry: ${totalPieces} bags by worker`
                  : `Attendance log edit for worker: adjusted production by ${stockDelta} units`,
              date: effectiveDate,
              createdAt: new Date(),
            });
          }
          return;
        }

        if (activeProduct && stockDelta !== 0) {
          await addDoc(collection(db, "item_stock_logs"), {
            itemId: activeProduct.id,
            itemName: activeProduct.itemName || "Product",
            itemType: activeProduct.itemType || "product",
            type: stockDelta > 0 ? "production" : "production_adjustment",
            quantity: stockDelta,
            previousStock: currentStock,
            newStock,
            notes: `Attendance log edit for worker: adjusted production by ${stockDelta} units`,
            date: effectiveDate,
            createdAt: new Date(),
          });
        }
      } catch (err) {
        console.error("Error syncing product stock log for attendance:", err);
      }
    },
    [],
  );

  const syncRawMaterialBagsForAttendance = useCallback(
    async (
      attendanceId: string | null,
      newPieces: number,
      oldPieces = 0,
      targetDate?: Date,
      options?: { deleteLogs?: boolean; syncDate?: boolean },
    ): Promise<void> => {
      try {
        const settingsRef = doc(db, "automations", "default_user_settings");
        const settingsSnap = await getDoc(settingsRef);
        if (!settingsSnap.exists() || !settingsSnap.data().autoDeductBagsEnabled) {
          return;
        }

        const diffPieces = newPieces - oldPieces;
        const effectiveDate = targetDate ? normalizeDateValue(targetDate) : new Date();
        const shouldDelete = !!options?.deleteLogs;
        const shouldSyncDate = !!options?.syncDate;

        const itemsSnap = await getDocsOfflineSafe(
          query(
            collection(db, "items"),
            where("itemType", "==", "raw_material"),
            where("rateType", "==", "bag"),
          ),
        );

        let linkedItemStockDocs: any[] = [];
        if (attendanceId) {
          const itemStockSnap = await getDocsOfflineSafe(
            query(
              collection(db, "item_stock_logs"),
              where("attendanceId", "==", attendanceId),
            ),
          );
          linkedItemStockDocs = itemStockSnap.docs.filter(
            (d: any) => d.data().itemType === "raw_material",
          );
        }

        for (const rmDoc of itemsSnap.docs) {
          const rmData = rmDoc.data();
          const currentRMStock = Number(
            rmData.openingStock !== undefined ? rmData.openingStock : rmData.stock || 0,
          );
          let updatedRMStock = currentRMStock;

          if (diffPieces !== 0) {
            const stockAdjustment = -diffPieces;
            updatedRMStock = Math.max(0, currentRMStock + stockAdjustment);

            const rmRef = doc(db, "items", rmDoc.id);
            await updateDoc(rmRef, {
              openingStock: updatedRMStock,
              updatedAt: new Date(),
            });

            if (rmData.trackWastage) {
              try {
                await syncWastageStockOnConsumption(
                  rmDoc.id,
                  diffPieces,
                  diffPieces > 0
                    ? `Wastage added from worker piece-rate production of ${diffPieces} bags`
                    : `Wastage rollback from worker attendance adjustment (${diffPieces} bags)`,
                );
              } catch (wErr) {
                console.error(
                  "Error syncing wastage on worker attendance auto-deduction:",
                  wErr,
                );
              }
            }
          }

          if (attendanceId) {
            // 1. Update/delete the exact linked raw_material_logs doc in place (preserve ID & date)
            const logsQuery = query(
              collection(db, "raw_material_logs"),
              where("attendanceId", "==", attendanceId),
              where("materialId", "==", rmDoc.id),
            );
            const existingLogsSnap = await getDocsOfflineSafe(logsQuery);

            if (shouldDelete) {
              for (const lDoc of existingLogsSnap.docs) {
                await deleteDoc(doc(db, "raw_material_logs", lDoc.id));
              }
            } else if (!existingLogsSnap.empty) {
              const firstLogDoc = existingLogsSnap.docs[0];
              for (let i = 1; i < existingLogsSnap.docs.length; i++) {
                await deleteDoc(doc(db, "raw_material_logs", existingLogsSnap.docs[i].id));
              }

              const updatePayload: Record<string, any> = {
                quantity: Math.max(0, newPieces),
                type: "consumption",
                notes:
                  newPieces > 0
                    ? `Auto-deduction for production of ${newPieces} worker bags`
                    : "Auto-deduction rolled back (worker marked absent)",
                updatedAt: new Date(),
              };
              if (shouldSyncDate) {
                updatePayload.date = effectiveDate;
              }
              await updateDoc(doc(db, "raw_material_logs", firstLogDoc.id), updatePayload);
            } else if (newPieces > 0) {
              await addDoc(collection(db, "raw_material_logs"), {
                userId: "default_user",
                materialId: rmDoc.id,
                materialName: rmData.itemName || "Unknown Material",
                type: "consumption",
                quantity: newPieces,
                notes: `Auto-deduction for production of ${newPieces} worker bags`,
                attendanceId,
                date: effectiveDate,
                createdAt: new Date(),
              });
            }

            // 2. Update/delete the exact linked raw-material item_stock_logs doc in place
            const matchingStockDocs = linkedItemStockDocs.filter(
              (d: any) => d.data().itemId === rmDoc.id,
            );
            if (shouldDelete) {
              for (const sDoc of matchingStockDocs) {
                await deleteDoc(doc(db, "item_stock_logs", sDoc.id));
              }
            } else if (matchingStockDocs.length > 0) {
              const firstStockDoc = matchingStockDocs[0];
              for (let i = 1; i < matchingStockDocs.length; i++) {
                await deleteDoc(doc(db, "item_stock_logs", matchingStockDocs[i].id));
              }
              const stockLogUpdate: Record<string, any> = {
                quantity: Math.max(0, newPieces),
                type: "consumption",
                newStock: updatedRMStock,
                notes:
                  newPieces > 0
                    ? `Auto-deduction for production of ${newPieces} worker bags`
                    : "Auto-deduction rolled back (worker marked absent)",
                updatedAt: new Date(),
              };
              if (shouldSyncDate) {
                stockLogUpdate.date = effectiveDate;
              }
              await updateDoc(doc(db, "item_stock_logs", firstStockDoc.id), stockLogUpdate);
            } else if (newPieces > 0) {
              await addDoc(collection(db, "item_stock_logs"), {
                itemId: rmDoc.id,
                itemName: rmData.itemName || "Unknown Material",
                itemType: "raw_material",
                attendanceId,
                type: "consumption",
                quantity: newPieces,
                previousStock: currentRMStock,
                newStock: updatedRMStock,
                notes: `Auto-deduction for production of ${newPieces} worker bags`,
                date: effectiveDate,
                createdAt: new Date(),
              });
            }
          } else if (diffPieces !== 0) {
            await addDoc(collection(db, "item_stock_logs"), {
              itemId: rmDoc.id,
              itemName: rmData.itemName || "Unknown Material",
              itemType: "raw_material",
              type: diffPieces > 0 ? "consumption" : "adjustment",
              quantity: Math.abs(diffPieces),
              previousStock: currentRMStock,
              newStock: updatedRMStock,
              notes:
                diffPieces > 0
                  ? `Auto-deduction for production of ${diffPieces} worker bags`
                  : `Auto-deduction rollback (worker attendance edited by ${Math.abs(diffPieces)} bags)`,
              date: effectiveDate,
              createdAt: new Date(),
            });
          }
        }
      } catch (e) {
        console.error("Error in syncRawMaterialBagsForAttendance:", e);
      }
    },
    [],
  );

  const adjustRawMaterialBags = useCallback(
    async (pieces: number, isUndo = false): Promise<void> => {
      await syncRawMaterialBagsForAttendance(null, isUndo ? 0 : pieces, isUndo ? pieces : 0);
    },
    [syncRawMaterialBagsForAttendance],
  );

  const addWorker = useCallback(
    async (workerData: Partial<Worker> & Record<string, any>): Promise<string | null> => {
      try {
        const docRef = await addDoc(collection(db, "workers"), {
          ...workerData,
          totalWages: 0,
          totalPaid: 0,
          totalPending: 0,
          attendanceDays: 0,
          createdAt: new Date(),
        });
        return docRef.id;
      } catch {
        return null;
      }
    },
    [],
  );

  const updateWorker = useCallback(
    async (
      workerId: string,
      workerData: Partial<Worker> & Record<string, any>,
    ): Promise<boolean> => {
      try {
        const worker = (workersRef.current || []).find((w) => w.id === workerId);
        const workerRef = doc(db, "workers", workerId);

        let updatedRateHistory = Array.isArray(worker?.rateHistory) ? [...worker.rateHistory] : [];
        const nowIso = new Date().toISOString();

        const oldRate =
          worker?.billingSystem === "Piece-Rate"
            ? Number(worker?.pieceRate || 0)
            : Number(worker?.dailyWage || 0);

        const newBillingSystem = workerData.billingSystem ?? worker?.billingSystem ?? "Time-Based";
        const newRate =
          newBillingSystem === "Piece-Rate"
            ? Number(workerData.pieceRate !== undefined ? workerData.pieceRate : worker?.pieceRate || 0)
            : Number(workerData.dailyWage !== undefined ? workerData.dailyWage : worker?.dailyWage || 0);

        const hasRateChanged = worker && (oldRate !== newRate || worker.billingSystem !== newBillingSystem);

        if (hasRateChanged) {
          if (updatedRateHistory.length === 0 && oldRate > 0) {
            const initialStart = worker.createdAt
              ? (worker.createdAt instanceof Date ? worker.createdAt.toISOString() : String(worker.createdAt))
              : nowIso;
            updatedRateHistory.push({
              rate: oldRate,
              billingSystem: worker.billingSystem || "Time-Based",
              effectiveFrom: initialStart,
              effectiveTo: nowIso,
              notes: "Initial Rate before update",
              createdAt: new Date(),
            });
          } else if (updatedRateHistory.length > 0) {
            const lastIdx = updatedRateHistory.length - 1;
            updatedRateHistory[lastIdx] = {
              ...updatedRateHistory[lastIdx],
              effectiveTo: nowIso,
            };
          }

          updatedRateHistory.push({
            rate: newRate,
            billingSystem: newBillingSystem,
            effectiveFrom: nowIso,
            notes: `Rate changed from ₹${oldRate} to ₹${newRate}`,
            createdAt: new Date(),
          });

          workerData.rateHistory = updatedRateHistory;

          // Backfill & lock in existing attendance records for this worker that do not have a snapshot rate/wage
          try {
            const attQ = query(collection(db, "workerAttendance"), where("workerId", "==", workerId));
            const attSnap = await getDocsOfflineSafe(attQ);
            for (const attDoc of attSnap.docs) {
              const data = attDoc.data();
              if (data.wageEarned === undefined || data.wageEarned === null || data.pieceRate === undefined) {
                const attWage = computeWorkerDayWage(
                  worker,
                  String(data.status || "present"),
                  Number(data.piecesProduced || 0),
                  Number(data.overtimeHours || 0),
                  oldRate,
                );
                await updateDoc(doc(db, "workerAttendance", attDoc.id), {
                  pieceRate: worker.billingSystem === "Piece-Rate" ? oldRate : 0,
                  dailyWage: worker.billingSystem === "Time-Based" ? oldRate : 0,
                  rate: oldRate,
                  wageEarned: attWage,
                  billingSystem: worker.billingSystem || "Time-Based",
                  updatedAt: new Date(),
                });
              }
            }
          } catch (backfillErr) {
            console.error("Error backfilling attendance rate snapshots on worker rate change:", backfillErr);
          }
        }

        await updateDoc(workerRef, {
          ...workerData,
          updatedAt: new Date(),
        });
        return true;
      } catch {
        return false;
      }
    },
    [],
  );

  const deleteWorker = useCallback(async (workerId: string): Promise<boolean> => {
    try {
      const workerRef = doc(db, "workers", workerId);
      await deleteDoc(workerRef);
      return true;
    } catch {
      return false;
    }
  }, []);

  const insertAttendanceRecord = useCallback(
    async (
      workerId: string,
      attendanceData: Partial<WorkerAttendance> & Record<string, any>,
      dayKey: string,
      createdAtDate: Date,
    ): Promise<string | null> => {
      const workerType = String(attendanceData.workerType || "regular");
      const status = String(attendanceData.status || "present");
      const piecesProduced =
        attendanceData.piecesProduced !== undefined
          ? Number(attendanceData.piecesProduced)
          : 0;
      const overtimeHours = Number(attendanceData.overtimeHours || 0);

      const worker = (workersRef.current || []).find((w) => w.id === workerId);
      const isPieceRate =
        (attendanceData.billingSystem || worker?.billingSystem) === "Piece-Rate";
      const snapshotPieceRate =
        attendanceData.pieceRate !== undefined
          ? Number(attendanceData.pieceRate)
          : Number(worker?.pieceRate || 0);
      const snapshotDailyWage =
        attendanceData.dailyWage !== undefined
          ? Number(attendanceData.dailyWage)
          : Number(worker?.dailyWage || 0);
      const snapshotOvertimeRate =
        attendanceData.overtimeRate !== undefined
          ? Number(attendanceData.overtimeRate)
          : Number(
              worker?.overtimeRate || (snapshotDailyWage > 0 ? snapshotDailyWage / 8 : 0),
            );
      const snapshotRate = isPieceRate ? snapshotPieceRate : snapshotDailyWage;

      const dayWage = worker
        ? computeWorkerDayWage(
            worker,
            status,
            piecesProduced,
            overtimeHours,
            snapshotRate,
          )
        : 0;

      const attPayload: Record<string, any> = {
        ...attendanceData,
        workerId,
        status,
        overtimeHours,
        piecesProduced,
        workerType,
        billingSystem: isPieceRate ? "Piece-Rate" : "Time-Based",
        pieceRate: isPieceRate ? snapshotPieceRate : 0,
        dailyWage: !isPieceRate ? snapshotDailyWage : 0,
        overtimeRate: !isPieceRate ? snapshotOvertimeRate : 0,
        rate: snapshotRate,
        wageEarned: dayWage,
        date: attendanceData.date || dayKey,
        createdAt: createdAtDate,
      };

      let docId: string;
      if (attendanceData.createdAutomatically) {
        const safeWorkerId = String(workerId).replace(/\//g, "_");
        const autoDocId = `auto_${safeWorkerId}_${dayKey}`;
        const autoDocRef = doc(db, "workerAttendance", autoDocId);
        const created = await runTransaction(db, async (tx) => {
          const snap = await tx.get(autoDocRef);
          if (snap.exists()) return false;
          tx.set(autoDocRef, attPayload);
          return true;
        });
        if (!created) return null;
        docId = autoDocId;
      } else {
        const docRef = await addDoc(collection(db, "workerAttendance"), attPayload);
        docId = docRef.id;
      }

      const finalPieces = status !== "absent" ? piecesProduced : 0;
      if (finalPieces > 0) {
        const activeProduct = await getActiveFinishedProduct();
        if (activeProduct) {
          const unitsPerBag = Number(
            activeProduct.unitsPerBag !== undefined ? activeProduct.unitsPerBag : 50,
          );
          const stockIncrement = finalPieces * unitsPerBag;
          const updatedStockResult = await updateProductStockAndSlots(
            activeProduct,
            stockIncrement,
          );
          const currentStock = updatedStockResult
            ? updatedStockResult.currentStock
            : Number(activeProduct.openingStock || 0);
          const newStock = updatedStockResult
            ? updatedStockResult.newStock
            : currentStock + stockIncrement;

          await syncProductStockLogForAttendance(
            docId,
            activeProduct,
            finalPieces,
            stockIncrement,
            currentStock,
            newStock,
            createdAtDate,
          );
        }
        await syncRawMaterialBagsForAttendance(docId, finalPieces, 0, createdAtDate);
      }

      if (workerType === "contract") {
        const contractWorkerRef = doc(db, "contractWorkers", workerId);
        const docSnap = await getDoc(contractWorkerRef);
        if (docSnap.exists()) {
          await updateDoc(contractWorkerRef, {
            attendanceDays: increment(status !== "absent" ? 1 : 0),
            updatedAt: new Date(),
          });
        }
      } else if (worker) {
        const workerRef = doc(db, "workers", workerId);
        const updatePayload: Record<string, any> = {
          attendanceDays: increment(status !== "absent" ? 1 : 0),
          totalWages: increment(dayWage),
          totalPending: increment(dayWage),
          updatedAt: new Date(),
        };
        if (
          worker.billingSystem === "Piece-Rate" &&
          attendanceData.piecesProduced !== undefined &&
          status !== "absent"
        ) {
          updatePayload.lastPiecesProduced = piecesProduced;
        }
        await updateDoc(workerRef, updatePayload);
      }

      return docId;
    },
    [syncProductStockLogForAttendance, syncRawMaterialBagsForAttendance],
  );

  const updateExistingAttendanceDocs = useCallback(
    async (
      workerId: string,
      targetDocs: any[],
      newAttendanceData: Partial<WorkerAttendance> & Record<string, any>,
      workerType = "regular",
    ): Promise<string> => {
      const existingDoc = targetDocs[0];
      const prevData = existingDoc.data();
      const existingDocRef = doc(db, "workerAttendance", existingDoc.id);

      let dupDays = 0;
      let dupWage = 0;
      let dupPieces = 0;
      const dupDocsToRollback: { id: string; pieces: number }[] = [];

      if (targetDocs.length > 1) {
        const worker = (workersRef.current || []).find((w) => w.id === workerId);
        for (let i = 1; i < targetDocs.length; i++) {
          const dupDoc = targetDocs[i];
          const dupData = dupDoc.data();
          if (dupData.status !== "absent") {
            dupDays += 1;
            const p = Number(dupData.piecesProduced || 0);
            if (p > 0) {
              dupPieces += p;
              dupDocsToRollback.push({ id: dupDoc.id, pieces: p });
            }
          }
          if (workerType !== "contract" && worker) {
            dupWage = roundCurrency(dupWage + getAttendanceWage(dupData, worker));
          }
          try {
            await deleteDoc(doc(db, "workerAttendance", dupDoc.id));
          } catch (e) {
            console.error("Error deleting duplicate attendance doc:", e);
          }
        }
      }

      const newStatus = String(newAttendanceData.status || prevData.status || "present");
      const newPiecesProduced =
        newAttendanceData.piecesProduced !== undefined
          ? Number(newAttendanceData.piecesProduced)
          : Number(prevData.piecesProduced || 0);
      const newOvertimeHours =
        newAttendanceData.overtimeHours !== undefined
          ? Number(newAttendanceData.overtimeHours)
          : Number(prevData.overtimeHours || 0);

      let calculatedWage =
        prevData.wageEarned !== undefined ? Number(prevData.wageEarned) : 0;
      let appliedUnitRate =
        prevData.pieceRate !== undefined
          ? Number(prevData.pieceRate)
          : Number(prevData.rate || 0);

      const prevDays = prevData.status !== "absent" ? 1 : 0;
      const newDays = newStatus !== "absent" ? 1 : 0;
      const dayDelta = newDays - prevDays - dupDays;

      if (workerType === "contract") {
        const contractWorkerRef = doc(db, "contractWorkers", workerId);
        const docSnap = await getDoc(contractWorkerRef);
        if (docSnap.exists() && dayDelta !== 0) {
          await updateDoc(contractWorkerRef, {
            attendanceDays: increment(dayDelta),
            updatedAt: new Date(),
          });
        }
      } else {
        const worker = (workersRef.current || []).find((w) => w.id === workerId);
        if (worker) {
          const prevWage = getAttendanceWage(prevData, worker);
          appliedUnitRate =
            newAttendanceData.pieceRate !== undefined
              ? Number(newAttendanceData.pieceRate)
              : newAttendanceData.rate !== undefined
                ? Number(newAttendanceData.rate)
                : getAttendanceUnitRate(prevData, worker);

          calculatedWage = computeWorkerDayWage(
            worker,
            newStatus,
            newPiecesProduced,
            newOvertimeHours,
            appliedUnitRate,
          );

          const wageDelta = roundCurrency(calculatedWage - prevWage - dupWage);
          const workerRef = doc(db, "workers", workerId);
          const updatePayload: Record<string, any> = {
            attendanceDays: increment(dayDelta),
            totalWages: increment(wageDelta),
            totalPending: increment(wageDelta),
            updatedAt: new Date(),
          };
          if (
            worker.billingSystem === "Piece-Rate" &&
            newAttendanceData.piecesProduced !== undefined &&
            newStatus !== "absent"
          ) {
            updatePayload.lastPiecesProduced = newPiecesProduced;
          }
          await updateDoc(workerRef, updatePayload);
        }
      }

      const finalPieces = newStatus !== "absent" ? newPiecesProduced : 0;
      const prevPieces =
        prevData.status !== "absent" ? Number(prevData.piecesProduced || 0) : 0;
      const diffPieces = finalPieces - prevPieces;
      const netStockPieceDiff = diffPieces - dupPieces;

      if (netStockPieceDiff !== 0) {
        const activeProduct = await getActiveFinishedProduct();
        if (activeProduct) {
          const unitsPerBag = Number(
            activeProduct.unitsPerBag !== undefined ? activeProduct.unitsPerBag : 50,
          );
          const stockIncrement = netStockPieceDiff * unitsPerBag;
          const updatedStockResult = await updateProductStockAndSlots(
            activeProduct,
            stockIncrement,
          );
          const currentStock = updatedStockResult
            ? updatedStockResult.currentStock
            : Number(activeProduct.openingStock || 0);
          const newStock = updatedStockResult
            ? updatedStockResult.newStock
            : currentStock + stockIncrement;

          await syncProductStockLogForAttendance(
            existingDoc.id,
            activeProduct,
            finalPieces,
            stockIncrement,
            currentStock,
            newStock,
            normalizeDateValue(prevData.createdAt ?? prevData.date),
          );
        }
      }

      const existingAttDate = normalizeDateValue(prevData.createdAt ?? prevData.date);
      if (diffPieces !== 0) {
        await syncRawMaterialBagsForAttendance(
          existingDoc.id,
          finalPieces,
          prevPieces,
          existingAttDate,
        );
      }
      for (const dupEntry of dupDocsToRollback) {
        await syncRawMaterialBagsForAttendance(
          dupEntry.id,
          0,
          dupEntry.pieces,
          existingAttDate,
          { deleteLogs: true },
        );
        await syncProductStockLogForAttendance(
          dupEntry.id,
          null,
          0,
          0,
          0,
          0,
          existingAttDate,
          { deleteLogs: true },
        );
      }

      const attUpdateFields: Record<string, any> = {
        status: newStatus,
        overtimeHours: newOvertimeHours,
        piecesProduced: newStatus === "absent" ? 0 : newPiecesProduced,
        notes:
          newAttendanceData.notes !== undefined
            ? newAttendanceData.notes
            : prevData.notes || "",
        updatedAt: new Date(),
      };
      if (workerType !== "contract") {
        attUpdateFields.wageEarned = calculatedWage;
        attUpdateFields.rate = appliedUnitRate;
        if (prevData.billingSystem === "Piece-Rate" || !prevData.billingSystem) {
          attUpdateFields.pieceRate = appliedUnitRate;
        }
      }

      await updateDoc(existingDocRef, attUpdateFields);
      return existingDoc.id;
    },
    [syncProductStockLogForAttendance, syncRawMaterialBagsForAttendance],
  );

  const logAttendance = useCallback(
    async (
      workerId: string,
      attendanceData: Partial<WorkerAttendance> & Record<string, any>,
    ): Promise<string | null> => {
      if (!workerId) return null;
      const workerType = String(attendanceData.workerType || "regular");
      const createdAtDate = attendanceData.createdAt
        ? normalizeDateValue(attendanceData.createdAt)
        : new Date();
      const dayKey = formatLocalDateKey(createdAtDate);
      const lockKey = `${workerId}_${dayKey}`;

      if (inFlightAttendanceKeysRef.current.has(lockKey)) {
        return null;
      }
      inFlightAttendanceKeysRef.current.add(lockKey);

      try {
        const existingDocs = await findExistingAttendanceDocsForDay(
          workerId,
          createdAtDate,
        );
        if (existingDocs.length > 0) {
          return await updateExistingAttendanceDocs(
            workerId,
            existingDocs,
            attendanceData,
            workerType,
          );
        }

        return await insertAttendanceRecord(
          workerId,
          { ...attendanceData, workerType },
          dayKey,
          createdAtDate,
        );
      } catch (err) {
        console.error("Error in logAttendance:", err);
        return null;
      } finally {
        inFlightAttendanceKeysRef.current.delete(lockKey);
      }
    },
    [insertAttendanceRecord, updateExistingAttendanceDocs],
  );

  const editTodayAttendance = useCallback(
    async (
      workerId: string,
      newAttendanceData: Partial<WorkerAttendance> & Record<string, any>,
      workerType = "regular",
      targetDate = new Date(),
    ): Promise<string | null> => {
      if (!workerId) return null;
      const dayKey = formatLocalDateKey(targetDate);
      const lockKey = `${workerId}_${dayKey}`;

      if (inFlightAttendanceKeysRef.current.has(lockKey)) {
        return null;
      }
      inFlightAttendanceKeysRef.current.add(lockKey);

      try {
        const targetDocs = await findExistingAttendanceDocsForDay(workerId, targetDate);

        if (targetDocs.length === 0) {
          const now = new Date();
          const saveDate = new Date(targetDate);
          if (
            saveDate.getFullYear() === now.getFullYear() &&
            saveDate.getMonth() === now.getMonth() &&
            saveDate.getDate() === now.getDate()
          ) {
            saveDate.setHours(
              now.getHours(),
              now.getMinutes(),
              now.getSeconds(),
              now.getMilliseconds(),
            );
          } else if (saveDate.getHours() === 0 && saveDate.getMinutes() === 0) {
            saveDate.setHours(12, 0, 0, 0);
          }

          return await insertAttendanceRecord(
            workerId,
            { ...newAttendanceData, workerType },
            dayKey,
            saveDate,
          );
        }

        return await updateExistingAttendanceDocs(
          workerId,
          targetDocs,
          newAttendanceData,
          workerType,
        );
      } catch (err) {
        console.error("Error in editTodayAttendance:", err);
        return null;
      } finally {
        inFlightAttendanceKeysRef.current.delete(lockKey);
      }
    },
    [insertAttendanceRecord, updateExistingAttendanceDocs],
  );

  const bulkLogAttendance = useCallback(
    async (
      entries: Record<string, any>[],
      targetDate = new Date(),
    ): Promise<BulkAttendanceResult> => {
      const targetDayStart = new Date(targetDate);
      targetDayStart.setHours(0, 0, 0, 0);
      const targetDayEnd = new Date(targetDate);
      targetDayEnd.setHours(23, 59, 59, 999);
      const dayKey = formatLocalDateKey(targetDate);

      // Synchronously deduplicate & acquire per-(worker, day) locks before ANY await
      const candidateEntries: Record<string, any>[] = [];
      const seenWorkerIds = new Set<string>();
      const acquiredLockKeys: string[] = [];

      for (const entry of entries) {
        const workerId = entry?.workerId ? String(entry.workerId) : "";
        if (!workerId || seenWorkerIds.has(workerId)) continue;
        seenWorkerIds.add(workerId);

        const lockKey = `${workerId}_${dayKey}`;
        if (inFlightAttendanceKeysRef.current.has(lockKey)) continue;

        const alreadyLogged = (allAttendanceRef.current || []).find((a) => {
          if (a.workerId !== workerId) return false;
          const d =
            a.createdAt instanceof Date ? a.createdAt : normalizeDateValue(a.createdAt);
          return d >= targetDayStart && d <= targetDayEnd;
        });
        if (alreadyLogged) continue;

        inFlightAttendanceKeysRef.current.add(lockKey);
        acquiredLockKeys.push(lockKey);
        candidateEntries.push(entry);
      }

      if (candidateEntries.length === 0) {
        return [];
      }

      try {
        const totalPieces = candidateEntries.reduce((sum, e) => {
          if (e.status !== "absent" && Number(e.piecesProduced || 0) > 0) {
            return sum + Number(e.piecesProduced);
          }
          return sum;
        }, 0);

        if (totalPieces > 0) {
          const stockCheck = await checkRawMaterialStock(totalPieces);
          if (!stockCheck.ok) {
            const isInsufficient = stockCheck.error === "insufficient_stock";
            const msg = isInsufficient
              ? `⚠️ Low Stock Alert\n\n"${stockCheck.materialName}" has only ${stockCheck.available} bags available, but ${stockCheck.required} bags are needed for today's production.\n\nAttendance has NOT been saved. Please replenish stock first.`
              : `⚠️ Low Stock Warning\n\n"${stockCheck.materialName}" will drop below the low-stock threshold (${stockCheck.threshold} bags) after this deduction.\n\nCurrent: ${stockCheck.available} bags | Needed: ${stockCheck.required} bags\n\nAttendance has NOT been saved.`;
            return { error: stockCheck.error, message: msg, stockInfo: stockCheck };
          }
        }

        const results: string[] = [];
        for (const entry of candidateEntries) {
          const {
            workerId,
            status,
            overtimeHours = 0,
            notes = "",
            workerType = "regular",
          } = entry;

          const now = new Date();
          const saveDate = new Date(targetDate);
          if (
            saveDate.getFullYear() === now.getFullYear() &&
            saveDate.getMonth() === now.getMonth() &&
            saveDate.getDate() === now.getDate()
          ) {
            saveDate.setHours(
              now.getHours(),
              now.getMinutes(),
              now.getSeconds(),
              now.getMilliseconds(),
            );
          } else if (saveDate.getHours() === 0 && saveDate.getMinutes() === 0) {
            saveDate.setHours(12, 0, 0, 0);
          }

          // Re-verify against Firestore to guard against stale local snapshots
          const existingDocs = await findExistingAttendanceDocsForDay(
            String(workerId),
            saveDate,
          );
          if (existingDocs.length > 0) continue;

          const createdId = await insertAttendanceRecord(
            String(workerId),
            {
              ...entry,
              status,
              overtimeHours: Number(overtimeHours || 0),
              piecesProduced:
                entry.piecesProduced !== undefined ? Number(entry.piecesProduced) : 0,
              notes,
              workerType,
              createdAutomatically: !!entry.createdAutomatically,
            },
            dayKey,
            saveDate,
          );

          if (createdId) {
            results.push(createdId);
          }
        }
        return results;
      } catch (err) {
        console.error("Error in bulkLogAttendance:", err);
        return null;
      } finally {
        for (const key of acquiredLockKeys) {
          inFlightAttendanceKeysRef.current.delete(key);
        }
      }
    },
    [insertAttendanceRecord],
  );

  // Automatic Attendance Scheduler Effect
  useEffect(() => {
    const checkAndRun = async () => {
      if (!_deferReady || loading || loadingAttendance) return;
      if (!hasLoadedWorkersRef.current || !hasLoadedAttendanceRef.current) return;
      if (isSchedulerRunningRef.current) return;

      const config = schedulerConfigRef.current;
      if (!config || !config.enabled) return;
      if (!isSchedulerDueToday(config)) return;

      const today = getTodayDateString();
      if (
        hasSchedulerAlreadyRunToday(config) ||
        lastCompletedSchedulerDateRef.current === today
      ) {
        return;
      }

      const triggerMinutes = parseTimeToMinutes(config.triggerTime || "09:00 AM");
      if (triggerMinutes === null) return;

      const now = new Date();
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      if (nowMinutes < triggerMinutes) return;

      const blockKey = `${today}|${config.triggerTime || ""}|${config.defaultProductionQty || 0}|${config.defaultStatus || ""}|${config.saveAttendance ? "1" : "0"}|${Array.isArray(config.workerIds) ? config.workerIds.join(",") : "all"}`;
      if (blockedSchedulerKeyRef.current === blockKey) return;

      isSchedulerRunningRef.current = true;
      let lockClaimed = false;
      try {
        lockClaimed = await claimSchedulerRunForToday(today);
        if (!lockClaimed) return;

        const targetWorkerIds: string[] =
          Array.isArray(config.workerIds) && config.workerIds.length > 0
            ? Array.from(new Set(config.workerIds.map(String)))
            : (workersRef.current || []).map((w) => w.id);

        const entries = targetWorkerIds.reduce<Record<string, any>[]>(
          (acc, workerId) => {
            if ((todayAttendanceRef.current || []).find((a) => a.workerId === workerId)) {
              return acc;
            }
            const worker = (workersRef.current || []).find((w) => w.id === workerId);
            if (!worker) return acc;

            const piecesProduced =
              config.defaultStatus === "present"
                ? Number(config.defaultProductionQty || 0)
                : config.defaultStatus === "half-day"
                  ? Number(((config.defaultProductionQty || 0) / 2).toFixed(2))
                  : 0;

            acc.push({
              workerId,
              status: config.defaultStatus || "present",
              overtimeHours: 0,
              piecesProduced,
              notes: "Created automatically by Attendance Scheduler",
              workerType: worker.workerType || "regular",
              createdAutomatically: true,
            });
            return acc;
          },
          [],
        );

        let actualCreated = entries.length;
        if (config.saveAttendance && entries.length > 0) {
          const result = await bulkLogAttendance(entries);
          if (!result || !Array.isArray(result)) {
            console.warn("Automatic attendance scheduler aborted:", result);
            blockedSchedulerKeyRef.current = blockKey;
            await releaseSchedulerLock();
            lockClaimed = false;
            return;
          }
          actualCreated = result.length;
        }

        const recorded = await recordSchedulerRun(config, actualCreated);
        lastCompletedSchedulerDateRef.current = today;
        if (!recorded) {
          await releaseSchedulerLock();
        }
        lockClaimed = false;
      } catch (err) {
        console.error("Automatic attendance scheduler error:", err);
        if (lockClaimed) {
          await releaseSchedulerLock();
        }
      } finally {
        isSchedulerRunningRef.current = false;
      }
    };

    checkAndRun();
    const interval = setInterval(checkAndRun, 60 * 1000);
    return () => clearInterval(interval);
  }, [
    attendanceSchedulerConfig,
    loading,
    loadingAttendance,
    _deferReady,
    bulkLogAttendance,
  ]);

  // Reset today's attendance — delete records and reverse wage calculations
  const resetTodayAttendance = useCallback(async (): Promise<boolean> => {
    try {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayEnd = new Date();
      todayEnd.setHours(23, 59, 59, 999);

      const attQuery = query(
        collection(db, "workerAttendance"),
        where("createdAt", ">=", Timestamp.fromDate(todayStart)),
        where("createdAt", "<=", Timestamp.fromDate(todayEnd)),
      );

      const snapshot = await getDocsOfflineSafe(attQuery);
      if (snapshot.empty) return true;

      const workerRollbacks: Record<string, { wageRollback: number; dayRollback: number }> =
        {};
      const contractWorkerRollbacks: Record<string, { dayRollback: number }> = {};
      let totalPiecesToday = 0;

      for (const attDoc of snapshot.docs) {
        const data = attDoc.data();
        totalPiecesToday += Number(data.piecesProduced || 0);
        const wId = data.workerId;
        const workerType = data.workerType || "regular";

        if (workerType === "contract") {
          if (!contractWorkerRollbacks[wId]) {
            contractWorkerRollbacks[wId] = { dayRollback: 0 };
          }
          if (data.status !== "absent") {
            contractWorkerRollbacks[wId].dayRollback += 1;
          }
        } else {
          const worker = (workersRef.current || []).find((w) => w.id === wId);
          if (worker) {
            if (!workerRollbacks[wId]) {
              workerRollbacks[wId] = { wageRollback: 0, dayRollback: 0 };
            }

            const dayWage = getAttendanceWage(data, worker);

            workerRollbacks[wId].wageRollback = roundCurrency(
              workerRollbacks[wId].wageRollback + dayWage,
            );
            if (data.status !== "absent") {
              workerRollbacks[wId].dayRollback += 1;
            }
          }
        }

        await deleteDoc(doc(db, "workerAttendance", attDoc.id));
      }

      if (totalPiecesToday > 0) {
        const activeProduct = await getActiveFinishedProduct();
        if (activeProduct) {
          const unitsPerBag = Number(
            activeProduct.unitsPerBag !== undefined ? activeProduct.unitsPerBag : 50,
          );
          const stockDecrement = totalPiecesToday * unitsPerBag;
          const updatedStockResult = await updateProductStockAndSlots(
            activeProduct,
            -stockDecrement,
          );
          const currentStock = updatedStockResult
            ? updatedStockResult.currentStock
            : Number(activeProduct.openingStock || 0);
          const newStock = updatedStockResult
            ? updatedStockResult.newStock
            : Math.max(0, currentStock - stockDecrement);

          await addDoc(collection(db, "item_stock_logs"), {
            itemId: activeProduct.id,
            itemName: activeProduct.itemName || "Product",
            itemType: activeProduct.itemType || "product",
            type: "production_rollback",
            quantity: -stockDecrement,
            previousStock: currentStock,
            newStock,
            notes: `Production rollback: cleared today's attendance`,
            date: new Date(),
            createdAt: new Date(),
          });
        }
        for (const attDoc of snapshot.docs) {
          const p =
            attDoc.data().status !== "absent"
              ? Number(attDoc.data().piecesProduced || 0)
              : 0;
          if (p > 0) {
            await syncRawMaterialBagsForAttendance(attDoc.id, 0, p);
          }
        }
      }

      // Rollback worker totals
      for (const [wId, rollback] of Object.entries(workerRollbacks)) {
        const worker = (workersRef.current || []).find((w) => w.id === wId);
        if (worker) {
          const workerRef = doc(db, "workers", wId);
          await updateDoc(workerRef, {
            attendanceDays: Math.max(
              0,
              Number(worker.attendanceDays || 0) - rollback.dayRollback,
            ),
            totalWages: Math.max(
              0,
              roundCurrency(Number(worker.totalWages || 0) - rollback.wageRollback),
            ),
            totalPending: roundCurrency(
              Number(worker.totalPending || 0) - rollback.wageRollback,
            ),
            updatedAt: new Date(),
          });
        }
      }

      // Rollback contract worker totals
      for (const [cwId, rollback] of Object.entries(contractWorkerRollbacks)) {
        try {
          const contractWorkerRef = doc(db, "contractWorkers", cwId);
          const docSnap = await getDoc(contractWorkerRef);
          if (docSnap.exists()) {
            const cwData = docSnap.data();
            await updateDoc(contractWorkerRef, {
              attendanceDays: Math.max(
                0,
                (cwData.attendanceDays || 0) - rollback.dayRollback,
              ),
              updatedAt: new Date(),
            });
          }
        } catch {
          // Ignore contract worker rollback failure
        }
      }

      return true;
    } catch {
      return false;
    }
  }, [syncRawMaterialBagsForAttendance]);

  const logPayment = useCallback(
    async (
      workerId: string,
      paymentData: Record<string, any>,
    ): Promise<string | null> => {
      try {
        const paymentDate = paymentData.createdAt || paymentData.date || new Date();
        const docRef = await addDoc(collection(db, "workerPayments"), {
          workerId,
          ...paymentData,
          createdAt: paymentDate,
          date: paymentDate,
        });

        const worker = (workersRef.current || []).find((w) => w.id === workerId);
        if (worker) {
          const paidAmount = roundCurrency(Number(paymentData.amount || 0));
          const workerRef = doc(db, "workers", workerId);
          await updateDoc(workerRef, {
            totalPaid: roundCurrency(Number(worker.totalPaid || 0) + paidAmount),
            totalPending: roundCurrency(Number(worker.totalPending || 0) - paidAmount),
            updatedAt: new Date(),
          });
        }

        return docRef.id;
      } catch {
        return null;
      }
    },
    [],
  );

  const deleteAttendance = useCallback(
    async (
      attendanceId: string,
      attendanceData?: Partial<WorkerAttendance> & Record<string, any>,
    ): Promise<boolean> => {
      try {
        const attPayload =
          attendanceData || (await getDoc(doc(db, "workerAttendance", attendanceId))).data();
        if (!attPayload) return false;

        const {
          workerId,
          status,
          piecesProduced,
          workerType = "regular",
        } = attPayload;

        // 1. Revert worker totals
        if (workerType === "contract") {
          const contractWorkerRef = doc(db, "contractWorkers", String(workerId));
          const docSnap = await getDoc(contractWorkerRef);
          if (docSnap.exists()) {
            const cwData = status !== "absent" ? 1 : 0;
            await updateDoc(contractWorkerRef, {
              attendanceDays: Math.max(0, (docSnap.data().attendanceDays || 0) - cwData),
              updatedAt: new Date(),
            });
          }
        } else {
          const worker = (workersRef.current || []).find((w) => w.id === workerId);
          if (worker) {
            const dayWage = getAttendanceWage(attPayload, worker);

            const prevDays = status !== "absent" ? 1 : 0;
            const workerRef = doc(db, "workers", String(workerId));
            await updateDoc(workerRef, {
              attendanceDays: Math.max(0, Number(worker.attendanceDays || 0) - prevDays),
              totalWages: Math.max(
                0,
                roundCurrency(Number(worker.totalWages || 0) - dayWage),
              ),
              totalPending: roundCurrency(Number(worker.totalPending || 0) - dayWage),
              updatedAt: new Date(),
            });
          }
        }

        // 2. Revert inventory stock if piece-rate
        const pieces = status !== "absent" ? Number(piecesProduced || 0) : 0;
        const attDate = normalizeDateValue(attPayload.createdAt ?? attPayload.date);
        if (pieces > 0) {
          const activeProduct = await getActiveFinishedProduct();
          if (activeProduct) {
            const unitsPerBag = Number(
              activeProduct.unitsPerBag !== undefined ? activeProduct.unitsPerBag : 50,
            );
            const stockDecrement = pieces * unitsPerBag;
            await updateProductStockAndSlots(activeProduct, -stockDecrement);
          }
          await syncRawMaterialBagsForAttendance(attendanceId, 0, pieces, attDate, {
            deleteLogs: true,
          });
        } else {
          await syncRawMaterialBagsForAttendance(attendanceId, 0, 0, attDate, {
            deleteLogs: true,
          });
        }
        await syncProductStockLogForAttendance(attendanceId, null, 0, 0, 0, 0, attDate, {
          deleteLogs: true,
        });

        // 3. Delete attendance doc
        await deleteDoc(doc(db, "workerAttendance", attendanceId));
        return true;
      } catch (e) {
        console.error(e);
        return false;
      }
    },
    [syncProductStockLogForAttendance, syncRawMaterialBagsForAttendance],
  );

  const editAttendance = useCallback(
    async (
      attendanceId: string,
      newAttendanceData: Partial<WorkerAttendance> & Record<string, any>,
      oldAttendanceData: Partial<WorkerAttendance> & Record<string, any>,
    ): Promise<boolean> => {
      try {
        const {
          status: newStatus,
          piecesProduced: newPiecesRaw,
          overtimeHours: newOTHours,
          notes: newNotes = "",
          date: newDateStr,
        } = newAttendanceData;
        const {
          workerId,
          status: oldStatus,
          piecesProduced: oldPiecesRaw,
          workerType = "regular",
        } = oldAttendanceData;

        const parsedNewPieces =
          newPiecesRaw !== undefined
            ? Number(newPiecesRaw || 0)
            : Number(oldPiecesRaw || 0);
        const oldPieces = Number(oldPiecesRaw || 0);
        const finalPieces = newStatus !== "absent" ? parsedNewPieces : 0;
        const oldFinalPieces = oldStatus !== "absent" ? oldPieces : 0;

        const oldAttDate = normalizeDateValue(
          oldAttendanceData.createdAt ?? oldAttendanceData.date,
        );
        const targetAttDate = newDateStr
          ? normalizeDateValue(String(newDateStr))
          : oldAttDate;
        const dateChanged = Boolean(
          newDateStr &&
            formatLocalDateKey(targetAttDate) !== formatLocalDateKey(oldAttDate),
        );

        let calculatedNewWage = 0;
        let appliedAttRate = 0;

        // 1. Revert and apply worker totals atomically
        const prevDays = oldStatus !== "absent" ? 1 : 0;
        const newDays = newStatus !== "absent" ? 1 : 0;
        const dayDelta = newDays - prevDays;

        if (workerType === "contract") {
          const contractWorkerRef = doc(db, "contractWorkers", String(workerId));
          const docSnap = await getDoc(contractWorkerRef);
          if (docSnap.exists() && dayDelta !== 0) {
            await updateDoc(contractWorkerRef, {
              attendanceDays: increment(dayDelta),
              updatedAt: new Date(),
            });
          }
        } else {
          const worker = (workersRef.current || []).find((w) => w.id === workerId);
          if (worker) {
            const oldWage = getAttendanceWage(oldAttendanceData, worker);
            appliedAttRate =
              newAttendanceData.pieceRate !== undefined
                ? Number(newAttendanceData.pieceRate)
                : newAttendanceData.rate !== undefined
                  ? Number(newAttendanceData.rate)
                  : getAttendanceUnitRate(oldAttendanceData, worker);

            calculatedNewWage = computeWorkerDayWage(
              worker,
              String(newStatus || "present"),
              finalPieces,
              Number(newOTHours || 0),
              appliedAttRate,
            );

            const wageDelta = roundCurrency(calculatedNewWage - oldWage);
            const workerRef = doc(db, "workers", String(workerId));
            await updateDoc(workerRef, {
              attendanceDays: increment(dayDelta),
              totalWages: increment(wageDelta),
              totalPending: increment(wageDelta),
              updatedAt: new Date(),
            });
          }
        }

        // 2. Adjust inventory stock & update exact linked logs in place
        const diffPieces = finalPieces - oldFinalPieces;
        if (diffPieces !== 0 || dateChanged) {
          const activeProduct = await getActiveFinishedProduct();
          if (activeProduct && diffPieces !== 0) {
            const unitsPerBag = Number(
              activeProduct.unitsPerBag !== undefined ? activeProduct.unitsPerBag : 50,
            );
            const stockChange = diffPieces * unitsPerBag;
            const updatedStockResult = await updateProductStockAndSlots(
              activeProduct,
              stockChange,
            );
            const currentStock = updatedStockResult
              ? updatedStockResult.currentStock
              : Number(activeProduct.openingStock || 0);
            const newStock = updatedStockResult
              ? updatedStockResult.newStock
              : Math.max(0, currentStock + stockChange);

            await syncProductStockLogForAttendance(
              attendanceId,
              activeProduct,
              finalPieces,
              stockChange,
              currentStock,
              newStock,
              targetAttDate,
              { syncDate: dateChanged },
            );
          } else if (activeProduct && dateChanged) {
            await syncProductStockLogForAttendance(
              attendanceId,
              activeProduct,
              finalPieces,
              0,
              Number(activeProduct.openingStock || 0),
              Number(activeProduct.openingStock || 0),
              targetAttDate,
              { syncDate: true },
            );
          }
          await syncRawMaterialBagsForAttendance(
            attendanceId,
            finalPieces,
            oldFinalPieces,
            targetAttDate,
            { syncDate: dateChanged },
          );
        }

        // 3. Update attendance doc
        const updateData: Record<string, any> = {
          status: newStatus,
          overtimeHours: Number(newOTHours || 0),
          piecesProduced: finalPieces,
          notes: newNotes,
          updatedAt: new Date(),
        };
        if (workerType !== "contract") {
          updateData.wageEarned = calculatedNewWage;
          updateData.rate = appliedAttRate;
          if (oldAttendanceData.billingSystem === "Piece-Rate" || !oldAttendanceData.billingSystem) {
            updateData.pieceRate = appliedAttRate;
          }
        }
        if (newDateStr) {
          updateData.date = String(newDateStr);
          updateData.createdAt = targetAttDate;
        }
        await updateDoc(doc(db, "workerAttendance", attendanceId), updateData);
        return true;
      } catch (e) {
        console.error(e);
        return false;
      }
    },
    [syncProductStockLogForAttendance, syncRawMaterialBagsForAttendance],
  );

  const deleteWorkerPayment = useCallback(
    async (paymentId: string, paymentData?: Record<string, any>): Promise<boolean> => {
      try {
        const payPayload =
          paymentData || (await getDoc(doc(db, "workerPayments", paymentId))).data();
        if (!payPayload) return false;

        const { workerId, amount } = payPayload;

        const worker = (workersRef.current || []).find((w) => w.id === workerId);
        if (worker) {
          const paidAmount = roundCurrency(Number(amount || 0));
          const workerRef = doc(db, "workers", String(workerId));
          await updateDoc(workerRef, {
            totalPaid: Math.max(
              0,
              roundCurrency(Number(worker.totalPaid || 0) - paidAmount),
            ),
            totalPending: roundCurrency(Number(worker.totalPending || 0) + paidAmount),
            updatedAt: new Date(),
          });
        }

        await deleteDoc(doc(db, "workerPayments", paymentId));
        return true;
      } catch (e) {
        console.error(e);
        return false;
      }
    },
    [],
  );

  const editWorkerPayment = useCallback(
    async (
      paymentId: string,
      newPaymentData: Record<string, any>,
      oldPaymentData: Record<string, any>,
    ): Promise<boolean> => {
      try {
        const { amount: newAmount, method, notes, createdAt } = newPaymentData;
        const { workerId, amount: oldAmount } = oldPaymentData;

        const diff = roundCurrency(Number(newAmount) - Number(oldAmount));

        const worker = (workersRef.current || []).find((w) => w.id === workerId);
        if (worker) {
          const workerRef = doc(db, "workers", String(workerId));
          await updateDoc(workerRef, {
            totalPaid: Math.max(0, roundCurrency(Number(worker.totalPaid || 0) + diff)),
            totalPending: roundCurrency(Number(worker.totalPending || 0) - diff),
            updatedAt: new Date(),
          });
        }

        const updateData: Record<string, any> = {
          amount: roundCurrency(Number(newAmount)),
          method,
          notes: notes || "",
          updatedAt: new Date(),
        };
        if (createdAt) {
          updateData.createdAt = new Date(createdAt);
        }
        await updateDoc(doc(db, "workerPayments", paymentId), updateData);
        return true;
      } catch (e) {
        console.error(e);
        return false;
      }
    },
    [],
  );

  const logBonus = useCallback(
    async (workerId: string, bonusData: Record<string, any>): Promise<string | null> => {
      try {
        const docRef = await addDoc(collection(db, "workerBonuses"), {
          workerId,
          amount: roundCurrency(Number(bonusData.amount || 0)),
          reason: bonusData.reason || "Performance Bonus",
          notes: bonusData.notes || "",
          createdAt: bonusData.createdAt ? new Date(bonusData.createdAt) : new Date(),
        });
        return docRef.id;
      } catch (error) {
        console.error("Error logging bonus:", error);
        return null;
      }
    },
    [],
  );

  const deleteWorkerBonus = useCallback(
    async (bonusId: string, _bonusData?: Record<string, any>): Promise<boolean> => {
      try {
        await deleteDoc(doc(db, "workerBonuses", bonusId));
        return true;
      } catch (e) {
        console.error(e);
        return false;
      }
    },
    [],
  );

  const editWorkerBonus = useCallback(
    async (
      bonusId: string,
      newBonusData: Record<string, any>,
      _oldBonusData?: Record<string, any>,
    ): Promise<boolean> => {
      try {
        const { amount: newAmount, reason, notes, createdAt } = newBonusData;
        const updateData: Record<string, any> = {
          amount: roundCurrency(Number(newAmount)),
          reason: reason || "Performance Bonus",
          notes: notes || "",
          updatedAt: new Date(),
        };
        if (createdAt) {
          updateData.createdAt = new Date(createdAt);
        }
        await updateDoc(doc(db, "workerBonuses", bonusId), updateData);
        return true;
      } catch (e) {
        console.error(e);
        return false;
      }
    },
    [],
  );

  const contextValue = useMemo<WorkerContextType>(
    () => ({
      workers,
      loading,
      todayAttendance,
      allAttendance,
      loadingAttendance,
      addWorker,
      updateWorker,
      deleteWorker,
      logAttendance,
      bulkLogAttendance,
      resetTodayAttendance,
      logPayment,
      logBonus,
      editTodayAttendance,
      deleteAttendance,
      editAttendance,
      deleteWorkerPayment,
      editWorkerPayment,
      deleteWorkerBonus,
      editWorkerBonus,
      adjustRawMaterialBags,
      syncRawMaterialBagsForAttendance,
    }),
    [
      workers,
      loading,
      todayAttendance,
      allAttendance,
      loadingAttendance,
      addWorker,
      updateWorker,
      deleteWorker,
      logAttendance,
      bulkLogAttendance,
      resetTodayAttendance,
      logPayment,
      logBonus,
      editTodayAttendance,
      deleteAttendance,
      editAttendance,
      deleteWorkerPayment,
      editWorkerPayment,
      deleteWorkerBonus,
      editWorkerBonus,
      adjustRawMaterialBags,
      syncRawMaterialBagsForAttendance,
    ],
  );

  return (
    <WorkerContext.Provider value={contextValue}>
      {children}
    </WorkerContext.Provider>
  );
}



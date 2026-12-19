import {
  collection,
  doc,
  getDoc,
  increment,
  onSnapshot,
  query,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
} from "firebase/firestore";
import { createContext, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useDeferredInit } from "../../hooks/useDeferredInit";
import { db, normalizeDateValue } from "../config/firebase";
import { syncWastageStockOnConsumption } from "../services/wastageService";
import type { RawMaterialPurchase } from "../types/models";
import { getDocsOfflineSafe } from "../utils/offlineHelpers";
import { roundCurrency } from "../../utils/currency";
import { getAttendanceWage } from "../../utils/ledgerCalculations";

function computeUpdatedProductStockAndSlots(
  activeProduct: DocumentData,
  stockChange: number,
): { currentStock: number; newStock: number; updatedSlots: Record<string, any>[] } {
  const currentStock = Number(
    activeProduct.openingStock !== undefined
      ? activeProduct.openingStock
      : activeProduct.stock || 0,
  );
  const newStock = Math.max(0, currentStock + stockChange);
  let updatedSlots: Record<string, any>[] = Array.isArray(activeProduct.openingStockSlots)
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

  return { currentStock, newStock, updatedSlots };
}

export interface RawMaterialContextType {
  logs: RawMaterialPurchase[];
  loading: boolean;
  addTransaction: (txData: Partial<RawMaterialPurchase> & Record<string, any>) => Promise<boolean>;
  deleteTransaction: (logId: string) => Promise<boolean>;
  updateTransaction: (
    logId: string,
    updatedData: Partial<RawMaterialPurchase> & Record<string, any>,
  ) => Promise<boolean>;
}

export const RawMaterialContext = createContext<RawMaterialContextType>({
  logs: [],
  loading: true,
  addTransaction: async () => false,
  deleteTransaction: async () => false,
  updateTransaction: async () => false,
});

export function RawMaterialProvider({ children }: { children: ReactNode }) {
  const [logs, setLogs] = useState<RawMaterialPurchase[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Defer Firestore listener to reduce startup load
  const _deferReady = useDeferredInit();

  useEffect(() => {
    if (!_deferReady) {
      setLoading(false);
      return;
    }
    const uid = "default_user";
    setLoading(true);
    const logsCollection = collection(db, "raw_material_logs");
    const q = query(logsCollection, where("userId", "==", uid));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const dbLogs = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          return {
            id: docSnap.id,
            ...data,
            date: normalizeDateValue(data.date),
            createdAt: normalizeDateValue(data.createdAt),
          } as RawMaterialPurchase & { date: Date; createdAt: Date };
        });

        // Sort in memory by date descending (to avoid composite index requirement)
        dbLogs.sort((a, b) => b.date.getTime() - a.date.getTime());

        setLogs(dbLogs);
        setLoading(false);
      },
      () => {
        setLoading(false);
      },
    );

    return () => unsubscribe();
  }, [_deferReady]);

  const addTransaction = useCallback(
    async (txData: Partial<RawMaterialPurchase> & Record<string, any>): Promise<boolean> => {
      const uid = "default_user";
      const batch = writeBatch(db);

      // --- READS (served from cache when offline) ---
      let itemData: DocumentData | null = null;
      let itemRef: DocumentReference | null = null;
      if (txData.materialId) {
        itemRef = doc(db, "items", txData.materialId);
        const itemSnap = await getDoc(itemRef);
        if (itemSnap.exists()) itemData = itemSnap.data();
      }

      let supplierData: DocumentData | null = null;
      let supplierRef: DocumentReference | null = null;
      if (txData.supplierId) {
        supplierRef = doc(db, "raw_material_suppliers", txData.supplierId);
        const supplierSnap = await getDoc(supplierRef);
        if (supplierSnap.exists()) supplierData = supplierSnap.data();
      }

      // --- WRITES (queued offline) ---
      // 1. Update material stock if item exists
      if (itemData && itemRef) {
        const currentStock = Number(
          itemData.openingStock !== undefined ? itemData.openingStock : itemData.stock || 0,
        );
        const txQty = Number(txData.quantity);

        if (txData.type === "consumption") {
          if (txQty > currentStock) {
            throw new Error(
              `Insufficient stock for "${itemData.itemName || "Raw Material"}". Available: ${currentStock}, Requested: ${txQty}`,
            );
          }
        }

        let newStock = currentStock;
        if (txData.type === "purchase") {
          newStock = currentStock + txQty;
        } else if (txData.type === "consumption") {
          newStock = Math.max(0, currentStock - txQty);
        } else if (txData.type === "adjustment") {
          newStock = txQty;
        }

        batch.update(itemRef, {
          openingStock: newStock,
          updatedAt: new Date(),
        });

        // Log stock movement
        const itemStockLogRef = doc(collection(db, "item_stock_logs"));
        batch.set(itemStockLogRef, {
          itemId: txData.materialId,
          itemName: itemData.itemName || "Unknown Material",
          itemType: "raw_material",
          type: txData.type,
          quantity: txData.type === "consumption" ? -txQty : txQty,
          previousStock: currentStock,
          newStock,
          notes: txData.notes || `Logged raw material ${txData.type}`,
          date: txData.date ? normalizeDateValue(txData.date) : new Date(),
          createdAt: new Date(),
        });
      }

      // 2. Update Supplier balance if supplier exists
      if (supplierData && supplierRef) {
        const currentBalance = roundCurrency(Number(supplierData.balance || 0));
        let newBalance = currentBalance;

        if (txData.type === "purchase" && txData.remainingBalance) {
          newBalance = roundCurrency(currentBalance + Number(txData.remainingBalance));
        } else if (txData.type === "payment" && txData.amount) {
          newBalance = roundCurrency(currentBalance - Number(txData.amount));
        }

        batch.update(supplierRef, {
          balance: newBalance,
          updatedAt: new Date(),
        });
      }

      // 3. Create new log document
      const logDocRef = doc(collection(db, "raw_material_logs"));
      batch.set(logDocRef, {
        ...txData,
        userId: uid,
        date: txData.date ? normalizeDateValue(txData.date) : new Date(),
        createdAt: new Date(),
      });

      await batch.commit();

      // Synchronize wastage stock if this transaction is consumption
      if (txData.type === "consumption" && txData.materialId) {
        try {
          await syncWastageStockOnConsumption(
            txData.materialId,
            Number(txData.quantity),
            txData.notes || `Consumption of ${txData.quantity} units`,
          );
        } catch (wastageErr) {
          console.error("Error syncing wastage on consumption:", wastageErr);
        }
      }

      return true;
    },
    [],
  );

  const deleteTransaction = useCallback(async (logId: string): Promise<boolean> => {
    try {
      const logRef = doc(db, "raw_material_logs", logId);
      const logSnap = await getDoc(logRef);
      if (!logSnap.exists()) {
        throw new Error("Transaction log does not exist!");
      }

      const logData = logSnap.data();
      const linkedAttendanceId =
        logData.type === "consumption" && logData.attendanceId
          ? String(logData.attendanceId)
          : null;
      const batch = writeBatch(db);

      // Gather primary log plus any sibling auto-deduction logs for the same attendance
      const logsToDelete: { ref: DocumentReference; data: DocumentData }[] = [
        { ref: logRef, data: logData },
      ];
      if (linkedAttendanceId) {
        const siblingSnap = await getDocsOfflineSafe(
          query(
            collection(db, "raw_material_logs"),
            where("attendanceId", "==", linkedAttendanceId),
          ),
        );
        siblingSnap.docs.forEach((sibDoc: any) => {
          const sibData = sibDoc.data();
          if (sibDoc.id !== logId && sibData.type === "consumption") {
            logsToDelete.push({
              ref: doc(db, "raw_material_logs", sibDoc.id),
              data: sibData,
            });
          }
        });
      }

      // --- READS & ACCUMULATE RAW MATERIAL ROLLBACKS (avoid double-updating same item) ---
      const itemStockAdjustments = new Map<
        string,
        {
          ref: DocumentReference;
          name: string;
          currentStock: number;
          delta: number;
          note: string;
        }
      >();
      const wastageRollbacks = new Map<string, number>();

      for (const entry of logsToDelete) {
        const data = entry.data;
        const logQty = Number(data.quantity || 0);
        if (data.materialId) {
          const matId = String(data.materialId);
          const delta =
            data.type === "purchase"
              ? -logQty
              : data.type === "consumption"
                ? logQty
                : 0;

          if (delta !== 0) {
            let adj = itemStockAdjustments.get(matId);
            if (!adj) {
              const itemRef = doc(db, "items", matId);
              const itemSnap = await getDoc(itemRef);
              if (itemSnap.exists()) {
                const itemData = itemSnap.data();
                const currentStock = Number(
                  itemData.openingStock !== undefined
                    ? itemData.openingStock
                    : itemData.stock || 0,
                );
                adj = {
                  ref: itemRef,
                  name: itemData.itemName || "Unknown Material",
                  currentStock,
                  delta: 0,
                  note: linkedAttendanceId
                    ? "Deleted raw material consumption log (linked worker marked absent)"
                    : `Deleted raw material transaction: rollback of ${data.type}`,
                };
                itemStockAdjustments.set(matId, adj);
              }
            }
            if (adj) {
              adj.delta += delta;
            }
          }

          if (data.type === "consumption" && logQty > 0) {
            wastageRollbacks.set(matId, (wastageRollbacks.get(matId) || 0) + logQty);
          }
        }
      }

      let supplierData: DocumentData | null = null;
      let supplierRef: DocumentReference | null = null;
      if (logData.supplierId) {
        supplierRef = doc(db, "raw_material_suppliers", logData.supplierId);
        const supplierSnap = await getDoc(supplierRef);
        if (supplierSnap.exists()) supplierData = supplierSnap.data();
      }

      // --- WRITES ---
      // 1. Rollback raw material stock (once per material)
      for (const [matId, adj] of itemStockAdjustments.entries()) {
        if (adj.delta === 0) continue;
        const rollbackedStock = Math.max(0, adj.currentStock + adj.delta);

        batch.update(adj.ref, {
          openingStock: rollbackedStock,
          updatedAt: new Date(),
        });

        if (!linkedAttendanceId) {
          const itemStockLogRef = doc(collection(db, "item_stock_logs"));
          batch.set(itemStockLogRef, {
            itemId: matId,
            itemName: adj.name,
            itemType: "raw_material",
            type: "rollback",
            origin: "raw_material_log_delete",
            quantity: adj.delta,
            previousStock: adj.currentStock,
            newStock: rollbackedStock,
            notes: adj.note,
            date: new Date(),
            createdAt: new Date(),
          });
        }
      }

      // 2. Rollback supplier balance
      if (supplierData && supplierRef) {
        const currentBalance = roundCurrency(Number(supplierData.balance || 0));
        let rollbackedBalance = currentBalance;

        if (logData.type === "purchase" && logData.remainingBalance) {
          rollbackedBalance = Math.max(
            0,
            roundCurrency(currentBalance - Number(logData.remainingBalance)),
          );
        } else if (logData.type === "payment" && logData.amount) {
          rollbackedBalance = roundCurrency(currentBalance + Number(logData.amount));
        } else if (logData.type === "opening" && logData.amount) {
          rollbackedBalance = Math.max(
            0,
            roundCurrency(currentBalance - Number(logData.amount)),
          );
        }

        batch.update(supplierRef, {
          balance: rollbackedBalance,
          updatedAt: new Date(),
        });
      }

      // Check linked worker attendance before writing so we can keep raw_material_logs in place when marking absent
      const attRef = linkedAttendanceId
        ? doc(db, "workerAttendance", linkedAttendanceId)
        : null;
      const attSnap = attRef ? await getDoc(attRef) : null;
      const shouldMarkAttendanceAbsent = Boolean(attRef && attSnap && attSnap.exists());

      // 3. If linked to an existing attendance, keep raw_material_logs at qty 0 in place; otherwise delete
      for (const entry of logsToDelete) {
        if (shouldMarkAttendanceAbsent) {
          batch.update(entry.ref, {
            quantity: 0,
            notes: "Auto-deduction rolled back (worker marked absent)",
            updatedAt: new Date(),
          });
        } else {
          batch.delete(entry.ref);
        }
      }

      // 4. Mark linked workerAttendance as absent & revert wages, days, and finished product stock
      if (shouldMarkAttendanceAbsent && attRef && attSnap && linkedAttendanceId) {
        const attData = attSnap.data() || {};
        const workerId = attData.workerId ? String(attData.workerId) : "";
        const workerType = String(attData.workerType || "regular");
        const status = String(attData.status || "present");
        const wasPresentOrHalfDay = status !== "absent";

        if (wasPresentOrHalfDay) {
          if (workerId) {
            if (workerType === "contract") {
              const cwRef = doc(db, "contractWorkers", workerId);
              const cwSnap = await getDoc(cwRef);
              if (cwSnap.exists()) {
                batch.update(cwRef, {
                  attendanceDays: increment(-1),
                  updatedAt: new Date(),
                });
              }
            } else {
              const workerRef = doc(db, "workers", workerId);
              const workerSnap = await getDoc(workerRef);
              if (workerSnap.exists()) {
                const dayWage = getAttendanceWage(attData, workerSnap.data());
                batch.update(workerRef, {
                  attendanceDays: increment(-1),
                  totalWages: increment(-dayWage),
                  totalPending: increment(-dayWage),
                  updatedAt: new Date(),
                });
              }
            }
          }

          const pieces = Number(attData.piecesProduced || 0);
          if (pieces > 0) {
            const itemsSnap = await getDocsOfflineSafe(
              query(collection(db, "items"), where("userId", "==", "default_user")),
            );
            const activeProdDoc = itemsSnap.docs.find((d: any) => {
              const dData = d.data();
              return (
                dData.itemType !== "raw_material" &&
                (dData.status || "Active") === "Active"
              );
            });
            if (activeProdDoc && !itemStockAdjustments.has(activeProdDoc.id)) {
              const prodData = activeProdDoc.data();
              const unitsPerBag = Number(
                prodData.unitsPerBag !== undefined ? prodData.unitsPerBag : 50,
              );
              const stockDecrement = pieces * unitsPerBag;
              const { newStock, updatedSlots } =
                computeUpdatedProductStockAndSlots(prodData, -stockDecrement);

              batch.update(doc(db, "items", activeProdDoc.id), {
                openingStock: newStock,
                openingStockSlots: updatedSlots,
                updatedAt: new Date(),
              });
            }
          }

          batch.update(attRef, {
            status: "absent",
            piecesProduced: 0,
            overtimeHours: 0,
            wageEarned: 0,
            updatedAt: new Date(),
          });
        }

        // Delete linked item_stock_logs docs (both raw material & finished product)
        const linkedStockLogsSnap = await getDocsOfflineSafe(
          query(
            collection(db, "item_stock_logs"),
            where("attendanceId", "==", linkedAttendanceId),
          ),
        );
        linkedStockLogsSnap.docs.forEach((sDoc: any) => {
          batch.delete(doc(db, "item_stock_logs", sDoc.id));
        });
      }

      await batch.commit();

      // Synchronize wastage stock rollback once per affected material
      for (const [matId, totalQty] of wastageRollbacks.entries()) {
        if (totalQty > 0) {
          try {
            await syncWastageStockOnConsumption(
              matId,
              -totalQty,
              linkedAttendanceId
                ? `Rollback: deleted linked consumption log (${totalQty} bags)`
                : `Rollback: deleted consumption log of ${totalQty}`,
            );
          } catch (wastageErr) {
            console.error("Error rolling back wastage on log delete:", wastageErr);
          }
        }
      }

      return true;
    } catch (err) {
      console.error("Error deleting raw material transaction:", err);
      return false;
    }
  }, []);

  const updateTransaction = useCallback(
    async (
      logId: string,
      updatedData: Partial<RawMaterialPurchase> & Record<string, any>,
    ): Promise<boolean> => {
      try {
        const logRef = doc(db, "raw_material_logs", logId);
        const logSnap = await getDoc(logRef);
        if (!logSnap.exists()) {
          throw new Error("Transaction log does not exist!");
        }

        const oldData = logSnap.data();
        const batch = writeBatch(db);

        // --- READS ---
        let oldItemData: DocumentData | null = null;
        let oldItemRef: DocumentReference | null = null;
        if (oldData.materialId) {
          oldItemRef = doc(db, "items", oldData.materialId);
          const oldItemSnap = await getDoc(oldItemRef);
          if (oldItemSnap.exists()) oldItemData = oldItemSnap.data();
        }

        let newItemData: DocumentData | null = null;
        let newItemRef: DocumentReference | null = null;
        const newMaterialId = updatedData.materialId || oldData.materialId;
        if (newMaterialId) {
          if (newMaterialId === oldData.materialId) {
            newItemRef = oldItemRef;
            newItemData = oldItemData;
          } else {
            newItemRef = doc(db, "items", newMaterialId);
            const newItemSnap = await getDoc(newItemRef);
            if (newItemSnap.exists()) newItemData = newItemSnap.data();
          }
        }

        let oldSupplierData: DocumentData | null = null;
        let oldSupplierRef: DocumentReference | null = null;
        if (oldData.supplierId) {
          oldSupplierRef = doc(db, "raw_material_suppliers", oldData.supplierId);
          const oldSupplierSnap = await getDoc(oldSupplierRef);
          if (oldSupplierSnap.exists()) oldSupplierData = oldSupplierSnap.data();
        }

        let newSupplierData: DocumentData | null = null;
        let newSupplierRef: DocumentReference | null = null;
        const newSupplierId =
          updatedData.supplierId !== undefined ? updatedData.supplierId : oldData.supplierId;
        if (newSupplierId) {
          if (newSupplierId === oldData.supplierId) {
            newSupplierRef = oldSupplierRef;
            newSupplierData = oldSupplierData;
          } else {
            newSupplierRef = doc(db, "raw_material_suppliers", newSupplierId);
            const newSupplierSnap = await getDoc(newSupplierRef);
            if (newSupplierSnap.exists()) newSupplierData = newSupplierSnap.data();
          }
        }

        // --- WRITES ---
        // 1. Reconcile stock for old/new items
        if (oldItemData && oldItemRef) {
          let currentStock = Number(
            oldItemData.openingStock !== undefined
              ? oldItemData.openingStock
              : oldItemData.stock || 0,
          );

          if (oldData.type === "purchase") {
            currentStock = currentStock - Number(oldData.quantity);
          } else if (oldData.type === "consumption") {
            currentStock = currentStock + Number(oldData.quantity);
          }

          if (newMaterialId === oldData.materialId) {
            const newQty = Number(
              updatedData.quantity !== undefined ? updatedData.quantity : oldData.quantity,
            );
            if (oldData.type === "purchase") {
              currentStock = Math.max(0, currentStock + newQty);
            } else if (oldData.type === "consumption") {
              currentStock = Math.max(0, currentStock - newQty);
            }
            batch.update(oldItemRef, {
              openingStock: currentStock,
              updatedAt: new Date(),
            });
          } else {
            batch.update(oldItemRef, {
              openingStock: currentStock,
              updatedAt: new Date(),
            });

            if (newItemData && newItemRef) {
              let newStock = Number(
                newItemData.openingStock !== undefined
                  ? newItemData.openingStock
                  : newItemData.stock || 0,
              );
              const newQty = Number(
                updatedData.quantity !== undefined ? updatedData.quantity : oldData.quantity,
              );
              if (oldData.type === "purchase") {
                newStock = newStock + newQty;
              } else if (oldData.type === "consumption") {
                newStock = Math.max(0, newStock - newQty);
              }
              batch.update(newItemRef, {
                openingStock: newStock,
                updatedAt: new Date(),
              });
            }
          }
        }

        // 2. Reconcile supplier balance
        if (oldSupplierData && oldSupplierRef) {
          let oldBalance = roundCurrency(Number(oldSupplierData.balance || 0));

          if (oldData.type === "purchase" && oldData.remainingBalance) {
            oldBalance = Math.max(
              0,
              roundCurrency(oldBalance - Number(oldData.remainingBalance)),
            );
          } else if (oldData.type === "payment" && oldData.amount) {
            oldBalance = roundCurrency(oldBalance + Number(oldData.amount));
          } else if (oldData.type === "opening" && oldData.amount) {
            oldBalance = roundCurrency(oldBalance - Number(oldData.amount));
          }

          if (newSupplierId === oldData.supplierId) {
            if (oldData.type === "purchase") {
              const newRemaining = Number(
                updatedData.remainingBalance !== undefined
                  ? updatedData.remainingBalance
                  : oldData.remainingBalance,
              );
              oldBalance = roundCurrency(oldBalance + newRemaining);
            } else if (oldData.type === "payment") {
              const newAmount = Number(
                updatedData.amount !== undefined ? updatedData.amount : oldData.amount,
              );
              oldBalance = Math.max(0, roundCurrency(oldBalance - newAmount));
            } else if (oldData.type === "opening") {
              const newAmount = Number(
                updatedData.amount !== undefined ? updatedData.amount : oldData.amount,
              );
              oldBalance = roundCurrency(oldBalance + newAmount);
            }
            batch.update(oldSupplierRef, {
              balance: oldBalance,
              updatedAt: new Date(),
            });
          } else {
            batch.update(oldSupplierRef, {
              balance: oldBalance,
              updatedAt: new Date(),
            });

            if (newSupplierData && newSupplierRef) {
              let newBalance = roundCurrency(Number(newSupplierData.balance || 0));
              if (oldData.type === "purchase") {
                const newRemaining = Number(
                  updatedData.remainingBalance !== undefined
                    ? updatedData.remainingBalance
                    : oldData.remainingBalance,
                );
                newBalance = roundCurrency(newBalance + newRemaining);
              } else if (oldData.type === "payment") {
                const newAmount = Number(
                  updatedData.amount !== undefined ? updatedData.amount : oldData.amount,
                );
                newBalance = Math.max(0, roundCurrency(newBalance - newAmount));
              }
              batch.update(newSupplierRef, {
                balance: newBalance,
                updatedAt: new Date(),
              });
            }
          }
        } else if (newSupplierId && newSupplierId !== oldData.supplierId) {
          if (newSupplierData && newSupplierRef) {
            let newBalance = roundCurrency(Number(newSupplierData.balance || 0));
            if (oldData.type === "purchase") {
              const newRemaining = Number(
                updatedData.remainingBalance !== undefined
                  ? updatedData.remainingBalance
                  : oldData.remainingBalance,
              );
              newBalance = roundCurrency(newBalance + newRemaining);
            } else if (oldData.type === "payment") {
              const newAmount = Number(
                updatedData.amount !== undefined ? updatedData.amount : oldData.amount,
              );
              newBalance = Math.max(0, roundCurrency(newBalance - newAmount));
            }
            batch.update(newSupplierRef, {
              balance: newBalance,
              updatedAt: new Date(),
            });
          }
        }

        // 3. Update the log document itself
        batch.update(logRef, {
          ...updatedData,
          updatedAt: new Date(),
        });

        await batch.commit();

        if (oldData.type === "consumption") {
          const oldQty = Number(oldData.quantity || 0);
          const newQty = Number(
            updatedData.quantity !== undefined ? updatedData.quantity : oldQty,
          );
          const diff = newQty - oldQty;
          if (diff !== 0 && oldData.materialId) {
            try {
              await syncWastageStockOnConsumption(
                oldData.materialId,
                diff,
                `Consumption quantity updated (${oldQty} -> ${newQty})`,
              );
            } catch (wastageErr) {
              console.error("Error updating wastage on transaction edit:", wastageErr);
            }
          }
        }

        setLogs((prev) =>
          prev.map((l) =>
            l.id === logId
              ? ({ ...l, ...updatedData, id: logId, updatedAt: new Date() } as RawMaterialPurchase)
              : l,
          ),
        );
        return true;
      } catch {
        return false;
      }
    },
    [],
  );

  const contextValue = useMemo<RawMaterialContextType>(
    () => ({
      logs,
      loading,
      addTransaction,
      deleteTransaction,
      updateTransaction,
    }),
    [logs, loading, addTransaction, deleteTransaction, updateTransaction],
  );

  return (
    <RawMaterialContext.Provider value={contextValue}>
      {children}
    </RawMaterialContext.Provider>
  );
}



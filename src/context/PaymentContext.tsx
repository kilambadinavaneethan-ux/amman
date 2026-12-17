import NetInfo from "@react-native-community/netinfo";
import {
  collection,
  doc,
  getDoc,
  getDocFromCache,
  onSnapshot,
  orderBy,
  query,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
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
import { db, normalizeDateValue } from "../config/firebase";
import type { PaymentRecord } from "../types/models";
import { roundCurrency } from "../../utils/currency";

export interface PaymentContextType {
  payments: PaymentRecord[];
  loading: boolean;
  getLastPaymentError: () => string | null;
  addPayment: (paymentData: Partial<PaymentRecord> & Record<string, any>) => Promise<string | null>;
  refundCustomerAdvance: (
    refundData: Partial<PaymentRecord> & Record<string, any>,
  ) => Promise<string | null>;
  editPayment: (
    paymentId: string,
    updatedData: Partial<PaymentRecord> & Record<string, any>,
    oldData: Partial<PaymentRecord> & Record<string, any>,
  ) => Promise<boolean>;
  deletePayment: (paymentId: string) => Promise<boolean>;
}

export const PaymentContext = createContext<PaymentContextType>({
  payments: [],
  loading: true,
  getLastPaymentError: () => null,
  addPayment: async () => null,
  refundCustomerAdvance: async () => null,
  editPayment: async () => false,
  deletePayment: async () => false,
});

function isDateOnly(d: Date): boolean {
  if (!d || isNaN(d.getTime())) return true;
  const isLocalMidnight =
    d.getHours() === 0 &&
    d.getMinutes() === 0 &&
    d.getSeconds() === 0 &&
    d.getMilliseconds() === 0;
  const isUtcMidnight =
    d.getUTCHours() === 0 &&
    d.getUTCMinutes() === 0 &&
    d.getUTCSeconds() === 0 &&
    d.getUTCMilliseconds() === 0;
  const isIstUtcMidnight =
    d.getHours() === 5 &&
    d.getMinutes() === 30 &&
    d.getSeconds() === 0 &&
    d.getMilliseconds() === 0;
  return isLocalMidnight || isUtcMidnight || isIstUtcMidnight;
}

function isOfflineFirestoreError(error: any): boolean {
  const code = String(error?.code || "").toLowerCase();
  const message = String(error?.message || "").toLowerCase();
  return (
    code === "unavailable" ||
    code.includes("unavailable") ||
    message.includes("offline") ||
    message.includes("network")
  );
}

/** Read a Firestore document from server, falling back to local cache when offline. */
async function getDocWithCacheFallback<T = DocumentData>(
  docRef: DocumentReference<T>,
): Promise<DocumentSnapshot<T>> {
  try {
    return await getDoc(docRef);
  } catch (error) {
    if (isOfflineFirestoreError(error)) {
      return await getDocFromCache(docRef);
    }
    throw error;
  }
}

/** Commit a Firestore batch with an explicit offline check and timeout guard. */
async function commitBatchWithTimeout(
  batch: ReturnType<typeof writeBatch>,
  timeoutMs = 15000,
): Promise<void> {
  const netState = await NetInfo.fetch();
  if (netState.isConnected === false || netState.isInternetReachable === false) {
    throw new Error("No internet connection. Please check your network and try again.");
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      batch.commit(),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(new Error("Request timed out. Please check your connection and try again."));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

type AccountEntityType = "customer" | "worker" | "supplier" | "delivery_partner";

const ENTITY_COLLECTION_MAP: Record<AccountEntityType, string> = {
  customer: "customers",
  worker: "workers",
  supplier: "raw_material_suppliers",
  delivery_partner: "deliveryPartners",
};

interface ResolvedAccountDoc {
  docRef: DocumentReference<DocumentData>;
  docSnap: DocumentSnapshot<DocumentData>;
  entityType: AccountEntityType;
}

/** Resolve an account document across customers, workers, suppliers, and deliveryPartners. */
async function resolveAccountDoc(
  accountId: string,
  preferredEntityType?: string,
): Promise<ResolvedAccountDoc | null> {
  const preferred: AccountEntityType =
    preferredEntityType && preferredEntityType in ENTITY_COLLECTION_MAP
      ? (preferredEntityType as AccountEntityType)
      : "customer";

  const order: AccountEntityType[] = [
    preferred,
    ...(["customer", "delivery_partner", "worker", "supplier"] as AccountEntityType[]).filter(
      (t) => t !== preferred,
    ),
  ];

  for (const entityType of order) {
    const ref = doc(db, ENTITY_COLLECTION_MAP[entityType], accountId);
    const snap = await getDocWithCacheFallback(ref);
    if (snap.exists()) {
      return { docRef: ref, docSnap: snap, entityType };
    }
  }
  return null;
}

function buildAccountBalanceUpdate(
  accountData: DocumentData,
  entityType: AccountEntityType,
  amtRec: number,
  discAmt: number,
  isReversal = false,
): {
  pendingBefore: number;
  pendingAfter: number;
  advanceAmount: number;
  updatePayload: Record<string, any>;
} {
  const totalReduction = roundCurrency(amtRec + discAmt);
  const sign = isReversal ? -1 : 1;

  if (entityType === "customer") {
    const pendingBefore = roundCurrency(
      Number(
        accountData.totalPending !== undefined
          ? accountData.totalPending
          : accountData.balance || 0,
      ),
    );
    const totalPaidBefore = roundCurrency(Number(accountData.totalPaid || 0));
    const pendingAfter = roundCurrency(pendingBefore - sign * totalReduction);
    const totalPaidAfter = Math.max(0, roundCurrency(totalPaidBefore + sign * amtRec));
    const advanceAmount = pendingAfter < 0 ? roundCurrency(Math.abs(pendingAfter)) : 0;
    return {
      pendingBefore,
      pendingAfter,
      advanceAmount,
      updatePayload: {
        balance: pendingAfter,
        totalPending: pendingAfter,
        advanceAmount,
        totalPaid: totalPaidAfter,
        lastTransactionDate: new Date(),
      },
    };
  }

  if (entityType === "supplier") {
    const rawBal = roundCurrency(Number(accountData.balance || 0));
    const pendingBefore = rawBal < 0 ? Math.abs(rawBal) : 0;
    const nextBal = roundCurrency(rawBal + sign * totalReduction);
    const pendingAfter = nextBal < 0 ? Math.abs(nextBal) : 0;
    return {
      pendingBefore,
      pendingAfter,
      advanceAmount: 0,
      updatePayload: {
        balance: nextBal,
        lastTransactionDate: new Date(),
      },
    };
  }

  // worker or delivery_partner: negative totalPending means advance/balance owed to business
  const rawPending = roundCurrency(
    accountData.totalPending !== undefined
      ? Number(accountData.totalPending)
      : Number(accountData.totalWages || accountData.totalPayable || 0) -
          Number(accountData.totalPaid || 0),
  );
  const totalPaidBefore = roundCurrency(Number(accountData.totalPaid || 0));
  const pendingBefore = rawPending < 0 ? Math.abs(rawPending) : 0;
  const nextRawPending = roundCurrency(rawPending + sign * totalReduction);
  const nextTotalPaid = Math.max(0, roundCurrency(totalPaidBefore - sign * amtRec));
  const pendingAfter = nextRawPending < 0 ? Math.abs(nextRawPending) : 0;
  return {
    pendingBefore,
    pendingAfter,
    advanceAmount: 0,
    updatePayload: {
      totalPending: nextRawPending,
      totalPaid: nextTotalPaid,
      lastTransactionDate: new Date(),
    },
  };
}

function formatPaymentError(error: any): string {
  if (!error) return "Could not complete payment transaction. Please try again.";
  if (isOfflineFirestoreError(error)) {
    return "You appear to be offline or have a weak connection. Please check your network and try again.";
  }
  const code = String(error?.code || "").toLowerCase();
  if (code === "permission-denied") {
    return "Permission denied. Please sign in again and retry.";
  }
  return error?.message || "Could not complete payment transaction. Please try again.";
}

export function PaymentProvider({ children }: { children: ReactNode }) {
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const lastPaymentErrorRef = useRef<string | null>(null);
  const getLastPaymentError = useCallback(() => lastPaymentErrorRef.current, []);

  const isInitialLoadRef = useRef<boolean>(false);

  useEffect(() => {
    setLoading(true);
    isInitialLoadRef.current = true;
    const paymentsCollection = collection(db, "payments");
    const q = query(paymentsCollection, orderBy("createdAt", "desc"));

    const normalizePaymentDoc = (docSnapshot: QueryDocumentSnapshot): PaymentRecord => {
      const data = docSnapshot.data();
      const amt =
        data.amountReceived !== undefined
          ? Number(data.amountReceived)
          : Number(data.amount || 0);
      const rawDate =
        data.createdAt ||
        data.paymentDate ||
        data.date ||
        data.timestamp ||
        data.updatedAt;
      return {
        id: docSnapshot.id,
        ...data,
        amount: amt,
        amountReceived: amt,
        createdAt: normalizeDateValue(rawDate),
      } as PaymentRecord;
    };

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        if (isInitialLoadRef.current) {
          const dbPayments = snapshot.docs.map(normalizePaymentDoc);
          setPayments(dbPayments);
          isInitialLoadRef.current = false;
        } else {
          const changes = snapshot.docChanges();
          if (changes.length > 0) {
            setPayments((prev) => {
              const updated = [...prev];
              for (const change of changes) {
                const paymentData = normalizePaymentDoc(change.doc);
                if (change.type === "added") {
                  const existIdx = updated.findIndex((p) => p.id === paymentData.id);
                  if (existIdx === -1) {
                    updated.unshift(paymentData);
                  } else {
                    updated[existIdx] = paymentData;
                  }
                } else if (change.type === "modified") {
                  const idx = updated.findIndex((p) => p.id === paymentData.id);
                  if (idx !== -1) {
                    updated[idx] = paymentData;
                  }
                } else if (change.type === "removed") {
                  const idx = updated.findIndex((p) => p.id === paymentData.id);
                  if (idx !== -1) {
                    updated.splice(idx, 1);
                  }
                }
              }
              return updated;
            });
          }
        }
        setLoading(false);
      },
      () => {
        setLoading(false);
      },
    );

    return () => unsubscribe();
  }, []);

  const addPayment = useCallback(
    async (
      paymentData: Partial<PaymentRecord> & Record<string, any>,
    ): Promise<string | null> => {
      lastPaymentErrorRef.current = null;
      try {
        const {
          customerId,
          customerName,
          entityType: requestedEntityType,
          amountReceived,
          discountAmount,
          paymentMethod,
          notes,
        } = paymentData;

        if (!customerId || typeof customerId !== "string") {
          throw new Error("Customer ID is required.");
        }

        const resolved = await resolveAccountDoc(customerId, requestedEntityType);
        if (!resolved) {
          throw new Error("Customer record does not exist.");
        }

        const { docRef: customerRef, docSnap: customerDoc, entityType } = resolved;
        const customerData = customerDoc.data() || {};
        const amtRec = roundCurrency(Number(amountReceived || 0));
        const discAmt = roundCurrency(Number(discountAmount || 0));
        const { pendingBefore, pendingAfter, advanceAmount, updatePayload } =
          buildAccountBalanceUpdate(customerData, entityType, amtRec, discAmt, false);

        // Batch write (queued offline, synced when back online)
        const batch = writeBatch(db);

        const paymentColRef = collection(db, "payments");
        const paymentDocRef = doc(paymentColRef);
        const paymentId = paymentDocRef.id;

        batch.update(customerRef, updatePayload);

        let paymentDate = normalizeDateValue(
          paymentData.createdAt ||
            paymentData.paymentDate ||
            paymentData.date ||
            paymentData.timestamp,
        );
        if (isDateOnly(paymentDate)) {
          const now = new Date();
          paymentDate = new Date(paymentDate);
          paymentDate.setHours(
            now.getHours(),
            now.getMinutes(),
            now.getSeconds(),
            now.getMilliseconds(),
          );
        }

        batch.set(paymentDocRef, {
          customerId,
          customerName,
          entityType,
          pendingBefore,
          amountReceived: amtRec,
          discountAmount: discAmt,
          pendingAfter,
          advanceAmount,
          paymentMethod: paymentMethod || "Cash",
          notes: notes || "",
          createdAt: paymentDate,
          date: paymentDate,
          paymentDate,
          collectorId: customerData.collectorId || null,
          collectorName: customerData.collectorName || null,
        });

        await commitBatchWithTimeout(batch);
        return paymentId;
      } catch (error: any) {
        console.error("addPayment error:", error);
        lastPaymentErrorRef.current = formatPaymentError(error);
        return null;
      }
    },
    [],
  );

  const deletePayment = useCallback(async (paymentId: string): Promise<boolean> => {
    try {
      const paymentRef = doc(db, "payments", paymentId);
      const paymentDoc = await getDocWithCacheFallback(paymentRef);
      if (!paymentDoc.exists()) {
        throw new Error("Payment record does not exist.");
      }

      const paymentData = paymentDoc.data();
      const { customerId, amountReceived, discountAmount, orderId } = paymentData;
      const amtRec = roundCurrency(Number(amountReceived || 0));
      const discAmt = roundCurrency(Number(discountAmount || 0));
      const totalBalanceReduction = roundCurrency(amtRec + discAmt);

      const batch = writeBatch(db);

      // Reverse customer balance ONLY for direct payments (no orderId).
      // Order payments created via Order page Pay button use addDoc directly
      // and never modified the customer balance, so we must not reverse it.
      if (!orderId && customerId && typeof customerId === "string" && customerId.trim() !== "") {
        const resolved = await resolveAccountDoc(customerId, paymentData.entityType);
        if (resolved) {
          const { docRef: accountRef, docSnap: accountDoc, entityType } = resolved;
          const accountData = accountDoc.data() || {};
          if (paymentData.type === "advance_refund" && entityType === "customer") {
            const pendingBefore = roundCurrency(
              Number(
                accountData.totalPending !== undefined
                  ? accountData.totalPending
                  : accountData.balance || 0,
              ),
            );
            const totalPaidBefore = roundCurrency(Number(accountData.totalPaid || 0));
            const refundAmt = roundCurrency(
              Number(paymentData.refundAmount || Math.abs(paymentData.amountReceived || 0)),
            );
            const pendingAfter = roundCurrency(pendingBefore - refundAmt);
            const totalPaidAfter = roundCurrency(totalPaidBefore + refundAmt);
            const advanceAmount = pendingAfter < 0 ? roundCurrency(Math.abs(pendingAfter)) : 0;
            batch.update(accountRef, {
              balance: pendingAfter,
              totalPending: pendingAfter,
              advanceAmount,
              totalPaid: totalPaidAfter,
              lastTransactionDate: new Date(),
            });
          } else {
            const { updatePayload } = buildAccountBalanceUpdate(
              accountData,
              entityType,
              amtRec,
              discAmt,
              true,
            );
            batch.update(accountRef, updatePayload);
          }
        }
      }

      batch.delete(paymentRef);
      await commitBatchWithTimeout(batch);

      return true;
    } catch (error) {
      console.error("deletePayment error:", error);
      return false;
    }
  }, []);

  const refundCustomerAdvance = useCallback(
    async (
      refundData: Partial<PaymentRecord> & Record<string, any>,
    ): Promise<string | null> => {
      try {
        const {
          customerId,
          customerName,
          refundAmount,
          paymentMethod,
          notes,
          createdAt,
        } = refundData;
        if (!customerId || typeof customerId !== "string") {
          throw new Error("Customer ID is required.");
        }

        const customerRef = doc(db, "customers", customerId);
        const customerDoc = await getDocWithCacheFallback(customerRef);
        if (!customerDoc.exists()) {
          throw new Error("Customer record does not exist.");
        }

        const customerData = customerDoc.data();
        const pendingBefore = roundCurrency(
          Number(
            customerData.totalPending !== undefined
              ? customerData.totalPending
              : customerData.balance || 0,
          ),
        );
        const availableAdvance = roundCurrency(Math.abs(Math.min(0, pendingBefore)));
        const refundAmt = roundCurrency(Number(refundAmount || 0));

        if (refundAmt <= 0) {
          throw new Error("Refund amount must be greater than zero.");
        }
        if (refundAmt > availableAdvance) {
          throw new Error(
            `Refund cannot exceed available advance of ₹${availableAdvance.toLocaleString("en-IN")}.`,
          );
        }

        const pendingAfter = roundCurrency(pendingBefore + refundAmt);
        const advanceAmount = pendingAfter < 0 ? roundCurrency(Math.abs(pendingAfter)) : 0;
        const totalPaidBefore = roundCurrency(Number(customerData.totalPaid || 0));
        const totalPaidAfter = Math.max(0, roundCurrency(totalPaidBefore - refundAmt));

        const batch = writeBatch(db);

        batch.update(customerRef, {
          balance: pendingAfter,
          totalPending: pendingAfter,
          advanceAmount,
          totalPaid: totalPaidAfter,
          lastTransactionDate: new Date(),
        });

        const paymentColRef = collection(db, "payments");
        const paymentDocRef = doc(paymentColRef);
        const paymentId = paymentDocRef.id;

        let refundDate = normalizeDateValue(createdAt);
        if (!refundDate || isNaN(refundDate.getTime())) refundDate = new Date();

        batch.set(paymentDocRef, {
          customerId,
          customerName: customerName || customerData.name || "Customer",
          type: "advance_refund",
          amountReceived: -refundAmt,
          refundAmount: refundAmt,
          discountAmount: 0,
          pendingBefore,
          pendingAfter,
          advanceAmount,
          paymentMethod: paymentMethod || "Cash",
          notes: notes ? String(notes).trim() : "Advance Refund returned to customer",
          createdAt: refundDate,
          date: refundDate,
          paymentDate: refundDate,
          collectorId: customerData.collectorId || null,
          collectorName: customerData.collectorName || null,
        });

        await commitBatchWithTimeout(batch);
        return paymentId;
      } catch (error) {
        console.error("refundCustomerAdvance error:", error);
        return null;
      }
    },
    [],
  );

  const editPayment = useCallback(
    async (
      paymentId: string,
      updatedData: Partial<PaymentRecord> & Record<string, any>,
      oldData: Partial<PaymentRecord> & Record<string, any>,
    ): Promise<boolean> => {
      try {
        const paymentRef = doc(db, "payments", paymentId);
        const {
          amountReceived: newAmount,
          discountAmount: newDiscount,
          paymentMethod,
          notes,
          createdAt,
        } = updatedData;
        const oldAmount = Number(oldData.amountReceived || 0);
        const oldDiscount = Number(oldData.discountAmount || 0);
        const customerId = oldData.customerId || updatedData.customerId;

        const batch = writeBatch(db);
        let finalPendingAfter: number | null = null;
        let finalAdvanceAmount: number | null = null;

        if (customerId && typeof customerId === "string" && customerId.trim() !== "") {
          const customerRef = doc(db, "customers", customerId);
          const customerDoc = await getDocWithCacheFallback(customerRef);
          if (customerDoc.exists()) {
            const customerData = customerDoc.data();
            const pendingBefore = roundCurrency(
              Number(
                customerData.totalPending !== undefined
                  ? customerData.totalPending
                  : customerData.balance || 0,
              ),
            );
            const totalPaidBefore = roundCurrency(Number(customerData.totalPaid || 0));

            const oldTotalRed = roundCurrency(Number(oldAmount) + Number(oldDiscount));
            const newTotalRed = roundCurrency(
              Number(newAmount || 0) + Number(newDiscount || 0),
            );
            const diffPending = roundCurrency(newTotalRed - oldTotalRed);

            const pendingAfter = roundCurrency(pendingBefore - diffPending);
            const diffPaid = roundCurrency(Number(newAmount || 0) - Number(oldAmount));
            const totalPaidAfter = Math.max(0, roundCurrency(totalPaidBefore + diffPaid));
            const advanceAmount = pendingAfter < 0 ? roundCurrency(Math.abs(pendingAfter)) : 0;
            finalPendingAfter = pendingAfter;
            finalAdvanceAmount = advanceAmount;

            batch.update(customerRef, {
              balance: pendingAfter,
              totalPending: pendingAfter,
              advanceAmount,
              totalPaid: totalPaidAfter,
              lastTransactionDate: new Date(),
            });
          }
        }

        let editPayDate = normalizeDateValue(
          createdAt ||
            updatedData.paymentDate ||
            updatedData.date ||
            updatedData.timestamp,
        );
        if (isDateOnly(editPayDate)) {
          const oldCreated = oldData?.createdAt
            ? normalizeDateValue(
                oldData.createdAt ||
                  oldData.paymentDate ||
                  oldData.date ||
                  oldData.timestamp,
              )
            : null;
          if (oldCreated && !isDateOnly(oldCreated)) {
            editPayDate = new Date(editPayDate);
            editPayDate.setHours(
              oldCreated.getHours(),
              oldCreated.getMinutes(),
              oldCreated.getSeconds(),
              oldCreated.getMilliseconds(),
            );
          } else {
            const now = new Date();
            editPayDate = new Date(editPayDate);
            editPayDate.setHours(
              now.getHours(),
              now.getMinutes(),
              now.getSeconds(),
              now.getMilliseconds(),
            );
          }
        }

        const paymentUpdateData: Record<string, any> = {
          amountReceived: roundCurrency(Number(newAmount || 0)),
          discountAmount: roundCurrency(Number(newDiscount || 0)),
          paymentMethod: paymentMethod || "Cash",
          notes: notes || "",
          createdAt: editPayDate,
          date: editPayDate,
          paymentDate: editPayDate,
          collectorId:
            updatedData.collectorId !== undefined
              ? updatedData.collectorId
              : oldData.collectorId || null,
          collectorName:
            updatedData.collectorName !== undefined
              ? updatedData.collectorName
              : oldData.collectorName || null,
        };
        if (finalPendingAfter !== null) {
          paymentUpdateData.pendingAfter = finalPendingAfter;
          paymentUpdateData.advanceAmount = finalAdvanceAmount;
        }

        batch.update(paymentRef, paymentUpdateData);

        await commitBatchWithTimeout(batch);

        setPayments((prev) =>
          prev.map((p) =>
            p.id === paymentId ? { ...p, ...paymentUpdateData, id: paymentId } : p,
          ),
        );

        return true;
      } catch (error) {
        console.error("editPayment error:", error);
        return false;
      }
    },
    [],
  );

  const contextValue = useMemo<PaymentContextType>(
    () => ({
      payments,
      loading,
      getLastPaymentError,
      addPayment,
      refundCustomerAdvance,
      editPayment,
      deletePayment,
    }),
    [
      payments,
      loading,
      getLastPaymentError,
      addPayment,
      refundCustomerAdvance,
      editPayment,
      deletePayment,
    ],
  );

  return (
    <PaymentContext.Provider value={contextValue}>
      {children}
    </PaymentContext.Provider>
  );
}



import { MaterialIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { addDoc, collection, doc, getDoc, query, updateDoc, where } from "firebase/firestore";
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { roundCurrency } from "../../utils/currency";
import {
  computeCustomerLedgerEntries,
  computeDailyLedgerSummary,
  computeOverallDailyMetrics,
  DailyLedgerSummaryItem,
} from "../../utils/ledgerCalculations";
import { useResponsive } from "../../utils/responsive";
import AnimatedPage from "../components/AnimatedPage";
import BackButton from "../components/BackButton";
import EasyCalendarModal from "../components/EasyCalendarModal";
import { LedgerItemCard } from "../components/LedgerItemCard";
import { CustomerShareBottomSheet } from "../components/sharing/CustomerShareBottomSheet";
import { db, normalizeDateValue } from "../config/firebase";
import { CollectorContext } from "../context/CollectorContext";
import { CustomerContext } from "../context/CustomerContext";
import { DeliveryPartnerContext } from "../context/DeliveryPartnerContext";
import { ItemContext } from "../context/ItemContext";
import { OrderContext } from "../context/OrderContext";
import { PaymentContext } from "../context/PaymentContext";
import { RawMaterialSupplierContext } from "../context/RawMaterialSupplierContext";
import { useTheme } from "../context/ThemeContext";
import { UserContext } from "../context/UserContext";
import { WorkerContext } from "../context/WorkerContext";
import { CustomerShareData, formatCustomerPhoneNumbers } from "../types/sharing";
import { formatSharePaymentMethod, resolveOrderPaymentDetails } from "../utils/customerStatementHelper";
import { getMarkingConfig, normalizeMarkings, useCustomMarkings } from "../utils/markingUtils";
import { getDocsOfflineSafe } from "../utils/offlineHelpers";

const getOrderedCustomerPhones = (cust: any): string[] => {
  if (!cust) return [];
  const cleaned = formatCustomerPhoneNumbers(undefined, cust.phoneNumbers);
  const primaryList = formatCustomerPhoneNumbers(cust.phone);
  const merged = [...cleaned];
  primaryList.forEach((p) => {
    if (!merged.includes(p)) {
      merged.unshift(p);
    }
  });
  if (primaryList[0] && merged.includes(primaryList[0]) && merged[0] !== primaryList[0]) {
    return [primaryList[0], ...merged.filter((p) => p !== primaryList[0])];
  }
  return merged;
};

const PAYMENT_METHODS = ["Cash", "UPI", "Bank Transfer", "Cheque", "Card", "Online", "Wallet", "Other"];

type ProfileStyles = ReturnType<typeof getStyles>;

type CustomerLedgerFeedItem =
  | { kind: "dailySummary"; id: string; day: DailyLedgerSummaryItem }
  | {
    kind: "ledgerEntry";
    id: string;
    entry: any;
    daySummary: DailyLedgerSummaryItem | null;
    isFirstDayHeader: boolean;
  };

interface DailySummaryRowProps {
  day: DailyLedgerSummaryItem;
  styles: ProfileStyles;
  colors: any;
}

const DailySummaryRow = React.memo(function DailySummaryRow({ day, styles, colors }: DailySummaryRowProps) {
  return (
    <View style={styles.dailySummaryRow}>
      <View style={styles.dailyDateCol}>
        <Text style={styles.dailyDateText}>{day.formattedDate}</Text>
        {day.orderCount > 0 && (
          <Text style={styles.dailyOrderCountText}>
            📦 {day.orderCount} {day.orderCount === 1 ? "order" : "orders"}
          </Text>
        )}
      </View>
      <Text
        style={[
          styles.dailyFirstOrdersCol,
          { color: day.firstOrders > 0 ? colors.accent.primary : colors.text.muted },
        ]}
      >
        {day.firstOrders > 0 ? `₹${day.firstOrders.toLocaleString("en-IN")}` : "—"}
      </Text>
      <Text
        style={[
          styles.dailyPaymentsCol,
          { color: day.totalPayments > 0 ? colors.accent.success : colors.text.muted },
        ]}
      >
        {day.totalPayments > 0 ? `₹${day.totalPayments.toLocaleString("en-IN")}` : "—"}
      </Text>
      <Text style={styles.dailyLastAmtCol}>₹{day.lastAmount.toLocaleString("en-IN")}</Text>
    </View>
  );
});

interface AllLedgerRowProps {
  entry: any;
  daySummary: DailyLedgerSummaryItem | null;
  isFirstDayHeader: boolean;
  colors: any;
  styles: ProfileStyles;
  onPress: (entry: any) => void;
  onOpenEditProfile: () => void;
}

const AllLedgerRow = React.memo(function AllLedgerRow({
  entry,
  daySummary,
  isFirstDayHeader,
  colors,
  styles,
  onPress,
  onOpenEditProfile,
}: AllLedgerRowProps) {
  return (
    <View>
      {daySummary && (
        <View
          style={[
            styles.dayHeaderBanner,
            isFirstDayHeader ? styles.dayHeaderBannerFirst : styles.dayHeaderBannerNext,
          ]}
        >
          <View style={styles.dayHeaderLeft}>
            <MaterialIcons name="event" size={14} color={colors.accent.primary} />
            <Text style={styles.dayHeaderDateText}>{daySummary.formattedDate}</Text>
            {daySummary.orderCount > 0 && (
              <View style={styles.dayHeaderCountBadge}>
                <Text style={styles.dayHeaderCountText}>
                  {daySummary.orderCount} {daySummary.orderCount === 1 ? "order" : "orders"}
                </Text>
              </View>
            )}
          </View>
          <View style={styles.dayHeaderRight}>
            <Text style={styles.dayHeaderMetaText}>
              First Orders:{" "}
              <Text style={styles.dayHeaderFirstAmt}>
                ₹{daySummary.firstOrders.toLocaleString("en-IN")}
              </Text>
            </Text>
            <Text style={styles.dayHeaderMetaText}>
              Last Amt:{" "}
              <Text
                style={[
                  styles.dayHeaderLastAmt,
                  { color: daySummary.lastAmount < 0 ? colors.accent.success : colors.accent.danger },
                ]}
              >
                {daySummary.lastAmount < 0
                  ? `Adv: ₹${Math.abs(daySummary.lastAmount).toLocaleString("en-IN")}`
                  : `₹${daySummary.lastAmount.toLocaleString("en-IN")}`}
              </Text>
            </Text>
          </View>
        </View>
      )}
      <LedgerItemCard
        entry={entry}
        colors={colors}
        onPress={onPress}
        onOpenEditProfile={onOpenEditProfile}
      />
    </View>
  );
});

const isDateOnlyValue = (d?: Date | null): boolean => {
  if (!d || isNaN(d.getTime())) return true;
  return (
    (d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0) ||
    (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) ||
    (d.getHours() === 5 && d.getMinutes() === 30 && d.getSeconds() === 0 && d.getMilliseconds() === 0)
  );
};

const resolveOrderDateTime = (order: any): Date => {
  const rawOrdered = order.orderedDate ? normalizeDateValue(order.orderedDate) : null;
  const rawCreated = order.createdAt ? normalizeDateValue(order.createdAt) : null;
  const rawDate = order.date ? normalizeDateValue(order.date) : null;

  if (rawOrdered && !isDateOnlyValue(rawOrdered)) {
    return rawOrdered;
  }

  if (rawOrdered) {
    const timeSource = (rawCreated && !isDateOnlyValue(rawCreated))
      ? rawCreated
      : (rawDate && !isDateOnlyValue(rawDate) ? rawDate : null);

    if (timeSource) {
      const merged = new Date(rawOrdered);
      merged.setHours(
        timeSource.getHours(),
        timeSource.getMinutes(),
        timeSource.getSeconds(),
        timeSource.getMilliseconds()
      );
      return merged;
    }
    return rawOrdered;
  }

  if (rawCreated) return rawCreated;
  if (rawDate) return rawDate;
  return new Date();
};

export default function CustomerProfile() {
  const { theme } = useTheme();
  const { colors } = theme;
  const { insets, scrollBottomPadding, compactBadgeTextProps, currencyKpiTextProps } = useResponsive();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const router = useRouter();
  const navigation = useNavigation();
  const { id } = useLocalSearchParams();

  const { customers, updateCustomerDueDates, updateCustomerDueAlerts, updateCustomerCollector, toggleFavoriteCustomer, updateCustomerDetails } = useContext(CustomerContext) as any;
  const { collectors } = useContext(CollectorContext) as any;
  const { partners } = useContext(DeliveryPartnerContext) as any;

  const sortedDeliveryPartners = useMemo(() => {
    return [...(partners || [])].sort((a: any, b: any) => {
      const aFav = !!a.isFavorite;
      const bFav = !!b.isFavorite;
      if (aFav && !bFav) return -1;
      if (!aFav && bFav) return 1;
      return (a.name || "").localeCompare(b.name || "");
    });
  }, [partners]);
  const { workers } = useContext(WorkerContext) as any;
  const { suppliers } = useContext(RawMaterialSupplierContext) as any;
  const {
    orders,
    loading: ordersLoading,
    unavailableOrders,
    updateUnavailableOrderReason,
    deleteUnavailableOrder,
    editOrder,
    deleteOrder,
  } = useContext(OrderContext) as any;
  const { payments, loading: paymentsLoading, addPayment, refundCustomerAdvance, editPayment, deletePayment } = useContext(PaymentContext) as any;
  const { items } = useContext(ItemContext) as any;
  const { profile: userProfile } = useContext(UserContext) as any;

  const companyInfo = useMemo(() => {
    const compName = userProfile?.businessName || userProfile?.companyName || userProfile?.company?.name || userProfile?.name || userProfile?.fullName || 'My Business';
    return {
      ...(userProfile?.company || {}),
      name: compName,
      businessName: compName,
      companyName: compName,
      phone: userProfile?.mobile || userProfile?.phone || userProfile?.company?.phone || '',
      email: userProfile?.email || userProfile?.company?.email || '',
      address: userProfile?.address || userProfile?.company?.address || '',
      gstin: userProfile?.gstin || userProfile?.taxId || userProfile?.gstNo || userProfile?.company?.gstin || '',
      logoUrl: userProfile?.photoURL || userProfile?.logoUrl || userProfile?.company?.logoUrl || '',
      signatureUrl: userProfile?.signatureUrl || userProfile?.company?.signatureUrl || '',
      bankName: userProfile?.bankName || userProfile?.company?.bankName || '',
      accountNo: userProfile?.accountNo || userProfile?.company?.accountNo || '',
      ifscCode: userProfile?.ifscCode || userProfile?.company?.ifscCode || '',
      upiId: userProfile?.upiId || userProfile?.company?.upiId || '',
    };
  }, [userProfile]);

  const [customerShareModalVisible, setCustomerShareModalVisible] = useState(false);

  // Customer View Lock Mode State
  const [isLocked, setIsLocked] = useState(false);
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [unlockPin, setUnlockPin] = useState("");
  const [pinError, setPinError] = useState("");
  const [holdProgress, setHoldProgress] = useState(0);
  const holdIntervalRef = useRef<any>(null);

  // Block hardware back button on Android when screen is locked
  useEffect(() => {
    if (!isLocked) return;

    const onBackPress = () => {
      Alert.alert(
        "🔒 Screen Locked",
        "Customer View Mode is active. Back navigation is disabled.",
        [
          { text: "Keep Locked", style: "cancel" },
        ]
      );
      return true;
    };

    const sub = BackHandler.addEventListener("hardwareBackPress", onBackPress);
    return () => sub.remove();
  }, [isLocked]);

  // Block Expo Router / React Navigation pop & swipe-back gestures when locked
  useEffect(() => {
    if (!isLocked) return;

    const unsubscribe = (navigation as any).addListener("beforeRemove", (e: any) => {
      e.preventDefault();
      Alert.alert(
        "🔒 Screen Locked",
        "Customer View Mode is active. Back navigation is disabled.",
        [
          { text: "Keep Locked", style: "cancel" },
        ]
      );
    });

    return unsubscribe;
  }, [isLocked, navigation]);

  const handleLockScreen = () => {
    setIsLocked(true);
    Alert.alert(
      "🔒 Customer View Mode Active",
      "Screen is now locked. Back navigation and editing are disabled so you can safely show your phone to the customer.\n\nTap 'Unlock' when you get your phone back."
    );
  };

  const handleCompleteUnlock = () => {
    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    setHoldProgress(0);
    setIsLocked(false);
    setShowUnlockModal(false);
    setUnlockPin("");
    setPinError("");
  };

  const startHoldUnlock = () => {
    setHoldProgress(0);
    if (holdIntervalRef.current) clearInterval(holdIntervalRef.current);

    const startTime = Date.now();
    const duration = 1500; // 1.5 seconds

    holdIntervalRef.current = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const pct = Math.min(100, (elapsed / duration) * 100);
      setHoldProgress(pct);

      if (elapsed >= duration) {
        clearInterval(holdIntervalRef.current);
        holdIntervalRef.current = null;
        handleCompleteUnlock();
      }
    }, 30);
  };

  const cancelHoldUnlock = () => {
    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    setHoldProgress(0);
  };

  const handlePinUnlock = () => {
    if (unlockPin === "1234" || unlockPin === "0000" || unlockPin === "") {
      handleCompleteUnlock();
    } else {
      setPinError("Incorrect PIN (Default is 1234 or 0000)");
    }
  };

  const renderUnlockModal = () => {
    return (
      <Modal
        visible={showUnlockModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowUnlockModal(false)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setShowUnlockModal(false)} />
          <View style={[styles.modalContent, { maxWidth: 420, padding: 22 }]}>
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View style={{ alignItems: "center", marginBottom: 16 }}>
                <View style={{
                  width: 56,
                  height: 56,
                  borderRadius: 28,
                  backgroundColor: colors.accent.primary + "18",
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: 10,
                }}>
                  <MaterialIcons name="lock" size={30} color={colors.accent.primary} />
                </View>
                <Text style={{ fontSize: 18, fontWeight: "800", color: colors.text.primary, textAlign: "center" }}>
                  Unlock Customer View
                </Text>
                <Text style={{ fontSize: 12, color: colors.text.muted, textAlign: "center", marginTop: 4 }}>
                  Hold the button below for 1.5s or enter PIN to exit locked view.
                </Text>
              </View>

              {/* Option 1: Hold to Unlock Button */}
              <View style={{ marginBottom: 18 }}>
                <Pressable
                  onPressIn={startHoldUnlock}
                  onPressOut={cancelHoldUnlock}
                  style={{
                    backgroundColor: colors.accent.primary,
                    height: 50,
                    borderRadius: 12,
                    justifyContent: "center",
                    alignItems: "center",
                    position: "relative",
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      position: "absolute",
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: `${holdProgress}%`,
                      backgroundColor: colors.accent.success,
                    }}
                  />
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, zIndex: 1 }}>
                    <MaterialIcons name="touch-app" size={20} color="#FFFFFF" />
                    <Text style={{ fontSize: 14, fontWeight: "800", color: "#FFFFFF" }}>
                      {holdProgress > 0 ? `Holding... ${Math.min(100, Math.round(holdProgress))}%` : "Press & Hold (1.5s) to Unlock"}
                    </Text>
                  </View>
                </Pressable>
                <Text style={{ fontSize: 10, color: colors.text.muted, textAlign: "center", marginTop: 5 }}>
                  Press & keep holding until green bar completes
                </Text>
              </View>

              {/* Divider */}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 16 }}>
                <View style={{ flex: 1, height: 1, backgroundColor: colors.border.subtle }} />
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.muted }}>OR ENTER PIN</Text>
                <View style={{ flex: 1, height: 1, backgroundColor: colors.border.subtle }} />
              </View>

              {/* Option 2: Quick PIN */}
              <View style={{ marginBottom: 16 }}>
                <TextInput
                  style={[
                    styles.input,
                    { textAlign: "center", letterSpacing: 8, fontSize: 20, fontWeight: "800", height: 48 },
                    !!pinError && { borderColor: colors.accent.danger }
                  ]}
                  value={unlockPin}
                  onChangeText={(t) => {
                    setUnlockPin(t);
                    setPinError("");
                  }}
                  keyboardType="numeric"
                  maxLength={6}
                  secureTextEntry={true}
                  placeholder="••••"
                  placeholderTextColor={colors.text.muted}
                />
                {!!pinError && (
                  <Text style={{ fontSize: 11, color: colors.accent.danger, textAlign: "center", marginTop: 4 }}>
                    {pinError}
                  </Text>
                )}
                <Text style={{ fontSize: 10.5, color: colors.text.muted, textAlign: "center", marginTop: 4 }}>
                  Default PIN is 1234 or 0000
                </Text>
                <Pressable
                  style={[styles.saveBtn, { marginTop: 10, backgroundColor: colors.accent.primary, height: 44, justifyContent: "center", alignItems: "center" }]}
                  onPress={handlePinUnlock}
                >
                  <Text style={styles.saveBtnText}>Unlock with PIN</Text>
                </Pressable>
              </View>

              {/* Cancel Button */}
              <Pressable
                style={{ paddingVertical: 10, alignItems: "center" }}
                onPress={() => setShowUnlockModal(false)}
              >
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text.muted }}>
                  Keep Screen Locked
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  };

  const { allPresets: allMarkingPresets, addCustomMarking, removeCustomMarking } = useCustomMarkings(customers);

  // Find active customer profile
  const customer = useMemo(() => {
    const foundCust = (customers || []).find((c: any) => c.id === id);
    if (foundCust) {
      return {
        ...foundCust,
        profileMarkings: normalizeMarkings(foundCust),
      };
    }

    const foundWorker = (workers || []).find((w: any) => w.id === id);
    if (foundWorker) {
      const pendingWages = foundWorker.totalPending !== undefined
        ? Number(foundWorker.totalPending)
        : (Number(foundWorker.totalWages || 0) - Number(foundWorker.totalPaid || 0));
      const customerBalanceDue = pendingWages < 0 ? Math.abs(pendingWages) : 0;

      return {
        id: foundWorker.id,
        name: foundWorker.name,
        phone: foundWorker.phone || foundWorker.mobile || foundWorker.contactNumber || foundWorker.phoneNumber || "",
        phoneNumbers: Array.isArray(foundWorker.phoneNumbers) ? foundWorker.phoneNumbers : undefined,
        address: foundWorker.address || foundWorker.role || "Worker",
        balance: customerBalanceDue,
        totalPending: customerBalanceDue,
        entityType: "worker",
        badgeText: "Worker",
        pendingWages,
        isFavorite: !!foundWorker.isFavorite,
        isSpecial: !!foundWorker.isSpecial,
        dueDates: foundWorker.dueDates || [],
        collectorId: foundWorker.collectorId || null,
        collectorName: foundWorker.collectorName || null,
        notes: foundWorker.notes || "",
        profileMarkings: normalizeMarkings(foundWorker),
      };
    }

    const foundSupplier = (suppliers || []).find((s: any) => s.id === id);
    if (foundSupplier) {
      const suppBal = Number(foundSupplier.balance || 0);
      const customerBalanceDue = suppBal < 0 ? Math.abs(suppBal) : 0;
      return {
        id: foundSupplier.id,
        name: foundSupplier.name || foundSupplier.supplierName,
        phone: foundSupplier.phone || foundSupplier.contactNumber || foundSupplier.mobile || foundSupplier.phoneNumber || "",
        phoneNumbers: Array.isArray(foundSupplier.phoneNumbers) ? foundSupplier.phoneNumbers : undefined,
        address: foundSupplier.address || "Supplier",
        balance: customerBalanceDue,
        totalPending: customerBalanceDue,
        entityType: "supplier",
        badgeText: "Supplier",
        supplierBalance: suppBal,
        isFavorite: !!foundSupplier.isFavorite,
        isSpecial: !!foundSupplier.isSpecial,
        dueDates: foundSupplier.dueDates || [],
        collectorId: foundSupplier.collectorId || null,
        collectorName: foundSupplier.collectorName || null,
        notes: foundSupplier.notes || "",
        profileMarkings: normalizeMarkings(foundSupplier),
      };
    }

    const foundPartner = (partners || []).find((p: any) => p.id === id);
    if (foundPartner) {
      const partBal = foundPartner.totalPending !== undefined
        ? Number(foundPartner.totalPending)
        : (Number(foundPartner.totalPayable || 0) - Number(foundPartner.totalPaid || 0));
      const customerBalanceDue = partBal < 0 ? Math.abs(partBal) : 0;
      return {
        id: foundPartner.id,
        name: foundPartner.name,
        phone: foundPartner.phone || foundPartner.mobile || foundPartner.contactNumber || foundPartner.phoneNumber || "",
        phoneNumbers: Array.isArray(foundPartner.phoneNumbers) ? foundPartner.phoneNumbers : undefined,
        address: foundPartner.vehicleNumber || "Delivery Partner",
        balance: customerBalanceDue,
        totalPending: customerBalanceDue,
        entityType: "delivery_partner",
        badgeText: "Delivery Partner",
        partnerBalance: partBal,
        isFavorite: !!foundPartner.isFavorite,
        isSpecial: !!foundPartner.isSpecial,
        dueDates: foundPartner.dueDates || [],
        collectorId: foundPartner.collectorId || null,
        collectorName: foundPartner.collectorName || null,
        notes: foundPartner.notes || "",
        profileMarkings: normalizeMarkings(foundPartner),
      };
    }

    return null;
  }, [customers, workers, suppliers, partners, id]);

  // Filter orders and payments for this specific customer entity
  const customerOrders = useMemo(() => (orders || []).filter((o: any) =>
    o.customerId === id ||
    o.customerId === `worker_${id}` ||
    o.customerId === `sup_${id}` ||
    o.customerId === `supplier_${id}` ||
    o.customerId === `partner_${id}`
  ), [orders, id]);

  const customerPayments = useMemo(() => (payments || []).filter((p: any) =>
    p.customerId === id ||
    p.customerId === `worker_${id}` ||
    p.customerId === `sup_${id}` ||
    p.customerId === `supplier_${id}` ||
    p.customerId === `partner_${id}`
  ), [payments, id]);

  const totalSpent = useMemo(
    () => roundCurrency(customerOrders.reduce((sum: number, o: any) => o.status === "cancelled" ? sum : sum + Number(o.total || 0), 0)),
    [customerOrders]
  );

  // Compute consolidated chronological ledger entries via pure helper
  const ledgerEntries = React.useMemo(
    () =>
      computeCustomerLedgerEntries({
        customer,
        customerOrders,
        customerPayments,
        partners,
      }),
    [customerOrders, customerPayments, customer, partners]
  );

  // Live pending balance aligned with the Transaction Ledger for standard customers
  const livePendingBalance = React.useMemo(() => {
    if (!customer) return 0;
    const storedPending = roundCurrency(
      customer.totalPending !== undefined ? customer.totalPending : (customer.balance || 0)
    );
    if (customer.entityType && customer.entityType !== "customer") {
      return storedPending;
    }
    if (ledgerEntries.length > 0) {
      return roundCurrency(ledgerEntries[ledgerEntries.length - 1].runningBalance);
    }
    if (customer.openingBalance !== undefined && customer.openingBalance !== null) {
      return roundCurrency(customer.openingBalance);
    }
    return storedPending;
  }, [customer, ledgerEntries]);

  // Expected Firestore balance (only completed orders adjust stored customer.totalPending)
  const expectedCompletedPending = React.useMemo(() => {
    if (!customer || (customer.entityType && customer.entityType !== "customer")) {
      return null;
    }
    if (customer.openingBalance === undefined || customer.openingBalance === null) {
      return null;
    }
    const openBal = roundCurrency(Number(customer.openingBalance || 0));
    const completedOrderDelta = customerOrders.reduce((sum: number, o: any) => {
      if (o.status === "cancelled") return sum;
      const paid = roundCurrency(o.paidAmount || 0);
      const total = roundCurrency(o.total || 0);
      const excess = roundCurrency(Math.max(0, paid - total));
      if (o.status === "completed") {
        const unpaid =
          o.balanceDue !== undefined
            ? roundCurrency(o.balanceDue)
            : roundCurrency(Math.max(0, total - paid));
        return sum + (excess > 0 ? -excess : unpaid);
      }
      return sum - excess;
    }, 0);

    const standalonePaymentDelta = customerPayments.reduce((sum: number, p: any) => {
      const isOrderPayment =
        !!p.orderId ||
        (p.notes &&
          (p.notes.toLowerCase().includes("order payment") ||
            p.notes.toLowerCase().includes("payment for order") ||
            p.notes.toLowerCase().includes("order #")));
      if (isOrderPayment) return sum;
      const isRefund =
        p.type === "advance_refund" || (p.refundAmount && p.refundAmount > 0);
      if (isRefund) {
        return sum - roundCurrency(p.refundAmount || Math.abs(p.amountReceived || 0));
      }
      const amtRec = roundCurrency(
        p.amountReceived !== undefined ? Number(p.amountReceived) : Number(p.amount || 0)
      );
      const discAmt = roundCurrency(Number(p.discountAmount || 0));
      return sum + roundCurrency(amtRec + discAmt);
    }, 0);

    return roundCurrency(openBal + completedOrderDelta - standalonePaymentDelta);
  }, [customer, customerOrders, customerPayments]);

  const lastReconciledBalanceKeyRef = useRef<string>("");
  useEffect(() => {
    if (ordersLoading || paymentsLoading || !customer) return;
    if (expectedCompletedPending === null) return;
    const storedBal = roundCurrency(
      customer.totalPending !== undefined ? customer.totalPending : (customer.balance || 0)
    );
    if (Math.abs(storedBal - expectedCompletedPending) <= 0.01) return;
    const key = `${customer.id}:${storedBal}:${expectedCompletedPending}`;
    if (lastReconciledBalanceKeyRef.current === key) return;
    lastReconciledBalanceKeyRef.current = key;

    updateCustomerDetails(customer.id, {
      balance: expectedCompletedPending,
      totalPending: expectedCompletedPending,
      advanceAmount: expectedCompletedPending < 0 ? roundCurrency(Math.abs(expectedCompletedPending)) : 0,
    }).catch(() => {
      lastReconciledBalanceKeyRef.current = "";
    });
  }, [ordersLoading, paymentsLoading, customer, expectedCompletedPending, updateCustomerDetails]);

  // Compute daily rollup summaries for Customer Transaction Ledger
  const dailyLedgerSummary = React.useMemo(
    () => computeDailyLedgerSummary(ledgerEntries),
    [ledgerEntries]
  );


  const customerShareData: CustomerShareData | null = useMemo(() => {
    if (!customer) return null;
    const currentPending = livePendingBalance;
    const openingEntry = (ledgerEntries || []).find((l: any) => l.type === 'opening');
    const oldBalance = openingEntry
      ? roundCurrency(openingEntry.runningBalance)
      : roundCurrency(customer.openingBalance || customer.previousBalance || 0);
    const totalPaid = roundCurrency(
      (ledgerEntries || []).reduce(
        (sum: number, l: any) => sum + (Number(l.paymentReceived || 0) + Number(l.discountAmount || 0)),
        0
      )
    );

    return {
      customer: {
        id: customer.id,
        name: customer.name || 'Customer',
        phone: customer.phone || '',
        phoneNumbers: customer.phoneNumbers && customer.phoneNumbers.length > 0 ? customer.phoneNumbers : (customer.phone ? [customer.phone] : []),
        address: customer.address || customer.city || '',
        gstin: customer.gstin || customer.gstNo || '',
        email: customer.email || '',
        isSpecial: !!customer.isSpecial,
        openingBalance: oldBalance,
        totalBalance: currentPending,
      },
      dueDates: (customer.dueDates || []).map((d: any) => ({
        id: d.id || String(Math.random()),
        date: d.date || '',
        notes: d.notes || '',
        status: d.status || 'Pending',
      })),
      summary: {
        totalOrdersCount: customerOrders.length,
        totalSalesAmount: totalSpent,
        totalPaidAmount: totalPaid,
        oldBalanceDue: oldBalance,
        netBalanceDue: currentPending,
      },
      ledger: (ledgerEntries || []).map((l: any) => {
        const orig = l.original || {};
        const rawItems = orig.items && Array.isArray(orig.items) && orig.items.length > 0
          ? orig.items.map((i: any) => ({
            name: i.itemName || i.name || 'Item',
            quantity: Number(i.quantity || 1),
            rate: Number(i.unitPrice || i.rate || i.price || 0),
            unit: i.unit || 'pcs',
            total: Number(i.totalPrice || i.total || ((i.quantity || 1) * (i.unitPrice || i.rate || i.price || 0))),
          }))
          : undefined;

        const discAmt = roundCurrency(l.discountAmount || orig.discountAmount || 0);
        const basePaid = roundCurrency(l.paymentReceived || (l.type === 'payment' ? (l.amount || l.paid) : l.paid) || 0);
        const rawPaid = roundCurrency(basePaid + discAmt);
        const rawAmount = roundCurrency(l.orderAmount || (l.type === 'order' ? l.amount : 0) || 0);
        const linkedOrderPayments =
          l.type === 'order' && orig?.id
            ? (customerPayments || []).filter((p: any) => p.orderId === orig.id)
            : [];
        const resolvedPayDetails =
          rawPaid > 0 || l.type === 'payment'
            ? resolveOrderPaymentDetails(orig, linkedOrderPayments)
            : {};

        const resolvedNotes = (() => {
          if (l.notes !== undefined && l.notes !== null) return String(l.notes).trim();
          if (orig.notes !== undefined && orig.notes !== null) return String(orig.notes).trim();
          if (orig.description && !orig.description.startsWith('Order #') && !orig.description.startsWith('[CANCELLED]')) {
            return String(orig.description).trim();
          }
          return '';
        })();

        const shareDescription = (() => {
          if (l.type === 'payment' && !(discAmt > 0 && basePaid <= 0) && orig.paymentMethod) {
            const shareMethod = formatSharePaymentMethod(orig.paymentMethod, 'Cash');
            return discAmt > 0
              ? `Payment: ${shareMethod} (Disc: ₹${discAmt.toLocaleString('en-IN')})`
              : `Payment: ${shareMethod}`;
          }
          if (l.type === 'refund' && !orig.notes && orig.paymentMethod) {
            return `Advance Refund (${formatSharePaymentMethod(orig.paymentMethod, 'Cash')})`;
          }
          return l.description || (l.type === 'payment' ? 'Payment Received' : `Order #${l.id?.slice(0, 8)}`);
        })();

        return {
          id: l.id || String(Math.random()),
          date: l.date || l.orderDate,
          type: l.type === 'payment' ? 'payment' : l.type === 'opening' ? 'opening' : 'order',
          description: shareDescription,
          notes: resolvedNotes,
          amount: rawAmount,
          paid: rawPaid,
          balance: roundCurrency(l.runningBalance || 0),
          items: rawItems,
          rate: Number(orig.unitPrice || orig.rate || orig.price || (rawItems && rawItems[0]?.rate) || 0),
          quantity: Number(orig.quantity || (rawItems && rawItems[0]?.quantity) || 0),
          unit: orig.unit || (rawItems && rawItems[0]?.unit) || '',
          shipmentCharge: Number(orig.shipmentCharge || 0),
          loadingCharge: Number(orig.loadingCharge || 0),
          unloadingCharge: Number(orig.unloadingCharge || 0),
          extraAmount: Number(orig.extraAmount || 0),
          extraAmountDescription: orig.extraAmountDescription || 'Extra Charge',
          taxAmount: Number(orig.taxAmount || 0),
          discountAmount: discAmt,
          paymentReceived: basePaid,
          ...resolvedPayDetails,
        };
      }),
    };
  }, [customer, customerOrders, customerPayments, ledgerEntries, totalSpent, livePendingBalance]);

  // Filtering States for Item Totals & Ledger
  const [dateFilter, setDateFilter] = useState<"all" | "this_month" | "last_30" | "this_year" | "custom">("all");
  const [startDate, setStartDate] = useState<Date | null>(null);
  const [endDate, setEndDate] = useState<Date | null>(null);
  const [isSelectingStartDate, setIsSelectingStartDate] = useState(false);
  const [isSelectingEndDate, setIsSelectingEndDate] = useState(false);

  const [itemSearchQuery, setItemSearchQuery] = useState("");
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState<"all" | "order" | "payment">("all");
  const [ledgerSortOrder, setLedgerSortOrder] = useState<"asc" | "desc">("desc");
  const [ledgerViewMode, setLedgerViewMode] = useState<"all" | "daily">("all");


  const checkDateFilter = React.useCallback(
    (dateObj: Date) => {
      if (!dateObj || isNaN(dateObj.getTime())) return true;
      if (dateFilter === "all") return true;

      const now = new Date();
      if (dateFilter === "this_month") {
        return (
          dateObj.getFullYear() === now.getFullYear() &&
          dateObj.getMonth() === now.getMonth()
        );
      }
      if (dateFilter === "last_30") {
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        thirtyDaysAgo.setHours(0, 0, 0, 0);
        return dateObj.getTime() >= thirtyDaysAgo.getTime();
      }
      if (dateFilter === "this_year") {
        return dateObj.getFullYear() === now.getFullYear();
      }
      if (dateFilter === "custom") {
        if (startDate) {
          const s = new Date(startDate);
          s.setHours(0, 0, 0, 0);
          if (dateObj.getTime() < s.getTime()) return false;
        }
        if (endDate) {
          const e = new Date(endDate);
          e.setHours(23, 59, 59, 999);
          if (dateObj.getTime() > e.getTime()) return false;
        }
        return true;
      }
      return true;
    },
    [dateFilter, startDate, endDate]
  );

  const filteredCustomerOrders = React.useMemo(() => {
    return customerOrders.filter((order: any) => {
      const orderDateObj = resolveOrderDateTime(order);
      return checkDateFilter(orderDateObj);
    });
  }, [customerOrders, checkDateFilter]);

  const customerUnavailableOrders = React.useMemo(() => {
    const matched = (unavailableOrders || []).filter((o: any) =>
      o.customerId === id ||
      o.customerId === `worker_${id}` ||
      o.customerId === `sup_${id}` ||
      o.customerId === `supplier_${id}` ||
      o.customerId === `partner_${id}`
    );
    return matched
      .filter((o: any) => checkDateFilter(resolveOrderDateTime(o)))
      .sort((a: any, b: any) => resolveOrderDateTime(b).getTime() - resolveOrderDateTime(a).getTime());
  }, [unavailableOrders, id, checkDateFilter]);

  // Item Wise Totals calculation
  const itemWiseTotals = React.useMemo(() => {
    const itemMap: {
      [key: string]: {
        itemId: string;
        itemName: string;
        totalQuantity: number;
        totalAmount: number;
        rateType?: string;
      };
    } = {};

    filteredCustomerOrders.forEach((order: any) => {
      if (order.status === "cancelled") return;

      const itemList =
        order.items && order.items.length > 0
          ? order.items
          : order.itemId || order.itemName
            ? [
              {
                itemId: order.itemId || order.itemName,
                itemName: order.itemName || "Unnamed Item",
                quantity: Number(order.quantity || 0),
                rate: Number(order.rate || 0),
                rateType: order.rateType || "",
                grossTotal: Number(
                  order.grossTotal !== undefined
                    ? order.grossTotal
                    : Number(order.quantity || 0) * Number(order.rate || 0)
                ),
              },
            ]
            : [];

      itemList.forEach((itm: any) => {
        const name = itm.itemName || "Unnamed Item";
        const key = itm.itemId || name;
        const qty = Number(itm.quantity || 0);
        const gross = Number(
          itm.grossTotal !== undefined
            ? itm.grossTotal
            : qty * Number(itm.rate || 0)
        );

        if (
          itemSearchQuery.trim() &&
          !name.toLowerCase().includes(itemSearchQuery.trim().toLowerCase())
        ) {
          return;
        }

        if (!itemMap[key]) {
          itemMap[key] = {
            itemId: key,
            itemName: name,
            totalQuantity: 0,
            totalAmount: 0,
            rateType: itm.rateType || "",
          };
        }

        itemMap[key].totalQuantity += qty;
        itemMap[key].totalAmount += gross;
      });
    });

    return Object.values(itemMap).sort((a, b) => b.totalAmount - a.totalAmount);
  }, [filteredCustomerOrders, itemSearchQuery]);

  const itemWiseOverall = React.useMemo(() => {
    const totalQty = itemWiseTotals.reduce((sum, i) => sum + i.totalQuantity, 0);
    const totalAmt = roundCurrency(itemWiseTotals.reduce((sum, i) => sum + i.totalAmount, 0));
    return { totalQty, totalAmt };
  }, [itemWiseTotals]);

  const displayLedgerEntries = React.useMemo(() => {
    let result = ledgerEntries.filter((entry: any) => {
      if (entry.type === "opening") return dateFilter === "all";
      return checkDateFilter(entry.date);
    });

    if (ledgerTypeFilter !== "all") {
      result = result.filter((entry: any) => {
        if (entry.type === "opening") return true;
        if (ledgerTypeFilter === "order") return entry.type === "order" || entry.type === "cancellation";
        if (ledgerTypeFilter === "payment") return entry.type === "payment";
        return true;
      });
    }

    if (ledgerSortOrder === "desc") {
      return [...result].reverse();
    }

    return result;
  }, [ledgerEntries, checkDateFilter, dateFilter, ledgerTypeFilter, ledgerSortOrder]);

  const displayDailySummary = React.useMemo(() => {
    let result = dailyLedgerSummary.filter((day: any) => {
      return checkDateFilter(day.dateObj);
    });

    if (ledgerSortOrder === "desc") {
      return [...result].reverse();
    }
    return result;
  }, [dailyLedgerSummary, checkDateFilter, ledgerSortOrder]);

  const dailyMetricsOverall = React.useMemo(
    () =>
      computeOverallDailyMetrics({
        displayDailySummary,
        ledgerSortOrder,
        customer,
      }),
    [displayDailySummary, ledgerSortOrder, customer]
  );


  // Calculate last due date (upcoming pending, or latest completed)
  const lastDueDate = React.useMemo(() => {
    if (!customer?.dueDates || customer.dueDates.length === 0) return null;
    const pendingList = customer.dueDates.filter((d: any) => d.status !== "Completed" && d.status !== "Cancelled");
    if (pendingList.length > 0) {
      pendingList.sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime());
      return pendingList[0];
    }
    const completedList = customer.dueDates.filter((d: any) => d.status === "Completed");
    if (completedList.length > 0) {
      completedList.sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());
      return completedList[0];
    }
    return null;
  }, [customer]);

  // Due Dates Management States & Methods
  const [showAddForm, setShowAddForm] = useState(false);
  const [dueDateStr, setDueDateStr] = useState("");
  const [dueNotes, setDueNotes] = useState("");
  const [savingDueDate, setSavingDueDate] = useState(false);

  // Collector Change States
  const [isCollectorModalOpen, setIsCollectorModalOpen] = useState(false);
  const [updatingCollector, setUpdatingCollector] = useState(false);

  // Editing Ledger states
  const [selectedEntry, setSelectedEntry] = useState<any>(null);
  const [isEditLedgerOpen, setIsEditLedgerOpen] = useState(false);
  const [editLedgerDate, setEditLedgerDate] = useState<Date>(new Date());
  const [isLedgerCalendarOpen, setIsLedgerCalendarOpen] = useState(false);
  const [savingEditLedger, setSavingEditLedger] = useState(false);
  const [calendarTarget, setCalendarTarget] = useState<"transaction" | "delivery">("transaction");

  // Marking Profile states
  const [isMarkingModalOpen, setIsMarkingModalOpen] = useState(false);
  const [selectedMarkings, setSelectedMarkings] = useState<string[]>([]);
  const [customMarkingInput, setCustomMarkingInput] = useState("");
  const [isSavingMarkings, setIsSavingMarkings] = useState(false);

  // Unavailable to Deliver edit reason modal states
  const [isUnavailableBoxExpanded, setIsUnavailableBoxExpanded] = useState(false);
  const [editingUnavailableOrder, setEditingUnavailableOrder] = useState<any | null>(null);
  const [editUnavailableReasonText, setEditUnavailableReasonText] = useState("");
  const [savingUnavailableReason, setSavingUnavailableReason] = useState(false);

  const handleOpenEditUnavailable = (item: any) => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to edit.");
      return;
    }
    setEditingUnavailableOrder(item);
    setEditUnavailableReasonText(String(item.reason || ""));
  };

  const handleSaveUnavailableReasonEdit = async () => {
    if (!editingUnavailableOrder) return;
    const trimmed = editUnavailableReasonText.trim();
    if (!trimmed) {
      Alert.alert("Reason Required", "Please enter a reason.");
      return;
    }
    setSavingUnavailableReason(true);
    try {
      const ok = await updateUnavailableOrderReason(editingUnavailableOrder.id, trimmed);
      if (ok) {
        setEditingUnavailableOrder(null);
      } else {
        Alert.alert("Error", "Failed to update reason.");
      }
    } finally {
      setSavingUnavailableReason(false);
    }
  };

  const handleDeleteUnavailableEntry = (item: any) => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to delete.");
      return;
    }
    Alert.alert(
      "Delete Unavailable Order",
      "Remove this unavailable-to-deliver order record?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            const ok = await deleteUnavailableOrder(item.id);
            if (!ok) Alert.alert("Error", "Failed to delete record.");
          },
        },
      ]
    );
  };

  // Editing Profile states
  const [isEditProfileOpen, setIsEditProfileOpen] = useState(false);
  const [editProfileName, setEditProfileName] = useState("");
  const [editProfilePhoneNumbers, setEditProfilePhoneNumbers] = useState<string[]>([]);
  const [isPhoneModalOpen, setIsPhoneModalOpen] = useState(false);
  const [phoneModalNumbers, setPhoneModalNumbers] = useState<string[]>([""]);
  const [isSavingPhones, setIsSavingPhones] = useState(false);
  const [editProfileAddress, setEditProfileAddress] = useState("");
  const [editProfileNotes, setEditProfileNotes] = useState("");
  const [editProfileOpeningBalance, setEditProfileOpeningBalance] = useState("");
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isResettingProfile, setIsResettingProfile] = useState(false);
  const [editProfileIsSpecial, setEditProfileIsSpecial] = useState(false);
  const [editProfileMarkings, setEditProfileMarkings] = useState<string[]>([]);
  const [editProfileCustomMarking, setEditProfileCustomMarking] = useState("");

  const handleOpenMarkingModal = () => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to change tags.");
      return;
    }
    if (!customer) return;
    setSelectedMarkings(normalizeMarkings(customer));
    setCustomMarkingInput("");
    setIsMarkingModalOpen(true);
  };

  const handleToggleMarking = (tag: string) => {
    setSelectedMarkings((prev) => {
      const exists = prev.some((t) => t.toLowerCase() === tag.toLowerCase());
      if (exists) {
        return prev.filter((t) => t.toLowerCase() !== tag.toLowerCase());
      } else {
        return [...prev, tag];
      }
    });
  };

  const handleAddCustomMarking = async () => {
    const trimmed = customMarkingInput.trim();
    if (!trimmed) return;
    await addCustomMarking(trimmed);
    setSelectedMarkings((prev) => {
      const exists = prev.some((t) => t.toLowerCase() === trimmed.toLowerCase());
      if (exists) return prev;
      return [...prev, trimmed];
    });
    setCustomMarkingInput("");
  };

  const handleSaveMarkings = async () => {
    if (!customer) return;
    setIsSavingMarkings(true);
    try {
      const success = await updateCustomerDetails(customer.id, {
        profileMarkings: selectedMarkings,
        markingProfile: selectedMarkings[0] || "",
      });
      if (success) {
        setIsMarkingModalOpen(false);
      } else {
        Alert.alert("Error", "Failed to update customer markings.");
      }
    } catch (err) {
      console.error(err);
      Alert.alert("Error", "Could not save markings.");
    } finally {
      setIsSavingMarkings(false);
    }
  };

  const handleOpenEditProfile = () => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to edit client profile.");
      return;
    }
    if (!customer) return;
    setEditProfileName(customer.name || "");
    setEditProfileAddress(customer.address || "");
    setEditProfileNotes(customer.notes || "");
    setEditProfileIsSpecial(!!customer.isSpecial);
    setEditProfileMarkings(normalizeMarkings(customer));
    setEditProfileCustomMarking("");

    const existingNumbers = getOrderedCustomerPhones(customer);
    setEditProfilePhoneNumbers(existingNumbers.length > 0 ? existingNumbers : [""]);

    const sumChanges = roundCurrency(
      customerOrders.reduce((sum: number, o: any) => sum + (o.status !== "cancelled" ? (o.balanceDue !== undefined ? Number(o.balanceDue) : Math.max(0, Number(o.total || 0) - Number(o.paidAmount || 0))) : 0), 0) -
      customerPayments.reduce((sum: number, p: any) => sum + (p.amountReceived !== undefined ? Number(p.amountReceived) : Number(p.amount || 0)) + Number(p.discountAmount || 0), 0)
    );
    const customerPending = roundCurrency(customer.totalPending !== undefined ? customer.totalPending : (customer.balance || 0));
    const openingBalance = roundCurrency(customerPending - sumChanges);
    setEditProfileOpeningBalance(String(openingBalance));

    setIsEditProfileOpen(true);
  };

  const handleSaveEditProfile = async () => {
    if (!editProfileName.trim()) {
      Alert.alert("Required", "Client name is required.");
      return;
    }
    const newOpeningBal = roundCurrency(parseFloat(editProfileOpeningBalance) || 0);
    if (isNaN(newOpeningBal)) {
      Alert.alert("Invalid Balance", "Opening balance must be a valid number.");
      return;
    }
    setIsSavingProfile(true);
    try {
      const sumChanges = roundCurrency(
        customerOrders.reduce((sum: number, o: any) => sum + (o.status !== "cancelled" ? (o.balanceDue !== undefined ? Number(o.balanceDue) : Math.max(0, Number(o.total || 0) - Number(o.paidAmount || 0))) : 0), 0) -
        customerPayments.reduce((sum: number, p: any) => sum + (p.amountReceived !== undefined ? Number(p.amountReceived) : Number(p.amount || 0)) + Number(p.discountAmount || 0), 0)
      );
      const newPendingBalance = roundCurrency(newOpeningBal + sumChanges);

      const cleanedPhones = formatCustomerPhoneNumbers(undefined, editProfilePhoneNumbers);
      const primaryPhone = cleanedPhones[0] || "";

      const success = await updateCustomerDetails(customer.id, {
        name: editProfileName.trim(),
        phone: primaryPhone,
        phoneNumbers: cleanedPhones,
        address: editProfileAddress.trim(),
        notes: editProfileNotes.trim(),
        openingBalance: newOpeningBal,
        balance: newPendingBalance,
        totalPending: newPendingBalance,
        isSpecial: editProfileIsSpecial,
        profileMarkings: editProfileMarkings,
        markingProfile: editProfileMarkings[0] || "",
      });
      if (success) {
        setIsEditProfileOpen(false);
        Alert.alert("Success", "Profile updated successfully.");
      } else {
        Alert.alert("Error", "Failed to update client profile.");
      }
    } catch (err) {
      console.error(err);
      Alert.alert("Error", "An unexpected error occurred.");
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSetPrimaryPhone = async (selectedPhone: string) => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to update primary number.");
      return;
    }
    if (!customer) return;

    const currentNumbers = getOrderedCustomerPhones(customer);
    const activePrimary = (customer.phone || currentNumbers[0] || "").trim();
    if (selectedPhone === activePrimary && currentNumbers[0] === selectedPhone) {
      if (currentNumbers.length > 1) {
        Alert.alert("Primary Number", `${selectedPhone} is already set as the primary number.`);
      }
      return;
    }

    const reorderedNumbers = [
      selectedPhone,
      ...currentNumbers.filter((n) => n !== selectedPhone),
    ];

    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {
      // Ignore haptics errors on unsupported devices/platforms
    }

    const success = await updateCustomerDetails(customer.id, {
      phone: selectedPhone,
      phoneNumbers: reorderedNumbers,
    });
    if (success) {
      Alert.alert("Primary Number Updated", `${selectedPhone} is now set as the primary number.`);
    } else {
      Alert.alert("Error", "Failed to update primary phone number.");
    }
  };

  const handleOpenPhoneModal = () => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to add or edit phone numbers.");
      return;
    }
    if (!customer) return;
    const existing = getOrderedCustomerPhones(customer);
    setPhoneModalNumbers(existing.length > 0 ? [...existing, ""] : [""]);
    setIsPhoneModalOpen(true);
  };

  const handleSavePhoneNumbers = async () => {
    if (!customer || isSavingPhones) return;
    const cleanedPhones = formatCustomerPhoneNumbers(undefined, phoneModalNumbers);
    const primaryPhone = cleanedPhones[0] || "";
    setIsSavingPhones(true);
    try {
      const success = await updateCustomerDetails(customer.id, {
        phone: primaryPhone,
        phoneNumbers: cleanedPhones,
      });
      if (success) {
        setIsPhoneModalOpen(false);
      } else {
        Alert.alert("Error", "Could not save phone numbers. Please try again.");
      }
    } catch {
      Alert.alert("Error", "Could not save phone numbers. Please try again.");
    } finally {
      setIsSavingPhones(false);
    }
  };

  const handleResetProfileBalance = () => {
    if (isLocked) {
      Alert.alert(
        "🔒 Screen Locked",
        "Customer View Mode is active. Unlock screen to reset profile balance."
      );
      return;
    }
    if (!customer) return;

    Alert.alert(
      "Reset Profile Balance",
      `Are you sure you want to reset the financial balance for "${customer.name}"? Total pending, total paid, and balance will be reset to ₹0.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Reset to ₹0",
          style: "destructive",
          onPress: async () => {
            setIsResettingProfile(true);
            try {
              let updatePayload: any = {
                balance: 0,
                totalPending: 0,
                totalPaid: 0,
                advanceAmount: 0,
                updatedAt: new Date(),
              };

              if (customer.entityType === "delivery_partner") {
                updatePayload = {
                  totalPayable: 0,
                  totalPaid: 0,
                  totalPending: 0,
                  balance: 0,
                  updatedAt: new Date(),
                };
              } else if (customer.entityType === "worker") {
                updatePayload = {
                  totalPending: 0,
                  totalPaid: 0,
                  totalWages: 0,
                  balance: 0,
                  updatedAt: new Date(),
                };
              } else if (customer.entityType === "supplier") {
                updatePayload = {
                  balance: 0,
                  totalPending: 0,
                  totalPaid: 0,
                  updatedAt: new Date(),
                };
              }

              const success = await updateCustomerDetails(customer.id, updatePayload);
              if (success) {
                Alert.alert("Success", `Financial balance for "${customer.name}" has been reset to ₹0.`);
              } else {
                Alert.alert("Error", "Failed to reset profile balance. Please try again.");
              }
            } catch (error) {
              console.error("Error resetting customer profile balance:", error);
              Alert.alert("Error", "An unexpected error occurred while resetting balance.");
            } finally {
              setIsResettingProfile(false);
            }
          },
        },
      ]
    );
  };

  // Edit items state variables
  const [editOrderItems, setEditOrderItems] = useState<any[]>([]);
  const [selectedItemId, setSelectedItemId] = useState("");
  const [selectedItemQty, setSelectedItemQty] = useState("1");
  const [selectedItemRate, setSelectedItemRate] = useState("0");

  const handleSelectItemForEdit = (itemId: string) => {
    const item = items.find((i: any) => i.id === itemId);
    if (item) {
      setSelectedItemId(itemId);

      let selectedRate = item.sellingRate || item.sellingPrice || 0;
      if (customer && customer.isSpecial && item.specialRates && item.specialRates[customer.id] !== undefined) {
        selectedRate = item.specialRates[customer.id];
      }
      setSelectedItemRate(String(selectedRate));
    }
  };

  const handleAddItemToEdit = () => {
    if (!selectedItemId) {
      Alert.alert("Error", "Please select a product to add.");
      return;
    }
    const qty = Number(selectedItemQty);
    if (isNaN(qty) || qty <= 0) {
      Alert.alert("Error", "Quantity must be positive.");
      return;
    }
    const rate = Number(selectedItemRate);
    if (isNaN(rate) || rate < 0) {
      Alert.alert("Error", "Rate must be positive.");
      return;
    }

    const itemObj = items.find((i: any) => i.id === selectedItemId);
    if (!itemObj) return;

    const existingIdx = editOrderItems.findIndex(
      (itm) => itm.itemId === selectedItemId && itm.rate === rate,
    );
    if (existingIdx > -1) {
      const updated = [...editOrderItems];
      updated[existingIdx].quantity += qty;
      updated[existingIdx].grossTotal = updated[existingIdx].quantity * rate;
      setEditOrderItems(updated);
    } else {
      setEditOrderItems([
        ...editOrderItems,
        {
          itemId: selectedItemId,
          itemName: itemObj.itemName,
          quantity: qty,
          rate: rate,
          rateType: itemObj.rateType || "piece",
          grossTotal: qty * rate,
        },
      ]);
    }

    // Reset add item inputs
    setSelectedItemId("");
    setSelectedItemQty("1");
    setSelectedItemRate("0");
  };

  const handleRemoveItemFromEdit = (index: number) => {
    const updated = [...editOrderItems];
    updated.splice(index, 1);
    setEditOrderItems(updated);
  };

  // Specific edit states (Payment)
  const [editPaymentAmt, setEditPaymentAmt] = useState("");
  const [editPaymentDiscount, setEditPaymentDiscount] = useState("0");
  const [editPaymentMethod, setEditPaymentMethod] = useState("Cash");
  const [editPaymentNotes, setEditPaymentNotes] = useState("");

  // Receive Payment & Balance Discount Modal states
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payDiscount, setPayDiscount] = useState("");
  const [payMethod, setPayMethod] = useState("Cash");
  const [payNotes, setPayNotes] = useState("");
  const [payDate, setPayDate] = useState<Date>(new Date());
  const [isPayCalendarOpen, setIsPayCalendarOpen] = useState(false);
  const [isSavingPayment, setIsSavingPayment] = useState(false);

  // Refund Advance Modal states
  const [isRefundModalOpen, setIsRefundModalOpen] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundMethod, setRefundMethod] = useState("Cash");
  const [refundNotes, setRefundNotes] = useState("");
  const [refundDate, setRefundDate] = useState<Date>(new Date());
  const [isRefundCalendarOpen, setIsRefundCalendarOpen] = useState(false);
  const [isSavingRefund, setIsSavingRefund] = useState(false);

  const openRefundModal = () => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to refund advance.");
      return;
    }
    if (!customer) return;
    const balanceNum = Number(customer.totalPending !== undefined ? customer.totalPending : customer.balance || 0);
    const availableAdvance = balanceNum < 0 ? Math.abs(balanceNum) : 0;
    setRefundAmount(availableAdvance > 0 ? String(availableAdvance) : "");
    setRefundMethod("Cash");
    setRefundNotes("");
    setRefundDate(new Date());
    setIsRefundModalOpen(true);
  };

  const handleSaveRefund = async () => {
    if (!customer || isSavingRefund) return;
    const amountNum = parseFloat(refundAmount) || 0;
    if (amountNum <= 0) {
      Alert.alert("Invalid Amount", "Please enter a valid refund amount greater than 0.");
      return;
    }

    const currentPending = Number(
      customer.totalPending !== undefined
        ? customer.totalPending
        : customer.balance || 0
    );
    const availableAdvance = currentPending < 0 ? Math.abs(currentPending) : 0;

    if (amountNum > availableAdvance) {
      Alert.alert(
        "Refund Exceeds Advance",
        `Refund amount (₹${amountNum.toLocaleString("en-IN")}) cannot exceed available advance credit of ₹${availableAdvance.toLocaleString("en-IN")}.`
      );
      return;
    }

    setIsSavingRefund(true);
    const result = await refundCustomerAdvance({
      customerId: customer.id,
      customerName: customer.name,
      refundAmount: amountNum,
      paymentMethod: refundMethod,
      notes: refundNotes.trim(),
      createdAt: refundDate,
    });
    setIsSavingRefund(false);

    if (result) {
      setIsRefundModalOpen(false);
      setRefundAmount("");
      setRefundNotes("");
      setRefundDate(new Date());
      Alert.alert("Success", `Advance refund of ₹${amountNum.toLocaleString("en-IN")} recorded successfully.`);
    } else {
      Alert.alert("Transaction Failed", "Could not process advance refund. Please try again.");
    }
  };

  const openPayModal = () => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to record payments.");
      return;
    }
    if (!customer) return;
    setPayAmount(livePendingBalance > 0 ? String(livePendingBalance) : "");
    setPayDiscount("");
    setPayMethod("Cash");
    setPayNotes("");
    setPayDate(new Date());
    setIsPayModalOpen(true);
  };

  const handleSavePayment = async () => {
    if (!customer || isSavingPayment) return;
    const amt = roundCurrency(parseFloat(payAmount) || 0);
    const disc = roundCurrency(parseFloat(payDiscount) || 0);

    if (amt <= 0 && disc <= 0) {
      Alert.alert("Invalid Entry", "Please enter a payment amount or a balance discount amount.");
      return;
    }

    if (amt < 0 || disc < 0) {
      Alert.alert("Invalid Entry", "Amounts cannot be negative.");
      return;
    }

    const pending = livePendingBalance;
    if (disc > 0 && pending <= 0) {
      Alert.alert("Invalid Discount", "Discounts cannot be applied when there is no pending balance.");
      return;
    }
    if (disc > pending && pending > 0) {
      Alert.alert(
        "Invalid Discount",
        `Discount (₹${disc.toLocaleString("en-IN")}) cannot exceed customer's pending balance of ₹${pending.toLocaleString("en-IN")}.`
      );
      return;
    }

    const now = new Date();
    const savePayDate = new Date(payDate);
    const isSaveDateOnly = (d: Date) => {
      if (!d || isNaN(d.getTime())) return true;
      const isLocalMidnight = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
      const isUtcMidnight = d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
      const isIstUtcMidnight = d.getHours() === 5 && d.getMinutes() === 30 && d.getSeconds() === 0;
      return isLocalMidnight || isUtcMidnight || isIstUtcMidnight;
    };
    if (
      savePayDate.getFullYear() === now.getFullYear() &&
      savePayDate.getMonth() === now.getMonth() &&
      savePayDate.getDate() === now.getDate()
    ) {
      savePayDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
    } else if (isSaveDateOnly(savePayDate)) {
      savePayDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
    }

    setIsSavingPayment(true);
    const result = await addPayment({
      customerId: customer.id,
      customerName: customer.name,
      amountReceived: amt,
      discountAmount: disc,
      paymentMethod: payMethod,
      notes: payNotes.trim(),
      createdAt: savePayDate,
    });
    setIsSavingPayment(false);

    if (result) {
      setIsPayModalOpen(false);
      setPayAmount("");
      setPayDiscount("");
      setPayNotes("");
      setPayDate(new Date());
      Alert.alert("Success", "Payment & balance discount logged successfully.");
    } else {
      Alert.alert("Transaction Failed", "Could not complete transaction. Please try again.");
    }
  };

  // Specific edit states (Order)
  const [editOrderPaidAmt, setEditOrderPaidAmt] = useState("");
  const [editOrderPaymentMethod, setEditOrderPaymentMethod] = useState("Cash");
  const [editOrderDiscount, setEditOrderDiscount] = useState("0");
  const [editOrderDiscountType, setEditOrderDiscountType] = useState<"amount" | "percent" | "per_brick">("amount");
  const [editOrderNotes, setEditOrderNotes] = useState("");
  const [editOrderShipment, setEditOrderShipment] = useState("");
  const [editOrderShipmentDistance, setEditOrderShipmentDistance] = useState("0");
  const [editOrderExtra, setEditOrderExtra] = useState("");
  const [editOrderExtraDesc, setEditOrderExtraDesc] = useState("");
  const [editOrderDeliveryPartnerId, setEditOrderDeliveryPartnerId] = useState("");
  const [editOrderCollectorId, setEditOrderCollectorId] = useState("");
  const [editOrderLoadingWorkerId, setEditOrderLoadingWorkerId] = useState("");
  const [editOrderUnloadingWorkerId, setEditOrderUnloadingWorkerId] = useState("");
  const [editPaymentCollectorId, setEditPaymentCollectorId] = useState("");

  // Full Edit Order States
  const [editOrderStatus, setEditOrderStatus] = useState<"pending" | "in-transit" | "completed" | "cancelled">("pending");
  const [editOrderDeliveryDate, setEditOrderDeliveryDate] = useState<Date | null>(null);
  const [editOrderDeliveredQty, setEditOrderDeliveredQty] = useState("0");
  const [editOrderTax, setEditOrderTax] = useState("0");
  const [editOrderLoadingCharge, setEditOrderLoadingCharge] = useState("0");
  const [editOrderUnloadingCharge, setEditOrderUnloadingCharge] = useState("0");
  const [isLoadingCustomized, setIsLoadingCustomized] = useState(false);
  const [isUnloadingCustomized, setIsUnloadingCustomized] = useState(false);
  const [editLoadingByPartner, setEditLoadingByPartner] = useState(false);
  const [editUnloadingByPartner, setEditUnloadingByPartner] = useState(false);
  const [editCustomPartnerLoadingRate, setEditCustomPartnerLoadingRate] = useState("0");
  const [editCustomPartnerLoadingRateType, setEditCustomPartnerLoadingRateType] = useState("per brick");
  const [editCustomPartnerUnloadingRate, setEditCustomPartnerUnloadingRate] = useState("0");
  const [editCustomPartnerUnloadingRateType, setEditCustomPartnerUnloadingRateType] = useState("per brick");
  const [isShipmentCustomized, setIsShipmentCustomized] = useState(false);
  const [editItemSearch, setEditItemSearch] = useState("");

  const handleUpdateEditItemQty = (index: number, newQtyStr: string) => {
    const updated = [...editOrderItems];
    const cleaned = newQtyStr.replace(/[^0-9]/g, "");
    updated[index].quantity = cleaned === "" ? "" : Number(cleaned);
    updated[index].grossTotal = (Number(updated[index].quantity) || 0) * (Number(updated[index].rate) || 0);
    setEditOrderItems(updated);
  };

  const handleUpdateEditItemRate = (index: number, newRateStr: string) => {
    const updated = [...editOrderItems];
    const cleaned = newRateStr.replace(/[^0-9.]/g, "");
    updated[index].rate = cleaned;
    updated[index].grossTotal = (Number(updated[index].quantity) || 0) * (parseFloat(cleaned) || 0);
    setEditOrderItems(updated);
  };

  const handleIncrementEditItemQty = (index: number, delta: number) => {
    const updated = [...editOrderItems];
    const currentQty = Number(updated[index].quantity || 0);
    const newQty = Math.max(1, currentQty + delta);
    updated[index].quantity = newQty;
    updated[index].grossTotal = newQty * Number(updated[index].rate || 0);
    setEditOrderItems(updated);
  };

  const handleOpenEditLedger = (entry: any) => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to edit transaction records.");
      return;
    }
    if (entry.type === "opening") return;
    setSelectedEntry(entry);
    setEditLedgerDate(entry.date ? (entry.date instanceof Date ? entry.date : new Date(entry.date)) : new Date());

    if (entry.type === "payment") {
      setEditPaymentAmt(String(entry.original.amountReceived !== undefined ? entry.original.amountReceived : (entry.original.amount || 0)));
      setEditPaymentDiscount(String(entry.original.discountAmount || 0));
      setEditPaymentMethod(entry.original.paymentMethod || "Cash");
      setEditPaymentNotes(entry.original.notes || "");
      setEditPaymentCollectorId(entry.original.collectorId || "");
    } else if (entry.type === "order") {
      const orig = entry.original || {};
      setEditOrderPaidAmt(String(orig.paidAmount !== undefined ? orig.paidAmount : (orig.amountPaid || 0)));
      setEditOrderPaymentMethod(orig.paymentMethod || orig.paymentMode || "Cash");
      setEditOrderDiscount(String(orig.discount !== undefined ? orig.discount : 0));
      setEditOrderDiscountType(orig.discountType || "amount");
      setEditOrderNotes(orig.notes !== undefined ? orig.notes : (orig.description || ""));
      setEditOrderShipment(String(orig.shipmentCharge !== undefined ? orig.shipmentCharge : 0));
      setEditOrderShipmentDistance(String(orig.shipmentDistance !== undefined ? orig.shipmentDistance : 0));
      setEditOrderExtra(String(orig.extraAmount !== undefined ? orig.extraAmount : 0));
      setEditOrderExtraDesc(orig.extraAmountDescription || "");
      setEditOrderDeliveryPartnerId(orig.deliveryPartnerId || "");
      setEditOrderCollectorId(orig.collectorId || "");
      setEditOrderLoadingWorkerId(orig.loadingWorkerId || "");
      setEditOrderUnloadingWorkerId(orig.unloadingWorkerId || "");

      // Full Edit Fields Population
      setEditOrderStatus(orig.status || "pending");
      const delDateRaw = orig.deliveryDate || null;
      setEditOrderDeliveryDate(delDateRaw ? (delDateRaw.toDate ? delDateRaw.toDate() : new Date(delDateRaw)) : null);
      setEditOrderDeliveredQty(String(orig.deliveredQuantity !== undefined ? orig.deliveredQuantity : (orig.status === "completed" ? (orig.quantity || 0) : 0)));
      setEditOrderTax(String(orig.taxAmount !== undefined ? orig.taxAmount : (orig.gstAmount || orig.tax || 0)));

      const initialLoading = Number(orig.loadingCharge !== undefined ? orig.loadingCharge : 0);
      const initialUnloading = Number(orig.unloadingCharge !== undefined ? orig.unloadingCharge : 0);
      setEditOrderLoadingCharge(String(initialLoading));
      setEditOrderUnloadingCharge(String(initialUnloading));
      setEditLoadingByPartner(!!orig.loadingByDeliveryPartner);
      setEditUnloadingByPartner(!!orig.unloadingByDeliveryPartner);

      const partner = partners.find((p: any) => p.id === orig.deliveryPartnerId);
      setEditCustomPartnerLoadingRate(String(orig.deliveryPartnerLoadingRate !== undefined ? orig.deliveryPartnerLoadingRate : (partner?.loadingRate || 0)));
      setEditCustomPartnerLoadingRateType(orig.deliveryPartnerLoadingRateType || partner?.loadingRateType || "per brick");
      setEditCustomPartnerUnloadingRate(String(orig.deliveryPartnerUnloadingRate !== undefined ? orig.deliveryPartnerUnloadingRate : (partner?.unloadingRate || 0)));
      setEditCustomPartnerUnloadingRateType(orig.deliveryPartnerUnloadingRateType || partner?.unloadingRateType || "per brick");

      setIsLoadingCustomized(initialLoading > 0 && !orig.loadingWorkerId && !orig.loadingByDeliveryPartner);
      setIsUnloadingCustomized(initialUnloading > 0 && !orig.unloadingWorkerId && !orig.unloadingByDeliveryPartner);
      setIsShipmentCustomized(false);
      setEditItemSearch("");

      const itemsList = orig.items && orig.items.length > 0 ? orig.items : (orig.itemId ? [{
        itemId: orig.itemId,
        itemName: orig.itemName,
        quantity: orig.quantity,
        rate: orig.rate,
        rateType: orig.rateType || "piece",
        grossTotal: orig.grossTotal,
      }] : []);

      setEditOrderItems(itemsList.map((itm: any) => ({
        itemId: itm.itemId,
        itemName: itm.itemName || itm.name || "Item",
        quantity: Number(itm.quantity !== undefined ? itm.quantity : 1),
        rate: Number(itm.rate !== undefined ? itm.rate : (itm.unitPrice || 0)),
        rateType: itm.rateType || itm.unit || "piece",
        grossTotal: Number(itm.grossTotal !== undefined ? itm.grossTotal : (Number(itm.quantity || 1) * Number(itm.rate || itm.unitPrice || 0)))
      })));
    }

    setIsEditLedgerOpen(true);
  };

  // Auto-calculate shipment charge when delivery partner or distance or items change inside edit order modal
  React.useEffect(() => {
    if (!isEditLedgerOpen || !selectedEntry || selectedEntry.type !== "order") return;
    if (isShipmentCustomized) return;

    const orig = selectedEntry.original || {};
    const isUnchanged =
      editOrderDeliveryPartnerId === (orig.deliveryPartnerId || "") &&
      editOrderShipmentDistance === String(orig.shipmentDistance || 0) &&
      JSON.stringify(editOrderItems.map((i: any) => ({ id: i.itemId, q: i.quantity, r: i.rate }))) ===
      JSON.stringify(
        (orig.items || (orig.itemId ? [{ itemId: orig.itemId, quantity: orig.quantity, rate: orig.rate }] : [])).map((i: any) => ({ id: i.itemId, q: i.quantity, r: i.rate }))
      );

    if (isUnchanged && orig.shipmentCharge !== undefined) {
      return;
    }

    const partner = partners.find((p: any) => p.id === editOrderDeliveryPartnerId);
    if (!partner) {
      if (editOrderDeliveryPartnerId !== orig.deliveryPartnerId) {
        setEditOrderShipment("0");
      }
      return;
    }
    const rateType = partner.deliveryRateType || "fixed amount";
    const rateVal = parseFloat(partner.deliveryRate) || 0;
    const minRateVal = parseFloat(partner.minimumRate) || 0;

    let calculatedCharge = 0;
    if (rateType === "kilometre") {
      const dist = parseFloat(editOrderShipmentDistance) || 0;
      calculatedCharge = Math.max(dist * rateVal, minRateVal);
    } else if (rateType === "per brick") {
      const totalQty = editOrderItems.reduce(
        (sum, item) => sum + Number(item.quantity || 0),
        0,
      );
      calculatedCharge = Math.max(totalQty * rateVal, minRateVal);
    } else {
      // fixed amount
      calculatedCharge = Math.max(rateVal, minRateVal);
    }

    setEditOrderShipment(String(Math.round(calculatedCharge)));
  }, [
    editOrderDeliveryPartnerId,
    editOrderShipmentDistance,
    editOrderItems,
    partners,
    isEditLedgerOpen,
    isShipmentCustomized,
    selectedEntry,
  ]);

  const handleSaveEditLedger = async () => {
    if (!selectedEntry) return;
    setSavingEditLedger(true);

    try {
      if (selectedEntry.type === "payment") {
        const amt = roundCurrency(parseFloat(editPaymentAmt) || 0);
        const disc = roundCurrency(parseFloat(editPaymentDiscount) || 0);
        if (amt <= 0 && disc <= 0) {
          Alert.alert("Invalid Amount", "Please enter a valid payment amount or discount amount.");
          setSavingEditLedger(false);
          return;
        }

        const updatedData = {
          amountReceived: amt,
          discountAmount: disc,
          paymentMethod: editPaymentMethod,
          notes: editPaymentNotes.trim(),
          createdAt: editLedgerDate,
          collectorId: editPaymentCollectorId || null,
          collectorName: collectors.find((c: any) => c.id === editPaymentCollectorId)?.name || null,
        };

        const success = await editPayment(selectedEntry.id, updatedData, selectedEntry.original);
        if (success) {
          Alert.alert("Success", "Payment updated successfully.");
          setIsEditLedgerOpen(false);
        } else {
          Alert.alert("Error", "Failed to update payment.");
        }
      } else if (selectedEntry.type === "order") {
        const paidAmt = roundCurrency(parseFloat(editOrderPaidAmt) || 0);
        const shipment = roundCurrency(parseFloat(editOrderShipment) || 0);
        const extra = roundCurrency(parseFloat(editOrderExtra) || 0);
        const taxVal = roundCurrency(parseFloat(editOrderTax) || 0);

        if (paidAmt < 0 || shipment < 0 || extra < 0 || taxVal < 0) {
          Alert.alert("Invalid Amount", "Values must be greater than or equal to zero.");
          setSavingEditLedger(false);
          return;
        }

        if (editOrderItems.length === 0) {
          Alert.alert("Invalid Order", "Order must contain at least one item.");
          setSavingEditLedger(false);
          return;
        }

        const totalQty = editOrderItems.reduce((sum: number, itm: any) => sum + Number(itm.quantity || 0), 0);
        const parsedDeliveredQty = Math.max(0, Math.min(totalQty, Number(editOrderDeliveredQty) || 0));

        let finalStatus = editOrderStatus;
        if (parsedDeliveredQty >= totalQty && totalQty > 0 && editOrderStatus !== "cancelled") {
          finalStatus = "completed";
        } else if (parsedDeliveredQty > 0 && parsedDeliveredQty < totalQty && (editOrderStatus === "pending" || editOrderStatus === "completed")) {
          finalStatus = "in-transit";
        }

        const prevDeliveredQty = Number(selectedEntry.original?.deliveredQuantity || 0);
        let newDeliveries = selectedEntry.original?.deliveries || [];
        if (parsedDeliveredQty > prevDeliveredQty) {
          newDeliveries = [
            ...newDeliveries,
            {
              date: new Date(),
              quantity: parsedDeliveredQty - prevDeliveredQty,
              deliveryPartnerId: editOrderDeliveryPartnerId || null,
            }
          ];
        }

        const partner = partners.find((p: any) => p.id === editOrderDeliveryPartnerId);
        const deliveryPartnerName = partner ? partner.name : null;

        const loadingWorker = workers.find((w: any) => w.id === editOrderLoadingWorkerId);
        const loadingWorkerName = (editLoadingByPartner && partner?.hasLoading) ? null : (loadingWorker ? loadingWorker.name : null);

        let autoCalcLoading = 0;
        if (editLoadingByPartner && partner?.hasLoading) {
          const rateType = editCustomPartnerLoadingRateType || partner.loadingRateType || "per brick";
          const rate = parseFloat(editCustomPartnerLoadingRate) || parseFloat(partner.loadingRate) || 0;
          autoCalcLoading = rateType === "per brick" ? rate * totalQty : rate;
        } else if (loadingWorker) {
          autoCalcLoading = totalQty * Number(loadingWorker.loadingCost || 0);
        }
        const finalLoadingCharge = roundCurrency(isLoadingCustomized ? (parseFloat(editOrderLoadingCharge) || 0) : autoCalcLoading);

        const unloadingWorker = workers.find((w: any) => w.id === editOrderUnloadingWorkerId);
        const unloadingWorkerName = (editUnloadingByPartner && partner?.hasUnloading) ? null : (unloadingWorker ? unloadingWorker.name : null);

        let autoCalcUnloading = 0;
        if (editUnloadingByPartner && partner?.hasUnloading) {
          const rateType = editCustomPartnerUnloadingRateType || partner.unloadingRateType || "per brick";
          const rate = parseFloat(editCustomPartnerUnloadingRate) || parseFloat(partner.unloadingRate) || 0;
          autoCalcUnloading = rateType === "per brick" ? rate * totalQty : rate;
        } else if (unloadingWorker) {
          autoCalcUnloading = totalQty * Number(unloadingWorker.unloadingCost || 0);
        }
        const finalUnloadingCharge = roundCurrency(isUnloadingCustomized ? (parseFloat(editOrderUnloadingCharge) || 0) : autoCalcUnloading);

        const calculatedGrossTotal = roundCurrency(
          editOrderItems.reduce((sum, item) => sum + (Number(item.quantity || 0) * Number(item.rate || 0)), 0)
        );

        const subtotalBeforeDiscount = roundCurrency(
          calculatedGrossTotal + shipment + extra + taxVal + finalLoadingCharge + finalUnloadingCharge
        );

        const discountVal = roundCurrency(parseFloat(editOrderDiscount) || 0);
        let calculatedDiscount = 0;
        if (editOrderDiscountType === "percent") {
          calculatedDiscount = roundCurrency((subtotalBeforeDiscount * discountVal) / 100);
        } else if (editOrderDiscountType === "per_brick") {
          calculatedDiscount = roundCurrency(discountVal * totalQty);
        } else {
          calculatedDiscount = discountVal;
        }

        const newTotal = roundCurrency(Math.max(0, subtotalBeforeDiscount - calculatedDiscount));
        const newBalanceDue = roundCurrency(Math.max(0, newTotal - paidAmt));
        const excessAdv = roundCurrency(Math.max(0, paidAmt - newTotal));

        const primaryItem = editOrderItems[0];
        const trimmedOrderNotes = editOrderNotes.trim();

        const newOrderPayload = {
          ...selectedEntry.original,
          items: editOrderItems,
          itemId: primaryItem.itemId,
          itemName: primaryItem.itemName,
          quantity: primaryItem.quantity,
          rate: primaryItem.rate,
          rateType: primaryItem.rateType || "piece",
          grossTotal: calculatedGrossTotal,
          discount: discountVal,
          discountType: editOrderDiscountType,
          discountAmount: calculatedDiscount,
          notes: trimmedOrderNotes,
          description: trimmedOrderNotes,
          paymentMethod: editOrderPaymentMethod,
          paymentMode: editOrderPaymentMethod,
          paymentType: editOrderPaymentMethod,
          shipmentCharge: shipment,
          shipmentDistance: Number(editOrderShipmentDistance) || 0,
          deliveryRateType: partner?.deliveryRateType || "fixed amount",
          deliveryRate: Number(partner?.deliveryRate || 0),
          deliveryMinRate: Number(partner?.minimumRate || 0),
          extraAmount: extra,
          extraAmountDescription: editOrderExtraDesc.trim(),
          taxAmount: taxVal,
          tax: taxVal,
          gstAmount: taxVal,
          total: newTotal,
          paidAmount: paidAmt,
          amountPaid: paidAmt,
          advancePaid: paidAmt,
          balanceDue: newBalanceDue,
          advanceAmount: excessAdv,
          excessAdvance: excessAdv,
          status: finalStatus,
          deliveredQuantity: parsedDeliveredQty,
          deliveries: newDeliveries,
          deliveryDate: editOrderDeliveryDate || selectedEntry.original?.deliveryDate || null,
          createdAt: editLedgerDate,
          orderedDate: editLedgerDate,
          deliveryPartnerId: editOrderDeliveryPartnerId || null,
          deliveryPartnerName: deliveryPartnerName,
          collectorId: editOrderCollectorId || null,
          collectorName: collectors.find((c: any) => c.id === editOrderCollectorId)?.name || null,
          loadingByDeliveryPartner: !!(editLoadingByPartner && partner?.hasLoading),
          deliveryPartnerLoadingRate: (editLoadingByPartner && partner?.hasLoading) ? (parseFloat(editCustomPartnerLoadingRate) || 0) : 0,
          deliveryPartnerLoadingRateType: (editLoadingByPartner && partner?.hasLoading) ? editCustomPartnerLoadingRateType : "per brick",
          loadingWorkerId: (editLoadingByPartner && partner?.hasLoading) ? null : (editOrderLoadingWorkerId || null),
          loadingWorkerName: loadingWorkerName,
          loadingCharge: finalLoadingCharge,
          unloadingByDeliveryPartner: !!(editUnloadingByPartner && partner?.hasUnloading),
          deliveryPartnerUnloadingRate: (editUnloadingByPartner && partner?.hasUnloading) ? (parseFloat(editCustomPartnerUnloadingRate) || 0) : 0,
          deliveryPartnerUnloadingRateType: (editUnloadingByPartner && partner?.hasUnloading) ? editCustomPartnerUnloadingRateType : "per brick",
          unloadingWorkerId: (editUnloadingByPartner && partner?.hasUnloading) ? null : (editOrderUnloadingWorkerId || null),
          unloadingWorkerName: unloadingWorkerName,
          unloadingCharge: finalUnloadingCharge,
        };

        const success = await editOrder(selectedEntry.id, newOrderPayload, selectedEntry.original);
        if (success) {
          // Sync Customer Advance if excess advance occurred
          if (customer && customer.id && excessAdv > 0) {
            try {
              const customerRef = doc(db, "customers", customer.id);
              const customerSnap = await getDoc(customerRef);
              if (customerSnap.exists()) {
                const cData = customerSnap.data();
                const curBal = Number(cData.totalPending !== undefined ? cData.totalPending : (cData.balance || 0));
                const newBal = curBal < 0 ? curBal - excessAdv : -excessAdv;
                await updateDoc(customerRef, {
                  balance: newBal,
                  totalPending: newBal,
                  advanceAmount: Math.abs(newBal),
                  lastTransactionDate: new Date(),
                });
              }
            } catch (advErr) {
              console.error("Error updating customer advance on edit bill:", advErr);
            }
          }

          // Sync payments collection record for this order
          try {
            const paymentsRef = collection(db, "payments");
            const q = query(paymentsRef, where("orderId", "==", selectedEntry.id));
            const pSnap = await getDocsOfflineSafe(q);
            if (!pSnap.empty) {
              for (const docObj of pSnap.docs) {
                await updateDoc(docObj.ref, {
                  amountReceived: paidAmt,
                  advanceAmount: excessAdv,
                  paymentMethod: editOrderPaymentMethod,
                  paymentMode: editOrderPaymentMethod,
                  paymentType: editOrderPaymentMethod,
                  updatedAt: new Date(),
                });
              }
            } else if (paidAmt > 0 && customer && customer.id) {
              await addDoc(collection(db, "payments"), {
                customerId: customer.id,
                customerName: customer.name || "Customer",
                amountReceived: paidAmt,
                discountAmount: 0,
                advanceAmount: excessAdv,
                paymentMethod: editOrderPaymentMethod || "Cash",
                paymentMode: editOrderPaymentMethod || "Cash",
                paymentType: editOrderPaymentMethod || "Cash",
                notes: excessAdv > 0
                  ? `Bill payment (incl. ₹${excessAdv.toLocaleString("en-IN")} advance credited to profile)`
                  : `Payment for Bill #${selectedEntry.id.slice(-6).toUpperCase()}`,
                orderId: selectedEntry.id,
                createdAt: editLedgerDate,
                date: editLedgerDate,
                paymentDate: editLedgerDate,
              });
            }
          } catch (syncErr) {
            console.error("Error synchronizing payment record:", syncErr);
          }

          Alert.alert("Success", "Bill / Invoice updated successfully.");
          setIsEditLedgerOpen(false);
        } else {
          Alert.alert("Error", "Failed to update order.");
        }
      }
    } catch (err) {
      console.error(err);
      Alert.alert("Error", "An error occurred while saving changes.");
    } finally {
      setSavingEditLedger(false);
    }
  };

  const handleDeleteLedgerEntry = () => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to delete transactions.");
      return;
    }
    if (!selectedEntry) return;

    const entryTypeLabel = selectedEntry.type === "payment" ? "Payment" : "Bill / Invoice";

    Alert.alert(
      `Delete ${entryTypeLabel}`,
      `Are you sure you want to permanently delete this ${entryTypeLabel.toLowerCase()}? This action will automatically adjust the customer's pending balance.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            setSavingEditLedger(true);
            try {
              let success = false;
              if (selectedEntry.type === "payment") {
                success = await deletePayment(selectedEntry.id);
              } else if (selectedEntry.type === "order") {
                success = await deleteOrder(selectedEntry.id, selectedEntry.original);
              }

              if (success) {
                Alert.alert("Deleted", `${entryTypeLabel} has been deleted.`);
                setIsEditLedgerOpen(false);
              } else {
                Alert.alert("Error", `Failed to delete ${entryTypeLabel.toLowerCase()}.`);
              }
            } catch (err) {
              console.error(err);
              Alert.alert("Error", "An unexpected error occurred.");
            } finally {
              setSavingEditLedger(false);
            }
          }
        }
      ]
    );
  };

  // Custom Ledger Calendar Modal Component
  const renderLedgerCalendarPicker = () => {
    const isDelivery = calendarTarget === "delivery";
    const targetDate = isDelivery ? (editOrderDeliveryDate || new Date()) : editLedgerDate;
    const daysInMonth = new Date(targetDate.getFullYear(), targetDate.getMonth() + 1, 0).getDate();
    const firstDayIndex = new Date(targetDate.getFullYear(), targetDate.getMonth(), 1).getDay();
    const monthNames = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];

    const weeks = [];
    let days = [];
    for (let i = 0; i < firstDayIndex; i++) {
      days.push(<View key={`empty-${i}`} style={styles.calendarEmptyDay} />);
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const isSelected = targetDate.getDate() === d;
      days.push(
        <Pressable
          key={`day-${d}`}
          style={[styles.calendarDay, isSelected && styles.calendarSelectedDay]}
          onPress={() => {
            const newD = new Date(targetDate);
            newD.setDate(d);
            if (isDelivery) {
              setEditOrderDeliveryDate(newD);
            } else {
              setEditLedgerDate(newD);
            }
            setIsLedgerCalendarOpen(false);
          }}
        >
          <Text style={[styles.calendarDayText, isSelected && styles.calendarSelectedDayText]}>
            {d}
          </Text>
        </Pressable>
      );

      if (days.length === 7) {
        weeks.push(<View key={`week-${d}`} style={styles.calendarWeekRow}>{days}</View>);
        days = [];
      }
    }
    if (days.length > 0) {
      while (days.length < 7) {
        days.push(<View key={`empty-end-${days.length}`} style={styles.calendarEmptyDay} />);
      }
      weeks.push(<View key="week-end" style={styles.calendarWeekRow}>{days}</View>);
    }

    return (
      <Modal visible={isLedgerCalendarOpen} transparent animationType="fade" onRequestClose={() => setIsLedgerCalendarOpen(false)}>
        <KeyboardAvoidingView behavior="padding" style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}>
          <Pressable style={styles.modalOverlay} onPress={() => setIsLedgerCalendarOpen(false)} />
          <View style={[styles.calendarCard, { zIndex: 10 }]}>
            <View style={styles.calendarHeader}>
              <Pressable
                onPress={() => {
                  const prev = new Date(targetDate);
                  prev.setMonth(prev.getMonth() - 1);
                  if (isDelivery) setEditOrderDeliveryDate(prev);
                  else setEditLedgerDate(prev);
                }}
              >
                <MaterialIcons name="chevron-left" size={28} color={colors.accent.primary} />
              </Pressable>
              <View style={{ alignItems: "center" }}>
                <Text style={{ fontSize: 11, fontWeight: "600", color: colors.accent.primary }}>
                  {isDelivery ? "Delivery Date" : "Transaction Date"}
                </Text>
                <Text style={styles.calendarHeaderTitle}>
                  {monthNames[targetDate.getMonth()]} {targetDate.getFullYear()}
                </Text>
              </View>
              <Pressable
                onPress={() => {
                  const next = new Date(targetDate);
                  next.setMonth(next.getMonth() + 1);
                  if (isDelivery) setEditOrderDeliveryDate(next);
                  else setEditLedgerDate(next);
                }}
              >
                <MaterialIcons name="chevron-right" size={28} color={colors.accent.primary} />
              </Pressable>
            </View>

            <View style={styles.calendarWeekHeader}>
              {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((dayName) => (
                <Text key={dayName} style={styles.calendarWeekName}>{dayName}</Text>
              ))}
            </View>
            <View style={styles.calendarGrid}>{weeks}</View>

            <Pressable style={styles.calendarCloseBtn} onPress={() => setIsLedgerCalendarOpen(false)}>
              <Text style={styles.calendarCloseText}>Cancel</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  };

  const renderEditLedgerModal = () => {
    if (!selectedEntry) return null;

    return (
      <Modal
        visible={isEditLedgerOpen}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setIsEditLedgerOpen(false)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setIsEditLedgerOpen(false)} />
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                Edit {selectedEntry.type === "payment" ? "Payment" : "Bill / Invoice"}
              </Text>
              <Pressable style={styles.modalCloseBtn} onPress={() => setIsEditLedgerOpen(false)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={styles.label}>Transaction Date & Time *</Text>
              <Pressable
                style={styles.dateSelector}
                onPress={() => setIsLedgerCalendarOpen(true)}
              >
                <MaterialIcons name="calendar-today" size={18} color={colors.accent.primary} style={{ marginRight: 8 }} />
                <Text style={styles.dateSelectorText}>
                  {editLedgerDate.toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                  {" • "}
                  {editLedgerDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true })}
                </Text>
                <MaterialIcons name="edit" size={16} color={colors.text.muted} style={{ marginLeft: "auto" }} />
              </Pressable>

              {selectedEntry.type === "payment" ? (
                <View>
                  <Text style={styles.label}>Amount Received (₹)</Text>
                  <TextInput
                    value={editPaymentAmt}
                    onChangeText={setEditPaymentAmt}
                    keyboardType="numeric"
                    style={styles.input}
                    placeholder="Enter amount"
                    placeholderTextColor={colors.text.muted}
                  />

                  <Text style={styles.label}>Balance Payment Discount (₹)</Text>
                  <TextInput
                    value={editPaymentDiscount}
                    onChangeText={setEditPaymentDiscount}
                    keyboardType="numeric"
                    style={[styles.input, { borderColor: colors.accent.success + "80" }]}
                    placeholder="Enter discount amount on balance"
                    placeholderTextColor={colors.text.muted}
                  />

                  <Text style={styles.label}>Payment Method</Text>
                  <View style={styles.paymentMethodRow}>
                    {(editPaymentMethod && !PAYMENT_METHODS.includes(editPaymentMethod)
                      ? [...PAYMENT_METHODS, editPaymentMethod]
                      : PAYMENT_METHODS
                    ).map((method) => {
                      const active = editPaymentMethod === method;
                      return (
                        <Pressable
                          key={method}
                          style={[
                            styles.methodBtn,
                            active && styles.methodBtnActive,
                          ]}
                          onPress={() => setEditPaymentMethod(method)}
                        >
                          <Text style={[styles.methodBtnText, active && styles.methodBtnTextActive]}>
                            {method}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={styles.label}>Assign Money Collector</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 14 }}>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <Pressable
                        style={[
                          styles.partnerCard,
                          !editPaymentCollectorId && styles.partnerCardActive,
                        ]}
                        onPress={() => setEditPaymentCollectorId("")}
                      >
                        <Text style={[styles.partnerName, !editPaymentCollectorId && styles.partnerNameActive]}>
                          No Collector
                        </Text>
                      </Pressable>
                      {collectors.map((c: any) => {
                        const active = editPaymentCollectorId === c.id;
                        return (
                          <Pressable
                            key={c.id}
                            style={[styles.partnerCard, active && styles.partnerCardActive]}
                            onPress={() => setEditPaymentCollectorId(c.id)}
                          >
                            <Text style={[styles.partnerName, active && styles.partnerNameActive]}>
                              {c.name}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </ScrollView>

                  <Text style={styles.label}>Notes (Optional)</Text>
                  <TextInput
                    value={editPaymentNotes}
                    onChangeText={setEditPaymentNotes}
                    style={styles.input}
                    placeholder="Payment notes"
                    placeholderTextColor={colors.text.muted}
                  />
                </View>
              ) : (
                <View>
                  {/* Order Status Selector */}
                  <Text style={styles.label}>Order Status</Text>
                  <View style={{ flexDirection: "row", gap: 6, marginBottom: 14 }}>
                    {(["pending", "in-transit", "completed", "cancelled"] as const).map((st) => {
                      const active = editOrderStatus === st;
                      const statusColor =
                        st === "completed" ? colors.accent.success :
                          st === "in-transit" ? "#3B82F6" :
                            st === "cancelled" ? colors.accent.danger : "#F59E0B";
                      const statusIcon =
                        st === "completed" ? "check-circle" :
                          st === "in-transit" ? "local-shipping" :
                            st === "cancelled" ? "cancel" : "hourglass-empty";

                      return (
                        <Pressable
                          key={st}
                          style={{
                            flex: 1,
                            paddingVertical: 8,
                            paddingHorizontal: 4,
                            borderRadius: 8,
                            borderWidth: 1.5,
                            borderColor: active ? statusColor : colors.border.medium,
                            backgroundColor: active ? statusColor + "18" : colors.bg.card,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                          onPress={() => setEditOrderStatus(st)}
                        >
                          <MaterialIcons name={statusIcon} size={15} color={active ? statusColor : colors.text.muted} />
                          <Text style={{
                            fontSize: 10,
                            fontWeight: active ? "800" : "600",
                            color: active ? statusColor : colors.text.secondary,
                            textTransform: "capitalize",
                            marginTop: 2,
                          }}>
                            {st}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {/* Delivery Date Picker */}
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                    <Text style={styles.label}>Delivery Date</Text>
                    {editOrderDeliveryDate && (
                      <Pressable onPress={() => setEditOrderDeliveryDate(null)}>
                        <Text style={{ fontSize: 11, color: colors.accent.danger, fontWeight: "600" }}>Clear Date</Text>
                      </Pressable>
                    )}
                  </View>
                  <Pressable
                    style={styles.dateSelector}
                    onPress={() => {
                      setCalendarTarget("delivery");
                      setIsLedgerCalendarOpen(true);
                    }}
                  >
                    <MaterialIcons name="local-shipping" size={18} color={editOrderDeliveryDate ? colors.accent.primary : colors.text.muted} style={{ marginRight: 8 }} />
                    <Text style={[styles.dateSelectorText, !editOrderDeliveryDate && { color: colors.text.muted }]}>
                      {editOrderDeliveryDate ? editOrderDeliveryDate.toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      }) : "Not Set (Tap to choose delivery date)"}
                    </Text>
                    <MaterialIcons name="calendar-today" size={16} color={colors.text.muted} style={{ marginLeft: "auto" }} />
                  </Pressable>

                  {/* Delivered Quantity Control */}
                  {(() => {
                    const totalOrderQty = editOrderItems.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);
                    return (
                      <View style={{ marginBottom: 12 }}>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <Text style={styles.label}>Delivered Quantity ({totalOrderQty} total units)</Text>
                          <View style={{ flexDirection: "row", gap: 6 }}>
                            <Pressable
                              style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.bg.card, borderWidth: 1, borderColor: colors.border.subtle }}
                              onPress={() => setEditOrderDeliveredQty("0")}
                            >
                              <Text style={{ fontSize: 10, fontWeight: "700", color: colors.text.muted }}>0 (Undelivered)</Text>
                            </Pressable>
                            <Pressable
                              style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.accent.primary + "18", borderWidth: 1, borderColor: colors.accent.primary }}
                              onPress={() => setEditOrderDeliveredQty(String(totalOrderQty))}
                            >
                              <Text style={{ fontSize: 10, fontWeight: "700", color: colors.accent.primary }}>All ({totalOrderQty})</Text>
                            </Pressable>
                          </View>
                        </View>
                        <TextInput
                          value={editOrderDeliveredQty}
                          onChangeText={(t) => setEditOrderDeliveredQty(t.replace(/[^0-9]/g, ""))}
                          keyboardType="numeric"
                          style={styles.input}
                          placeholder="0"
                          placeholderTextColor={colors.text.muted}
                        />
                      </View>
                    );
                  })()}

                  {/* Order Products / Items List */}
                  <Text style={[styles.label, { color: colors.accent.primary, fontSize: 12, marginTop: 8 }]}>Order Products / Items</Text>

                  {/* Select Product to Add */}
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                    <Text style={styles.label}>Select Product to Add</Text>
                  </View>

                  {/* Search Bar for Products */}
                  <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: colors.bg.card, borderWidth: 1, borderColor: colors.border.medium, borderRadius: 8, paddingHorizontal: 8, height: 38, marginBottom: 8 }}>
                    <MaterialIcons name="search" size={16} color={colors.text.muted} style={{ marginRight: 6 }} />
                    <TextInput
                      value={editItemSearch}
                      onChangeText={setEditItemSearch}
                      placeholder="Search product name..."
                      placeholderTextColor={colors.text.muted}
                      style={{ flex: 1, fontSize: 13, color: colors.text.primary, padding: 0 }}
                    />
                    {editItemSearch.length > 0 && (
                      <Pressable onPress={() => setEditItemSearch("")}>
                        <MaterialIcons name="close" size={16} color={colors.text.muted} />
                      </Pressable>
                    )}
                  </View>

                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      {items
                        .filter((itm: any) => !editItemSearch.trim() || (itm.itemName || "").toLowerCase().includes(editItemSearch.toLowerCase().trim()))
                        .map((itm: any) => {
                          const active = selectedItemId === itm.id;
                          return (
                            <Pressable
                              key={itm.id}
                              style={[
                                styles.partnerCard,
                                active && styles.partnerCardActive,
                              ]}
                              onPress={() => handleSelectItemForEdit(itm.id)}
                            >
                              <Text style={[
                                styles.partnerName,
                                active && styles.partnerNameActive,
                                itm.status === "Inactive" && { color: colors.text.muted }
                              ]}>
                                {itm.itemName} {itm.status === "Inactive" ? "(Inactive)" : ""}
                              </Text>
                            </Pressable>
                          );
                        })}
                    </View>
                  </ScrollView>

                  {selectedItemId ? (
                    <View style={{ backgroundColor: colors.bg.primary, padding: 10, borderRadius: 10, marginBottom: 12, borderWidth: 1, borderColor: colors.border.subtle }}>
                      <View style={{ flexDirection: "row", gap: 10, marginBottom: 8 }}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.label}>Qty to Add</Text>
                          <TextInput
                            value={selectedItemQty}
                            onChangeText={setSelectedItemQty}
                            keyboardType="numeric"
                            style={styles.input}
                            placeholder="1"
                            placeholderTextColor={colors.text.muted}
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.label}>Rate per Unit (₹)</Text>
                          <TextInput
                            value={selectedItemRate}
                            onChangeText={setSelectedItemRate}
                            keyboardType="numeric"
                            style={styles.input}
                            placeholder="0"
                            placeholderTextColor={colors.text.muted}
                          />
                        </View>
                      </View>

                      <Pressable
                        style={{
                          backgroundColor: colors.accent.primary,
                          borderRadius: 8,
                          paddingVertical: 10,
                          alignItems: "center",
                          justifyContent: "center",
                          flexDirection: "row",
                          gap: 6
                        }}
                        onPress={handleAddItemToEdit}
                      >
                        <MaterialIcons name="add-shopping-cart" size={16} color="#FFFFFF" />
                        <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 13 }}>Add Product</Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {/* Added Order Items List with Inline Controls */}
                  <Text style={styles.label}>Order Items ({editOrderItems.length})</Text>
                  {editOrderItems.length > 0 ? (
                    <View style={{ gap: 10, marginBottom: 16 }}>
                      {editOrderItems.map((item, idx) => (
                        <View
                          key={idx}
                          style={{
                            padding: 12,
                            borderRadius: 12,
                            backgroundColor: colors.bg.primary,
                            borderWidth: 1,
                            borderColor: colors.border.subtle,
                            gap: 8,
                          }}
                        >
                          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                            <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text.primary }}>
                              {item.itemName}
                            </Text>
                            <Pressable onPress={() => handleRemoveItemFromEdit(idx)} hitSlop={8}>
                              <MaterialIcons name="delete" size={18} color={colors.accent.danger} />
                            </Pressable>
                          </View>

                          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                            {/* Qty +/- Controls */}
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                              <Text style={{ fontSize: 11, fontWeight: "600", color: colors.text.muted, marginRight: 2 }}>Qty:</Text>
                              <Pressable
                                style={{ padding: 4, borderRadius: 6, backgroundColor: colors.accent.primary + "15" }}
                                onPress={() => handleIncrementEditItemQty(idx, -1)}
                              >
                                <MaterialIcons name="remove" size={14} color={colors.accent.primary} />
                              </Pressable>
                              <TextInput
                                value={String(item.quantity)}
                                onChangeText={(v) => handleUpdateEditItemQty(idx, v)}
                                keyboardType="numeric"
                                style={[styles.input, { width: 52, textAlign: "center", marginBottom: 0, paddingVertical: 2, paddingHorizontal: 4, fontSize: 13, height: 32 }]}
                              />
                              <Pressable
                                style={{ padding: 4, borderRadius: 6, backgroundColor: colors.accent.primary + "15" }}
                                onPress={() => handleIncrementEditItemQty(idx, 1)}
                              >
                                <MaterialIcons name="add" size={14} color={colors.accent.primary} />
                              </Pressable>
                            </View>

                            {/* Rate Input */}
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                              <Text style={{ fontSize: 11, fontWeight: "600", color: colors.text.muted }}>Rate (₹):</Text>
                              <TextInput
                                value={String(item.rate)}
                                onChangeText={(v) => handleUpdateEditItemRate(idx, v)}
                                keyboardType="numeric"
                                style={[styles.input, { width: 65, textAlign: "center", marginBottom: 0, paddingVertical: 2, paddingHorizontal: 4, fontSize: 13, height: 32 }]}
                              />
                            </View>

                            {/* Item Subtotal */}
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                              <Text style={{ fontSize: 11, color: colors.text.muted }}>Total: </Text>
                              <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text.primary }}>
                                ₹{(item.grossTotal || item.quantity * item.rate).toLocaleString("en-IN")}
                              </Text>
                            </View>
                          </View>
                        </View>
                      ))}
                    </View>
                  ) : null}

                  <View style={{ height: 1, backgroundColor: colors.border.subtle, marginVertical: 10 }} />

                  {/* Delivery Partner & Shipment */}
                  <Text style={styles.label}>Assign Delivery Partner</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <Pressable
                        style={[styles.partnerCard, !editOrderDeliveryPartnerId && styles.partnerCardActive]}
                        onPress={() => {
                          setEditOrderDeliveryPartnerId("");
                          setEditLoadingByPartner(false);
                          setEditUnloadingByPartner(false);
                        }}
                      >
                        <Text style={[styles.partnerName, !editOrderDeliveryPartnerId && styles.partnerNameActive]}>
                          No Delivery (Self Pickup)
                        </Text>
                      </Pressable>
                      {sortedDeliveryPartners.map((p: any) => {
                        const active = editOrderDeliveryPartnerId === p.id;
                        return (
                          <Pressable
                            key={`partner-${p.id}`}
                            style={[
                              styles.partnerCard,
                              active && styles.partnerCardActive,
                              p.isFavorite && !active && { backgroundColor: "#fef3c7", borderColor: "#fde047" },
                            ]}
                            onPress={() => setEditOrderDeliveryPartnerId(p.id)}
                          >
                            <Text style={[
                              styles.partnerName,
                              active && styles.partnerNameActive,
                              p.isFavorite && !active && { color: "#d97706" },
                            ]}>
                              {p.isFavorite ? "⭐ " : ""}{p.name} ({p.vehicleType || "Driver"})
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </ScrollView>

                  <View style={{ flexDirection: "row", gap: 10, marginBottom: 12 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.label}>Distance (km)</Text>
                      <TextInput
                        value={editOrderShipmentDistance}
                        onChangeText={(t) => {
                          setIsShipmentCustomized(false);
                          setEditOrderShipmentDistance(t);
                        }}
                        keyboardType="numeric"
                        style={[styles.input, { marginBottom: 0 }]}
                        placeholder="0"
                        placeholderTextColor={colors.text.muted}
                      />
                    </View>
                    <View style={{ flex: 1.2 }}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                        <Text style={styles.label}>Shipment (₹)</Text>
                        {isShipmentCustomized && (
                          <Pressable onPress={() => setIsShipmentCustomized(false)}>
                            <Text style={{ fontSize: 9, color: colors.accent.primary, fontWeight: "700" }}>Reset Auto</Text>
                          </Pressable>
                        )}
                      </View>
                      <TextInput
                        value={editOrderShipment}
                        onChangeText={(t) => {
                          setIsShipmentCustomized(true);
                          setEditOrderShipment(t);
                        }}
                        keyboardType="numeric"
                        style={[styles.input, { marginBottom: 0 }, isShipmentCustomized && { borderColor: colors.accent.primary }]}
                        placeholder="0"
                        placeholderTextColor={colors.text.muted}
                      />
                    </View>
                  </View>

                  {/* Loading Charges */}
                  <View style={{ backgroundColor: colors.bg.primary, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border.subtle, marginBottom: 12 }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text.primary, marginBottom: 8 }}>Loading Service</Text>

                    {(() => {
                      const selectedPartner = partners.find((p: any) => p.id === editOrderDeliveryPartnerId);
                      const partnerCanLoad = !!selectedPartner?.hasLoading;

                      return (
                        <View style={{ flexDirection: "row", gap: 6, marginBottom: 8 }}>
                          <Pressable
                            style={{
                              flex: 1,
                              paddingVertical: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: (!editLoadingByPartner && !editOrderLoadingWorkerId && !isLoadingCustomized) ? colors.accent.primary : colors.border.medium,
                              backgroundColor: (!editLoadingByPartner && !editOrderLoadingWorkerId && !isLoadingCustomized) ? colors.accent.primary + "18" : colors.bg.card,
                              alignItems: "center",
                            }}
                            onPress={() => {
                              setEditLoadingByPartner(false);
                              setEditOrderLoadingWorkerId("");
                              setIsLoadingCustomized(false);
                              setEditOrderLoadingCharge("0");
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: (!editLoadingByPartner && !editOrderLoadingWorkerId && !isLoadingCustomized) ? colors.accent.primary : colors.text.secondary }}>None</Text>
                          </Pressable>

                          <Pressable
                            style={{
                              flex: 1,
                              paddingVertical: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: (!editLoadingByPartner && !!editOrderLoadingWorkerId && !isLoadingCustomized) ? colors.accent.primary : colors.border.medium,
                              backgroundColor: (!editLoadingByPartner && !!editOrderLoadingWorkerId && !isLoadingCustomized) ? colors.accent.primary + "18" : colors.bg.card,
                              alignItems: "center",
                            }}
                            onPress={() => {
                              setEditLoadingByPartner(false);
                              setIsLoadingCustomized(false);
                              if (!editOrderLoadingWorkerId && workers.length > 0) {
                                setEditOrderLoadingWorkerId(workers[0].id);
                              }
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: (!editLoadingByPartner && !!editOrderLoadingWorkerId && !isLoadingCustomized) ? colors.accent.primary : colors.text.secondary }}>Worker</Text>
                          </Pressable>

                          {partnerCanLoad && (
                            <Pressable
                              style={{
                                flex: 1.2,
                                paddingVertical: 6,
                                borderRadius: 6,
                                borderWidth: 1,
                                borderColor: editLoadingByPartner ? colors.accent.primary : colors.border.medium,
                                backgroundColor: editLoadingByPartner ? colors.accent.primary + "18" : colors.bg.card,
                                alignItems: "center",
                              }}
                              onPress={() => {
                                setEditLoadingByPartner(true);
                                setEditOrderLoadingWorkerId("");
                                setIsLoadingCustomized(false);
                              }}
                            >
                              <Text style={{ fontSize: 11, fontWeight: "700", color: editLoadingByPartner ? colors.accent.primary : colors.text.secondary }}>Partner</Text>
                            </Pressable>
                          )}

                          <Pressable
                            style={{
                              flex: 1,
                              paddingVertical: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: isLoadingCustomized ? colors.accent.primary : colors.border.medium,
                              backgroundColor: isLoadingCustomized ? colors.accent.primary + "18" : colors.bg.card,
                              alignItems: "center",
                            }}
                            onPress={() => {
                              setIsLoadingCustomized(true);
                              setEditLoadingByPartner(false);
                              setEditOrderLoadingWorkerId("");
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: isLoadingCustomized ? colors.accent.primary : colors.text.secondary }}>Custom ₹</Text>
                          </Pressable>
                        </View>
                      );
                    })()}

                    {!editLoadingByPartner && !!editOrderLoadingWorkerId && !isLoadingCustomized && (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                          {workers.filter((w: any) => w.status === "Active").map((w: any) => {
                            const active = editOrderLoadingWorkerId === w.id;
                            return (
                              <Pressable
                                key={`edit-load-${w.id}`}
                                style={[styles.partnerCard, active && styles.partnerCardActive]}
                                onPress={() => setEditOrderLoadingWorkerId(w.id)}
                              >
                                <Text style={[styles.partnerName, active && styles.partnerNameActive]}>
                                  {w.name} (₹{w.loadingCost || 0}/pc)
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </ScrollView>
                    )}

                    {editLoadingByPartner && (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 }}>
                        <Text style={{ fontSize: 11, color: colors.text.secondary }}>Partner Loading Rate:</Text>
                        <TextInput
                          value={editCustomPartnerLoadingRate}
                          onChangeText={setEditCustomPartnerLoadingRate}
                          keyboardType="numeric"
                          style={[styles.input, { width: 70, height: 34, marginBottom: 0 }]}
                          placeholder="0"
                        />
                        <Text style={{ fontSize: 11, color: colors.text.muted }}>₹ / {editCustomPartnerLoadingRateType}</Text>
                      </View>
                    )}

                    {isLoadingCustomized && (
                      <View style={{ marginTop: 6 }}>
                        <Text style={{ fontSize: 10, color: colors.text.muted, marginBottom: 2 }}>Custom Loading Charge Amount (₹)</Text>
                        <TextInput
                          value={editOrderLoadingCharge}
                          onChangeText={setEditOrderLoadingCharge}
                          keyboardType="numeric"
                          style={[styles.input, { marginBottom: 0 }]}
                          placeholder="0"
                          placeholderTextColor={colors.text.muted}
                        />
                      </View>
                    )}
                  </View>

                  {/* Unloading Charges */}
                  <View style={{ backgroundColor: colors.bg.primary, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border.subtle, marginBottom: 12 }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text.primary, marginBottom: 8 }}>Unloading Service</Text>

                    {(() => {
                      const selectedPartner = partners.find((p: any) => p.id === editOrderDeliveryPartnerId);
                      const partnerCanUnload = !!selectedPartner?.hasUnloading;

                      return (
                        <View style={{ flexDirection: "row", gap: 6, marginBottom: 8 }}>
                          <Pressable
                            style={{
                              flex: 1,
                              paddingVertical: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: (!editUnloadingByPartner && !editOrderUnloadingWorkerId && !isUnloadingCustomized) ? colors.accent.primary : colors.border.medium,
                              backgroundColor: (!editUnloadingByPartner && !editOrderUnloadingWorkerId && !isUnloadingCustomized) ? colors.accent.primary + "18" : colors.bg.card,
                              alignItems: "center",
                            }}
                            onPress={() => {
                              setEditUnloadingByPartner(false);
                              setEditOrderUnloadingWorkerId("");
                              setIsUnloadingCustomized(false);
                              setEditOrderUnloadingCharge("0");
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: (!editUnloadingByPartner && !editOrderUnloadingWorkerId && !isUnloadingCustomized) ? colors.accent.primary : colors.text.secondary }}>None</Text>
                          </Pressable>

                          <Pressable
                            style={{
                              flex: 1,
                              paddingVertical: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: (!editUnloadingByPartner && !!editOrderUnloadingWorkerId && !isUnloadingCustomized) ? colors.accent.primary : colors.border.medium,
                              backgroundColor: (!editUnloadingByPartner && !!editOrderUnloadingWorkerId && !isUnloadingCustomized) ? colors.accent.primary + "18" : colors.bg.card,
                              alignItems: "center",
                            }}
                            onPress={() => {
                              setEditUnloadingByPartner(false);
                              setIsUnloadingCustomized(false);
                              if (!editOrderUnloadingWorkerId && workers.length > 0) {
                                setEditOrderUnloadingWorkerId(workers[0].id);
                              }
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: (!editUnloadingByPartner && !!editOrderUnloadingWorkerId && !isUnloadingCustomized) ? colors.accent.primary : colors.text.secondary }}>Worker</Text>
                          </Pressable>

                          {partnerCanUnload && (
                            <Pressable
                              style={{
                                flex: 1.2,
                                paddingVertical: 6,
                                borderRadius: 6,
                                borderWidth: 1,
                                borderColor: editUnloadingByPartner ? colors.accent.primary : colors.border.medium,
                                backgroundColor: editUnloadingByPartner ? colors.accent.primary + "18" : colors.bg.card,
                                alignItems: "center",
                              }}
                              onPress={() => {
                                setEditUnloadingByPartner(true);
                                setEditOrderUnloadingWorkerId("");
                                setIsUnloadingCustomized(false);
                              }}
                            >
                              <Text style={{ fontSize: 11, fontWeight: "700", color: editUnloadingByPartner ? colors.accent.primary : colors.text.secondary }}>Partner</Text>
                            </Pressable>
                          )}

                          <Pressable
                            style={{
                              flex: 1,
                              paddingVertical: 6,
                              borderRadius: 6,
                              borderWidth: 1,
                              borderColor: isUnloadingCustomized ? colors.accent.primary : colors.border.medium,
                              backgroundColor: isUnloadingCustomized ? colors.accent.primary + "18" : colors.bg.card,
                              alignItems: "center",
                            }}
                            onPress={() => {
                              setIsUnloadingCustomized(true);
                              setEditUnloadingByPartner(false);
                              setEditOrderUnloadingWorkerId("");
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: "700", color: isUnloadingCustomized ? colors.accent.primary : colors.text.secondary }}>Custom ₹</Text>
                          </Pressable>
                        </View>
                      );
                    })()}

                    {!editUnloadingByPartner && !!editOrderUnloadingWorkerId && !isUnloadingCustomized && (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
                          {workers.filter((w: any) => w.status === "Active").map((w: any) => {
                            const active = editOrderUnloadingWorkerId === w.id;
                            return (
                              <Pressable
                                key={`edit-unload-${w.id}`}
                                style={[styles.partnerCard, active && styles.partnerCardActive]}
                                onPress={() => setEditOrderUnloadingWorkerId(w.id)}
                              >
                                <Text style={[styles.partnerName, active && styles.partnerNameActive]}>
                                  {w.name} (₹{w.unloadingCost || 0}/pc)
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </ScrollView>
                    )}

                    {editUnloadingByPartner && (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 }}>
                        <Text style={{ fontSize: 11, color: colors.text.secondary }}>Partner Unloading Rate:</Text>
                        <TextInput
                          value={editCustomPartnerUnloadingRate}
                          onChangeText={setEditCustomPartnerUnloadingRate}
                          keyboardType="numeric"
                          style={[styles.input, { width: 70, height: 34, marginBottom: 0 }]}
                          placeholder="0"
                        />
                        <Text style={{ fontSize: 11, color: colors.text.muted }}>₹ / {editCustomPartnerUnloadingRateType}</Text>
                      </View>
                    )}

                    {isUnloadingCustomized && (
                      <View style={{ marginTop: 6 }}>
                        <Text style={{ fontSize: 10, color: colors.text.muted, marginBottom: 2 }}>Custom Unloading Charge Amount (₹)</Text>
                        <TextInput
                          value={editOrderUnloadingCharge}
                          onChangeText={setEditOrderUnloadingCharge}
                          keyboardType="numeric"
                          style={[styles.input, { marginBottom: 0 }]}
                          placeholder="0"
                          placeholderTextColor={colors.text.muted}
                        />
                      </View>
                    )}
                  </View>

                  {/* Extra Charges & Tax / GST */}
                  <View style={{ flexDirection: "row", gap: 10, marginBottom: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.label}>Extra Amount (₹)</Text>
                      <TextInput
                        value={editOrderExtra}
                        onChangeText={setEditOrderExtra}
                        keyboardType="numeric"
                        style={[styles.input, { marginBottom: 0 }]}
                        placeholder="0"
                        placeholderTextColor={colors.text.muted}
                      />
                    </View>
                    <View style={{ flex: 1.2 }}>
                      <Text style={styles.label}>Extra Description</Text>
                      <TextInput
                        value={editOrderExtraDesc}
                        onChangeText={setEditOrderExtraDesc}
                        style={[styles.input, { marginBottom: 0 }]}
                        placeholder="e.g. Packaging, Toll"
                        placeholderTextColor={colors.text.muted}
                      />
                    </View>
                  </View>

                  <View style={{ marginBottom: 12 }}>
                    <Text style={styles.label}>Tax / GST Amount (₹)</Text>
                    <TextInput
                      value={editOrderTax}
                      onChangeText={setEditOrderTax}
                      keyboardType="numeric"
                      style={styles.input}
                      placeholder="0"
                      placeholderTextColor={colors.text.muted}
                    />
                  </View>

                  {/* Discount Section */}
                  <Text style={styles.label}>Discount (Optional)</Text>
                  <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>
                    <TextInput
                      value={editOrderDiscount}
                      onChangeText={setEditOrderDiscount}
                      keyboardType="numeric"
                      style={[styles.input, { flex: 1, marginBottom: 0 }]}
                      placeholder="0"
                      placeholderTextColor={colors.text.muted}
                    />
                    <View style={{ flexDirection: "row", borderRadius: 8, borderWidth: 1, borderColor: colors.border.medium, overflow: "hidden" }}>
                      <Pressable
                        style={{ paddingHorizontal: 10, paddingVertical: 10, backgroundColor: editOrderDiscountType === "amount" ? colors.accent.primary : colors.bg.card, justifyContent: "center" }}
                        onPress={() => setEditOrderDiscountType("amount")}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "700", color: editOrderDiscountType === "amount" ? "#FFF" : colors.text.primary }}>₹ Flat</Text>
                      </Pressable>
                      <Pressable
                        style={{ paddingHorizontal: 10, paddingVertical: 10, backgroundColor: editOrderDiscountType === "percent" ? colors.accent.primary : colors.bg.card, justifyContent: "center" }}
                        onPress={() => setEditOrderDiscountType("percent")}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "700", color: editOrderDiscountType === "percent" ? "#FFF" : colors.text.primary }}>% Percent</Text>
                      </Pressable>
                      <Pressable
                        style={{ paddingHorizontal: 10, paddingVertical: 10, backgroundColor: editOrderDiscountType === "per_brick" ? colors.accent.primary : colors.bg.card, justifyContent: "center" }}
                        onPress={() => setEditOrderDiscountType("per_brick")}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "700", color: editOrderDiscountType === "per_brick" ? "#FFF" : colors.text.primary }}>₹/Unit</Text>
                      </Pressable>
                    </View>
                  </View>

                  {/* Payment Details & Quick-Fill Helpers */}
                  {(() => {
                    const liveGross = editOrderItems.reduce((s, itm) => s + (Number(itm.quantity || 0) * Number(itm.rate || 0)), 0);
                    const liveShipment = parseFloat(editOrderShipment) || 0;
                    const liveExtra = parseFloat(editOrderExtra) || 0;
                    const liveTax = parseFloat(editOrderTax) || 0;
                    const liveTotalQty = editOrderItems.reduce((s, itm) => s + Number(itm.quantity || 0), 0);

                    const partner = partners.find((p: any) => p.id === editOrderDeliveryPartnerId);
                    const lWorker = workers.find((w: any) => w.id === editOrderLoadingWorkerId);
                    let liveLoad = 0;
                    if (editLoadingByPartner && partner?.hasLoading) {
                      const rType = editCustomPartnerLoadingRateType || partner.loadingRateType || "per brick";
                      const rVal = parseFloat(editCustomPartnerLoadingRate) || parseFloat(partner.loadingRate) || 0;
                      liveLoad = rType === "per brick" ? rVal * liveTotalQty : rVal;
                    } else if (lWorker) {
                      liveLoad = liveTotalQty * Number(lWorker.loadingCost || 0);
                    }
                    const finalL = isLoadingCustomized ? (parseFloat(editOrderLoadingCharge) || 0) : liveLoad;

                    const uWorker = workers.find((w: any) => w.id === editOrderUnloadingWorkerId);
                    let liveUnload = 0;
                    if (editUnloadingByPartner && partner?.hasUnloading) {
                      const rType = editCustomPartnerUnloadingRateType || partner.unloadingRateType || "per brick";
                      const rVal = parseFloat(editCustomPartnerUnloadingRate) || parseFloat(partner.unloadingRate) || 0;
                      liveUnload = rType === "per brick" ? rVal * liveTotalQty : rVal;
                    } else if (uWorker) {
                      liveUnload = liveTotalQty * Number(uWorker.unloadingCost || 0);
                    }
                    const finalU = isUnloadingCustomized ? (parseFloat(editOrderUnloadingCharge) || 0) : liveUnload;

                    const subtotalBeforeDisc = liveGross + liveShipment + liveExtra + liveTax + finalL + finalU;
                    const dVal = parseFloat(editOrderDiscount) || 0;
                    let calcD = editOrderDiscountType === "percent" ? (subtotalBeforeDisc * dVal) / 100 : editOrderDiscountType === "per_brick" ? dVal * liveTotalQty : dVal;
                    const quickNet = Math.max(0, subtotalBeforeDisc - calcD);

                    return (
                      <View>
                        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                          <Text style={styles.label}>Amount Paid (₹)</Text>
                          <View style={{ flexDirection: "row", gap: 6 }}>
                            <Pressable
                              style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.bg.card, borderWidth: 1, borderColor: colors.border.subtle }}
                              onPress={() => setEditOrderPaidAmt("0")}
                            >
                              <Text style={{ fontSize: 10, fontWeight: "700", color: colors.text.muted }}>₹0 (Unpaid)</Text>
                            </Pressable>
                            <Pressable
                              style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.accent.success + "18", borderWidth: 1, borderColor: colors.accent.success }}
                              onPress={() => setEditOrderPaidAmt(String(quickNet))}
                            >
                              <Text style={{ fontSize: 10, fontWeight: "700", color: colors.accent.success }}>Full Paid (₹{quickNet.toLocaleString("en-IN")})</Text>
                            </Pressable>
                          </View>
                        </View>
                        <TextInput
                          value={editOrderPaidAmt}
                          onChangeText={setEditOrderPaidAmt}
                          keyboardType="numeric"
                          style={styles.input}
                          placeholder="0"
                          placeholderTextColor={colors.text.muted}
                        />
                      </View>
                    );
                  })()}

                  <Text style={styles.label}>Payment Method for Amount Paid</Text>
                  <View style={[styles.paymentMethodRow, { marginBottom: 12 }]}>
                    {(editOrderPaymentMethod && !PAYMENT_METHODS.includes(editOrderPaymentMethod)
                      ? [...PAYMENT_METHODS, editOrderPaymentMethod]
                      : PAYMENT_METHODS
                    ).map((m) => {
                      const active = editOrderPaymentMethod === m;
                      return (
                        <Pressable
                          key={m}
                          style={[styles.methodBtn, active && styles.methodBtnActive]}
                          onPress={() => setEditOrderPaymentMethod(m)}
                        >
                          <Text style={[styles.methodBtnText, active && styles.methodBtnTextActive]}>
                            {m}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Text style={styles.label}>Assign Money Collector</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                    <View style={{ flexDirection: "row", gap: 8 }}>
                      <Pressable
                        style={[styles.partnerCard, !editOrderCollectorId && styles.partnerCardActive]}
                        onPress={() => setEditOrderCollectorId("")}
                      >
                        <Text style={[styles.partnerName, !editOrderCollectorId && styles.partnerNameActive]}>
                          No Collector
                        </Text>
                      </Pressable>
                      {collectors.map((c: any) => {
                        const active = editOrderCollectorId === c.id;
                        return (
                          <Pressable
                            key={`edit-col-${c.id}`}
                            style={[styles.partnerCard, active && styles.partnerCardActive]}
                            onPress={() => setEditOrderCollectorId(c.id)}
                          >
                            <Text style={[styles.partnerName, active && styles.partnerNameActive]}>
                              {c.name}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </ScrollView>

                  <Text style={styles.label}>Bill Notes / Terms</Text>
                  <TextInput
                    value={editOrderNotes}
                    onChangeText={setEditOrderNotes}
                    style={styles.input}
                    placeholder="Billing terms, delivery instructions..."
                    placeholderTextColor={colors.text.muted}
                  />

                  {/* Live Order Billing Breakdown & Customer Profile Impact */}
                  {(() => {
                    const grossTotal = editOrderItems.reduce((sum, item) => sum + (Number(item.quantity || 0) * Number(item.rate || 0)), 0);
                    const shipment = parseFloat(editOrderShipment) || 0;
                    const extra = parseFloat(editOrderExtra) || 0;
                    const taxVal = parseFloat(editOrderTax) || 0;
                    const paidAmt = parseFloat(editOrderPaidAmt) || 0;
                    const totalQty = editOrderItems.reduce((sum: number, itm: any) => sum + Number(itm.quantity || 0), 0);

                    const partner = partners.find((p: any) => p.id === editOrderDeliveryPartnerId);

                    // Loading calculation
                    const loadingWorker = workers.find((w: any) => w.id === editOrderLoadingWorkerId);
                    let autoCalcLoading = 0;
                    let loadingLabel = "None";
                    if (editLoadingByPartner && partner?.hasLoading) {
                      const rateType = editCustomPartnerLoadingRateType || partner.loadingRateType || "per brick";
                      const rate = parseFloat(editCustomPartnerLoadingRate) || parseFloat(partner.loadingRate) || 0;
                      autoCalcLoading = rateType === "per brick" ? rate * totalQty : rate;
                      loadingLabel = `Partner (${partner.name})`;
                    } else if (loadingWorker) {
                      autoCalcLoading = totalQty * Number(loadingWorker.loadingCost || 0);
                      loadingLabel = `Worker (${loadingWorker.name})`;
                    }
                    const finalLoadingCharge = isLoadingCustomized ? (parseFloat(editOrderLoadingCharge) || 0) : autoCalcLoading;
                    if (isLoadingCustomized && finalLoadingCharge > 0) loadingLabel = "Custom";

                    // Unloading calculation
                    const unloadingWorker = workers.find((w: any) => w.id === editOrderUnloadingWorkerId);
                    let autoCalcUnloading = 0;
                    let unloadingLabel = "None";
                    if (editUnloadingByPartner && partner?.hasUnloading) {
                      const rateType = editCustomPartnerUnloadingRateType || partner.unloadingRateType || "per brick";
                      const rate = parseFloat(editCustomPartnerUnloadingRate) || parseFloat(partner.unloadingRate) || 0;
                      autoCalcUnloading = rateType === "per brick" ? rate * totalQty : rate;
                      unloadingLabel = `Partner (${partner.name})`;
                    } else if (unloadingWorker) {
                      autoCalcUnloading = totalQty * Number(unloadingWorker.unloadingCost || 0);
                      unloadingLabel = `Worker (${unloadingWorker.name})`;
                    }
                    const finalUnloadingCharge = isUnloadingCustomized ? (parseFloat(editOrderUnloadingCharge) || 0) : autoCalcUnloading;
                    if (isUnloadingCustomized && finalUnloadingCharge > 0) unloadingLabel = "Custom";

                    // Subtotal before discount
                    const subtotalBeforeDiscount = grossTotal + shipment + extra + taxVal + finalLoadingCharge + finalUnloadingCharge;

                    // Discount calculation matching backend formula
                    const discountVal = parseFloat(editOrderDiscount) || 0;
                    let calculatedDiscount = 0;
                    if (editOrderDiscountType === "percent") {
                      calculatedDiscount = (subtotalBeforeDiscount * discountVal) / 100;
                    } else if (editOrderDiscountType === "per_brick") {
                      calculatedDiscount = discountVal * totalQty;
                    } else {
                      calculatedDiscount = discountVal;
                    }

                    const netTotal = Math.max(0, subtotalBeforeDiscount - calculatedDiscount);
                    const netBalanceDue = Math.max(0, netTotal - paidAmt);
                    const excessAdvance = Math.max(0, paidAmt - netTotal);

                    // Financial balance impact preview on Customer Profile
                    const currentCustomerPending = Number(customer?.totalPending !== undefined ? customer.totalPending : (customer?.balance || 0));
                    const origTotal = Number(selectedEntry.original?.total || 0);
                    const origPaid = Number(selectedEntry.original?.paidAmount !== undefined ? selectedEntry.original.paidAmount : (selectedEntry.original?.amountPaid || 0));
                    const origWasCancelled = selectedEntry.original?.status === "cancelled";
                    const origBalChange = origWasCancelled ? 0 : (origPaid > origTotal ? -(origPaid - origTotal) : (origTotal - origPaid));
                    const newBalChange = editOrderStatus === "cancelled" ? 0 : (excessAdvance > 0 ? -excessAdvance : netBalanceDue);
                    const estimatedCustomerPending = currentCustomerPending - origBalChange + newBalChange;

                    return (
                      <View style={{ backgroundColor: colors.bg.primary, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colors.border.subtle, marginVertical: 14 }}>
                        <Text style={{ fontSize: 13, fontWeight: "800", color: colors.text.primary, marginBottom: 8 }}>
                          Live Order Billing Breakdown
                        </Text>

                        <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                          <Text style={{ fontSize: 12, color: colors.text.muted }}>Items Gross Subtotal ({totalQty} units)</Text>
                          <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>₹{grossTotal.toLocaleString("en-IN")}</Text>
                        </View>

                        {finalLoadingCharge > 0 && (
                          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                            <Text style={{ fontSize: 12, color: colors.text.muted }}>Loading Service ({loadingLabel})</Text>
                            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>+ ₹{finalLoadingCharge.toLocaleString("en-IN")}</Text>
                          </View>
                        )}

                        {finalUnloadingCharge > 0 && (
                          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                            <Text style={{ fontSize: 12, color: colors.text.muted }}>Unloading Service ({unloadingLabel})</Text>
                            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>+ ₹{finalUnloadingCharge.toLocaleString("en-IN")}</Text>
                          </View>
                        )}

                        {shipment > 0 && (
                          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                            <Text style={{ fontSize: 12, color: colors.text.muted }}>Shipment ({partner ? partner.name : "Custom"})</Text>
                            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>+ ₹{shipment.toLocaleString("en-IN")}</Text>
                          </View>
                        )}

                        {extra > 0 && (
                          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                            <Text style={{ fontSize: 12, color: colors.text.muted }}>Extra Charges ({editOrderExtraDesc || "Other"})</Text>
                            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>+ ₹{extra.toLocaleString("en-IN")}</Text>
                          </View>
                        )}

                        {taxVal > 0 && (
                          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                            <Text style={{ fontSize: 12, color: colors.text.muted }}>Tax / GST</Text>
                            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>+ ₹{taxVal.toLocaleString("en-IN")}</Text>
                          </View>
                        )}

                        <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4, paddingTop: 3 }}>
                          <Text style={{ fontSize: 12, color: colors.text.muted }}>Subtotal before Discount</Text>
                          <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>₹{subtotalBeforeDiscount.toLocaleString("en-IN")}</Text>
                        </View>

                        {calculatedDiscount > 0 && (
                          <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                            <Text style={{ fontSize: 12, color: colors.accent.success }}>
                              Discount ({editOrderDiscountType === "percent" ? `${editOrderDiscount}%` : editOrderDiscountType === "per_brick" ? `₹${editOrderDiscount}/unit` : "Flat"})
                            </Text>
                            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.accent.success }}>- ₹{calculatedDiscount.toLocaleString("en-IN")}</Text>
                          </View>
                        )}

                        <View style={{ height: 1, backgroundColor: colors.border.subtle, marginVertical: 6 }} />

                        <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                          <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text.primary }}>Final Bill Total</Text>
                          <Text style={{ fontSize: 14, fontWeight: "800", color: colors.accent.primary }}>₹{netTotal.toLocaleString("en-IN")}</Text>
                        </View>

                        <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
                          <Text style={{ fontSize: 12, color: colors.text.muted }}>Amount Paid</Text>
                          <Text style={{ fontSize: 12, fontWeight: "600", color: colors.accent.success }}>- ₹{paidAmt.toLocaleString("en-IN")}</Text>
                        </View>

                        <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4, paddingTop: 4, borderTopWidth: 1, borderTopColor: colors.border.subtle }}>
                          <Text style={{ fontSize: 13, fontWeight: "800", color: colors.text.primary }}>
                            {excessAdvance > 0 ? "Excess Advance Recorded" : "Net Pending Due on Bill"}
                          </Text>
                          <Text style={{ fontSize: 14, fontWeight: "800", color: netBalanceDue > 0 ? colors.accent.danger : colors.accent.success }}>
                            ₹{(excessAdvance > 0 ? excessAdvance : netBalanceDue).toLocaleString("en-IN")}
                          </Text>
                        </View>

                        {/* Customer Overall Impact Card */}
                        <View style={{ marginTop: 10, padding: 8, backgroundColor: colors.bg.card, borderRadius: 8, borderWidth: 1, borderColor: colors.border.subtle }}>
                          <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.muted, textTransform: "uppercase" }}>
                            Customer Profile Balance Impact
                          </Text>
                          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                            <Text style={{ fontSize: 12, color: colors.text.secondary }}>Estimated Customer Total Pending:</Text>
                            <Text style={{
                              fontSize: 13,
                              fontWeight: "800",
                              color: estimatedCustomerPending > 0 ? colors.accent.danger : estimatedCustomerPending < 0 ? colors.accent.success : colors.text.primary,
                            }}>
                              ₹{Math.abs(estimatedCustomerPending).toLocaleString("en-IN")} {estimatedCustomerPending < 0 ? "(Advance)" : ""}
                            </Text>
                          </View>
                        </View>
                      </View>
                    );
                  })()}
                </View>
              )}

              <View style={styles.ledgerActionsRow}>
                <Pressable
                  disabled={savingEditLedger}
                  style={styles.ledgerDeleteBtn}
                  onPress={handleDeleteLedgerEntry}
                >
                  <MaterialIcons name="delete" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={styles.ledgerDeleteBtnText}>Delete</Text>
                </Pressable>

                <Pressable
                  disabled={savingEditLedger}
                  style={styles.ledgerSaveBtn}
                  onPress={handleSaveEditLedger}
                >
                  {savingEditLedger ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <MaterialIcons name="save" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text style={styles.ledgerSaveBtnText}>Save</Text>
                    </>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  };

  const renderMarkingModal = () => {
    return (
      <Modal
        visible={isMarkingModalOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setIsMarkingModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setIsMarkingModalOpen(false)} />
          <View style={[styles.modalContent, { maxHeight: "85%" }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.accent.primary + "20", alignItems: "center", justifyContent: "center" }}>
                  <MaterialIcons name="label" size={20} color={colors.accent.primary} />
                </View>
                <View>
                  <Text style={styles.modalTitle}>Mark Profile Category</Text>
                  <Text style={{ fontSize: 11, color: colors.text.muted }}>Tag client as Engineer, Ministry, Contractor, etc.</Text>
                </View>
              </View>
              <Pressable style={styles.modalCloseBtn} onPress={() => setIsMarkingModalOpen(false)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Active Selected Markings */}
              <Text style={[styles.label, { marginBottom: 8 }]}>Active Markings ({selectedMarkings.length})</Text>
              {selectedMarkings.length === 0 ? (
                <View style={{ padding: 12, borderRadius: 8, backgroundColor: theme.isDark ? "#1E293B40" : "#F8FAFC", borderWidth: 1, borderColor: colors.border.subtle, marginBottom: 16 }}>
                  <Text style={{ fontSize: 12, color: colors.text.muted, textAlign: "center" }}>
                    No profile markings currently selected. Tap any preset below or add a custom tag.
                  </Text>
                </View>
              ) : (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
                  {selectedMarkings.map((tag) => {
                    const cfg = getMarkingConfig(tag, theme.isDark);
                    return (
                      <View
                        key={tag}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          paddingVertical: 6,
                          paddingHorizontal: 10,
                          borderRadius: 20,
                          backgroundColor: cfg.bg,
                          borderWidth: 1.5,
                          borderColor: cfg.border,
                        }}
                      >
                        <MaterialIcons name={cfg.icon} size={15} color={cfg.color} />
                        <Text style={{ fontSize: 12.5, fontWeight: "700", color: cfg.color }}>{tag}</Text>
                        <Pressable
                          onPress={() => handleToggleMarking(tag)}
                          hitSlop={8}
                          style={{ padding: 2, marginLeft: 2 }}
                        >
                          <MaterialIcons name="cancel" size={16} color={cfg.color} />
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              )}

              {/* Preset Quick Options */}
              <Text style={[styles.label, { marginBottom: 8 }]}>Choose Profile Marking</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 18 }}>
                {allMarkingPresets.map((preset) => {
                  const isSelected = selectedMarkings.some((m) => m.toLowerCase() === preset.label.toLowerCase());
                  const cfg = getMarkingConfig(preset.label, theme.isDark);

                  return (
                    <Pressable
                      key={preset.id}
                      onPress={() => handleToggleMarking(preset.label)}
                      onLongPress={() => {
                        if (preset.isCustom) {
                          Alert.alert(
                            "Delete Custom Marking",
                            `Remove "${preset.label}" from available profile markings?`,
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Delete",
                                style: "destructive",
                                onPress: () => {
                                  removeCustomMarking(preset.label);
                                  setSelectedMarkings((prev) => prev.filter((t) => t.toLowerCase() !== preset.label.toLowerCase()));
                                }
                              }
                            ]
                          );
                        }
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        paddingVertical: 8,
                        paddingHorizontal: 12,
                        borderRadius: 20,
                        backgroundColor: isSelected ? cfg.bg : (theme.isDark ? colors.bg.primary : "#F3F4F6"),
                        borderWidth: 1.5,
                        borderColor: isSelected ? cfg.border : colors.border.medium,
                      }}
                    >
                      <MaterialIcons
                        name={preset.icon}
                        size={16}
                        color={isSelected ? cfg.color : colors.text.muted}
                      />
                      <Text
                        style={{
                          fontSize: 12.5,
                          fontWeight: isSelected ? "800" : "600",
                          color: isSelected ? cfg.color : colors.text.secondary,
                        }}
                      >
                        {preset.label}
                      </Text>
                      {preset.isCustom ? (
                        <Pressable
                          hitSlop={8}
                          onPress={(e) => {
                            e.stopPropagation();
                            Alert.alert(
                              "Delete Custom Marking",
                              `Remove "${preset.label}" from available profile markings?`,
                              [
                                { text: "Cancel", style: "cancel" },
                                {
                                  text: "Delete",
                                  style: "destructive",
                                  onPress: () => {
                                    removeCustomMarking(preset.label);
                                    setSelectedMarkings((prev) => prev.filter((t) => t.toLowerCase() !== preset.label.toLowerCase()));
                                  }
                                }
                              ]
                            );
                          }}
                        >
                          <MaterialIcons name="close" size={14} color={colors.text.muted} style={{ marginLeft: 2 }} />
                        </Pressable>
                      ) : isSelected ? (
                        <MaterialIcons name="check" size={16} color={cfg.color} />
                      ) : (
                        <MaterialIcons name="add" size={15} color={colors.text.muted} />
                      )}
                    </Pressable>
                  );
                })}
              </View>

              {/* Custom Marking Input */}
              <Text style={styles.label}>Add Custom Marking (+)</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 20 }}>
                <TextInput
                  value={customMarkingInput}
                  onChangeText={setCustomMarkingInput}
                  style={[styles.input, { flex: 1, marginBottom: 0 }]}
                  placeholder="e.g. Sub-Contractor, Architect, VIP..."
                  placeholderTextColor={colors.text.muted}
                  onSubmitEditing={handleAddCustomMarking}
                  returnKeyType="done"
                />
                <Pressable
                  onPress={handleAddCustomMarking}
                  disabled={!customMarkingInput.trim()}
                  style={{
                    backgroundColor: customMarkingInput.trim() ? colors.accent.primary : colors.border.medium,
                    paddingHorizontal: 14,
                    paddingVertical: 12,
                    borderRadius: 10,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <MaterialIcons name="add" size={18} color="#FFFFFF" />
                  <Text style={{ fontSize: 13, fontWeight: "700", color: "#FFFFFF" }}>Add</Text>
                </Pressable>
              </View>

              {/* Save & Cancel Actions */}
              <View style={[styles.ledgerActionsRow, { marginTop: 10 }]}>
                <Pressable
                  disabled={isSavingMarkings}
                  style={[styles.ledgerDeleteBtn, { backgroundColor: colors.text.muted }]}
                  onPress={() => setIsMarkingModalOpen(false)}
                >
                  <Text style={styles.ledgerDeleteBtnText}>Cancel</Text>
                </Pressable>

                <Pressable
                  disabled={isSavingMarkings}
                  style={styles.ledgerSaveBtn}
                  onPress={handleSaveMarkings}
                >
                  {isSavingMarkings ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <MaterialIcons name="check-circle" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text style={styles.ledgerSaveBtnText}>Save Markings</Text>
                    </>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  };

  const renderEditProfileModal = () => {
    return (
      <Modal
        visible={isEditProfileOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setIsEditProfileOpen(false)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setIsEditProfileOpen(false)} />
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit Client Profile</Text>
              <Pressable style={styles.modalCloseBtn} onPress={() => setIsEditProfileOpen(false)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={styles.label}>Client Name *</Text>
              <TextInput
                value={editProfileName}
                onChangeText={setEditProfileName}
                style={styles.input}
                placeholder="Enter client name"
                placeholderTextColor={colors.text.muted}
              />

              <Text style={styles.label}>Phone Numbers</Text>
              {editProfilePhoneNumbers.map((phone, idx) => (
                <View key={idx} style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <TextInput
                    value={phone}
                    onChangeText={(val) => {
                      const next = [...editProfilePhoneNumbers];
                      next[idx] = val;
                      setEditProfilePhoneNumbers(next);
                    }}
                    keyboardType="phone-pad"
                    style={[styles.input, { flex: 1, marginBottom: 0 }]}
                    placeholder={`Phone number ${idx + 1}`}
                    placeholderTextColor={colors.text.muted}
                  />
                  {editProfilePhoneNumbers.length > 1 && (
                    <Pressable
                      style={{ padding: 6 }}
                      onPress={() => {
                        const next = editProfilePhoneNumbers.filter((_, i) => i !== idx);
                        setEditProfilePhoneNumbers(next);
                      }}
                    >
                      <MaterialIcons name="delete" size={20} color={colors.accent.danger} />
                    </Pressable>
                  )}
                </View>
              ))}
              <Pressable
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingVertical: 6,
                  paddingHorizontal: 12,
                  borderRadius: 6,
                  backgroundColor: colors.accent.primary + "15",
                  alignSelf: "flex-start",
                  marginBottom: 14,
                  marginTop: 4,
                }}
                onPress={() => setEditProfilePhoneNumbers([...editProfilePhoneNumbers, ""])}
              >
                <MaterialIcons name="add" size={14} color={colors.accent.primary} style={{ marginRight: 4 }} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: colors.accent.primary }}>Add Phone Number</Text>
              </Pressable>

              <Text style={styles.label}>Address</Text>
              <TextInput
                value={editProfileAddress}
                onChangeText={setEditProfileAddress}
                style={styles.input}
                placeholder="Enter address"
                placeholderTextColor={colors.text.muted}
              />

              <Text style={styles.label}>Opening Balance (₹)</Text>
              <TextInput
                value={editProfileOpeningBalance}
                onChangeText={setEditProfileOpeningBalance}
                keyboardType="numeric"
                style={styles.input}
                placeholder="0"
                placeholderTextColor={colors.text.muted}
              />

              {/* Profile Markings in Edit Modal */}
              <Text style={styles.label}>Profile Markings / Categories (Engineer, Ministry, +)</Text>
              {editProfileMarkings.length > 0 && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                  {editProfileMarkings.map((tag) => {
                    const cfg = getMarkingConfig(tag, theme.isDark);
                    return (
                      <View
                        key={tag}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          paddingVertical: 4,
                          paddingHorizontal: 8,
                          borderRadius: 14,
                          backgroundColor: cfg.bg,
                          borderWidth: 1,
                          borderColor: cfg.border,
                        }}
                      >
                        <MaterialIcons name={cfg.icon} size={13} color={cfg.color} />
                        <Text style={{ fontSize: 11.5, fontWeight: "700", color: cfg.color }}>{tag}</Text>
                        <Pressable
                          onPress={() => {
                            setEditProfileMarkings((prev) => prev.filter((t) => t.toLowerCase() !== tag.toLowerCase()));
                          }}
                          hitSlop={6}
                        >
                          <MaterialIcons name="cancel" size={14} color={cfg.color} />
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              )}

              {/* Presets chips in Edit Modal */}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
                {allMarkingPresets.map((preset) => {
                  const isSelected = editProfileMarkings.some((m) => m.toLowerCase() === preset.label.toLowerCase());
                  const cfg = getMarkingConfig(preset.label, theme.isDark);
                  return (
                    <Pressable
                      key={preset.id}
                      onPress={() => {
                        if (isSelected) {
                          setEditProfileMarkings((prev) => prev.filter((t) => t.toLowerCase() !== preset.label.toLowerCase()));
                        } else {
                          setEditProfileMarkings((prev) => [...prev, preset.label]);
                        }
                      }}
                      onLongPress={() => {
                        if (preset.isCustom) {
                          Alert.alert(
                            "Delete Custom Marking",
                            `Remove "${preset.label}" from available profile markings?`,
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Delete",
                                style: "destructive",
                                onPress: () => {
                                  removeCustomMarking(preset.label);
                                  setEditProfileMarkings((prev) => prev.filter((t) => t.toLowerCase() !== preset.label.toLowerCase()));
                                }
                              }
                            ]
                          );
                        }
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        paddingVertical: 5,
                        paddingHorizontal: 8,
                        borderRadius: 14,
                        backgroundColor: isSelected ? cfg.bg : (theme.isDark ? colors.bg.primary : "#F3F4F6"),
                        borderWidth: 1,
                        borderColor: isSelected ? cfg.border : colors.border.medium,
                      }}
                    >
                      <MaterialIcons name={preset.icon} size={13} color={isSelected ? cfg.color : colors.text.muted} />
                      <Text style={{ fontSize: 11, fontWeight: isSelected ? "700" : "500", color: isSelected ? cfg.color : colors.text.secondary }}>
                        {preset.label}
                      </Text>
                      {preset.isCustom ? (
                        <Pressable
                          hitSlop={8}
                          onPress={(e) => {
                            e.stopPropagation();
                            Alert.alert(
                              "Delete Custom Marking",
                              `Remove "${preset.label}" from available profile markings?`,
                              [
                                { text: "Cancel", style: "cancel" },
                                {
                                  text: "Delete",
                                  style: "destructive",
                                  onPress: () => {
                                    removeCustomMarking(preset.label);
                                    setEditProfileMarkings((prev) => prev.filter((t) => t.toLowerCase() !== preset.label.toLowerCase()));
                                  }
                                }
                              ]
                            );
                          }}
                        >
                          <MaterialIcons name="close" size={12} color={colors.text.muted} style={{ marginLeft: 2 }} />
                        </Pressable>
                      ) : isSelected ? (
                        <MaterialIcons name="check" size={13} color={cfg.color} />
                      ) : (
                        <MaterialIcons name="add" size={13} color={colors.text.muted} />
                      )}
                    </Pressable>
                  );
                })}
              </View>

              {/* Custom tag add in Edit Modal */}
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 14 }}>
                <TextInput
                  value={editProfileCustomMarking}
                  onChangeText={setEditProfileCustomMarking}
                  style={[styles.input, { flex: 1, marginBottom: 0, height: 38, fontSize: 12.5 }]}
                  placeholder="Type custom mark and tap + Add"
                  placeholderTextColor={colors.text.muted}
                  onSubmitEditing={async () => {
                    const trimmed = editProfileCustomMarking.trim();
                    if (trimmed) {
                      await addCustomMarking(trimmed);
                      if (!editProfileMarkings.some((t) => t.toLowerCase() === trimmed.toLowerCase())) {
                        setEditProfileMarkings((prev) => [...prev, trimmed]);
                      }
                      setEditProfileCustomMarking("");
                    }
                  }}
                  returnKeyType="done"
                />
                <Pressable
                  onPress={async () => {
                    const trimmed = editProfileCustomMarking.trim();
                    if (trimmed) {
                      await addCustomMarking(trimmed);
                      if (!editProfileMarkings.some((t) => t.toLowerCase() === trimmed.toLowerCase())) {
                        setEditProfileMarkings((prev) => [...prev, trimmed]);
                      }
                      setEditProfileCustomMarking("");
                    }
                  }}
                  disabled={!editProfileCustomMarking.trim()}
                  style={{
                    backgroundColor: editProfileCustomMarking.trim() ? colors.accent.primary : colors.border.medium,
                    paddingHorizontal: 12,
                    paddingVertical: 9,
                    borderRadius: 8,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 2,
                  }}
                >
                  <MaterialIcons name="add" size={16} color="#FFFFFF" />
                  <Text style={{ fontSize: 12, fontWeight: "700", color: "#FFFFFF" }}>Add</Text>
                </Pressable>
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginVertical: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border.subtle }}>
                <View style={{ flex: 1, marginRight: 16 }}>
                  <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text.primary }}>Special Customer Status</Text>
                  <Text style={{ fontSize: 11, color: colors.text.muted, marginTop: 2 }}>
                    Mark this client as a Special Customer in the registry
                  </Text>
                </View>
                <Switch
                  value={editProfileIsSpecial}
                  onValueChange={setEditProfileIsSpecial}
                  trackColor={{ false: colors.border.medium, true: "#F59E0B40" }}
                  thumbColor={editProfileIsSpecial ? "#F59E0B" : colors.text.muted}
                />
              </View>

              <Text style={styles.label}>Notes / Terms</Text>
              <TextInput
                value={editProfileNotes}
                onChangeText={setEditProfileNotes}
                multiline
                numberOfLines={3}
                style={[styles.input, { height: 80, textAlignVertical: "top" }]}
                placeholder="Enter notes / special billing terms"
                placeholderTextColor={colors.text.muted}
              />

              <View style={[styles.ledgerActionsRow, { marginTop: 20 }]}>
                <Pressable
                  disabled={isSavingProfile}
                  style={[styles.ledgerDeleteBtn, { backgroundColor: colors.text.muted }]}
                  onPress={() => setIsEditProfileOpen(false)}
                >
                  <Text style={styles.ledgerDeleteBtnText}>Cancel</Text>
                </Pressable>

                <Pressable
                  disabled={isSavingProfile}
                  style={styles.ledgerSaveBtn}
                  onPress={handleSaveEditProfile}
                >
                  {isSavingProfile ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <MaterialIcons name="save" size={20} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text style={styles.ledgerSaveBtnText}>Save Changes</Text>
                    </>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  };

  const renderPhoneNumbersModal = () => {
    return (
      <Modal
        visible={isPhoneModalOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={() => { if (!isSavingPhones) setIsPhoneModalOpen(false); }}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}
        >
          <Pressable
            style={styles.modalOverlay}
            onPress={() => { if (!isSavingPhones) setIsPhoneModalOpen(false); }}
          />
          <View style={[styles.modalContent, { maxWidth: 420 }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Manage Phone Numbers</Text>
              <Pressable
                style={styles.modalCloseBtn}
                disabled={isSavingPhones}
                onPress={() => setIsPhoneModalOpen(false)}
              >
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {phoneModalNumbers.map((phoneVal, idx) => (
                <View key={idx} style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <TextInput
                    value={phoneVal}
                    onChangeText={(val) => {
                      setPhoneModalNumbers((prev) => {
                        const next = [...prev];
                        next[idx] = val;
                        return next;
                      });
                    }}
                    keyboardType="phone-pad"
                    style={[styles.input, { flex: 1, marginBottom: 0 }]}
                    placeholder={idx === 0 ? "Primary phone number" : `Phone number ${idx + 1}`}
                    placeholderTextColor={colors.text.muted}
                    autoFocus={idx === phoneModalNumbers.length - 1}
                  />
                  {phoneModalNumbers.length > 1 && (
                    <Pressable
                      style={{ padding: 6 }}
                      onPress={() => setPhoneModalNumbers((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <MaterialIcons name="delete" size={20} color={colors.accent.danger} />
                    </Pressable>
                  )}
                </View>
              ))}

              <Pressable
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingVertical: 7,
                  paddingHorizontal: 12,
                  borderRadius: 8,
                  backgroundColor: colors.accent.primary + "15",
                  alignSelf: "flex-start",
                  marginTop: 4,
                  marginBottom: 14,
                }}
                onPress={() => setPhoneModalNumbers((prev) => [...prev, ""])}
              >
                <MaterialIcons name="add" size={16} color={colors.accent.primary} style={{ marginRight: 4 }} />
                <Text style={{ fontSize: 12.5, fontWeight: "700", color: colors.accent.primary }}>
                  Add Phone Number
                </Text>
              </Pressable>

              <View style={[styles.ledgerActionsRow, { marginTop: 6 }]}>
                <Pressable
                  disabled={isSavingPhones}
                  style={[styles.ledgerDeleteBtn, { backgroundColor: colors.text.muted }]}
                  onPress={() => setIsPhoneModalOpen(false)}
                >
                  <Text style={styles.ledgerDeleteBtnText}>Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={isSavingPhones}
                  style={styles.ledgerSaveBtn}
                  onPress={handleSavePhoneNumbers}
                >
                  {isSavingPhones ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <MaterialIcons name="save" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text style={styles.ledgerSaveBtnText}>Save Numbers</Text>
                    </>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    );
  };

  const handleAssignCollector = async (collector: any) => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to assign collectors.");
      return;
    }
    setUpdatingCollector(true);
    const success = await updateCustomerCollector(
      customer.id,
      collector ? collector.id : null,
      collector ? collector.name : null
    );
    setUpdatingCollector(false);
    if (success) {
      setIsCollectorModalOpen(false);
    } else {
      Alert.alert("Error", "Could not update collector. Please try again.");
    }
  };

  const openAddForm = () => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to add due dates.");
      return;
    }
    const d = new Date();
    d.setDate(d.getDate() + 7);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    setDueDateStr(`${yyyy}-${mm}-${dd}`);
    setDueNotes("");
    setShowAddForm(true);
  };

  const setDateOffset = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    setDueDateStr(`${yyyy}-${mm}-${dd}`);
  };

  const handleAddDueDate = async () => {
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(dueDateStr)) {
      Alert.alert("Invalid Date", "Please enter date in YYYY-MM-DD format.");
      return;
    }

    setSavingDueDate(true);
    const newDueDate = {
      id: `dd_${Date.now()}`,
      date: dueDateStr,
      notes: dueNotes.trim(),
      status: "Pending"
    };

    const currentDueDates = customer?.dueDates || [];
    const cancelledPreviousDueDates = currentDueDates.map((d: any) => {
      if (d.status !== "Completed") {
        return {
          ...d,
          status: "Cancelled"
        };
      }
      return d;
    });
    const updatedDueDates = [...cancelledPreviousDueDates, newDueDate];

    const success = await updateCustomerDueDates(customer.id, updatedDueDates);
    setSavingDueDate(false);

    if (success) {
      setShowAddForm(false);
      setDueNotes("");
    } else {
      Alert.alert("Error", "Could not save due date. Please try again.");
    }
  };

  const handleToggleDueDateStatus = async (item: any) => {
    const currentDueDates = customer?.dueDates || [];
    const updatedDueDates = currentDueDates.map((d: any) => {
      if (d.id === item.id) {
        return {
          ...d,
          status: d.status === "Completed" ? "Pending" : "Completed"
        };
      }
      return d;
    });

    const success = await updateCustomerDueDates(customer.id, updatedDueDates);
    if (!success) {
      Alert.alert("Error", "Failed to update status.");
    }
  };

  const handleDeleteDueDate = (item: any) => {
    if (isLocked) {
      Alert.alert("🔒 Screen Locked", "Customer View Mode is active. Unlock screen to delete due dates.");
      return;
    }
    Alert.alert(
      "Delete Due Date",
      `Remove the due date for ${formatDueDate(item.date)}?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            const currentDueDates = customer?.dueDates || [];
            const updatedDueDates = currentDueDates.filter((d: any) => d.id !== item.id);
            const success = await updateCustomerDueDates(customer.id, updatedDueDates);
            if (!success) {
              Alert.alert("Error", "Failed to delete due date.");
            }
          }
        }
      ]
    );
  };

  const formatDueDate = (dateStr: string) => {
    try {
      const parts = dateStr.split("-");
      if (parts.length !== 3) return dateStr;
      const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      if (isNaN(d.getTime())) return dateStr;
      return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
    } catch {
      return dateStr;
    }
  };

  const getDueDateStatus = (item: any) => {
    if (item.status === "Completed") return "Completed";
    if (item.status === "Cancelled") return "Cancelled";

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const parts = item.date.split("-");
    if (parts.length !== 3) return "Pending";
    const due = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    due.setHours(0, 0, 0, 0);

    if (due.getTime() < today.getTime()) {
      return "Overdue";
    }
    return "Pending";
  };

  const ledgerActionsRef = useRef({
    handleOpenEditLedger,
    handleOpenEditProfile,
  });

  useEffect(() => {
    ledgerActionsRef.current = {
      handleOpenEditLedger,
      handleOpenEditProfile,
    };
  });

  const ledgerCallbacks = useMemo(
    () => ({
      onEditLedger: (entry: any) => ledgerActionsRef.current.handleOpenEditLedger(entry),
      onOpenEditProfile: () => ledgerActionsRef.current.handleOpenEditProfile(),
    }),
    []
  );

  const daySummaryMap = useMemo(
    () => new Map((dailyLedgerSummary || []).map((s) => [s.dateKey, s])),
    [dailyLedgerSummary]
  );

  const ledgerFeedItems = useMemo<CustomerLedgerFeedItem[]>(() => {
    if (ledgerViewMode === "daily") {
      return (displayDailySummary || []).map((day) => ({
        kind: "dailySummary",
        id: `daily-${day.dateKey}`,
        day,
      }));
    }

    let prevKey = "";
    return (displayLedgerEntries || []).map((entry: any, index: number) => {
      const d = entry.date ? (entry.date instanceof Date ? entry.date : new Date(entry.date)) : null;
      const dateKey =
        d && !isNaN(d.getTime())
          ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
          : "";
      const showDayHeader = Boolean(dateKey && (index === 0 || dateKey !== prevKey));
      if (dateKey) {
        prevKey = dateKey;
      }
      const daySummary = showDayHeader ? daySummaryMap.get(dateKey) || null : null;

      return {
        kind: "ledgerEntry",
        id: `entry-${String(entry.id || index)}-${index}`,
        entry,
        daySummary,
        isFirstDayHeader: index === 0,
      };
    });
  }, [ledgerViewMode, displayDailySummary, displayLedgerEntries, daySummaryMap]);

  const ledgerFeedKeyExtractor = useCallback((item: CustomerLedgerFeedItem) => item.id, []);

  const renderLedgerFeedItem = useCallback(
    ({ item }: { item: CustomerLedgerFeedItem }) => (
      <View style={styles.ledgerCardItemContainer}>
        {item.kind === "dailySummary" ? (
          <DailySummaryRow day={item.day} styles={styles} colors={colors} />
        ) : (
          <AllLedgerRow
            entry={item.entry}
            daySummary={item.daySummary}
            isFirstDayHeader={item.isFirstDayHeader}
            colors={colors}
            styles={styles}
            onPress={ledgerCallbacks.onEditLedger}
            onOpenEditProfile={ledgerCallbacks.onOpenEditProfile}
          />
        )}
      </View>
    ),
    [styles, colors, ledgerCallbacks]
  );

  if (!customer) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color="#EF4444" />
        <Text style={styles.errorText}>Client profile not found.</Text>
        <Pressable style={styles.backBtn} onPress={() => router.push("/customers")}>
          <Text style={styles.backBtnText}>Back to Customers</Text>
        </Pressable>
      </View>
    );
  }

  const handleOpenSystemProfile = () => {
    if (!customer) return;
    if (customer.entityType === "worker") {
      router.push({ pathname: "/settings/workers/details" as any, params: { id: customer.id } });
    } else if (customer.entityType === "supplier") {
      router.push({ pathname: "/settings/raw-materials/suppliers/details" as any, params: { id: customer.id } });
    }
  };

  const renderPayModal = () => {
    if (!customer) return null;
    const currentPending = livePendingBalance;
    const amtNum = parseFloat(payAmount) || 0;
    const discNum = parseFloat(payDiscount) || 0;
    const netReduction = amtNum + discNum;
    const newRemaining = Math.max(0, currentPending - netReduction);
    const excessAdvance = Math.max(0, netReduction - Math.max(0, currentPending));

    const isAdvanceCustomer = currentPending < 0;
    const isZeroBalance = currentPending === 0;

    return (
      <Modal
        visible={isPayModalOpen}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setIsPayModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setIsPayModalOpen(false)} />
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <MaterialIcons name="account-balance-wallet" size={24} color={colors.accent.primary} />
                <Text style={styles.modalTitle}>Receive Payment & Discount</Text>
              </View>
              <Pressable style={styles.modalCloseBtn} onPress={() => setIsPayModalOpen(false)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Current Pending / Advance Balance Badge */}
              <View style={{
                backgroundColor: isAdvanceCustomer || isZeroBalance ? (colors.accent.success + "15") : (colors.accent.danger + "15"),
                borderColor: isAdvanceCustomer || isZeroBalance ? (colors.accent.success + "40") : (colors.accent.danger + "40"),
                borderWidth: 1,
                borderRadius: 10,
                padding: 12,
                marginBottom: 16,
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center"
              }}>
                <View>
                  <Text style={{
                    fontSize: 11,
                    fontWeight: "700",
                    color: isAdvanceCustomer || isZeroBalance ? colors.accent.success : colors.accent.danger,
                    textTransform: "uppercase"
                  }}>
                    {isAdvanceCustomer ? "Current Advance Balance" : isZeroBalance ? "Account Balance (Cleared)" : "Current Pending Balance"}
                  </Text>
                  <Text style={{
                    fontSize: 18,
                    fontWeight: "800",
                    color: isAdvanceCustomer || isZeroBalance ? colors.accent.success : colors.accent.danger
                  }}>
                    ₹{Math.abs(currentPending).toLocaleString("en-IN")}
                  </Text>
                </View>
                {currentPending > 0 && (
                  <Pressable
                    style={{
                      backgroundColor: colors.accent.primary,
                      paddingHorizontal: 10,
                      paddingVertical: 6,
                      borderRadius: 8
                    }}
                    onPress={() => {
                      setPayAmount(String(currentPending));
                      setPayDiscount("0");
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "700", color: "#FFF" }}>Full Payment</Text>
                  </Pressable>
                )}
              </View>

              {/* Amount Received Input */}
              <Text style={styles.label}>Amount Received (₹)</Text>
              <TextInput
                value={payAmount}
                onChangeText={setPayAmount}
                keyboardType="numeric"
                style={styles.input}
                placeholder="Enter amount paid by customer"
                placeholderTextColor={colors.text.muted}
              />

              {/* Balance Payment Discount Input */}
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                <Text style={styles.label}>Balance Payment Discount (₹)</Text>
                {currentPending > 0 && amtNum > 0 && amtNum < currentPending && (
                  <Pressable
                    onPress={() => setPayDiscount(String(Math.max(0, currentPending - amtNum)))}
                    style={{ paddingVertical: 2, paddingHorizontal: 6, backgroundColor: colors.accent.success + "20", borderRadius: 6 }}
                  >
                    <Text style={{ fontSize: 10, fontWeight: "700", color: colors.accent.success }}>
                      Waiver Remaining (₹{(currentPending - amtNum).toLocaleString("en-IN")})
                    </Text>
                  </Pressable>
                )}
              </View>
              <TextInput
                value={payDiscount}
                onChangeText={setPayDiscount}
                keyboardType="numeric"
                style={[styles.input, { borderColor: colors.accent.success + "80" }]}
                placeholder="Enter discount amount on balance"
                placeholderTextColor={colors.text.muted}
              />

              {/* Discount Presets Row */}
              <View style={{ flexDirection: "row", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
                {[100, 200, 500, 1000].map((preset) => (
                  <Pressable
                    key={preset}
                    style={{
                      paddingVertical: 4,
                      paddingHorizontal: 10,
                      borderRadius: 16,
                      backgroundColor: colors.bg.primary,
                      borderWidth: 1,
                      borderColor: colors.border.medium
                    }}
                    onPress={() => setPayDiscount(String(preset))}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "600", color: colors.text.secondary }}>
                      +₹{preset} Disc
                    </Text>
                  </Pressable>
                ))}
                {currentPending > 0 && (
                  <Pressable
                    style={{
                      paddingVertical: 4,
                      paddingHorizontal: 10,
                      borderRadius: 16,
                      backgroundColor: colors.accent.success + "20",
                      borderWidth: 1,
                      borderColor: colors.accent.success
                    }}
                    onPress={() => {
                      setPayAmount("0");
                      setPayDiscount(String(currentPending));
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.success }}>
                      100% Full Waiver
                    </Text>
                  </Pressable>
                )}
              </View>

              {/* Payment Method */}
              <Text style={styles.label}>Payment Method</Text>
              <View style={styles.paymentMethodRow}>
                {PAYMENT_METHODS.map((method) => {
                  const active = payMethod === method;
                  return (
                    <Pressable
                      key={method}
                      style={[styles.methodBtn, active && styles.methodBtnActive]}
                      onPress={() => setPayMethod(method)}
                    >
                      <Text style={[styles.methodBtnText, active && styles.methodBtnTextActive]}>
                        {method}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Transaction Date */}
              <Text style={styles.label}>Transaction Date</Text>
              <Pressable
                style={styles.dateSelector}
                onPress={() => setIsPayCalendarOpen(true)}
              >
                <MaterialIcons name="calendar-today" size={18} color={colors.accent.primary} style={{ marginRight: 8 }} />
                <Text style={styles.dateSelectorText}>
                  {payDate.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}
                </Text>
                <MaterialIcons name="edit" size={16} color={colors.text.muted} style={{ marginLeft: "auto" }} />
              </Pressable>

              {/* Notes */}
              <Text style={styles.label}>Notes (Optional)</Text>
              <TextInput
                value={payNotes}
                onChangeText={setPayNotes}
                style={styles.input}
                placeholder="e.g. Early payment discount, cash settlement"
                placeholderTextColor={colors.text.muted}
              />

              {/* Live Settlement Calculation Summary Box */}
              <View style={{
                backgroundColor: colors.bg.primary,
                borderRadius: 10,
                padding: 12,
                marginVertical: 14,
                borderWidth: 1,
                borderColor: colors.border.subtle,
                gap: 6
              }}>
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.muted, textTransform: "uppercase" }}>
                  Settlement Summary
                </Text>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: 12, color: colors.text.secondary }}>Pending Balance:</Text>
                  <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>
                    ₹{currentPending.toLocaleString("en-IN")}
                  </Text>
                </View>
                {amtNum > 0 && (
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={{ fontSize: 12, color: colors.text.secondary }}>(-) Cash/Payment Received:</Text>
                    <Text style={{ fontSize: 12, fontWeight: "600", color: colors.accent.success }}>
                      -₹{amtNum.toLocaleString("en-IN")}
                    </Text>
                  </View>
                )}
                {discNum > 0 && (
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={{ fontSize: 12, color: colors.text.secondary }}>(-) Balance Discount:</Text>
                    <Text style={{ fontSize: 12, fontWeight: "600", color: colors.accent.success }}>
                      -₹{discNum.toLocaleString("en-IN")}
                    </Text>
                  </View>
                )}
                <View style={{ height: 1, backgroundColor: colors.border.subtle, marginVertical: 4 }} />
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text.primary }}>New Pending Balance:</Text>
                  <Text style={{ fontSize: 14, fontWeight: "800", color: (newRemaining === 0 || excessAdvance > 0) ? colors.accent.success : colors.accent.danger }}>
                    ₹{newRemaining.toLocaleString("en-IN")}
                  </Text>
                </View>
                {excessAdvance > 0 && (
                  <View style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    backgroundColor: colors.accent.success + "15",
                    borderColor: colors.accent.success + "40",
                    borderWidth: 1,
                    borderRadius: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    marginTop: 4,
                  }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <MaterialIcons name="stars" size={16} color={colors.accent.success} />
                      <Text style={{ fontSize: 12, fontWeight: "700", color: colors.accent.success }}>
                        Advance Credit Added:
                      </Text>
                    </View>
                    <Text style={{ fontSize: 13, fontWeight: "800", color: colors.accent.success }}>
                      +₹{excessAdvance.toLocaleString("en-IN")}
                    </Text>
                  </View>
                )}
              </View>

              {/* Submit Buttons */}
              <View style={{ flexDirection: "row", gap: 10, marginTop: 6, marginBottom: 20 }}>
                <Pressable
                  style={[styles.formActionBtn, styles.cancelBtn, { flex: 1 }]}
                  onPress={() => setIsPayModalOpen(false)}
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={[styles.formActionBtn, styles.saveBtn, { flex: 2, backgroundColor: colors.accent.success }]}
                  onPress={handleSavePayment}
                  disabled={isSavingPayment}
                >
                  {isSavingPayment ? (
                    <ActivityIndicator size="small" color="#FFF" />
                  ) : (
                    <Text style={styles.saveBtnText}>Record Payment & Discount</Text>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>

        <EasyCalendarModal
          visible={isPayCalendarOpen}
          date={payDate}
          onSelectDate={(date) => {
            setPayDate(date);
            setIsPayCalendarOpen(false);
          }}
          onClose={() => setIsPayCalendarOpen(false)}
          title="Select Payment Date"
        />
      </Modal>
    );
  };

  const renderRefundModal = () => {
    if (!customer) return null;
    const currentPending = Number(customer.totalPending !== undefined ? customer.totalPending : customer.balance || 0);
    const availableAdvance = currentPending < 0 ? Math.abs(currentPending) : 0;
    const amtNum = parseFloat(refundAmount) || 0;
    const remainingAdv = Math.max(0, availableAdvance - amtNum);
    const isOverLimit = amtNum > availableAdvance;

    return (
      <Modal
        visible={isRefundModalOpen}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setIsRefundModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setIsRefundModalOpen(false)} />
          <View style={[styles.modalContent, { maxHeight: "90%" }]}>
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
                  <MaterialIcons name="assignment-return" size={20} color="#D97706" />
                </View>
                <View>
                  <Text style={styles.modalTitle}>Refund Advance Credit</Text>
                  <Text style={{ fontSize: 11, color: colors.text.muted }}>
                    Return advance balance back to customer
                  </Text>
                </View>
              </View>
              <Pressable style={styles.modalCloseBtn} onPress={() => setIsRefundModalOpen(false)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Customer & Available Credit Card */}
              <View style={{
                backgroundColor: "#ECFDF5",
                borderColor: "#A7F3D0",
                borderWidth: 1,
                borderRadius: 12,
                padding: 14,
                marginBottom: 16,
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center"
              }}>
                <View>
                  <Text style={{ fontSize: 13, fontWeight: "700", color: "#065F46" }}>
                    {customer.name}
                  </Text>
                  <Text style={{ fontSize: 11, color: "#047857", marginTop: 2 }}>
                    Available Advance Credit
                  </Text>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Text style={{ fontSize: 18, fontWeight: "800", color: "#059669" }}>
                    ₹{availableAdvance.toLocaleString("en-IN")}
                  </Text>
                  <Pressable
                    style={{
                      marginTop: 4,
                      backgroundColor: "#059669",
                      paddingHorizontal: 8,
                      paddingVertical: 3,
                      borderRadius: 6
                    }}
                    onPress={() => setRefundAmount(String(availableAdvance))}
                  >
                    <Text style={{ fontSize: 10, fontWeight: "700", color: "#FFFFFF" }}>Full Refund</Text>
                  </Pressable>
                </View>
              </View>

              {/* Refund Amount Input */}
              <Text style={styles.label}>Refund Amount (₹) *</Text>
              <TextInput
                style={[
                  styles.input,
                  isOverLimit && { borderColor: colors.accent.danger }
                ]}
                value={refundAmount}
                onChangeText={setRefundAmount}
                placeholder="Enter amount to refund"
                keyboardType="numeric"
                placeholderTextColor={colors.text.muted}
              />

              {isOverLimit && (
                <Text style={{ fontSize: 11, color: colors.accent.danger, marginTop: -8, marginBottom: 10, fontWeight: "600" }}>
                  ⚠️ Refund cannot exceed available advance of ₹{availableAdvance.toLocaleString("en-IN")}.
                </Text>
              )}

              {/* Preset Chips */}
              <View style={{ flexDirection: "row", gap: 6, marginBottom: 14, flexWrap: "wrap" }}>
                {[500, 1000, 2000].filter(val => val < availableAdvance).map((preset) => (
                  <Pressable
                    key={preset}
                    style={{
                      paddingVertical: 4,
                      paddingHorizontal: 10,
                      borderRadius: 16,
                      backgroundColor: colors.bg.primary,
                      borderWidth: 1,
                      borderColor: colors.border.medium
                    }}
                    onPress={() => setRefundAmount(String(preset))}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "600", color: colors.text.secondary }}>
                      ₹{preset}
                    </Text>
                  </Pressable>
                ))}
                <Pressable
                  style={{
                    paddingVertical: 4,
                    paddingHorizontal: 10,
                    borderRadius: 16,
                    backgroundColor: "#FEF3C7",
                    borderWidth: 1,
                    borderColor: "#FCD34D"
                  }}
                  onPress={() => setRefundAmount(String(availableAdvance))}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", color: "#B45309" }}>
                    Full (₹{availableAdvance.toLocaleString("en-IN")})
                  </Text>
                </Pressable>
              </View>

              {/* Refund Method */}
              <Text style={styles.label}>Payment / Refund Method *</Text>
              <View style={styles.paymentMethodRow}>
                {["Cash", "UPI", "Bank Transfer", "Cheque"].map((m) => {
                  const active = refundMethod === m;
                  return (
                    <Pressable
                      key={m}
                      style={[
                        styles.methodBtn,
                        active && { backgroundColor: "#D97706", borderColor: "#D97706" }
                      ]}
                      onPress={() => setRefundMethod(m)}
                    >
                      <Text style={[styles.methodBtnText, active && { color: "#FFFFFF" }]}>
                        {m}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Refund Date */}
              <Text style={styles.label}>Refund Date *</Text>
              <Pressable
                style={styles.dateSelector}
                onPress={() => setIsRefundCalendarOpen(true)}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <MaterialIcons name="event" size={20} color="#D97706" />
                  <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text.primary }}>
                    {refundDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                  </Text>
                </View>
                <Text style={{ fontSize: 12, fontWeight: "700", color: "#D97706" }}>Change Date</Text>
              </Pressable>

              {/* Notes */}
              <Text style={styles.label}>Refund Reason / Notes (Optional)</Text>
              <TextInput
                style={styles.input}
                value={refundNotes}
                onChangeText={setRefundNotes}
                placeholder="e.g. Returned via UPI, client request"
                placeholderTextColor={colors.text.muted}
              />

              {/* Live Preview Summary Box */}
              <View style={{
                backgroundColor: colors.bg.primary,
                borderRadius: 10,
                padding: 12,
                marginVertical: 14,
                borderWidth: 1,
                borderColor: colors.border.subtle,
                gap: 6
              }}>
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.muted, textTransform: "uppercase" }}>
                  Settlement Preview
                </Text>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: 12, color: colors.text.secondary }}>Available Advance Credit:</Text>
                  <Text style={{ fontSize: 12, fontWeight: "600", color: colors.accent.success }}>
                    ₹{availableAdvance.toLocaleString("en-IN")}
                  </Text>
                </View>
                {amtNum > 0 && (
                  <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                    <Text style={{ fontSize: 12, color: colors.text.secondary }}>(-) Refund Amount:</Text>
                    <Text style={{ fontSize: 12, fontWeight: "600", color: "#D97706" }}>
                      -₹{amtNum.toLocaleString("en-IN")}
                    </Text>
                  </View>
                )}
                <View style={{ height: 1, backgroundColor: colors.border.subtle, marginVertical: 4 }} />
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text.primary }}>
                    Remaining Advance:
                  </Text>
                  <Text style={{
                    fontSize: 14,
                    fontWeight: "800",
                    color: remainingAdv > 0 ? colors.accent.success : colors.text.primary
                  }}>
                    {remainingAdv === 0 && amtNum > 0 ? "₹0 (Cleared)" : `₹${remainingAdv.toLocaleString("en-IN")}`}
                  </Text>
                </View>
              </View>

              {/* Action buttons */}
              <View style={{ flexDirection: "row", gap: 10, marginTop: 6, marginBottom: 20 }}>
                <Pressable
                  style={[styles.formActionBtn, styles.cancelBtn, { flex: 1 }]}
                  onPress={() => setIsRefundModalOpen(false)}
                  disabled={isSavingRefund}
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.formActionBtn,
                    styles.saveBtn,
                    { flex: 2, backgroundColor: isOverLimit || amtNum <= 0 ? colors.text.muted : "#D97706" }
                  ]}
                  onPress={handleSaveRefund}
                  disabled={isSavingRefund || isOverLimit || amtNum <= 0}
                >
                  {isSavingRefund ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, justifyContent: "center" }}>
                      <MaterialIcons name="assignment-return" size={16} color="#FFFFFF" />
                      <Text style={styles.saveBtnText}>Confirm Refund</Text>
                    </View>
                  )}
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>

        {/* Refund Calendar Modal */}
        <EasyCalendarModal
          visible={isRefundCalendarOpen}
          date={refundDate}
          onSelectDate={(d) => {
            setRefundDate(d);
            setIsRefundCalendarOpen(false);
          }}
          onClose={() => setIsRefundCalendarOpen(false)}
          title="Select Refund Date"
        />
      </Modal>
    );
  };

  const ledgerColumnHeader =
    ledgerFeedItems.length === 0 ? null : ledgerViewMode === "daily" ? (
      <View style={styles.ledgerTable}>
        <View style={styles.ledgerHeaderRow}>
          <Text style={[styles.ledgerHeaderCell, { flex: 1.5 }]} {...compactBadgeTextProps}>Date</Text>
          <Text style={[styles.ledgerHeaderCell, { flex: 2, textAlign: "right" }]} {...compactBadgeTextProps}>First Orders</Text>
          <Text style={[styles.ledgerHeaderCell, { flex: 1.8, textAlign: "right" }]} {...compactBadgeTextProps}>Payments</Text>
          <Text style={[styles.ledgerHeaderCell, { flex: 2, textAlign: "right" }]} {...compactBadgeTextProps}>Last Amount</Text>
        </View>
      </View>
    ) : (
      <View style={styles.ledgerTable}>
        <View style={styles.ledgerHeaderRow}>
          <Text style={[styles.ledgerHeaderCell, { flex: 1.5 }]} {...compactBadgeTextProps}>Date & Time</Text>
          <Text style={[styles.ledgerHeaderCell, { flex: 2.1 }]} {...compactBadgeTextProps}>Details</Text>
          <Text style={[styles.ledgerHeaderCell, { flex: 1.5, textAlign: "right" }]} {...compactBadgeTextProps}>Order Amt</Text>
          <Text style={[styles.ledgerHeaderCell, { flex: 1.5, textAlign: "right" }]} {...compactBadgeTextProps}>Payment</Text>
          <Text style={[styles.ledgerHeaderCell, { flex: 1.5, textAlign: "right" }]} {...compactBadgeTextProps}>Balance</Text>
        </View>
      </View>
    );

  const ledgerEmptyComponent = (
    <View style={styles.ledgerCardItemContainer}>
      <Text style={styles.emptyText}>
        {ledgerViewMode === "daily"
          ? "No daily data recorded matching the selected date filters."
          : "No transactions recorded matching the selected filters."}
      </Text>
    </View>
  );

  const ledgerFooterComponent = <View style={styles.ledgerCardFooter} />;

  return (
    <AnimatedPage>
      <FlatList
        data={ledgerFeedItems}
        keyExtractor={ledgerFeedKeyExtractor}
        renderItem={renderLedgerFeedItem}
        contentContainerStyle={[styles.container, { paddingBottom: scrollBottomPadding }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        ListEmptyComponent={ledgerEmptyComponent}
        ListFooterComponent={ledgerFooterComponent}
        ListHeaderComponent={
          <View>
            {/* Header */}
            <View style={styles.header}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                {isLocked ? (
                  <View style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    backgroundColor: colors.accent.warning + "18",
                    borderColor: colors.accent.warning + "50",
                    borderWidth: 1,
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 10,
                  }}>
                    <MaterialIcons name="lock" size={16} color={colors.accent.warning} />
                    <Text style={{ fontSize: 12, fontWeight: "800", color: colors.accent.warning }}>
                      CUSTOMER VIEW (LOCKED)
                    </Text>
                  </View>
                ) : (
                  <BackButton label="Customers Registry" onPress={() => router.push("/customers")} style={{ marginBottom: 0 }} />
                )}

                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Pressable
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      backgroundColor: isLocked ? colors.accent.danger : (colors.accent.primary + "15"),
                      borderColor: isLocked ? colors.accent.danger : (colors.accent.primary + "40"),
                      borderWidth: 1,
                      paddingHorizontal: 12,
                      paddingVertical: 7,
                      borderRadius: 20,
                    }}
                    onPress={() => {
                      if (isLocked) {
                        setShowUnlockModal(true);
                      } else {
                        handleLockScreen();
                      }
                    }}
                  >
                    <MaterialIcons
                      name={isLocked ? "lock" : "lock-outline"}
                      size={16}
                      color={isLocked ? "#FFFFFF" : colors.accent.primary}
                    />
                    <Text style={{
                      fontSize: 12,
                      fontWeight: "700",
                      color: isLocked ? "#FFFFFF" : colors.accent.primary,
                    }}>
                      {isLocked ? "Unlock Screen" : "Lock for Customer"}
                    </Text>
                  </Pressable>
                </View>
              </View>
              <View style={styles.profileSummary}>
                <Pressable
                  onPress={() => {
                    if (isLocked) return;
                    if (customer.entityType && customer.entityType !== "customer") {
                      handleOpenSystemProfile();
                    }
                  }}
                  style={styles.avatar}
                >
                  <Text style={styles.avatarText}>
                    {customer.name?.substring(0, 2).toUpperCase() || "C"}
                  </Text>
                </Pressable>
                {customer.isSpecial && (
                  <View style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    backgroundColor: "#F59E0B20",
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 12,
                    marginBottom: 8,
                    borderColor: "#F59E0B40",
                    borderWidth: 1,
                  }}>
                    <MaterialIcons name="stars" size={14} color="#D97706" />
                    <Text style={{ fontSize: 10, fontWeight: "800", color: "#D97706", letterSpacing: 0.5 }}>SPECIAL CLIENT</Text>
                  </View>
                )}
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}>
                  <Pressable
                    onPress={() => {
                      if (isLocked) return;
                      if (customer.entityType && customer.entityType !== "customer") {
                        handleOpenSystemProfile();
                      }
                    }}
                  >
                    <Text selectable={true} style={styles.profileName}>{customer.name}</Text>
                  </Pressable>
                  <Pressable
                    style={{ padding: 4 }}
                    onPress={() => !isLocked && toggleFavoriteCustomer(customer.id)}
                    hitSlop={8}
                  >
                    <MaterialIcons
                      name={customer.isFavorite ? "star" : "star-border"}
                      size={26}
                      color={customer.isFavorite ? "#F59E0B" : colors.text.muted}
                    />
                  </Pressable>
                </View>

                {/* Advance Credit Badge */}
                {livePendingBalance < 0 && (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      backgroundColor: colors.accent.success + "18",
                      borderColor: colors.accent.success + "50",
                      borderWidth: 1.5,
                      borderRadius: 14,
                      paddingHorizontal: 12,
                      paddingVertical: 5,
                      marginTop: 6,
                      marginBottom: 2,
                    }}
                  >
                    <MaterialIcons name="account-balance-wallet" size={15} color={colors.accent.success} />
                    <Text style={{ fontSize: 12.5, fontWeight: "800", color: colors.accent.success }}>
                      Advance Credit: ₹{Math.abs(livePendingBalance).toLocaleString("en-IN")}
                    </Text>
                  </View>
                )}

                {/* Profile Markings Badges + Quick Add Button */}
                <View style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  flexWrap: "wrap",
                  gap: 6,
                  marginVertical: 6,
                }}>
                  {(customer.profileMarkings && customer.profileMarkings.length > 0) ? (
                    <>
                      {customer.profileMarkings.map((tag: string) => {
                        const cfg = getMarkingConfig(tag, theme.isDark);
                        return (
                          <Pressable
                            key={tag}
                            onPress={handleOpenMarkingModal}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 4,
                              backgroundColor: cfg.bg,
                              borderColor: cfg.border,
                              borderWidth: 1.5,
                              borderRadius: 14,
                              paddingHorizontal: 8,
                              paddingVertical: 3,
                            }}
                          >
                            <MaterialIcons name={cfg.icon} size={13} color={cfg.color} />
                            <Text style={{ fontSize: 11, fontWeight: "800", color: cfg.color, letterSpacing: 0.3 }}>
                              {tag}
                            </Text>
                          </Pressable>
                        );
                      })}
                      <Pressable
                        onPress={handleOpenMarkingModal}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 2,
                          backgroundColor: colors.accent.primary + "18",
                          borderColor: colors.accent.primary + "40",
                          borderWidth: 1,
                          borderRadius: 14,
                          paddingHorizontal: 6,
                          paddingVertical: 3,
                        }}
                      >
                        <MaterialIcons name="add" size={14} color={colors.accent.primary} />
                      </Pressable>
                    </>
                  ) : (
                    <Pressable
                      onPress={handleOpenMarkingModal}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        backgroundColor: colors.accent.primary + "15",
                        borderColor: colors.accent.primary + "35",
                        borderWidth: 1,
                        borderRadius: 14,
                        paddingHorizontal: 10,
                        paddingVertical: 3,
                      }}
                    >
                      <MaterialIcons name="label-outline" size={13} color={colors.accent.primary} />
                      <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }}>
                        + Mark Profile (Engineer, Ministry...)
                      </Text>
                    </Pressable>
                  )}
                </View>

                {customer.entityType && customer.entityType !== "customer" && (
                  <Pressable
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      backgroundColor: colors.accent.primary + "18",
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 12,
                      marginTop: 6,
                      borderWidth: 1,
                      borderColor: colors.accent.primary + "40",
                    }}
                    onPress={handleOpenSystemProfile}
                  >
                    <MaterialIcons
                      name={customer.entityType === "worker" ? "groups" : customer.entityType === "supplier" ? "perm-contact-calendar" : "local-shipping"}
                      size={14}
                      color={colors.accent.primary}
                    />
                    <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }}>
                      View {customer.entityType === "worker" ? "Worker" : customer.entityType === "supplier" ? "Supplier" : "Delivery Partner"} Profile ↗
                    </Text>
                  </Pressable>
                )}
                {(() => {
                  const numbers = getOrderedCustomerPhones(customer);
                  const primaryPhone = (customer.phone || numbers[0] || "").trim();

                  if (numbers.length > 0) {
                    return (
                      <View style={{ gap: 6, alignItems: "center", marginTop: 4 }}>
                        {numbers.map((phoneNum: string, index: number) => {
                          const isPrimary = numbers.length > 1
                            ? phoneNum === primaryPhone
                            : index === 0;
                          return (
                            <View key={`${phoneNum}-${index}`} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                              <Pressable
                                style={[
                                  styles.phoneRow,
                                  isPrimary && numbers.length > 1 && styles.phoneRowPrimary,
                                ]}
                                onPress={() => {
                                  if (phoneNum) Linking.openURL(`tel:${phoneNum}`);
                                }}
                                onLongPress={() => handleSetPrimaryPhone(phoneNum)}
                                delayLongPress={400}
                                accessibilityHint={
                                  numbers.length > 1 && !isPrimary
                                    ? "Long press to set as primary number"
                                    : undefined
                                }
                              >
                                <MaterialIcons name="phone" size={16} color={colors.accent.success} />
                                <Text style={styles.profilePhone}>{phoneNum}</Text>
                                {isPrimary && numbers.length > 1 && (
                                  <View style={styles.primaryPhoneBadge}>
                                    <MaterialIcons name="star" size={11} color="#15803d" />
                                    <Text style={styles.primaryPhoneBadgeText}>Primary</Text>
                                  </View>
                                )}
                              </Pressable>
                              {index === 0 && (
                                <Pressable
                                  style={{ padding: 4, borderRadius: 12, backgroundColor: colors.accent.primary + "15" }}
                                  onPress={handleOpenPhoneModal}
                                >
                                  <MaterialIcons name="add" size={16} color={colors.accent.primary} />
                                </Pressable>
                              )}
                            </View>
                          );
                        })}
                        {numbers.length > 1 && (
                          <Text style={styles.primaryPhoneHint}>
                            Long press a number to set as primary
                          </Text>
                        )}
                      </View>
                    );
                  } else {
                    return (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 4 }}>
                        <Text style={styles.noPhoneText}>No contact number recorded</Text>
                        <Pressable
                          style={{ padding: 4, borderRadius: 12, backgroundColor: colors.accent.primary + "15" }}
                          onPress={handleOpenPhoneModal}
                        >
                          <MaterialIcons name="add" size={16} color={colors.accent.primary} />
                        </Pressable>
                      </View>
                    );
                  }
                })()}

                {/* Last/Next Due Date display */}
                {Number(customer.balance) < 0 ? (
                  <View style={[styles.lastDueBadgeRow, { backgroundColor: "#ECFDF5", borderColor: "#A7F3D0", borderWidth: 1 }]}>
                    <MaterialIcons name="stars" size={14} color="#059669" />
                    <Text style={[styles.lastDueBadgeText, { color: "#059669", fontWeight: "700" }]}>
                      Advance Balance Active: ₹{Math.abs(Number(customer.balance || 0)).toLocaleString("en-IN")}
                    </Text>
                  </View>
                ) : lastDueDate ? (
                  <View style={[
                    styles.lastDueBadgeRow,
                    getDueDateStatus(lastDueDate) === "Overdue" ? styles.lastDueOverdue :
                      lastDueDate.status === "Completed" ? styles.lastDueCompleted : styles.lastDuePending
                  ]}>
                    <MaterialIcons
                      name={getDueDateStatus(lastDueDate) === "Overdue" ? "error-outline" :
                        lastDueDate.status === "Completed" ? "check-circle" : "event"}
                      size={14}
                      color={
                        getDueDateStatus(lastDueDate) === "Overdue" ? "#991b1b" :
                          lastDueDate.status === "Completed" ? "#166534" : "#c2410c"
                      }
                    />
                    <Text style={[
                      styles.lastDueBadgeText,
                      {
                        color: getDueDateStatus(lastDueDate) === "Overdue" ? "#991b1b" :
                          lastDueDate.status === "Completed" ? "#166534" : "#c2410c"
                      }
                    ]}>
                      {getDueDateStatus(lastDueDate) === "Overdue" ? "Overdue: " :
                        lastDueDate.status === "Completed" ? "Last Due (Paid): " : "Next Due: "}
                      {formatDueDate(lastDueDate.date)}
                    </Text>
                  </View>
                ) : (
                  <View style={[styles.lastDueBadgeRow, styles.lastDueNone]}>
                    <MaterialIcons name="event-busy" size={14} color={colors.text.muted} />
                    <Text style={[styles.lastDueBadgeText, { color: colors.text.muted }]}>
                      No Due Dates Scheduled
                    </Text>
                  </View>
                )}

                {/* Quick Add Due Date button (hidden if customer has advance balance) */}
                {Number(customer.balance) >= 0 && (
                  <Pressable
                    style={styles.quickAddDueBtn}
                    onPress={openAddForm}
                  >
                    <MaterialIcons name="add-alarm" size={14} color={colors.accent.primary} />
                    <Text style={styles.quickAddDueBtnText}>Add Due Date</Text>
                  </Pressable>
                )}

                {/* Special Customer Selection Checkbox */}
                <Pressable
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    marginTop: 12,
                    paddingVertical: 6,
                    paddingHorizontal: 12,
                    borderRadius: 8,
                    backgroundColor: customer.isSpecial ? "#F59E0B15" : colors.bg.primary,
                    borderWidth: 1,
                    borderColor: customer.isSpecial ? "#F59E0B40" : colors.border.medium,
                    alignSelf: "center",
                  }}
                  onPress={async () => {
                    const newValue = !customer.isSpecial;
                    const success = await updateCustomerDetails(customer.id, {
                      isSpecial: newValue,
                    });
                    if (!success) {
                      Alert.alert("Error", "Failed to update special customer status.");
                    }
                  }}
                >
                  <MaterialIcons
                    name={customer.isSpecial ? "check-box" : "check-box-outline-blank"}
                    size={20}
                    color={customer.isSpecial ? "#D97706" : colors.text.muted}
                  />
                  <Text style={{
                    fontSize: 13,
                    fontWeight: "600",
                    color: customer.isSpecial ? "#D97706" : colors.text.secondary,
                  }}>
                    Special Customer Selection
                  </Text>
                </Pressable>

                {/* Receive Payment & Balance Discount Button */}
                <Pressable
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    marginTop: 14,
                    paddingVertical: 12,
                    paddingHorizontal: 16,
                    borderRadius: 12,
                    backgroundColor: colors.accent.success,
                    width: "100%",
                    shadowColor: colors.accent.success,
                    shadowOffset: { width: 0, height: 2 },
                    shadowOpacity: 0.2,
                    shadowRadius: 4,
                    elevation: 3,
                  }}
                  onPress={openPayModal}
                >
                  <MaterialIcons name="account-balance-wallet" size={20} color="#FFFFFF" />
                  <Text style={{ fontSize: 13.5, fontWeight: "800", color: "#FFFFFF", letterSpacing: 0.3 }}>
                    Receive Payment & Balance Discount
                  </Text>
                </Pressable>

                {/* Refund Advance Button (for customers with advance credit) */}
                {Number(customer.balance) < 0 && (
                  <Pressable
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      marginTop: 8,
                      paddingVertical: 12,
                      paddingHorizontal: 16,
                      borderRadius: 12,
                      backgroundColor: "#D97706",
                      width: "100%",
                      shadowColor: "#D97706",
                      shadowOffset: { width: 0, height: 2 },
                      shadowOpacity: 0.2,
                      shadowRadius: 4,
                      elevation: 3,
                    }}
                    onPress={openRefundModal}
                  >
                    <MaterialIcons name="assignment-return" size={20} color="#FFFFFF" />
                    <Text style={{ fontSize: 13.5, fontWeight: "800", color: "#FFFFFF", letterSpacing: 0.3 }}>
                      Refund Advance to Client
                    </Text>
                  </Pressable>
                )}

                {/* Share Account Statement Button */}
                <Pressable
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    marginTop: 8,
                    paddingVertical: 10,
                    paddingHorizontal: 16,
                    borderRadius: 12,
                    backgroundColor: colors.accent.primary,
                    width: "100%",
                  }}
                  onPress={() => setCustomerShareModalVisible(true)}
                >
                  <MaterialIcons name="share" size={18} color="#FFFFFF" />
                  <Text style={{ fontSize: 13, fontWeight: "700", color: "#FFFFFF" }}>
                    Share Account Statement (WhatsApp / PDF)
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* Business Metrics Grid */}
            <View style={styles.metricsGrid}>
              <Pressable style={styles.metricCard} onPress={openPayModal}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={styles.metricLabel}>
                    {livePendingBalance < 0 ? "Advance Amount" : "Pending Balance"}
                  </Text>
                  <MaterialIcons name="add-circle-outline" size={14} color={colors.accent.primary} />
                </View>
                <Text style={[
                  styles.metricValue,
                  livePendingBalance > 0 && { color: "#EF4444" },
                  livePendingBalance < 0 && { color: colors.accent.success },
                ]} {...currencyKpiTextProps}>
                  ₹{Math.abs(livePendingBalance).toLocaleString("en-IN")}
                </Text>
                <Text style={{ fontSize: 9.5, fontWeight: "700", color: colors.accent.primary, marginTop: 2 }} {...compactBadgeTextProps}>
                  + Pay / Discount ↗
                </Text>
              </Pressable>
              <View style={styles.metricCard}>
                <Text style={styles.metricLabel} {...compactBadgeTextProps}>Total Invoices</Text>
                <Text style={styles.metricValue} {...currencyKpiTextProps}>{customerOrders.length}</Text>
              </View>
              <View style={styles.metricCard}>
                <Text style={styles.metricLabel} {...compactBadgeTextProps}>Total Spent</Text>
                <Text style={[styles.metricValue, { color: colors.accent.success }]} {...currencyKpiTextProps}>
                  ₹{totalSpent.toLocaleString("en-IN")}
                </Text>
              </View>
            </View>

            {/* Meta Info */}
            <View style={styles.section}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, borderBottomWidth: 1, borderBottomColor: colors.border.subtle, paddingBottom: 8, marginBottom: 14 }}>
                <Text style={{ fontSize: 14, fontWeight: "700", color: colors.text.primary, textTransform: "uppercase", letterSpacing: 0.5, flexShrink: 1 }}>Client Profile Info</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <Pressable
                    disabled={isResettingProfile}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      paddingVertical: 4,
                      paddingHorizontal: 8,
                      borderRadius: 6,
                      backgroundColor: colors.accent.warning + "18",
                      borderColor: colors.accent.warning + "45",
                      borderWidth: 1,
                      opacity: isResettingProfile ? 0.6 : 1,
                    }}
                    onPress={handleResetProfileBalance}
                  >
                    {isResettingProfile ? (
                      <ActivityIndicator size="small" color={colors.accent.warning} style={{ marginRight: 4 }} />
                    ) : (
                      <MaterialIcons name="restart-alt" size={14} color={colors.accent.warning} style={{ marginRight: 4 }} />
                    )}
                    <Text style={{ fontSize: 12, fontWeight: "600", color: colors.accent.warning }}>
                      {isResettingProfile ? "Resetting..." : "Reset Profile"}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={{ flexDirection: "row", alignItems: "center", paddingVertical: 4, paddingHorizontal: 8, borderRadius: 6, backgroundColor: colors.accent.primary + "15" }}
                    onPress={handleOpenEditProfile}
                  >
                    <MaterialIcons name="edit" size={14} color={colors.accent.primary} style={{ marginRight: 4 }} />
                    <Text style={{ fontSize: 12, fontWeight: "600", color: colors.accent.primary }}>Edit Profile</Text>
                  </Pressable>
                </View>
              </View>
              {livePendingBalance < 0 && (
                <View style={[styles.infoBlock, { backgroundColor: colors.accent.success + "0C", paddingHorizontal: 10, borderRadius: 8, marginVertical: 2, borderBottomWidth: 1, borderBottomColor: colors.accent.success + "25" }]}>
                  <Text style={[styles.infoLabel, { color: colors.accent.success, fontWeight: "700" }]}>Advance Credit Balance</Text>
                  <Text style={[styles.infoVal, { color: colors.accent.success, fontWeight: "800", fontSize: 14 }]}>
                    ₹{Math.abs(livePendingBalance).toLocaleString("en-IN")} (Available with business)
                  </Text>
                </View>
              )}
              <View style={styles.infoBlock}>
                <Text style={styles.infoLabel}>Address</Text>
                <Text style={styles.infoVal}>{customer.address || "No address entered"}</Text>
              </View>
              <View style={[styles.infoBlock, { borderBottomWidth: 1 }]}>
                <Text style={styles.infoLabel}>Profile Markings</Text>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, flex: 1 }}>
                    {(customer.profileMarkings && customer.profileMarkings.length > 0) ? (
                      customer.profileMarkings.map((tag: string) => {
                        const cfg = getMarkingConfig(tag, theme.isDark);
                        return (
                          <View
                            key={tag}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 4,
                              backgroundColor: cfg.bg,
                              borderColor: cfg.border,
                              borderWidth: 1,
                              borderRadius: 8,
                              paddingHorizontal: 8,
                              paddingVertical: 2,
                            }}
                          >
                            <MaterialIcons name={cfg.icon} size={12} color={cfg.color} />
                            <Text style={{ fontSize: 11, fontWeight: "700", color: cfg.color }}>{tag}</Text>
                          </View>
                        );
                      })
                    ) : (
                      <Text style={styles.infoVal}>No profile markings assigned</Text>
                    )}
                  </View>
                  <Pressable
                    style={{ flexDirection: "row", alignItems: "center", paddingVertical: 4, paddingHorizontal: 8, borderRadius: 6, backgroundColor: colors.accent.primary + "15" }}
                    onPress={handleOpenMarkingModal}
                  >
                    <MaterialIcons name="edit" size={13} color={colors.accent.primary} style={{ marginRight: 4 }} />
                    <Text style={{ fontSize: 11.5, fontWeight: "600", color: colors.accent.primary }}>Change</Text>
                  </Pressable>
                </View>
              </View>
              <View style={[styles.infoBlock, { borderBottomWidth: 1 }]}>
                <Text style={styles.infoLabel}>Notes / Terms</Text>
                <Text style={styles.infoVal}>{customer.notes || "No notes on this client"}</Text>
              </View>
              <View style={[styles.infoBlock, { borderBottomWidth: 1 }]}>
                <Text style={styles.infoLabel}>Assigned Money Collector</Text>
                <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                  <Text style={styles.infoVal}>
                    {customer.collectorName || "No Collector Assigned"}
                  </Text>
                  <Pressable
                    style={styles.changeCollectorBtn}
                    onPress={() => setIsCollectorModalOpen(true)}
                  >
                    <MaterialIcons name="edit" size={14} color={colors.accent.primary} />
                    <Text style={styles.changeCollectorBtnText}>Change</Text>
                  </Pressable>
                </View>
              </View>
              <View style={[styles.infoBlock, { borderBottomWidth: 0, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }]}>
                <View style={{ flex: 1, marginRight: 16 }}>
                  <Text style={styles.infoLabel}>Due Date Alert Notifications</Text>
                  <Text style={styles.toggleRowInlineDesc}>
                    {customer.dueAlertsEnabled !== false
                      ? "Alerts enabled for this client's due dates"
                      : "Alerts disabled for this client"}
                  </Text>
                </View>
                <Switch
                  value={customer.dueAlertsEnabled !== false}
                  onValueChange={async (newValue) => {
                    const success = await updateCustomerDueAlerts(customer.id, newValue);
                    if (!success) {
                      Alert.alert("Error", "Failed to update notification settings.");
                    }
                  }}
                  trackColor={{ false: colors.border.medium, true: "#6C5CE740" }}
                  thumbColor={customer.dueAlertsEnabled !== false ? "#6C5CE7" : colors.text.muted}
                />
              </View>
            </View>

            {/* Payment Due Dates */}
            <View style={styles.section}>
              <View style={styles.sectionHeaderRow}>
                <Text style={[styles.sectionTitle, { borderBottomWidth: 0, marginBottom: 0, paddingBottom: 0 }]}>
                  Scheduled Due Dates
                </Text>
                <Pressable style={styles.addDueBtn} onPress={openAddForm}>
                  <MaterialIcons name="add" size={16} color={colors.bg.card} />
                  <Text style={styles.addDueBtnText}>Add Due Date</Text>
                </Pressable>
              </View>

              {/* Add Due Date Form */}
              {showAddForm && (
                <View style={styles.addDueForm}>
                  <Text style={styles.formLabel}>Target Due Date (YYYY-MM-DD)</Text>
                  <TextInput
                    style={styles.formInput}
                    value={dueDateStr}
                    onChangeText={setDueDateStr}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={colors.text.muted}
                  />

                  {/* Presets */}
                  <View style={styles.presetsRow}>
                    <Pressable style={styles.presetBtn} onPress={() => setDateOffset(3)}>
                      <Text style={styles.presetText}>+3 Days</Text>
                    </Pressable>
                    <Pressable style={styles.presetBtn} onPress={() => setDateOffset(7)}>
                      <Text style={styles.presetText}>+1 Week</Text>
                    </Pressable>
                    <Pressable style={styles.presetBtn} onPress={() => setDateOffset(14)}>
                      <Text style={styles.presetText}>+2 Weeks</Text>
                    </Pressable>
                    <Pressable style={styles.presetBtn} onPress={() => setDateOffset(30)}>
                      <Text style={styles.presetText}>+30 Days</Text>
                    </Pressable>
                  </View>

                  <Text style={styles.formLabel}>Notes / Purpose</Text>
                  <TextInput
                    style={styles.formInput}
                    value={dueNotes}
                    onChangeText={setDueNotes}
                    placeholder="e.g. Balance for block delivery"
                    placeholderTextColor={colors.text.muted}
                  />

                  <View style={styles.formActions}>
                    <Pressable
                      style={[styles.formActionBtn, styles.cancelBtn]}
                      onPress={() => setShowAddForm(false)}
                    >
                      <Text style={styles.cancelBtnText}>Cancel</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.formActionBtn, styles.saveBtn]}
                      onPress={handleAddDueDate}
                      disabled={savingDueDate}
                    >
                      {savingDueDate ? (
                        <ActivityIndicator size="small" color={colors.bg.card} />
                      ) : (
                        <Text style={styles.saveBtnText}>Save</Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              )}

              {/* Due Dates List */}
              {(!customer.dueDates || customer.dueDates.length === 0) ? (
                <Text style={styles.emptyText}>No due dates scheduled for this client.</Text>
              ) : (
                <View style={styles.dueDatesList}>
                  {[...customer.dueDates]
                    .sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime())
                    .map((item: any) => {
                      const status = getDueDateStatus(item);
                      let statusBg = "#fff7ed";
                      let statusText = "#c2410c";
                      let statusLabel = "Pending";

                      if (status === "Completed") {
                        statusBg = "#f0fdf4";
                        statusText = "#166534";
                        statusLabel = "Completed";
                      } else if (status === "Cancelled") {
                        statusBg = "#f3f4f6";
                        statusText = "#6b7280";
                        statusLabel = "Cancelled";
                      } else if (status === "Overdue") {
                        statusBg = "#fef2f2";
                        statusText = "#991b1b";
                        statusLabel = "Overdue";
                      }

                      return (
                        <View key={item.id} style={styles.dueDateRow}>
                          <View style={styles.dueRowLeft}>
                            <View style={styles.dueHeaderRow}>
                              <Text style={styles.dueDateText}>
                                {formatDueDate(item.date)}
                              </Text>
                              <View style={[styles.statusBadge, { backgroundColor: statusBg }]}>
                                <Text style={[styles.statusBadgeText, { color: statusText }]}>
                                  {statusLabel}
                                </Text>
                              </View>
                            </View>
                            {item.notes ? (
                              <Text style={styles.dueNotesText}>{item.notes}</Text>
                            ) : null}
                          </View>

                          <View style={styles.dueRowRight}>
                            <Pressable
                              style={styles.dueActionBtn}
                              onPress={() => handleToggleDueDateStatus(item)}
                            >
                              <MaterialIcons
                                name={item.status === "Completed" ? "check-circle" : "radio-button-unchecked"}
                                size={22}
                                color={item.status === "Completed" ? "#00D68F" : colors.text.muted}
                              />
                            </Pressable>
                            <Pressable
                              style={styles.dueActionBtn}
                              onPress={() => handleDeleteDueDate(item)}
                            >
                              <MaterialIcons name="delete-outline" size={22} color="#EF4444" />
                            </Pressable>
                          </View>
                        </View>
                      );
                    })}
                </View>
              )}
            </View>

            {/* Global Filter Bar */}
            <View style={styles.section}>
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <MaterialIcons name="filter-list" size={18} color={colors.accent.primary} />
                  <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text.primary, textTransform: "uppercase", letterSpacing: 0.5 }}>
                    Filter Period & View
                  </Text>
                </View>
                {(dateFilter !== "all" || itemSearchQuery !== "" || ledgerTypeFilter !== "all") && (
                  <Pressable
                    style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 6, backgroundColor: colors.accent.danger + "15" }}
                    onPress={() => {
                      setDateFilter("all");
                      setStartDate(null);
                      setEndDate(null);
                      setItemSearchQuery("");
                      setLedgerTypeFilter("all");
                    }}
                  >
                    <MaterialIcons name="refresh" size={13} color={colors.accent.danger} />
                    <Text style={{ fontSize: 11, fontWeight: "600", color: colors.accent.danger }}>Reset</Text>
                  </Pressable>
                )}
              </View>

              {/* Date Presets Row */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 4 }}>
                {[
                  { id: "all", label: "All Time" },
                  { id: "this_month", label: "This Month" },
                  { id: "last_30", label: "Last 30 Days" },
                  { id: "this_year", label: "This Year" },
                  { id: "custom", label: "Custom Range" },
                ].map((p) => {
                  const active = dateFilter === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      style={{
                        paddingVertical: 6,
                        paddingHorizontal: 12,
                        borderRadius: 20,
                        backgroundColor: active ? colors.accent.primary : colors.bg.primary,
                        borderWidth: 1,
                        borderColor: active ? colors.accent.primary : colors.border.medium,
                      }}
                      onPress={() => setDateFilter(p.id as any)}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: "600", color: active ? "#FFFFFF" : colors.text.secondary }}>
                        {p.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Custom Date Range Selectors */}
              {dateFilter === "custom" && (
                <View style={{ flexDirection: "row", gap: 10, marginTop: 10, alignItems: "center" }}>
                  <Pressable
                    style={{
                      flex: 1,
                      flexDirection: "row",
                      alignItems: "center",
                      padding: 8,
                      borderRadius: 8,
                      backgroundColor: colors.bg.primary,
                      borderWidth: 1,
                      borderColor: colors.border.medium,
                    }}
                    onPress={() => setIsSelectingStartDate(true)}
                  >
                    <MaterialIcons name="event" size={16} color={colors.accent.primary} style={{ marginRight: 6 }} />
                    <View>
                      <Text style={{ fontSize: 8.5, color: colors.text.muted, fontWeight: "700", textTransform: "uppercase" }}>From Date</Text>
                      <Text style={{ fontSize: 11.5, fontWeight: "600", color: colors.text.primary }}>
                        {startDate ? startDate.toLocaleDateString("en-IN") : "Select Start"}
                      </Text>
                    </View>
                  </Pressable>

                  <Pressable
                    style={{
                      flex: 1,
                      flexDirection: "row",
                      alignItems: "center",
                      padding: 8,
                      borderRadius: 8,
                      backgroundColor: colors.bg.primary,
                      borderWidth: 1,
                      borderColor: colors.border.medium,
                    }}
                    onPress={() => setIsSelectingEndDate(true)}
                  >
                    <MaterialIcons name="event" size={16} color={colors.accent.primary} style={{ marginRight: 6 }} />
                    <View>
                      <Text style={{ fontSize: 8.5, color: colors.text.muted, fontWeight: "700", textTransform: "uppercase" }}>To Date</Text>
                      <Text style={{ fontSize: 11.5, fontWeight: "600", color: colors.text.primary }}>
                        {endDate ? endDate.toLocaleDateString("en-IN") : "Select End"}
                      </Text>
                    </View>
                  </Pressable>
                </View>
              )}
            </View>

            {/* Item Wise Total Section */}
            <View style={styles.section}>
              <View style={styles.sectionHeaderRow}>
                <Text style={[styles.sectionTitle, { borderBottomWidth: 0, marginBottom: 0, paddingBottom: 0 }]}>
                  Item-Wise Purchase Totals
                </Text>
                <View style={{ backgroundColor: colors.accent.primary + "15", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 }}>
                  <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }}>
                    {itemWiseTotals.length} {itemWiseTotals.length === 1 ? "Item" : "Items"}
                  </Text>
                </View>
              </View>

              {/* Item Search Input */}
              <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: colors.bg.primary, borderRadius: 8, borderWidth: 1, borderColor: colors.border.medium, paddingHorizontal: 10, marginBottom: 12 }}>
                <MaterialIcons name="search" size={18} color={colors.text.muted} style={{ marginRight: 6 }} />
                <TextInput
                  value={itemSearchQuery}
                  onChangeText={setItemSearchQuery}
                  placeholder="Search item by name..."
                  placeholderTextColor={colors.text.muted}
                  style={{ flex: 1, paddingVertical: 6, fontSize: 12, color: colors.text.primary }}
                />
                {itemSearchQuery !== "" && (
                  <Pressable onPress={() => setItemSearchQuery("")} style={{ padding: 4 }}>
                    <MaterialIcons name="cancel" size={16} color={colors.text.muted} />
                  </Pressable>
                )}
              </View>

              {itemWiseTotals.length === 0 ? (
                <Text style={styles.emptyText}>No item purchase history matches the selected filters.</Text>
              ) : (
                <View style={styles.ledgerTable}>
                  {/* Header row */}
                  <View style={styles.ledgerHeaderRow}>
                    <Text style={[styles.ledgerHeaderCell, { flex: 2.5 }]}>Item Name</Text>
                    <Text style={[styles.ledgerHeaderCell, { flex: 1.5, textAlign: "right" }]}>Total Qty</Text>
                    <Text style={[styles.ledgerHeaderCell, { flex: 1.8, textAlign: "right" }]}>Total Amount</Text>
                  </View>

                  {/* Data rows */}
                  {itemWiseTotals.map((item, idx) => (
                    <View key={item.itemId || idx} style={styles.ledgerRow}>
                      <View style={{ flex: 2.5 }}>
                        <Text style={{ fontSize: 12.5, fontWeight: "600", color: colors.text.primary }}>
                          {item.itemName}
                        </Text>
                        {item.rateType ? (
                          <Text style={{ fontSize: 9.5, color: colors.text.muted, marginTop: 1 }}>
                            Rate Unit: {item.rateType}
                          </Text>
                        ) : null}
                      </View>
                      <Text style={[styles.ledgerCell, { flex: 1.5, textAlign: "right", fontWeight: "600", color: colors.text.primary }]}>
                        {item.totalQuantity.toLocaleString("en-IN")}
                      </Text>
                      <Text style={[styles.ledgerCell, { flex: 1.8, textAlign: "right", fontWeight: "700", color: colors.accent.success }]}>
                        ₹{item.totalAmount.toLocaleString("en-IN")}
                      </Text>
                    </View>
                  ))}

                  {/* Grand Total Row */}
                  <View style={[styles.ledgerRow, { backgroundColor: colors.bg.primary, borderBottomWidth: 0, paddingTop: 10, paddingBottom: 10, marginTop: 4, borderRadius: 6 }]}>
                    <Text style={{ flex: 2.5, fontSize: 12, fontWeight: "800", color: colors.text.primary, textTransform: "uppercase" }}>
                      Grand Total
                    </Text>
                    <Text style={[styles.ledgerCell, { flex: 1.5, textAlign: "right", fontWeight: "800", color: colors.text.primary }]}>
                      {itemWiseOverall.totalQty.toLocaleString("en-IN")}
                    </Text>
                    <Text style={[styles.ledgerCell, { flex: 1.8, textAlign: "right", fontWeight: "800", color: colors.accent.success }]}>
                      ₹{itemWiseOverall.totalAmt.toLocaleString("en-IN")}
                    </Text>
                  </View>
                </View>
              )}
            </View>

            {/* Separate Box: Unavailable to Deliver Orders (Minimised & Collapsible) */}
            <View style={[styles.section, { borderColor: "#F59E0B45", padding: 12 }]}>
              <Pressable
                onPress={() => setIsUnavailableBoxExpanded((prev) => !prev)}
                style={[
                  styles.sectionHeaderRow,
                  !isUnavailableBoxExpanded && { borderBottomWidth: 0, marginBottom: 0, paddingBottom: 0 },
                  isUnavailableBoxExpanded && { marginBottom: 8, paddingBottom: 6 },
                ]}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                  <MaterialIcons name="event-busy" size={16} color="#D97706" />
                  <Text style={[styles.sectionTitle, { fontSize: 12.5, borderBottomWidth: 0, marginBottom: 0, paddingBottom: 0 }]}>
                    Unavailable Orders
                  </Text>
                </View>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <View style={{ backgroundColor: "#FEF3C7", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 }}>
                    <Text style={{ fontSize: 10.5, fontWeight: "700", color: "#B45309" }}>
                      {customerUnavailableOrders.length}
                    </Text>
                  </View>
                  <MaterialIcons
                    name={isUnavailableBoxExpanded ? "expand-less" : "expand-more"}
                    size={20}
                    color={colors.text.muted}
                  />
                </View>
              </Pressable>

              {isUnavailableBoxExpanded && (
                customerUnavailableOrders.length === 0 ? (
                  <Text style={[styles.emptyText, { paddingVertical: 4, fontSize: 12 }]}>
                    No unavailable-to-deliver orders.
                  </Text>
                ) : (
                  <View style={{ gap: 6 }}>
                    {customerUnavailableOrders.map((u: any) => {
                      const dt = resolveOrderDateTime(u);
                      const itemsSummary = Array.isArray(u.items) && u.items.length > 0
                        ? u.items.map((it: any) => `${it.itemName || it.name} x${it.quantity || it.qty || 1}`).join(", ")
                        : (u.itemName ? `${u.itemName}${u.quantity ? ` x${u.quantity}` : ""}` : "");

                      return (
                        <View
                          key={u.id}
                          style={{
                            backgroundColor: colors.bg.primary,
                            borderRadius: 8,
                            paddingVertical: 7,
                            paddingHorizontal: 9,
                            borderWidth: 1,
                            borderColor: "#F59E0B35",
                            borderLeftWidth: 3,
                            borderLeftColor: "#D97706",
                          }}
                        >
                          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                            <Text style={{ flex: 1, fontSize: 12, fontWeight: "700", color: colors.text.primary }} numberOfLines={1}>
                              <Text style={{ fontSize: 11, fontWeight: "600", color: colors.text.muted }}>
                                {dt.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })} •{" "}
                              </Text>
                              <Text style={{ color: "#B45309" }}>{u.reason}</Text>
                            </Text>
                            {!isLocked && (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                <Pressable onPress={() => handleOpenEditUnavailable(u)} hitSlop={8}>
                                  <MaterialIcons name="edit" size={14} color={colors.accent.primary} />
                                </Pressable>
                                <Pressable onPress={() => handleDeleteUnavailableEntry(u)} hitSlop={8}>
                                  <MaterialIcons name="delete-outline" size={15} color={colors.accent.danger} />
                                </Pressable>
                              </View>
                            )}
                          </View>

                          {(itemsSummary || Number(u.total || 0) > 0 || u.notes) && (
                            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 3, gap: 6 }}>
                              <Text style={{ flex: 1, fontSize: 10.5, color: colors.text.secondary }} numberOfLines={1}>
                                {itemsSummary || u.notes || "Order Details"}
                              </Text>
                              {Number(u.total || 0) > 0 && (
                                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.primary }}>
                                  ₹{Number(u.total).toLocaleString("en-IN")}
                                </Text>
                              )}
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )
              )}
            </View>

            {/* Customer Ledger Section Header Card Cap */}
            <View style={styles.ledgerCardTop}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderBottomWidth: 1, borderBottomColor: colors.border.subtle, paddingBottom: 8, marginBottom: 12 }}>
                <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text.primary, textTransform: "uppercase", letterSpacing: 0.5 }}>
                  Customer Transaction Ledger
                </Text>
                <Pressable
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingVertical: 4,
                    paddingHorizontal: 8,
                    borderRadius: 6,
                    backgroundColor: colors.accent.primary + "15",
                    borderWidth: 1,
                    borderColor: colors.accent.primary + "30",
                  }}
                  onPress={() => setLedgerSortOrder(ledgerSortOrder === "desc" ? "asc" : "desc")}
                >
                  <MaterialIcons
                    name={ledgerSortOrder === "desc" ? "arrow-upward" : "arrow-downward"}
                    size={14}
                    color={colors.accent.primary}
                  />
                  <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }}>
                    {ledgerSortOrder === "desc" ? "Newest First ⬆" : "Oldest First ⬇"}
                  </Text>
                </Pressable>
              </View>

              {/* Daily Calculation Overview KPI Cards */}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
                <View style={{ flex: 1, minWidth: 96, backgroundColor: colors.bg.primary, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border.subtle }}>
                  <Text style={{ fontSize: 9.5, fontWeight: "700", color: colors.text.muted, textTransform: "uppercase", letterSpacing: 0.3 }} {...compactBadgeTextProps}>
                    First Orders Total
                  </Text>
                  <Text style={{ fontSize: 13.5, fontWeight: "800", color: colors.accent.primary, marginTop: 3 }} {...currencyKpiTextProps}>
                    ₹{dailyMetricsOverall.totalFirstOrders.toLocaleString("en-IN")}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 96, backgroundColor: colors.bg.primary, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border.subtle }}>
                  <Text style={{ fontSize: 9.5, fontWeight: "700", color: colors.text.muted, textTransform: "uppercase", letterSpacing: 0.3 }} {...compactBadgeTextProps}>
                    Payments Rec.
                  </Text>
                  <Text style={{ fontSize: 13.5, fontWeight: "800", color: colors.accent.success, marginTop: 3 }} {...currencyKpiTextProps}>
                    ₹{dailyMetricsOverall.totalPaymentsRec.toLocaleString("en-IN")}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 96, backgroundColor: colors.bg.primary, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border.subtle }}>
                  <Text style={{ fontSize: 9.5, fontWeight: "700", color: colors.text.muted, textTransform: "uppercase", letterSpacing: 0.3 }} {...compactBadgeTextProps}>
                    Last Amount (Closing)
                  </Text>
                  <Text style={{ fontSize: 13.5, fontWeight: "800", color: colors.accent.danger, marginTop: 3 }} {...currencyKpiTextProps}>
                    ₹{dailyMetricsOverall.latestLastAmount.toLocaleString("en-IN")}
                  </Text>
                </View>
              </View>

              {/* Mode Switcher & Type Filter Tabs */}
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
                {/* View Mode Toggle (All Transactions vs Daily Breakdown) */}
                <View style={{ flexDirection: "row", backgroundColor: colors.bg.primary, padding: 2, borderRadius: 8, borderWidth: 1, borderColor: colors.border.subtle }}>
                  <Pressable
                    style={{
                      paddingVertical: 5,
                      paddingHorizontal: 10,
                      borderRadius: 6,
                      backgroundColor: ledgerViewMode === "all" ? colors.accent.primary : "transparent",
                    }}
                    onPress={() => setLedgerViewMode("all")}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "700", color: ledgerViewMode === "all" ? "#FFFFFF" : colors.text.secondary }}>
                      All Entries
                    </Text>
                  </Pressable>
                  <Pressable
                    style={{
                      paddingVertical: 5,
                      paddingHorizontal: 10,
                      borderRadius: 6,
                      backgroundColor: ledgerViewMode === "daily" ? colors.accent.primary : "transparent",
                    }}
                    onPress={() => setLedgerViewMode("daily")}
                  >
                    <Text style={{ fontSize: 11, fontWeight: "700", color: ledgerViewMode === "daily" ? "#FFFFFF" : colors.text.secondary }}>
                      📊 Daily Breakdown
                    </Text>
                  </Pressable>
                </View>

                {/* Type Filter Tabs */}
                {ledgerViewMode === "all" && (
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    {[
                      { id: "all", label: "All Types" },
                      { id: "order", label: "Invoices" },
                      { id: "payment", label: "Payments" },
                    ].map((tab) => {
                      const active = ledgerTypeFilter === tab.id;
                      return (
                        <Pressable
                          key={tab.id}
                          style={{
                            paddingVertical: 4,
                            paddingHorizontal: 10,
                            borderRadius: 6,
                            backgroundColor: active ? colors.accent.primary + "20" : colors.bg.primary,
                            borderWidth: 1,
                            borderColor: active ? colors.accent.primary : colors.border.subtle,
                          }}
                          onPress={() => setLedgerTypeFilter(tab.id as any)}
                        >
                          <Text style={{ fontSize: 11, fontWeight: "600", color: active ? colors.accent.primary : colors.text.secondary }}>
                            {tab.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>

              {ledgerColumnHeader}
            </View>
          </View>
        }
      />

      {/* Collector Select Modal */}
      <Modal
        visible={isCollectorModalOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setIsCollectorModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setIsCollectorModalOpen(false)} />
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Select Money Collector</Text>
              <Pressable style={styles.modalCloseBtn} onPress={() => setIsCollectorModalOpen(false)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            {updatingCollector ? (
              <View style={styles.modalLoading}>
                <ActivityIndicator size="large" color={colors.accent.primary} />
                <Text style={styles.modalLoadingText}>Assigning collector...</Text>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                {/* List Option to Unassign Collector */}
                <Pressable
                  style={[
                    styles.collectorRow,
                    !customer.collectorId && styles.selectedCollectorRow,
                  ]}
                  onPress={() => handleAssignCollector(null)}
                >
                  <View style={styles.collectorInfo}>
                    <View style={[styles.collectorAvatar, { backgroundColor: colors.border.subtle }]}>
                      <MaterialIcons name="person-off" size={20} color={colors.text.muted} />
                    </View>
                    <Text style={[styles.collectorName, !customer.collectorId && styles.selectedCollectorName]}>
                      Unassigned (No Collector)
                    </Text>
                  </View>
                  {!customer.collectorId && (
                    <MaterialIcons name="check" size={20} color={colors.accent.primary} />
                  )}
                </Pressable>

                {/* List available collectors */}
                {collectors.length === 0 ? (
                  <View style={styles.emptyCollectors}>
                    <Text style={styles.emptyCollectorsText}>No money collectors registered in settings.</Text>
                  </View>
                ) : (
                  collectors.map((col: any) => {
                    const isSelected = customer.collectorId === col.id;
                    return (
                      <Pressable
                        key={col.id}
                        style={[
                          styles.collectorRow,
                          isSelected && styles.selectedCollectorRow,
                        ]}
                        onPress={() => handleAssignCollector(col)}
                      >
                        <View style={styles.collectorInfo}>
                          <View style={[styles.collectorAvatar, { backgroundColor: "#6C5CE720" }]}>
                            <Text style={styles.collectorInitials}>
                              {col.name?.substring(0, 2).toUpperCase() || "MC"}
                            </Text>
                          </View>
                          <Text style={[styles.collectorName, isSelected && styles.selectedCollectorName]}>
                            {col.name}
                          </Text>
                        </View>
                        {isSelected && (
                          <MaterialIcons name="check" size={20} color={colors.accent.primary} />
                        )}
                      </Pressable>
                    );
                  })
                )}
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
      {renderEditLedgerModal()}
      {renderLedgerCalendarPicker()}
      {renderEditProfileModal()}
      {renderPhoneNumbersModal()}
      {renderMarkingModal()}
      {renderPayModal()}
      {renderRefundModal()}
      <EasyCalendarModal
        visible={isSelectingStartDate}
        date={startDate || new Date()}
        onSelectDate={(selectedDate) => {
          setStartDate(selectedDate);
          setIsSelectingStartDate(false);
        }}
        onClose={() => setIsSelectingStartDate(false)}
        title="Select Start Date"
      />
      <EasyCalendarModal
        visible={isSelectingEndDate}
        date={endDate || new Date()}
        onSelectDate={(selectedDate) => {
          setEndDate(selectedDate);
          setIsSelectingEndDate(false);
        }}
        onClose={() => setIsSelectingEndDate(false)}
        title="Select End Date"
      />
      {customerShareData && (
        <CustomerShareBottomSheet
          visible={customerShareModalVisible}
          onClose={() => setCustomerShareModalVisible(false)}
          customerData={customerShareData}
          company={companyInfo}
          isDark={theme.isDark}
        />
      )}

      {renderUnlockModal()}

      {/* Edit Unavailable Order Reason Modal */}
      <Modal
        visible={!!editingUnavailableOrder}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setEditingUnavailableOrder(null)}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 20) }]}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setEditingUnavailableOrder(null)} />
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Edit Unavailable Reason</Text>
              <Pressable style={styles.modalCloseBtn} onPress={() => setEditingUnavailableOrder(null)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <Text style={styles.label}>Reason *</Text>
            <TextInput
              value={editUnavailableReasonText}
              onChangeText={setEditUnavailableReasonText}
              placeholder="Write why this order is unavailable to deliver..."
              placeholderTextColor={colors.text.muted}
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              style={[styles.input, { minHeight: 84, textAlignVertical: "top" }]}
            />

            <View style={styles.ledgerActionsRow}>
              <Pressable
                disabled={savingUnavailableReason}
                style={[styles.ledgerDeleteBtn, { backgroundColor: colors.text.muted }]}
                onPress={() => setEditingUnavailableOrder(null)}
              >
                <Text style={styles.ledgerDeleteBtnText}>Cancel</Text>
              </Pressable>

              <Pressable
                disabled={savingUnavailableReason}
                style={styles.ledgerSaveBtn}
                onPress={handleSaveUnavailableReasonEdit}
              >
                {savingUnavailableReason ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <MaterialIcons name="check-circle" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                    <Text style={styles.ledgerSaveBtnText}>Save Reason</Text>
                  </>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </AnimatedPage>
  );
}

const getStyles = (theme: any) => {
  const { colors, spacing, radius, shadows } = theme;
  return StyleSheet.create({
    container: {
      padding: 16,
      backgroundColor: colors.bg.primary,
      flexGrow: 1,
      paddingBottom: 40,
    },
    loading: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      backgroundColor: colors.bg.primary,
      padding: 24,
    },
    errorText: {
      color: colors.text.muted,
      fontSize: 16,
      fontWeight: "600",
      marginTop: 12,
    },
    backBtn: {
      marginTop: 20,
      backgroundColor: "#3b82f6",
      paddingVertical: 10,
      paddingHorizontal: 20,
      borderRadius: 8,
    },
    backBtnText: {
      color: colors.bg.card,
      fontWeight: "700",
    },
    header: {
      marginBottom: 20,
    },
    backNav: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 16,
    },
    backNavText: {
      fontSize: 15,
      fontWeight: "600",
      color: colors.text.secondary,
      marginLeft: 6,
    },
    profileSummary: {
      alignItems: "center",
      backgroundColor: colors.bg.card,
      borderRadius: 16,
      padding: 20,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    avatar: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: "#6C5CE720",
      justifyContent: "center",
      alignItems: "center",
      borderWidth: 2,
      borderColor: "#6C5CE740",
      marginBottom: 12,
    },
    avatarText: {
      color: "#0369a1",
      fontSize: 20,
      fontWeight: "700",
    },
    profileName: {
      fontSize: 20,
      fontWeight: "700",
      color: colors.text.primary,
      marginBottom: 6,
    },
    phoneRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: "#f0fdf4",
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 20,
    },
    phoneRowPrimary: {
      borderWidth: 1,
      borderColor: "#86efac",
    },
    primaryPhoneBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      backgroundColor: "#dcfce7",
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 10,
      marginLeft: 2,
    },
    primaryPhoneBadgeText: {
      color: "#15803d",
      fontSize: 10,
      fontWeight: "700",
    },
    primaryPhoneHint: {
      fontSize: 11,
      color: colors.text.muted,
      marginTop: 2,
    },
    profilePhone: {
      color: "#166534",
      fontSize: 13,
      fontWeight: "700",
    },
    noPhoneText: {
      fontSize: 12,
      color: colors.text.muted,
      fontWeight: "600",
    },
    metricsGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 10,
      marginBottom: 16,
    },
    metricCard: {
      flex: 1,
      minWidth: 96,
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
      alignItems: "center",
    },
    metricLabel: {
      fontSize: 11,
      color: colors.text.muted,
      fontWeight: "600",
      marginBottom: 6,
    },
    metricValue: {
      fontSize: 15,
      fontWeight: "700",
      color: colors.text.primary,
    },
    section: {
      backgroundColor: colors.bg.card,
      borderRadius: 16,
      padding: 16,
      marginBottom: 16,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.primary,
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      paddingBottom: 8,
    },
    infoBlock: {
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    infoLabel: {
      fontSize: 11,
      color: colors.text.muted,
      fontWeight: "700",
      textTransform: "uppercase",
      marginBottom: 4,
    },
    infoVal: {
      fontSize: 14,
      color: colors.text.primary,
      fontWeight: "600",
    },
    emptyText: {
      textAlign: "center",
      color: colors.text.muted,
      fontSize: 13,
      paddingVertical: 12,
    },
    ledgerTable: {
      marginTop: 6,
    },
    ledgerHeaderRow: {
      flexDirection: "row",
      paddingVertical: 8,
      borderBottomWidth: 1.5,
      borderBottomColor: colors.border.medium,
      backgroundColor: colors.bg.primary,
    },
    ledgerHeaderCell: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
    },
    ledgerRow: {
      flexDirection: "row",
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      alignItems: "flex-start",
    },
    ledgerCell: {
      fontSize: 12,
      color: colors.text.primary,
    },
    sectionHeaderRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 14,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      paddingBottom: 8,
    },
    addDueBtn: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#3b82f6",
      paddingVertical: 4,
      paddingHorizontal: 8,
      borderRadius: 6,
    },
    addDueBtnText: {
      color: colors.bg.card,
      fontSize: 11,
      fontWeight: "700",
      marginLeft: 2,
    },
    addDueForm: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
      marginBottom: 16,
    },
    formLabel: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
      marginBottom: 6,
    },
    formInput: {
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.medium,
      borderRadius: 8,
      paddingVertical: 6,
      paddingHorizontal: 10,
      fontSize: 13,
      color: colors.text.primary,
      marginBottom: 10,
    },
    presetsRow: {
      flexDirection: "row",
      gap: 6,
      marginBottom: 12,
    },
    presetBtn: {
      backgroundColor: "#6C5CE720",
      borderWidth: 1,
      borderColor: "#6C5CE740",
      borderRadius: 6,
      paddingVertical: 4,
      paddingHorizontal: 8,
    },
    presetText: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.accent.primary,
    },
    formActions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 8,
      marginTop: 4,
    },
    formActionBtn: {
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 6,
      alignItems: "center",
      justifyContent: "center",
      minWidth: 64,
    },
    cancelBtn: {
      backgroundColor: colors.border.subtle,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    cancelBtnText: {
      color: colors.text.secondary,
      fontSize: 12,
      fontWeight: "600",
    },
    saveBtn: {
      backgroundColor: "#3b82f6",
    },
    saveBtnText: {
      color: colors.bg.card,
      fontSize: 12,
      fontWeight: "700",
    },
    dueDatesList: {
      marginTop: 4,
    },
    dueDateRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    dueRowLeft: {
      flex: 1,
      marginRight: 12,
    },
    dueHeaderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    dueDateText: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.primary,
    },
    statusBadge: {
      paddingVertical: 2,
      paddingHorizontal: 6,
      borderRadius: 6,
    },
    statusBadgeText: {
      fontSize: 10,
      fontWeight: "700",
    },
    dueNotesText: {
      fontSize: 12,
      color: colors.text.muted,
      marginTop: 4,
    },
    dueRowRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    dueActionBtn: {
      padding: 6,
      borderRadius: 6,
    },
    lastDueBadgeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 6,
      paddingHorizontal: 12,
      borderRadius: 20,
      marginTop: 8,
    },
    lastDueOverdue: {
      backgroundColor: "#fef2f2",
    },
    lastDueCompleted: {
      backgroundColor: "#f0fdf4",
    },
    lastDuePending: {
      backgroundColor: "#fff7ed",
    },
    lastDueNone: {
      backgroundColor: colors.border.subtle,
    },
    lastDueBadgeText: {
      fontSize: 13,
      fontWeight: "700",
    },
    quickAddDueBtn: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#6C5CE720",
      borderWidth: 1.5,
      borderColor: "#6C5CE740",
      borderRadius: 20,
      paddingVertical: 6,
      paddingHorizontal: 12,
      gap: 4,
      marginTop: 10,
    },
    quickAddDueBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    toggleRowInlineDesc: {
      fontSize: 12,
      color: colors.text.muted,
      marginTop: 2,
      lineHeight: 16,
    },
    changeCollectorBtn: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#6C5CE720",
      borderWidth: 1,
      borderColor: "#6C5CE740",
      borderRadius: 6,
      paddingVertical: 4,
      paddingHorizontal: 8,
      gap: 4,
    },
    changeCollectorBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    modalBackdrop: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.65)",
      justifyContent: "center",
      alignItems: "center",
      padding: 20,
    },
    modalOverlay: {
      ...StyleSheet.absoluteFill,
      backgroundColor: "transparent",
      zIndex: 1,
    },
    modalContent: {
      width: "92%",
      maxWidth: 480,
      maxHeight: "88%",
      backgroundColor: colors.bg.card,
      borderRadius: 20,
      padding: 20,
      shadowColor: colors.text.primary,
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: 0.25,
      shadowRadius: 25,
      elevation: 10,
      zIndex: 10,
    },
    modalHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 16,
      paddingBottom: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: "800",
      color: colors.text.primary,
    },
    modalCloseBtn: {
      padding: 4,
    },
    modalLoading: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      paddingVertical: 40,
    },
    modalLoadingText: {
      marginTop: 12,
      color: colors.text.muted,
      fontSize: 14,
      fontWeight: "600",
    },
    collectorRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      marginBottom: 10,
      backgroundColor: colors.bg.card,
    },
    selectedCollectorRow: {
      borderColor: "#6C5CE740",
      backgroundColor: "#6C5CE720",
    },
    collectorInfo: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    collectorAvatar: {
      width: 36,
      height: 36,
      borderRadius: 18,
      justifyContent: "center",
      alignItems: "center",
    },
    collectorInitials: {
      color: "#0369a1",
      fontSize: 12,
      fontWeight: "700",
    },
    collectorName: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.text.primary,
    },
    selectedCollectorName: {
      color: "#1e40af",
      fontWeight: "700",
    },
    emptyCollectors: {
      paddingVertical: 30,
      alignItems: "center",
    },
    emptyCollectorsText: {
      fontSize: 13,
      color: colors.text.muted,
      textAlign: "center",
    },
    label: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
      marginBottom: 6,
      marginTop: 8,
    },
    input: {
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.medium,
      borderRadius: 8,
      paddingVertical: 8,
      paddingHorizontal: 12,
      fontSize: 14,
      color: colors.text.primary,
      marginBottom: 10,
    },
    dateSelector: {
      flexDirection: "row",
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.border.medium,
      borderRadius: 8,
      height: 42,
      paddingHorizontal: 12,
      backgroundColor: colors.bg.card,
      marginBottom: 12,
    },
    dateSelectorText: {
      fontSize: 14,
      color: colors.text.primary,
      fontWeight: "500",
    },
    paymentMethodRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 12,
    },
    methodBtn: {
      minWidth: "22%",
      flexGrow: 1,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border.medium,
      backgroundColor: colors.bg.card,
      alignItems: "center",
      justifyContent: "center",
    },
    methodBtnActive: {
      backgroundColor: "#6C5CE720",
      borderColor: colors.accent.primary,
    },
    methodBtnText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    methodBtnTextActive: {
      color: colors.accent.primary,
      fontWeight: "700",
    },
    ledgerActionsRow: {
      flexDirection: "row",
      gap: 12,
      marginTop: 20,
      marginBottom: 10,
    },
    ledgerDeleteBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.accent.danger,
      paddingVertical: 12,
      borderRadius: 10,
      gap: 6,
    },
    ledgerDeleteBtnText: {
      color: "#FFFFFF",
      fontWeight: "700",
      fontSize: 14,
    },
    ledgerSaveBtn: {
      flex: 1.5,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.accent.success,
      paddingVertical: 12,
      borderRadius: 10,
      gap: 6,
    },
    ledgerSaveBtnText: {
      color: "#FFFFFF",
      fontWeight: "700",
      fontSize: 14,
    },
    calendarHeaderTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.text.primary,
    },
    calendarWeekHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 8,
    },
    calendarWeekName: {
      flex: 1,
      textAlign: "center",
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.muted,
    },
    calendarGrid: {
      gap: 4,
    },
    calendarWeekRow: {
      flexDirection: "row",
      justifyContent: "space-between",
    },
    calendarDay: {
      flex: 1,
      aspectRatio: 1,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 18,
    },
    calendarSelectedDay: {
      backgroundColor: colors.accent.primary,
    },
    calendarDayText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.text.primary,
    },
    calendarSelectedDayText: {
      color: colors.bg.card,
    },
    calendarEmptyDay: {
      flex: 1,
      aspectRatio: 1,
    },
    calendarCloseBtn: {
      marginTop: 16,
      alignSelf: "flex-end",
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    calendarCloseText: {
      color: colors.accent.danger,
      fontWeight: "700",
      fontSize: 14,
    },
    calendarCard: {
      backgroundColor: colors.bg.card,
      borderRadius: 20,
      padding: 16,
      width: "92%",
      maxWidth: 420,
      maxHeight: "88%",
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.1,
      shadowRadius: 12,
      elevation: 8,
    },
    calendarHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 16,
    },
    partnerCard: {
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border.medium,
      backgroundColor: colors.bg.card,
    },
    partnerCardActive: {
      backgroundColor: "#6C5CE720",
      borderColor: colors.accent.primary,
    },
    partnerName: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    partnerNameActive: {
      color: colors.accent.primary,
      fontWeight: "700",
    },
    ledgerCardTop: {
      backgroundColor: colors.bg.card,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      paddingTop: 16,
      paddingHorizontal: 16,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: colors.border.subtle,
    },
    ledgerCardItemContainer: {
      backgroundColor: colors.bg.card,
      paddingHorizontal: 16,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: colors.border.subtle,
    },
    ledgerCardFooter: {
      backgroundColor: colors.bg.card,
      borderBottomLeftRadius: 16,
      borderBottomRightRadius: 16,
      paddingBottom: 16,
      borderWidth: 1,
      borderTopWidth: 0,
      borderColor: colors.border.subtle,
      marginBottom: 16,
    },
    dailySummaryRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 10,
      paddingHorizontal: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    dailyDateCol: {
      flex: 1.5,
    },
    dailyDateText: {
      fontSize: 11.5,
      fontWeight: "700",
      color: colors.text.primary,
    },
    dailyOrderCountText: {
      fontSize: 9,
      color: colors.text.muted,
      marginTop: 1,
    },
    dailyFirstOrdersCol: {
      flex: 2,
      textAlign: "right",
      fontSize: 11.5,
      fontWeight: "700",
    },
    dailyPaymentsCol: {
      flex: 1.8,
      textAlign: "right",
      fontSize: 11.5,
      fontWeight: "700",
    },
    dailyLastAmtCol: {
      flex: 2,
      textAlign: "right",
      fontSize: 12,
      fontWeight: "800",
      color: colors.accent.danger,
    },
    dayHeaderBanner: {
      backgroundColor: colors.bg.primary,
      borderColor: colors.accent.primary + "30",
      borderWidth: 1,
      borderRadius: 6,
      paddingVertical: 6,
      paddingHorizontal: 10,
      marginBottom: 4,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    dayHeaderBannerFirst: {
      marginTop: 4,
    },
    dayHeaderBannerNext: {
      marginTop: 10,
    },
    dayHeaderLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    dayHeaderDateText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.primary,
    },
    dayHeaderCountBadge: {
      backgroundColor: colors.accent.primary + "18",
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 8,
    },
    dayHeaderCountText: {
      fontSize: 9,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    dayHeaderRight: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    dayHeaderMetaText: {
      fontSize: 10,
      color: colors.text.muted,
    },
    dayHeaderFirstAmt: {
      fontWeight: "700",
      color: colors.text.primary,
    },
    dayHeaderLastAmt: {
      fontWeight: "800",
    },
  })
};
;

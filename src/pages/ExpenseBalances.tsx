import { MaterialIcons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import Animated, {
  FadeInDown,
} from "react-native-reanimated";
import { useResponsive } from "../../utils/responsive";
import AnimatedPage from "../components/AnimatedPage";
import BackButton from "../components/BackButton";
import { useScrollRestoration } from "../context/ScrollContext";
import { useTheme } from "../context/ThemeContext";

// Contexts
import { addDoc, collection, deleteDoc, doc, increment, onSnapshot, query, updateDoc, where } from "firebase/firestore";
import { db, normalizeDateValue } from "../config/firebase";
import { getDocsOfflineSafe } from "../utils/offlineHelpers";
import { roundCurrency } from "../../utils/currency";
import {
  computeDeliveryBalanceMetrics,
  computeDeliveryFinancialsMap,
  computeExpenseMetrics,
  computeSupplierMetrics,
  computeWorkerBalanceMetrics,
  computeWorkerFinancialsMap,
  DeliveryFinancialSummary,
  getAttendanceUnitRate,
  getAttendanceWage,
  WorkerFinancialSummary,
} from "../../utils/ledgerCalculations";
import { DeliveryPartnerContext } from "../context/DeliveryPartnerContext";
import { ExpenseContext } from "../context/ExpenseContext";
import { OrderContext } from "../context/OrderContext";
import { PaymentContext } from "../context/PaymentContext";
import { RawMaterialContext } from "../context/RawMaterialContext";
import { RawMaterialSupplierContext } from "../context/RawMaterialSupplierContext";
import { UserContext } from "../context/UserContext";
import { WorkerContext } from "../context/WorkerContext";

// Components
import { CustomerShareBottomSheet } from "../components/sharing/CustomerShareBottomSheet";
import { CustomerShareData } from "../types/sharing";
import { formatSharePaymentMethod } from "../utils/customerStatementHelper";
import AnimatedCounter from "../components/AnimatedCounter";
import EasyCalendarModal from "../components/EasyCalendarModal";

const CATEGORY_CONFIG: Record<string, { icon: string; color: string; label: string }> = {
  "Fuel": { icon: "local-gas-station", color: "#059669", label: "Fuel" },
  "Driver Salary": { icon: "supervised-user-circle", color: "#0284c7", label: "Driver Salary" },
  "Labour Salary": { icon: "engineering", color: "#d97706", label: "Labour Salary" },
  "Vehicle Maintenance": { icon: "build-circle", color: "#4f46e5", label: "Vehicle Maint." },
  "Machinery Maintenance": { icon: "settings-suggest", color: "#0891b2", label: "Machinery Maint." },
  "Office Expense": { icon: "business", color: "#7c3aed", label: "Office Expense" },
  "Electricity Bill": { icon: "bolt", color: "#e11d48", label: "Electricity Bill" },
  "Rent": { icon: "home-work", color: "#6C5CE7", label: "Rent" },
  "Food": { icon: "restaurant", color: "#ea580c", label: "Food" },
  "Transport": { icon: "departure-board", color: "#16a34a", label: "Transport" },
  "Miscellaneous": { icon: "help-center", color: "#5A5F72", label: "Miscellaneous" },
};

const WORKER_ROLE_ICONS: Record<string, string> = {
  Labour: "construction",
  Operator: "engineering",
  Helper: "handyman",
  Driver: "local-shipping",
  Supervisor: "supervisor-account",
};

const getDayLabel = (dateObj: Date): string => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  const checkDate = new Date(dateObj);
  checkDate.setHours(0, 0, 0, 0);

  if (checkDate.getTime() === today.getTime()) return "Today";
  if (checkDate.getTime() === yesterday.getTime()) return "Yesterday";

  return checkDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

type ExpenseBalanceFeedItem =
  | { kind: "sectionHeader"; id: string; title: string; color?: string; isFirst: boolean }
  | { kind: "expense"; id: string; expense: any; index: number }
  | { kind: "supplier"; id: string; supplier: any; index: number }
  | { kind: "worker"; id: string; worker: any; index: number }
  | { kind: "delivery"; id: string; partner: any; index: number }
  | { kind: "payment"; id: string; payment: any };

type BalanceStyles = ReturnType<typeof getStyles>;

interface PendingExpenseCardProps {
  expense: any;
  index: number;
  isExpanded: boolean;
  onToggleExpand: (id: string) => void;
  onPay: (expense: any, type: "expense") => void;
  styles: BalanceStyles;
  colors: any;
}

const PendingExpenseCard = React.memo(function PendingExpenseCard({
  expense,
  index,
  isExpanded,
  onToggleExpand,
  onPay,
  styles,
  colors,
}: PendingExpenseCardProps) {
  const catInfo = CATEGORY_CONFIG[expense.category] || CATEGORY_CONFIG["Miscellaneous"];
  const expDate = expense.expenseDate instanceof Date ? expense.expenseDate : new Date(expense.expenseDate);
  const remainingAmt = roundCurrency(
    expense.remainingAmount !== undefined
      ? Number(expense.remainingAmount)
      : expense.paymentMethod === "Balance"
        ? Number(expense.amount || 0)
        : 0
  );
  const paidAmt = roundCurrency(
    expense.paidAmount !== undefined
      ? Number(expense.paidAmount)
      : expense.paymentMethod === "Balance"
        ? 0
        : Number(expense.amount || 0)
  );

  return (
    <Animated.View
      entering={FadeInDown.delay(Math.min(index, 5) * 30).duration(200)}
      style={styles.expenseCard}
    >
      <Pressable
        onPress={() => onToggleExpand(expense.id)}
        style={({ pressed }) => pressed && styles.pressedCardFade}
      >
        <View style={styles.cardHeader}>
          <View style={[styles.categoryBadge, { backgroundColor: `${catInfo.color}15` }]}>
            <MaterialIcons name={catInfo.icon as any} size={20} color={catInfo.color} />
          </View>
          <View style={styles.cardHeaderInfo}>
            <Text style={styles.expenseTitle} numberOfLines={1}>
              {expense.title}
            </Text>
            <Text style={styles.categoryLabel}>{expense.category}</Text>
          </View>
          <View style={styles.cardDateChevronRow}>
            <Text style={styles.expenseDateText}>
              {expDate.toLocaleDateString("en-IN", {
                day: "2-digit",
                month: "short",
              })}
            </Text>
            <MaterialIcons
              name={isExpanded ? "expand-less" : "expand-more"}
              size={20}
              color={colors.text.muted}
            />
          </View>
        </View>

        <View style={styles.divider} />

        <View style={styles.cardDetailsRow}>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>Total Amount</Text>
            <Text style={styles.detailValue}>
              ₹{Number(expense.amount || expense.totalAmount).toLocaleString("en-IN")}
            </Text>
          </View>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>Paid</Text>
            <Text style={[styles.detailValue, { color: colors.accent.success }]}>
              ₹{paidAmt.toLocaleString("en-IN")}
            </Text>
          </View>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>Balance Due</Text>
            <Text style={[styles.detailValue, { color: colors.accent.danger }]}>
              ₹{remainingAmt.toLocaleString("en-IN")}
            </Text>
          </View>
        </View>
      </Pressable>

      {isExpanded && (
        <Animated.View entering={FadeInDown.duration(200)} style={styles.expenseExpandedBox}>
          <Text style={styles.expenseExpandedLabel}>Expense Profile / Details</Text>
          {expense.description ? (
            <Text style={styles.expenseExpandedDesc}>{expense.description}</Text>
          ) : (
            <Text style={styles.expenseExpandedNoDesc}>No description provided for this expense.</Text>
          )}

          <View style={styles.expenseMetaRow}>
            <View style={styles.expenseMetaCol}>
              <Text style={styles.expenseMetaLabel}>Payment Method</Text>
              <Text style={styles.expenseMetaValue}>{expense.paymentMethod || "Balance / Unpaid"}</Text>
            </View>
            <View style={styles.expenseMetaCol}>
              <Text style={styles.expenseMetaLabel}>Logged Date</Text>
              <Text style={styles.expenseMetaValue}>
                {expDate.toLocaleDateString("en-IN", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })}
              </Text>
            </View>
          </View>

          {expense.billImageUrl ? (
            <View style={styles.expenseInvoiceWrap}>
              <Text style={styles.expenseInvoiceLabel}>Attached Invoice / Receipt</Text>
              <Image
                source={{ uri: expense.billImageUrl }}
                style={styles.expenseInvoiceImg}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={150}
              />
            </View>
          ) : null}
        </Animated.View>
      )}

      <Pressable style={styles.payBtn} onPress={() => onPay(expense, "expense")}>
        <MaterialIcons name="payment" size={16} color="#1A1D27" />
        <Text style={styles.payBtnText}>Pay Balance</Text>
      </Pressable>
    </Animated.View>
  );
}
);

interface PendingSupplierCardProps {
  supplier: any;
  index: number;
  totalPurchased: number;
  totalPaid: number;
  onOpenDetails: (id: string) => void;
  onOpenCalcModal: (target: any, type: "supplier") => void;
  onPay: (target: any, type: "supplier", initialRepayMode?: boolean) => void;
  onShare: (target: any, type: "supplier") => void;
  styles: BalanceStyles;
  colors: any;
}

const PendingSupplierCard = React.memo(function PendingSupplierCard({
  supplier,
  index,
  totalPurchased,
  totalPaid,
  onOpenDetails,
  onOpenCalcModal,
  onPay,
  onShare,
  styles,
  colors,
}: PendingSupplierCardProps) {
  const balance = roundCurrency(supplier.balance || 0);

  return (
    <Animated.View
      entering={FadeInDown.delay(Math.min(index, 5) * 30).duration(200)}
      style={[styles.expenseCard, { borderColor: colors.border.accent, borderWidth: 1 }]}
    >
      <Pressable
        onPress={() => onOpenDetails(supplier.id)}
        onLongPress={() => onOpenCalcModal(supplier, "supplier")}
        delayLongPress={350}
      >
        <View style={styles.cardHeader}>
          <View style={[styles.categoryBadge, { backgroundColor: colors.accent.primaryMuted }]}>
            <MaterialIcons name="local-shipping" size={20} color={colors.accent.warning} />
          </View>
          <View style={styles.cardHeaderInfo}>
            <View style={styles.cardTitleChipRow}>
              <Text style={styles.expenseTitle} numberOfLines={1}>
                {supplier.name}
              </Text>
              <View style={styles.longPressHintChip}>
                <MaterialIcons name="calculate" size={11} color={colors.accent.warning} />
                <Text style={[styles.longPressHintText, { color: colors.accent.warning }]}>Hold: Accounts</Text>
              </View>
            </View>
            <Text style={styles.categoryLabel} numberOfLines={1}>
              Agent: {supplier.contactPerson || "N/A"}
            </Text>
          </View>
          <MaterialIcons name="chevron-right" size={20} color={colors.border.medium} />
        </View>

        <View style={styles.divider} />

        <View style={styles.cardDetailsRow}>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>Total Purchased</Text>
            <Text style={styles.detailValue}>₹{totalPurchased.toLocaleString("en-IN")}</Text>
          </View>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>Total Paid</Text>
            <Text style={styles.detailValue}>₹{totalPaid.toLocaleString("en-IN")}</Text>
          </View>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>{balance < 0 ? "Advance Paid" : "Balance Due"}</Text>
            <Text style={[styles.detailValue, { color: balance < 0 ? "#10b981" : "#b45309" }]}>
              ₹{Math.abs(balance).toLocaleString("en-IN")}
            </Text>
          </View>
        </View>
      </Pressable>

      {balance < 0 ? (
        <View style={styles.cardBtnRow}>
          <Pressable
            style={[styles.payBtnFlex, { backgroundColor: colors.accent.danger }]}
            onPress={() => onPay(supplier, "supplier", false)}
          >
            <MaterialIcons name="add-circle-outline" size={16} color="#ffffff" />
            <Text style={[styles.payBtnText, { color: "#ffffff" }]}>Pay Advance</Text>
          </Pressable>

          <Pressable
            style={[styles.repayBtnFlex, styles.repayBtnSurface]}
            onPress={() => onPay(supplier, "supplier", true)}
          >
            <MaterialIcons name="remove-circle-outline" size={16} color="#10b981" />
            <Text style={[styles.repayBtnText, { color: "#10b981" }]}>Repay Advance</Text>
          </Pressable>

          <Pressable
            style={[
              styles.shareBtnFlex,
              { borderColor: `${colors.accent.warning}50`, backgroundColor: `${colors.accent.warning}15` },
            ]}
            onPress={() => onShare(supplier, "supplier")}
          >
            <MaterialIcons name="share" size={15} color={colors.accent.warning} />
          </Pressable>
        </View>
      ) : (
        <View style={styles.cardBtnRow}>
          <Pressable
            style={[styles.payBtnFlex, { backgroundColor: colors.accent.warning }]}
            onPress={() => onPay(supplier, "supplier", false)}
          >
            <MaterialIcons name="payment" size={16} color="#1A1D27" />
            <Text style={[styles.payBtnText, { color: "#1A1D27" }]}>Pay Balance</Text>
          </Pressable>

          <Pressable
            style={[
              styles.shareBtnFlex,
              { borderColor: `${colors.accent.warning}50`, backgroundColor: `${colors.accent.warning}15` },
            ]}
            onPress={() => onShare(supplier, "supplier")}
          >
            <MaterialIcons name="share" size={15} color={colors.accent.warning} />
            <Text style={[styles.shareBtnLabel, { color: colors.accent.warning }]}>Share</Text>
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
}
);

interface PendingWorkerCardProps {
  worker: any;
  index: number;
  fin?: WorkerFinancialSummary;
  onOpenDetails: (id: string) => void;
  onOpenCalcModal: (target: any, type: "worker") => void;
  onPay: (target: any, type: "worker", initialRepayMode?: boolean) => void;
  onShare: (target: any, type: "worker") => void;
  styles: BalanceStyles;
  colors: any;
}

const PendingWorkerCard = React.memo(function PendingWorkerCard({
  worker,
  index,
  fin,
  onOpenDetails,
  onOpenCalcModal,
  onPay,
  onShare,
  styles,
  colors,
}: PendingWorkerCardProps) {
  const pending = roundCurrency(
    fin
      ? fin.pending
      : worker.totalPending !== undefined
        ? Number(worker.totalPending)
        : Number(worker.totalWages || 0) - Number(worker.totalPaid || 0)
  );
  const storedAdvance = roundCurrency(worker.advanceAmount || 0);
  const effectiveAdvance = roundCurrency(
    fin ? fin.effectiveAdvance : pending < 0 ? Math.abs(pending) : storedAdvance
  );
  const isAdvance = fin ? fin.isAdvance : pending < 0 || (pending === 0 && storedAdvance > 0);
  const totalEarned = roundCurrency(fin ? fin.totalEarned : Number(worker.totalWages || 0));
  const totalPaid = roundCurrency(fin ? fin.totalPaid : Number(worker.totalPaid || 0));
  const roleIcon = WORKER_ROLE_ICONS[worker.role] || "person";

  return (
    <Animated.View
      entering={FadeInDown.delay(Math.min(index, 5) * 30).duration(200)}
      style={[styles.expenseCard, { borderColor: colors.border.accent, borderWidth: 1 }]}
    >
      <Pressable
        onPress={() => onOpenDetails(worker.id)}
        onLongPress={() => onOpenCalcModal(worker, "worker")}
        delayLongPress={350}
      >
        <View style={styles.cardHeader}>
          <View style={[styles.categoryBadge, { backgroundColor: colors.accent.primaryMuted }]}>
            <MaterialIcons name={roleIcon as any} size={20} color={colors.accent.primary} />
          </View>
          <View style={styles.cardHeaderInfo}>
            <View style={styles.cardTitleChipRow}>
              <Text style={styles.expenseTitle} numberOfLines={1}>
                {worker.name}
              </Text>
              <View style={styles.longPressHintChip}>
                <MaterialIcons name="calculate" size={11} color={colors.accent.primary} />
                <Text style={[styles.longPressHintText, { color: colors.accent.primary }]}>Hold: Accounts</Text>
              </View>
            </View>
            <Text style={styles.categoryLabel} numberOfLines={1}>
              {worker.role || "Worker"} • {worker.billingSystem === "Piece-Rate" ? "Piece-Rate" : "Time-Based"}
            </Text>
          </View>
          <MaterialIcons name="chevron-right" size={20} color="#363B4D" />
        </View>

        <View style={styles.divider} />

        <View style={styles.cardDetailsRow}>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>Total Earned</Text>
            <Text style={styles.detailValue}>₹{totalEarned.toLocaleString("en-IN")}</Text>
          </View>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>Total Paid</Text>
            <Text style={[styles.detailValue, { color: "#00D68F" }]}>₹{totalPaid.toLocaleString("en-IN")}</Text>
          </View>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>{isAdvance ? "Advance Paid" : "Pending Due"}</Text>
            <Text style={[styles.detailValue, { color: isAdvance ? "#10b981" : "#8B5CF6" }]}>
              ₹{(isAdvance ? effectiveAdvance : Math.abs(pending)).toLocaleString("en-IN")}
            </Text>
          </View>
        </View>
      </Pressable>

      {pending < 0 ? (
        <View style={styles.cardBtnRow}>
          <Pressable
            style={[styles.payBtnFlex, { backgroundColor: colors.accent.danger }]}
            onPress={() => onPay(worker, "worker", false)}
          >
            <MaterialIcons name="add-circle-outline" size={16} color="#ffffff" />
            <Text style={[styles.payBtnText, { color: "#ffffff" }]}>Pay Advance</Text>
          </Pressable>

          <Pressable
            style={[styles.repayBtnFlex, styles.repayBtnSurface]}
            onPress={() => onPay(worker, "worker", true)}
          >
            <MaterialIcons name="remove-circle-outline" size={16} color="#10b981" />
            <Text style={[styles.repayBtnText, { color: "#10b981" }]}>Repay Advance</Text>
          </Pressable>

          <Pressable
            style={[
              styles.shareBtnFlex,
              { borderColor: `${colors.accent.primary}50`, backgroundColor: `${colors.accent.primary}15` },
            ]}
            onPress={() => onShare(worker, "worker")}
          >
            <MaterialIcons name="share" size={15} color={colors.accent.primary} />
          </Pressable>
        </View>
      ) : (
        <View style={styles.cardBtnRow}>
          <Pressable
            style={[styles.payBtnFlex, { backgroundColor: colors.accent.primary }]}
            onPress={() => onPay(worker, "worker", false)}
          >
            <MaterialIcons name="payment" size={16} color="#1A1D27" />
            <Text style={[styles.payBtnText, { color: "#1A1D27" }]}>Pay Balance</Text>
          </Pressable>

          <Pressable
            style={[
              styles.shareBtnFlex,
              { borderColor: `${colors.accent.primary}50`, backgroundColor: `${colors.accent.primary}15` },
            ]}
            onPress={() => onShare(worker, "worker")}
          >
            <MaterialIcons name="share" size={15} color={colors.accent.primary} />
            <Text style={[styles.shareBtnLabel, { color: colors.accent.primary }]}>Share</Text>
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
}
);

interface PendingDeliveryCardProps {
  partner: any;
  index: number;
  fin?: DeliveryFinancialSummary;
  onOpenDetails: (id: string) => void;
  onOpenCalcModal: (target: any, type: "delivery") => void;
  onPay: (target: any, type: "delivery", initialRepayMode?: boolean) => void;
  onShare: (target: any, type: "delivery") => void;
  styles: BalanceStyles;
  colors: any;
}

const PendingDeliveryCard = React.memo(function PendingDeliveryCard({
  partner,
  index,
  fin,
  onOpenDetails,
  onOpenCalcModal,
  onPay,
  onShare,
  styles,
  colors,
}: PendingDeliveryCardProps) {
  const pending = roundCurrency(fin ? fin.pending : Number(partner.totalPending || 0));
  const totalPaid = roundCurrency(fin ? fin.totalPaid : Number(partner.totalPaid || 0));
  const totalEarned = roundCurrency(fin ? fin.totalEarned : Number(partner.totalPayable || 0));

  return (
    <Animated.View
      entering={FadeInDown.delay(Math.min(index, 5) * 30).duration(200)}
      style={[styles.expenseCard, { borderColor: `${colors.accent.info}40`, borderWidth: 1 }]}
    >
      <Pressable
        onPress={() => onOpenDetails(partner.id)}
        onLongPress={() => onOpenCalcModal(partner, "delivery")}
        delayLongPress={350}
      >
        <View style={styles.cardHeader}>
          <View style={[styles.categoryBadge, { backgroundColor: `${colors.accent.info}18` }]}>
            <MaterialIcons name="local-shipping" size={20} color={colors.accent.info} />
          </View>
          <View style={styles.cardHeaderInfo}>
            <View style={styles.cardTitleChipRow}>
              <Text style={styles.expenseTitle} numberOfLines={1}>
                {partner.name}
              </Text>
              <View style={styles.longPressHintChip}>
                <MaterialIcons name="calculate" size={11} color={colors.accent.info} />
                <Text style={[styles.longPressHintText, { color: colors.accent.info }]}>Hold: Accounts</Text>
              </View>
            </View>
            <Text style={styles.categoryLabel} numberOfLines={1}>
              Vehicle: {partner.vehicleNo || partner.vehicleNumber || "N/A"} • Phone: {partner.phone || partner.mobile || "N/A"}
            </Text>
          </View>
          <MaterialIcons name="chevron-right" size={20} color="#363B4D" />
        </View>

        <View style={styles.divider} />

        <View style={styles.cardDetailsRow}>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>Total Owed</Text>
            <Text style={styles.detailValue}>₹{totalEarned.toLocaleString("en-IN")}</Text>
          </View>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>Total Paid</Text>
            <Text style={[styles.detailValue, { color: "#10b981" }]}>₹{totalPaid.toLocaleString("en-IN")}</Text>
          </View>
          <View style={styles.detailCol}>
            <Text style={styles.detailLabel}>{pending < 0 ? "Advance Paid" : "Pending Due"}</Text>
            <Text style={[styles.detailValue, { color: pending < 0 ? "#10b981" : colors.accent.info }]}>
              ₹{Math.abs(pending).toLocaleString("en-IN")}
            </Text>
          </View>
        </View>
      </Pressable>

      {pending < 0 ? (
        <View style={styles.cardBtnRow}>
          <Pressable
            style={[styles.payBtnFlex, { backgroundColor: colors.accent.danger }]}
            onPress={() => onPay(partner, "delivery", false)}
          >
            <MaterialIcons name="add-circle-outline" size={16} color="#ffffff" />
            <Text style={[styles.payBtnText, { color: "#ffffff" }]}>Pay Advance</Text>
          </Pressable>

          <Pressable
            style={[styles.repayBtnFlex, styles.repayBtnSurface]}
            onPress={() => onPay(partner, "delivery", true)}
          >
            <MaterialIcons name="remove-circle-outline" size={16} color="#10b981" />
            <Text style={[styles.repayBtnText, { color: "#10b981" }]}>Repay Advance</Text>
          </Pressable>

          <Pressable
            style={[
              styles.shareBtnFlex,
              { borderColor: `${colors.accent.info}50`, backgroundColor: `${colors.accent.info}15` },
            ]}
            onPress={() => onShare(partner, "delivery")}
          >
            <MaterialIcons name="share" size={15} color={colors.accent.info} />
          </Pressable>
        </View>
      ) : (
        <View style={styles.cardBtnRow}>
          <Pressable
            style={[styles.payBtnFlex, { backgroundColor: colors.accent.info }]}
            onPress={() => onPay(partner, "delivery", false)}
          >
            <MaterialIcons name="payment" size={16} color="#1A1D27" />
            <Text style={[styles.payBtnText, { color: "#1A1D27" }]}>Pay Balance</Text>
          </Pressable>

          <Pressable
            style={[
              styles.shareBtnFlex,
              { borderColor: `${colors.accent.info}50`, backgroundColor: `${colors.accent.info}15` },
            ]}
            onPress={() => onShare(partner, "delivery")}
          >
            <MaterialIcons name="share" size={15} color={colors.accent.info} />
            <Text style={[styles.shareBtnLabel, { color: colors.accent.info }]}>Share</Text>
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
}
);

interface PaymentHistoryRowProps {
  payment: any;
  onUndo: (payment: any) => void;
  styles: BalanceStyles;
}

const PaymentHistoryRow = React.memo(function PaymentHistoryRow({
  payment,
  onUndo,
  styles,
}: PaymentHistoryRowProps) {
  return (
    <View style={styles.historyRow}>
      <View style={styles.historyLeft}>
        <View style={[styles.historyIconBox, { backgroundColor: `${payment.iconColor}18` }]}>
          <MaterialIcons name={payment.icon as any} size={20} color={payment.iconColor} />
        </View>
        <View style={styles.historyInfoCol}>
          <Text style={styles.historyTitle} numberOfLines={1}>
            {payment.title}
          </Text>
          <Text style={styles.historyDetails} numberOfLines={1}>
            {payment.category} • {payment.paymentMethod}
            {payment.notes ? ` • ${payment.notes}` : ""}
          </Text>
        </View>
      </View>
      <View style={styles.historyRightCol}>
        <Text style={[styles.historyAmt, { color: payment.amount < 0 ? "#ef4444" : "#10b981" }]}>
          {payment.amount < 0 ? "-" : ""}₹{Math.abs(Number(payment.amount)).toLocaleString("en-IN")}
        </Text>
        <Text style={styles.historyTime}>
          {getDayLabel(payment.paidAt)}{" "}
          {payment.paidAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </Text>
        <Pressable style={styles.undoPaymentBtn} onPress={() => onUndo(payment)}>
          <MaterialIcons name="undo" size={12} color="#ef4444" />
          <Text style={styles.undoPaymentBtnText}>Undo</Text>
        </Pressable>
      </View>
    </View>
  );
});

interface AccountLedgerRowProps {
  entry: any;
  idx: number;
  styles: BalanceStyles;
  colors: any;
}

const AccountLedgerRow = React.memo(function AccountLedgerRow({
  entry,
  idx,
  styles,
  colors,
}: AccountLedgerRowProps) {
  const entryDate = entry.date instanceof Date ? entry.date : new Date(entry.date);
  const isPayment = entry.type === "payment";
  const isCr = (entry.credit || 0) > 0;
  const isDr = (entry.debit || 0) > 0;
  const balVal = Number(entry.runningBalance || 0);
  const balType = balVal > 0 ? "Cr (Due)" : balVal < 0 ? "Dr (Adv)" : "Nil";
  const balColor =
    balVal < 0 ? colors.accent.success : balVal > 0 ? colors.accent.danger : colors.text.muted;
  const balBadgeBg =
    balVal < 0
      ? `${colors.accent.success}18`
      : balVal > 0
        ? `${colors.accent.danger}18`
        : `${colors.border.subtle}40`;

  return (
    <View
      style={[
        styles.ledgerDataRow,
        { backgroundColor: idx % 2 === 0 ? colors.bg.primary : `${colors.bg.card}60` },
      ]}
    >
      <View style={styles.ledgerDateCol}>
        <View style={styles.ledgerTypeRow}>
          <View
            style={[
              styles.ledgerTypeBadge,
              { backgroundColor: isPayment ? `${colors.accent.success}18` : `${colors.accent.primary}18` },
            ]}
          >
            <Text
              style={[
                styles.ledgerTypeBadgeText,
                { color: isPayment ? colors.accent.success : colors.accent.primary },
              ]}
            >
              {entry.type}
            </Text>
          </View>
          <Text style={styles.ledgerDateText}>
            {entryDate.toLocaleDateString("en-IN", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })}
          </Text>
        </View>

        <Text style={styles.ledgerTitleText} numberOfLines={1}>
          {entry.title}
        </Text>

        {entry.subtitle ? (
          <Text style={styles.ledgerSubtitleText} numberOfLines={2}>
            {entry.subtitle}
          </Text>
        ) : null}
      </View>

      <View style={styles.ledgerAmountCol}>
        {isDr ? (
          <View style={styles.alignEnd}>
            <Text style={styles.ledgerDrValue}>₹{Number(entry.debit).toLocaleString("en-IN")}</Text>
            <Text style={styles.ledgerDrSub}>Dr (Paid)</Text>
          </View>
        ) : (
          <Text style={styles.ledgerDashText}>—</Text>
        )}
      </View>

      <View style={styles.ledgerAmountCol}>
        {isCr ? (
          <View style={styles.alignEnd}>
            <Text style={styles.ledgerCrValue}>₹{Number(entry.credit).toLocaleString("en-IN")}</Text>
            <Text style={styles.ledgerCrSub}>Cr (Owed)</Text>
          </View>
        ) : (
          <Text style={styles.ledgerDashText}>—</Text>
        )}
      </View>

      <View style={styles.ledgerBalCol}>
        <Text style={[styles.ledgerBalValue, { color: balColor }]}>
          ₹{Math.abs(balVal).toLocaleString("en-IN")}
        </Text>
        <View style={[styles.ledgerBalBadge, { backgroundColor: balBadgeBg }]}>
          <Text style={[styles.ledgerBalBadgeText, { color: balColor }]}>{balType}</Text>
        </View>
      </View>
    </View>
  );
});


export default function ExpenseBalances() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const { theme } = useTheme();
  const { kavBehavior, scrollBottomPadding, compactBadgeTextProps, currencyKpiTextProps, insets } = useResponsive();

  // Add Expense Modal State
  const [isAddExpenseModalOpen, setIsAddExpenseModalOpen] = useState(false);
  const [addTitle, setAddTitle] = useState("");
  const [addCategory, setAddCategory] = useState("Miscellaneous");
  const [addStatus, setAddStatus] = useState<"Paid" | "Balance">("Paid");
  const [addTotalAmount, setAddTotalAmount] = useState("");
  const [addPaidAmount, setAddPaidAmount] = useState("");
  const [addPaymentMethod, setAddPaymentMethod] = useState("Cash");
  const [addNotes, setAddNotes] = useState("");
  const [isSavingAddExpense, setIsSavingAddExpense] = useState(false);

  const handleOpenAddModal = () => {
    setAddTitle("");
    setAddCategory("Miscellaneous");
    setAddStatus("Paid");
    setAddTotalAmount("");
    setAddPaidAmount("");
    setAddPaymentMethod("Cash");
    setAddNotes("");
    setIsAddExpenseModalOpen(true);
  };

  useEffect(() => {
    if (params.add === "true" || params.action === "add") {
      handleOpenAddModal();
    }
  }, [params.add, params.action]);

  const handleSaveAddExpense = async () => {
    if (!addTitle.trim()) {
      Alert.alert("Required", "Please enter an expense title.");
      return;
    }
    const tot = parseFloat(addTotalAmount);
    if (isNaN(tot) || tot <= 0) {
      Alert.alert("Invalid Amount", "Please enter a valid total amount.");
      return;
    }

    let paidVal = tot;
    let remVal = 0;
    if (addStatus === "Balance") {
      const p = parseFloat(addPaidAmount || "0");
      paidVal = isNaN(p) ? 0 : p;
      remVal = Math.max(0, tot - paidVal);
    }

    setIsSavingAddExpense(true);
    try {
      const result = await addExpense({
        title: addTitle.trim(),
        category: addCategory,
        totalAmount: tot,
        amount: tot,
        paidAmount: paidVal,
        remainingAmount: remVal,
        status: addStatus,
        paymentMethod: addPaymentMethod,
        notes: addNotes.trim(),
        expenseDate: new Date(),
      });

      if (result) {
        setIsAddExpenseModalOpen(false);
        Alert.alert("Success", "New expense created successfully!");
      } else {
        Alert.alert("Error", "Could not create expense. Please try again.");
      }
    } catch (err) {
      console.error(err);
      Alert.alert("Error", "An unexpected error occurred while saving the expense.");
    } finally {
      setIsSavingAddExpense(false);
    }
  };
  const { colors, spacing, radius, shadows } = theme;
  const styles = useMemo(() => getStyles(theme), [theme]);
  const { scrollViewRef, handleScroll, handleContentSizeChange } = useScrollRestoration("/expense-balances");
  const {
    expenses,
    loading: expensesLoading,
    // New payment system
    expensePayments,
    addExpense,
    addExpensePayment,
    undoExpensePayment,
  } = useContext(ExpenseContext) as any;

  const { suppliers, loading: suppliersLoading } = useContext(RawMaterialSupplierContext) as any;
  const { workers, loading: workersLoading, logPayment, deleteWorkerPayment } = useContext(WorkerContext) as any;
  const { orders, loading: ordersLoading } = useContext(OrderContext) as any;
  const { payments: customerPayments } = useContext(PaymentContext) as any;
  const { addTransaction, logs, deleteTransaction: deleteRawTransaction } = useContext(RawMaterialContext) as any;
  const { partners: deliveryPartners, loading: partnersLoading } = useContext(DeliveryPartnerContext) as any;
  const { profile: userProfile } = useContext(UserContext) as any;
  const loading = expensesLoading || suppliersLoading || workersLoading || partnersLoading || ordersLoading;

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

  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"pending" | "history">("pending");

  // Account Statement Sharing State
  const [shareAccountModalVisible, setShareAccountModalVisible] = useState(false);
  const [selectedShareAccountData, setSelectedShareAccountData] = useState<CustomerShareData | null>(null);

  // Payment Modal State
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [payTargetType, setPayTargetType] = useState<"expense" | "supplier" | "worker" | "delivery">("expense");
  const [selectedTarget, setSelectedTarget] = useState<any>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("Cash");
  const [payNotes, setPayNotes] = useState("");
  const [payDate, setPayDate] = useState<Date>(new Date());
  const [isPayCalendarOpen, setIsPayCalendarOpen] = useState(false);
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [showSuccessAnim, setShowSuccessAnim] = useState(false);
  const [isRepayMode, setIsRepayMode] = useState(false);
  const [expandedExpenseId, setExpandedExpenseId] = useState<string | null>(null);

  // Calculation Breakdown & Statement Modal State
  const [isCalcModalOpen, setIsCalcModalOpen] = useState(false);
  const [calcTargetType, setCalcTargetType] = useState<"supplier" | "worker" | "delivery" | null>(null);
  const [calcTarget, setCalcTarget] = useState<any>(null);
  const [calcViewTab, setCalcViewTab] = useState<"ledger" | "breakdown">("ledger");
  const [ledgerSortOrder, setLedgerSortOrder] = useState<"desc" | "asc">("desc");

  const handleOpenCalcModal = useCallback((target: any, type: "supplier" | "worker" | "delivery") => {
    setCalcTarget(target);
    setCalcTargetType(type);
    setCalcViewTab("ledger");
    setLedgerSortOrder("desc");
    setIsCalcModalOpen(true);
  }, []);

  const handleCloseCalcModal = () => {
    setIsCalcModalOpen(false);
    setCalcTarget(null);
    setCalcTargetType(null);
  };

  // Real-time Firestore payment listeners for worker & delivery partner payments, attendance, trips, and bonuses
  const [workerPayments, setWorkerPayments] = useState<any[]>([]);
  const [deliveryPayments, setDeliveryPayments] = useState<any[]>([]);
  const [workerAttendance, setWorkerAttendance] = useState<any[]>([]);
  const [deliveryTrips, setDeliveryTrips] = useState<any[]>([]);
  const [deliveryBonuses, setDeliveryBonuses] = useState<any[]>([]);
  const [attendanceLoaded, setAttendanceLoaded] = useState(false);

  useEffect(() => {
    const unsubWorkerPay = onSnapshot(collection(db, "workerPayments"), (snapshot) => {
      const docs = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        createdAt: normalizeDateValue(d.data().createdAt),
      }));
      setWorkerPayments(docs);
    }, (err) => console.log("workerPayments error:", err));

    const unsubDeliveryPay = onSnapshot(collection(db, "deliveryPayments"), (snapshot) => {
      const docs = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        createdAt: normalizeDateValue(d.data().createdAt),
      }));
      setDeliveryPayments(docs);
    }, (err) => console.log("deliveryPayments error:", err));

    const unsubWorkerAtt = onSnapshot(collection(db, "workerAttendance"), (snapshot) => {
      const docs = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        createdAt: normalizeDateValue(d.data().createdAt),
      }));
      setWorkerAttendance(docs);
      setAttendanceLoaded(true);
    }, (err) => {
      console.log("workerAttendance error in ExpenseBalances:", err);
      setAttendanceLoaded(true);
    });

    const unsubTrips = onSnapshot(collection(db, "deliveryTrips"), (snapshot) => {
      const docs = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        createdAt: normalizeDateValue(d.data().createdAt),
      }));
      setDeliveryTrips(docs);
    }, (err) => console.log("deliveryTrips error in ExpenseBalances:", err));

    const unsubDeliveryBonuses = onSnapshot(collection(db, "deliveryPartnerBonuses"), (snapshot) => {
      const docs = snapshot.docs.map((d) => ({
        id: d.id,
        ...d.data(),
        createdAt: normalizeDateValue(d.data().createdAt),
      }));
      setDeliveryBonuses(docs);
    }, (err) => console.log("deliveryPartnerBonuses error in ExpenseBalances:", err));

    return () => {
      unsubWorkerPay();
      unsubDeliveryPay();
      unsubWorkerAtt();
      unsubTrips();
      unsubDeliveryBonuses();
    };
  }, []);

  // Live financial metrics computed via pure helper matching Worker Profile Financial Summary
  const workerFinancialsMap = useMemo(
    () =>
      computeWorkerFinancialsMap({
        workers,
        workerAttendance,
        orders,
        workerPayments,
      }),
    [workers, workerAttendance, orders, workerPayments]
  );

  // Self-heal any divergent worker totals in Firestore to keep other screens in sync
  useEffect(() => {
    if (!attendanceLoaded || !workers || workers.length === 0) return;
    (workers || []).forEach(async (w: any) => {
      const fin = workerFinancialsMap.get(w.id);
      if (!fin) return;
      const curEarned = Number(w.totalWages || 0);
      const curPaid = Number(w.totalPaid || 0);
      const curPending = w.totalPending !== undefined ? Number(w.totalPending) : (curEarned - curPaid);
      if (
        Math.abs(curEarned - fin.totalEarned) > 0.01 ||
        Math.abs(curPaid - fin.totalPaid) > 0.01 ||
        Math.abs(curPending - fin.pending) > 0.01
      ) {
        try {
          const wRef = doc(db, "workers", w.id);
          await updateDoc(wRef, {
            totalWages: fin.totalEarned,
            totalPaid: fin.totalPaid,
            totalPending: fin.pending,
            updatedAt: new Date(),
          });
        } catch (e) {
          console.log("Worker self-healing sync error:", e);
        }
      }
    });
  }, [attendanceLoaded, workers, workerFinancialsMap]);

  // Live financial metrics for Delivery Partners computed via pure helper
  const deliveryFinancialsMap = useMemo(
    () =>
      computeDeliveryFinancialsMap({
        deliveryPartners,
        deliveryTrips,
        deliveryPayments,
        orders,
        payments: customerPayments,
      }),
    [deliveryPartners, deliveryTrips, deliveryPayments, orders, customerPayments]
  );

  // Precomputed per-supplier purchase & payout stats (O(logs + orders + suppliers))
  const supplierStatsMap = useMemo(() => {
    const purchasedBySup = new Map<string, number>();
    const paidByLogBySup = new Map<string, number>();
    (logs || []).forEach((log: any) => {
      const supId = log.supplierId;
      if (!supId) return;
      if (log.type === "purchase") {
        purchasedBySup.set(
          supId,
          roundCurrency((purchasedBySup.get(supId) || 0) + Number(log.totalCost || 0))
        );
        paidByLogBySup.set(
          supId,
          roundCurrency((paidByLogBySup.get(supId) || 0) + Number(log.amountPaid || 0))
        );
      } else if (log.type === "payment") {
        paidByLogBySup.set(
          supId,
          roundCurrency((paidByLogBySup.get(supId) || 0) + Number(log.amount || 0))
        );
      }
    });

    const rawOrderOffsetByKey = new Map<string, number>();
    (orders || []).forEach((o: any) => {
      const custId = o.customerId ? String(o.customerId) : "";
      if (!custId) return;
      const tot = Number(o.total || 0);
      const paid = Number(o.paidAmount || 0);
      const due =
        o.balanceDue !== undefined && o.balanceDue !== null
          ? Number(o.balanceDue)
          : Math.max(0, tot - paid);
      const offset = due > 0 ? due : paid === 0 ? tot : 0;
      if (offset > 0) {
        rawOrderOffsetByKey.set(
          custId,
          roundCurrency((rawOrderOffsetByKey.get(custId) || 0) + offset)
        );
      }
    });

    const map = new Map<string, { totalPurchased: number; totalPaid: number }>();
    (suppliers || []).forEach((supplier: any) => {
      const orderOffsets = roundCurrency(
        (rawOrderOffsetByKey.get(String(supplier.id)) || 0) +
        (rawOrderOffsetByKey.get(`sup_${supplier.id}`) || 0) +
        (rawOrderOffsetByKey.get(`supplier_${supplier.id}`) || 0)
      );
      map.set(supplier.id, {
        totalPurchased: purchasedBySup.get(supplier.id) || 0,
        totalPaid: roundCurrency((paidByLogBySup.get(supplier.id) || 0) + orderOffsets),
      });
    });
    return map;
  }, [logs, orders, suppliers]);

  // Self-heal any divergent delivery partner totals in Firestore to keep other screens in sync
  useEffect(() => {
    if (!deliveryPartners || deliveryPartners.length === 0) return;
    (deliveryPartners || []).forEach(async (p: any) => {
      const fin = deliveryFinancialsMap.get(p.id);
      if (!fin) return;
      const curEarned = Number(p.totalPayable || 0);
      const curPaid = Number(p.totalPaid || 0);
      const curPending = p.totalPending !== undefined ? Number(p.totalPending) : (curEarned - curPaid - fin.productOrderDue);
      if (
        Math.abs(curEarned - fin.totalEarned) > 0.01 ||
        Math.abs(curPaid - fin.totalPaid) > 0.01 ||
        Math.abs(curPending - fin.pending) > 0.01
      ) {
        try {
          const pRef = doc(db, "deliveryPartners", p.id);
          await updateDoc(pRef, {
            totalPayable: fin.totalEarned,
            totalPaid: fin.totalPaid,
            totalPending: fin.pending,
            updatedAt: new Date(),
          });
        } catch (e) {
          console.log("Delivery partner self-healing sync error:", e);
        }
      }
    });
  }, [deliveryPartners, deliveryFinancialsMap]);

  const parseDate = (val: any) => {
    if (!val) return new Date();
    if (val instanceof Date) return val;
    if (typeof val.toDate === "function") return val.toDate();
    if (typeof val.seconds === "number") return new Date(val.seconds * 1000);
    const d = new Date(val);
    return isNaN(d.getTime()) ? new Date() : d;
  };

  // Unified payment history stream combining Expenses, Suppliers, Workers, and Delivery Hubs
  const allPaymentHistory = useMemo(() => {
    const p1 = (expensePayments || []).map((p: any) => ({
      id: p.id,
      rawId: p.id,
      targetType: "expense" as const,
      title: p.expenseTitle || "Expense Payment",
      category: "Direct Expense",
      amount: Number(p.amount || 0),
      paymentMethod: p.paymentMethod || "Cash",
      notes: p.notes || "",
      paidAt: parseDate(p.paidAt || p.createdAt),
      icon: "receipt" as const,
      iconColor: "#ef4444",
    }));

    const p2 = (logs || [])
      .filter((l: any) => l.type === "payment")
      .map((l: any) => ({
        id: `supplier-${l.id}`,
        rawId: l.id,
        targetType: "supplier" as const,
        title: l.supplierName || "Supplier Payment",
        category: "Raw Material Supplier",
        amount: Number(l.amount || 0),
        paymentMethod: l.paymentMethod || "Cash",
        notes: l.notes || "",
        paidAt: parseDate(l.date || l.createdAt),
        icon: "local-shipping" as const,
        iconColor: "#f59e0b",
      }));

    const workerMap = new Map<string, any>((workers || []).map((w: any) => [w.id, w]));
    const p3 = (workerPayments || []).map((w: any) => {
      const workerObj = workerMap.get(w.workerId);
      return {
        id: `worker-${w.id}`,
        rawId: w.id,
        targetType: "worker" as const,
        workerId: w.workerId,
        title: workerObj?.name || w.workerName || "Worker Payment",
        category: "Worker Wage",
        amount: Number(w.amount || 0),
        paymentMethod: w.paymentMethod || "Cash",
        notes: w.notes || "",
        paidAt: parseDate(w.createdAt || w.date),
        icon: "engineering" as const,
        iconColor: "#3b82f6",
      };
    });

    const partnerMap = new Map<string, any>((deliveryPartners || []).map((p: any) => [p.id, p]));
    const p4 = (deliveryPayments || []).map((d: any) => {
      const partnerObj = partnerMap.get(d.partnerId);
      return {
        id: `delivery-${d.id}`,
        rawId: d.id,
        partnerId: d.partnerId,
        targetType: "delivery" as const,
        title: partnerObj?.name || d.partnerName || "Delivery Partner Payment",
        category: "Delivery Partner",
        amount: Number(d.amount || 0),
        paymentMethod: d.paymentMethod || "Cash",
        notes: d.notes || "",
        paidAt: parseDate(d.createdAt || d.date),
        icon: "local-shipping" as const,
        iconColor: "#06b6d4",
      };
    });

    const combined = [...p1, ...p2, ...p3, ...p4];
    combined.sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime());
    return combined;
  }, [expensePayments, logs, workerPayments, deliveryPayments, workers, deliveryPartners]);

  const filteredPayments = useMemo(() => {
    const queryStr = searchQuery.toLowerCase();
    if (!queryStr) return allPaymentHistory;
    return allPaymentHistory.filter((p: any) => {
      return (
        p.title?.toLowerCase().includes(queryStr) ||
        p.category?.toLowerCase().includes(queryStr) ||
        p.paymentMethod?.toLowerCase().includes(queryStr) ||
        p.notes?.toLowerCase().includes(queryStr)
      );
    });
  }, [allPaymentHistory, searchQuery]);

  // Filter pending expenses
  const pendingExpenses = useMemo(() => (expenses || []).filter((e: any) => {
    const remaining = e.remainingAmount !== undefined
      ? Number(e.remainingAmount)
      : (e.paymentMethod === "Balance" ? Number(e.amount || 0) : 0);

    const isPending = remaining > 0;
    const matchesSearch =
      !searchQuery ||
      e.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      e.category?.toLowerCase().includes(searchQuery.toLowerCase());

    return isPending && matchesSearch;
  }), [expenses, searchQuery]);

  // Single-pass expense metrics (outstanding + advance)
  const { totalOutstandingBalance, totalExpenseAdvance } = useMemo(
    () => computeExpenseMetrics(expenses),
    [expenses]
  );

  // Single-pass supplier metrics
  const { totalSupplierBalance, totalSupplierAdvance } = useMemo(
    () => computeSupplierMetrics(suppliers),
    [suppliers]
  );

  // Single-pass worker metrics
  const { totalWorkerPending, totalWorkerAdvance } = useMemo(
    () => computeWorkerBalanceMetrics(workers, workerFinancialsMap),
    [workers, workerFinancialsMap]
  );

  // Single-pass delivery partner metrics
  const { totalDeliveryPending, totalDeliveryAdvance } = useMemo(
    () => computeDeliveryBalanceMetrics(deliveryPartners, deliveryFinancialsMap),
    [deliveryPartners, deliveryFinancialsMap]
  );

  const totalAdvancePaid = useMemo(() => roundCurrency(totalExpenseAdvance + totalSupplierAdvance + totalWorkerAdvance + totalDeliveryAdvance), [totalExpenseAdvance, totalSupplierAdvance, totalWorkerAdvance, totalDeliveryAdvance]);

  // Filter suppliers (pending balance, advance paid, or search match)
  const pendingSuppliers = useMemo(() => (suppliers || []).filter((s: any) => {
    const balance = Number(s.balance || 0);
    const matchesSearch =
      !searchQuery ||
      s.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.contactPerson?.toLowerCase().includes(searchQuery.toLowerCase());
    return (balance !== 0 || searchQuery.trim() !== "") && s.status !== "inactive" && matchesSearch;
  }), [suppliers, searchQuery]);

  // Filter workers (shows advance paid or pending due > 0; stays visible when advance exists)
  const pendingWorkers = useMemo(() => (workers || []).filter((w: any) => {
    const fin = workerFinancialsMap.get(w.id);
    const pending = fin
      ? fin.pending
      : (w.totalPending !== undefined
        ? Number(w.totalPending)
        : (Number(w.totalWages || 0) - Number(w.totalPaid || 0)));
    const storedAdvance = Number(w.advanceAmount || 0);

    const hasBalanceOrAdvance = pending !== 0 || storedAdvance > 0;
    const matchesSearch =
      !searchQuery ||
      w.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      w.role?.toLowerCase().includes(searchQuery.toLowerCase());
    return (hasBalanceOrAdvance || searchQuery.trim() !== "") && (w.status === "Active" || !w.status) && matchesSearch;
  }), [workers, workerFinancialsMap, searchQuery]);

  // Filter delivery partners (pending balance, advance paid, or search match)
  const pendingDeliveries = useMemo(() => (deliveryPartners || []).filter((p: any) => {
    const fin = deliveryFinancialsMap.get(p.id);
    const pending = fin ? fin.pending : Number(p.totalPending || 0);
    const matchesSearch =
      !searchQuery ||
      p.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.phone?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.vehicleNo?.toLowerCase().includes(searchQuery.toLowerCase());
    return (pending !== 0 || searchQuery.trim() !== "") && (p.status === "Active" || !p.status) && matchesSearch;
  }), [deliveryPartners, deliveryFinancialsMap, searchQuery]);

  const todayStart = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const monthStart = useMemo(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const totalPaidToday = useMemo(() => {
    return roundCurrency(
      allPaymentHistory
        .filter((p: any) => p.paidAt >= todayStart)
        .reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0)
    );
  }, [allPaymentHistory, todayStart]);

  const totalPaidThisMonth = useMemo(() => {
    return roundCurrency(
      allPaymentHistory
        .filter((p: any) => p.paidAt >= monthStart)
        .reduce((sum: number, p: any) => sum + Number(p.amount || 0), 0)
    );
  }, [allPaymentHistory, monthStart]);

  const handleUndoPayment = useCallback((payment: any) => {
    Alert.alert(
      "Undo Payment?",
      `Reverse ₹${Number(payment.amount).toLocaleString("en-IN")} payment for "${payment.title}"? The balance will be restored.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Undo",
          style: "destructive",
          onPress: async () => {
            try {
              let success = false;
              if (payment.targetType === "expense") {
                success = await undoExpensePayment(payment.rawId);
              } else if (payment.targetType === "supplier") {
                success = await deleteRawTransaction(payment.rawId);
              } else if (payment.targetType === "worker") {
                if (deleteWorkerPayment) {
                  success = await deleteWorkerPayment(payment.rawId);
                }
              } else if (payment.targetType === "delivery") {
                await deleteDoc(doc(db, "deliveryPayments", payment.rawId));
                if (payment.partnerId) {
                  const partnerRef = doc(db, "deliveryPartners", payment.partnerId);
                  await updateDoc(partnerRef, {
                    totalPaid: increment(-payment.amount),
                    totalPending: increment(payment.amount),
                    updatedAt: new Date(),
                  });
                }
                success = true;
              }

              if (success) {
                Alert.alert("Reversed", "Payment has been undone and balance restored.");
              } else {
                Alert.alert("Error", "Failed to undo this payment.");
              }
            } catch (err) {
              console.error(err);
              Alert.alert("Error", "An error occurred while reversing the payment.");
            }
          },
        },
      ]
    );
  }, [undoExpensePayment, deleteRawTransaction, deleteWorkerPayment]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => {
      setRefreshing(false);
    }, 1000);
  }, []);

  const handleOpenPayModal = useCallback((target: any, type: "expense" | "supplier" | "worker" | "delivery", initialRepayMode = false) => {
    let effectiveTarget = target;
    if (type === "worker") {
      const fin = workerFinancialsMap.get(target.id);
      if (fin) {
        effectiveTarget = {
          ...target,
          totalWages: fin.totalEarned,
          totalPaid: fin.totalPaid,
          totalPending: fin.pending,
        };
      }
    }
    setSelectedTarget(effectiveTarget);
    setPayTargetType(type);
    setPayMethod("Cash");
    setPayNotes("");
    setPayDate(new Date());
    setIsRepayMode(initialRepayMode);

    const delivFin = type === "delivery" ? deliveryFinancialsMap.get(effectiveTarget.id) : null;
    const partnerPending = delivFin ? delivFin.pending : Number(effectiveTarget.totalPending || 0);

    const isAdvanceOrRepay = initialRepayMode || (
      type === "supplier" && Number(effectiveTarget.balance || 0) < 0
    ) || (
        type === "worker" && ((effectiveTarget.totalPending !== undefined ? Number(effectiveTarget.totalPending) : (Number(effectiveTarget.totalWages || 0) - Number(effectiveTarget.totalPaid || 0))) < 0 || Number(effectiveTarget.advanceAmount || 0) > 0)
      ) || (
        type === "delivery" && partnerPending < 0
      );

    if (isAdvanceOrRepay) {
      setPayAmount("");
    } else {
      if (type === "expense") {
        setPayAmount(String(effectiveTarget.remainingAmount !== undefined ? effectiveTarget.remainingAmount : effectiveTarget.amount));
      } else if (type === "supplier") {
        setPayAmount(String(effectiveTarget.balance || ""));
      } else if (type === "worker") {
        const workerPending = effectiveTarget.totalPending !== undefined ? Number(effectiveTarget.totalPending) : (Number(effectiveTarget.totalWages || 0) - Number(effectiveTarget.totalPaid || 0));
        setPayAmount(String(workerPending > 0 ? workerPending : ""));
      } else if (type === "delivery") {
        setPayAmount(String(partnerPending > 0 ? partnerPending : ""));
      }
    }

    setIsPayModalOpen(true);
    setShowSuccessAnim(false);
  }, [workerFinancialsMap, deliveryFinancialsMap]);

  const handleClosePayModal = () => {
    setIsPayModalOpen(false);
    setSelectedTarget(null);
    setPayAmount("");
    setPayMethod("Cash");
    setPayNotes("");
    setPayDate(new Date());
    setIsRepayMode(false);
    setShowSuccessAnim(false);
    setIsPayCalendarOpen(false);
  };

  const handleSavePayment = async () => {
    if (!selectedTarget) return;

    const payAmtNum = parseFloat(payAmount);
    let remaining = 0;
    if (payTargetType === "expense") {
      remaining = selectedTarget.remainingAmount !== undefined
        ? Number(selectedTarget.remainingAmount)
        : (selectedTarget.paymentMethod === "Balance" ? Number(selectedTarget.amount || 0) : 0);
    } else if (payTargetType === "supplier") {
      remaining = Number(selectedTarget.balance || 0);
    } else if (payTargetType === "worker") {
      const fin = workerFinancialsMap.get(selectedTarget.id);
      remaining = fin ? fin.pending : (Number(selectedTarget.totalWages || 0) - Number(selectedTarget.totalPaid || 0));
    } else if (payTargetType === "delivery") {
      remaining = Number(selectedTarget.totalPending || 0);
    }

    if (isNaN(payAmtNum) || payAmtNum <= 0) {
      Alert.alert("Invalid Amount", "Please enter a valid amount greater than zero.");
      return;
    }

    if (payTargetType === "expense" && payAmtNum > remaining) {
      Alert.alert(
        "Excessive Amount",
        `Payment amount for a direct expense item cannot exceed outstanding balance of ₹${remaining.toLocaleString("en-IN")}.`
      );
      return;
    }

    const isAdvancePayment = payAmtNum > Math.max(0, remaining);
    let defaultNotes = "";
    if (isRepayMode) {
      defaultNotes = `Advance Repayment from ${selectedTarget.name || selectedTarget.title}`;
    } else {
      defaultNotes = isAdvancePayment
        ? `Advance Payment to ${selectedTarget.name || selectedTarget.title}`
        : `Paid to ${selectedTarget.name || selectedTarget.title}`;
    }
    const effectiveNotes = payNotes.trim() || defaultNotes;
    const loggedAmount = isRepayMode ? -payAmtNum : payAmtNum;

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

    try {
      let result = null;
      if (payTargetType === "expense") {
        result = await addExpensePayment(selectedTarget.id, {
          amount: payAmtNum,
          paymentMethod: payMethod,
          notes: payNotes.trim(),
          paidAt: savePayDate,
        });
      } else if (payTargetType === "supplier") {
        result = await addTransaction({
          materialId: null,
          materialName: "Supplier Payment",
          type: "payment",
          quantity: 0,
          amount: loggedAmount,
          supplierId: selectedTarget.id,
          supplierName: selectedTarget.name,
          notes: effectiveNotes,
          date: savePayDate,
        });
      } else if (payTargetType === "worker") {
        result = await logPayment(selectedTarget.id, {
          amount: loggedAmount,
          paymentMethod: payMethod,
          notes: effectiveNotes,
          createdAt: savePayDate,
          date: savePayDate,
        });
      } else if (payTargetType === "delivery") {
        // Log payment in deliveryPayments
        await addDoc(collection(db, "deliveryPayments"), {
          partnerId: selectedTarget.id,
          amount: loggedAmount,
          paymentMethod: payMethod,
          notes: effectiveNotes,
          createdAt: savePayDate,
          date: savePayDate,
        });
        // Update delivery partner totals
        const partnerRef = doc(db, "deliveryPartners", selectedTarget.id);
        await updateDoc(partnerRef, {
          totalPaid: increment(loggedAmount),
          totalPending: increment(-loggedAmount),
          updatedAt: new Date(),
        });

        // Auto-update matching pending trips to "Paid"
        const tripsRef = collection(db, "deliveryTrips");
        const q = query(
          tripsRef,
          where("partnerId", "==", selectedTarget.id),
          where("paymentStatus", "==", "Pending")
        );
        const tripSnap = await getDocsOfflineSafe(q);
        const pendingTrips = tripSnap.docs.map((d: any) => ({ ref: d.ref, ...d.data() } as any));

        // Sort in-memory by createdAt ascending
        pendingTrips.sort((a: any, b: any) => {
          const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return timeA - timeB;
        });

        let remainingVal = payAmtNum;
        for (const trip of pendingTrips) {
          if (remainingVal <= 0) break;
          const charge = Number(trip.deliveryCharge || 0);
          if (remainingVal >= charge) {
            await updateDoc(trip.ref, {
              paymentStatus: "Paid",
              updatedAt: new Date(),
            });
            remainingVal -= charge;
          }
        }
        result = true;
      }

      if (result) {
        setShowSuccessAnim(true);
        setTimeout(() => {
          handleClosePayModal();
        }, 1500);
      } else {
        Alert.alert("Error", "Could not complete the payment transaction. Please try again.");
      }
    } catch (error) {
      console.error(error);
      Alert.alert("Error", "An unexpected error occurred.");
    } finally {
      setIsSavingPayment(false);
    }
  };

  // Comprehensive Calculation & Itemized Account Ledger Engine for Any Target Account
  const getAccountDetails = React.useCallback((target: any, type: "supplier" | "worker" | "delivery") => {
    if (!target || !type) return null;

    if (type === "supplier") {
      const sId = target.id;
      const rawEntries: any[] = [];

      (logs || []).forEach((log: any) => {
        if (log.supplierId !== sId) return;
        const d = parseDate(log.date || log.createdAt);
        if (log.type === "purchase") {
          const qty = Number(log.quantity || 0);
          const rate = Number(log.costPerUnit || log.rate || 0);
          const cost = Number(log.totalCost || (qty * rate) || 0);
          const paid = Number(log.amountPaid || 0);
          rawEntries.push({
            id: `log-${log.id}`,
            date: d,
            type: "purchase",
            title: `Material Purchase: ${log.materialName || "Raw Material"}`,
            subtitle: `${qty > 0 ? `${qty} ${log.unit || "units"} @ ₹${rate}` : ""}${log.notes ? ` • ${log.notes}` : ""}`,
            creditAmount: cost,
            debitAmount: paid,
            incurredAmount: cost,
            paidAmount: paid,
            notes: log.notes || "",
            raw: log,
          });
        } else if (log.type === "payment") {
          const amt = Number(log.amount || 0);
          rawEntries.push({
            id: `log-${log.id}`,
            date: d,
            type: "payment",
            title: "Direct Supplier Payment",
            subtitle: `${log.paymentMethod || "Cash"}${log.notes ? ` • ${log.notes}` : ""}`,
            creditAmount: 0,
            debitAmount: amt,
            incurredAmount: 0,
            paidAmount: amt,
            notes: log.notes || "",
            raw: log,
          });
        } else if (log.type === "opening" || log.type === "adjustment" || log.materialName?.toLowerCase().includes("adjustment")) {
          const amt = Number(log.amount || 0);
          const isPayable = amt >= 0;
          const absAmt = Math.abs(amt);
          const isOpening = log.type === "opening";
          rawEntries.push({
            id: `log-${log.id}`,
            date: d,
            type: isOpening ? "opening" : "adjustment",
            title: isOpening ? "Opening Outstanding Balance" : (log.materialName || "Balance Adjustment"),
            subtitle: log.notes ? log.notes : (isPayable ? (isOpening ? "Initial Balance Owed" : "Balance Adjustment (Payable)") : (isOpening ? "Initial Advance Balance" : "Balance Adjustment (Advance)")),
            creditAmount: isPayable ? absAmt : 0,
            debitAmount: isPayable ? 0 : absAmt,
            incurredAmount: isPayable ? absAmt : 0,
            paidAmount: isPayable ? 0 : absAmt,
            notes: log.notes || "",
            raw: log,
          });
        }
      });

      (orders || []).forEach((o: any) => {
        if (o.customerId === sId || o.customerId === `sup_${sId}` || o.customerId === `supplier_${sId}`) {
          const d = parseDate(o.createdAt || o.date);
          const total = Number(o.total || 0);
          const paid = Number(o.paidAmount || 0);
          const balDue = o.balanceDue !== undefined && o.balanceDue !== null ? Number(o.balanceDue) : Math.max(0, total - paid);
          // In double-entry supplier accounting, product orders taken by the supplier offset/reduce what the business owes them.
          // Therefore, the order value is a debit (Dr / deduction) against the supplier's balance, matching OrderContext.
          const orderOffset = balDue > 0 ? balDue : (paid === 0 ? total : 0);
          rawEntries.push({
            id: `order-${o.id}`,
            date: d,
            type: "order",
            title: `Product Order #${o.id.slice(-6).toUpperCase()}`,
            subtitle: `${o.itemName || "Bricks"} (${o.quantity || 0} pcs)${paid > 0 ? ` • Cash Paid: ₹${paid}` : ""}`,
            creditAmount: 0,
            debitAmount: orderOffset,
            incurredAmount: 0,
            paidAmount: orderOffset,
            orderTotal: total,
            orderPaid: paid,
            orderBalanceDue: balDue,
            notes: o.notes || "",
            raw: o,
          });
        }
      });

      // Reconcile unallocated initial balance if target.balance has an opening balance not covered by transaction logs
      const netTransacted = roundCurrency(
        rawEntries.reduce(
          (sum, e) => sum + (Number(e.creditAmount || 0) - Number(e.debitAmount || 0)),
          0
        )
      );
      const currentStoredBal = roundCurrency(target.balance !== undefined ? target.balance : netTransacted);
      const unallocatedDiff = roundCurrency(currentStoredBal - netTransacted);

      if (Math.abs(unallocatedDiff) > 0.01 && !rawEntries.some((e: any) => e.type === "adjustment" || e.type === "opening")) {
        const isOpeningPayable = unallocatedDiff > 0;
        const absDiff = Math.abs(unallocatedDiff);
        const openingDate = target.createdAt
          ? parseDate(target.createdAt)
          : (rawEntries.length > 0 ? new Date(rawEntries[0].date.getTime() - 86400000) : new Date());

        rawEntries.unshift({
          id: `opening-${target.id}`,
          date: openingDate,
          type: "opening",
          title: "Opening Outstanding Balance",
          subtitle: isOpeningPayable ? "Initial Balance Owed" : "Initial Advance Balance",
          creditAmount: isOpeningPayable ? absDiff : 0,
          debitAmount: isOpeningPayable ? 0 : absDiff,
          incurredAmount: isOpeningPayable ? absDiff : 0,
          paidAmount: isOpeningPayable ? 0 : absDiff,
          notes: "Opening Balance on Record",
          raw: target,
        });
      }

      rawEntries.sort((a, b) => {
        const isAOpening = a.type === "opening" || String(a.id).startsWith("opening-");
        const isBOpening = b.type === "opening" || String(b.id).startsWith("opening-");
        if (isAOpening && !isBOpening) return -1;
        if (!isAOpening && isBOpening) return 1;

        const diff = a.date.getTime() - b.date.getTime();
        if (diff !== 0) return diff;

        // On same date: purchases come before payments/offsets
        if (a.type === "purchase" && b.type !== "purchase") return -1;
        if (b.type === "purchase" && a.type !== "purchase") return 1;

        return 0;
      });

      let running = 0;
      let totalCredit = 0;
      let totalDebit = 0;
      let totalPurchases = 0;
      let totalPaidDirect = 0;
      let totalOrderOffsets = 0;
      let totalAdjustments = 0;

      const ledger = rawEntries.map((entry) => {
        const cr = roundCurrency(entry.creditAmount || 0);
        const dr = roundCurrency(entry.debitAmount || 0);

        if (entry.type === "purchase") {
          totalPurchases = roundCurrency(totalPurchases + cr);
          totalPaidDirect = roundCurrency(totalPaidDirect + dr);
        } else if (entry.type === "payment") {
          totalPaidDirect = roundCurrency(totalPaidDirect + dr);
        } else if (entry.type === "order") {
          totalOrderOffsets = roundCurrency(totalOrderOffsets + dr);
        } else if (entry.type === "adjustment") {
          totalAdjustments = roundCurrency(totalAdjustments + (cr - dr));
        }

        totalCredit = roundCurrency(totalCredit + cr);
        totalDebit = roundCurrency(totalDebit + dr);
        running = roundCurrency(running + (cr - dr));
        return {
          ...entry,
          credit: cr,
          debit: dr,
          runningBalance: running,
          balanceType: running > 0 ? "Cr" : running < 0 ? "Dr" : "Nil",
        };
      });

      const displayLedger = [...ledger].reverse();
      const netBalance = roundCurrency(target.balance !== undefined ? target.balance : (totalCredit - totalDebit));
      const isAdvance = netBalance < 0;

      return {
        type: "supplier",
        name: target.name,
        subtitle: `Agent: ${target.contactPerson || "N/A"}${target.phone ? ` • ${target.phone}` : ""}`,
        netBalance,
        isAdvance,
        totalIncurred: totalCredit,
        totalPaid: totalDebit,
        totalCredit,
        totalDebit,
        totalPurchases,
        totalAdjustments,
        totalOrderOffsets,
        ledger,
        displayLedger,
        breakdownStats: [
          { label: "Total Purchases (Cr)", value: totalPurchases, icon: "inventory-2", color: colors.accent.warning },
          ...(totalOrderOffsets > 0 ? [{ label: "Product Orders Offset (Dr)", value: totalOrderOffsets, icon: "local-mall", color: colors.accent.primary }] : []),
          ...(totalAdjustments !== 0 ? [{
            label: totalAdjustments > 0 ? "Balance Adjustment (Cr)" : "Balance Adjustment (Dr)",
            value: Math.abs(totalAdjustments),
            icon: "tune",
            color: "#8b5cf6"
          }] : []),
          { label: "Total Paid / Offsets (Dr)", value: totalDebit, icon: "payments", color: colors.accent.success },
          { label: isAdvance ? "Advance Paid (Dr)" : "Balance Due (Cr)", value: Math.abs(netBalance), icon: "account-balance-wallet", color: isAdvance ? colors.accent.success : colors.accent.danger },
        ],
      };
    }

    if (type === "worker") {
      const wId = target.id;
      const rawEntries: any[] = [];
      const isPieceRate = target.billingSystem === "Piece-Rate";

      (workerAttendance || []).forEach((att: any) => {
        if (String(att.workerId) !== String(wId) || att.status === "absent") return;
        const d = parseDate(att.createdAt || att.date);
        const wage = getAttendanceWage(att, target);
        const unitRate = getAttendanceUnitRate(att, target);
        let subtitle = "";
        if (isPieceRate) {
          const pieces = Number(att.piecesProduced || 0);
          subtitle = `${pieces} units produced @ ₹${unitRate}/pc`;
        } else {
          const dailyWage = unitRate;
          const otHours = Number(att.overtimeHours || 0);
          const overtimeRate = Number(att.overtimeRate || target.overtimeRate || (dailyWage > 0 ? dailyWage / 8 : 0));
          if (att.status === "present") {
            subtitle = `Full Day Shift (@ ₹${dailyWage}/day)`;
          } else if (att.status === "half-day") {
            subtitle = `Half Day Shift (@ ₹${dailyWage / 2})`;
          }
          if (otHours > 0) {
            subtitle += ` + ${otHours}h OT (@ ₹${overtimeRate.toFixed(1)}/h)`;
          }
        }

        rawEntries.push({
          id: `att-${att.id}`,
          date: d,
          type: "wage",
          title: `Shift Wage: ${att.status === "present" ? "Present" : att.status === "half-day" ? "Half-Day" : "Work Shift"}`,
          subtitle,
          creditAmount: wage,
          debitAmount: 0,
          incurredAmount: wage,
          paidAmount: 0,
          notes: att.notes || "",
          raw: att,
        });
      });

      (orders || []).forEach((o: any) => {
        if (String(o.loadingWorkerId) === String(wId)) {
          const charge = Number(o.loadingCharge || 0);
          if (charge > 0) {
            rawEntries.push({
              id: `load-${o.id}`,
              date: parseDate(o.createdAt || o.orderDate),
              type: "loading",
              title: `Loading Charge: Order #${o.id.slice(-6).toUpperCase()}`,
              subtitle: `${o.customerName || "Customer"} (${o.quantity || 0} bricks)`,
              creditAmount: charge,
              debitAmount: 0,
              incurredAmount: charge,
              paidAmount: 0,
              notes: o.notes || "",
              raw: o,
            });
          }
        }
      });

      (orders || []).forEach((o: any) => {
        if (String(o.unloadingWorkerId) === String(wId)) {
          const charge = Number(o.unloadingCharge || 0);
          if (charge > 0) {
            rawEntries.push({
              id: `unload-${o.id}`,
              date: parseDate(o.createdAt || o.orderDate),
              type: "unloading",
              title: `Unloading Charge: Order #${o.id.slice(-6).toUpperCase()}`,
              subtitle: `${o.customerName || "Customer"} (${o.quantity || 0} bricks)`,
              creditAmount: charge,
              debitAmount: 0,
              incurredAmount: charge,
              paidAmount: 0,
              notes: o.notes || "",
              raw: o,
            });
          }
        }
      });

      (workerPayments || []).forEach((p: any) => {
        if (String(p.workerId) === String(wId)) {
          const amt = Number(p.amount || 0);
          const isRepay = amt < 0;
          rawEntries.push({
            id: `pay-${p.id}`,
            date: parseDate(p.createdAt || p.date),
            type: "payment",
            title: isRepay ? "Advance Repaid by Worker" : "Wage Payment Disbursed",
            subtitle: `${p.paymentMethod || "Cash"}${p.notes ? ` • ${p.notes}` : ""}`,
            creditAmount: isRepay ? Math.abs(amt) : 0,
            debitAmount: isRepay ? 0 : amt,
            incurredAmount: 0,
            paidAmount: amt,
            notes: p.notes || "",
            raw: p,
          });
        }
      });

      rawEntries.sort((a, b) => a.date.getTime() - b.date.getTime());

      let running = 0;
      let totalCredit = 0;
      let totalDebit = 0;
      let attEarned = 0;
      let loadEarned = 0;
      let unloadEarned = 0;

      const ledger = rawEntries.map((entry) => {
        const cr = roundCurrency(entry.creditAmount || 0);
        const dr = roundCurrency(entry.debitAmount || 0);
        if (entry.type === "wage") attEarned = roundCurrency(attEarned + cr);
        if (entry.type === "loading") loadEarned = roundCurrency(loadEarned + cr);
        if (entry.type === "unloading") unloadEarned = roundCurrency(unloadEarned + cr);

        totalCredit = roundCurrency(totalCredit + cr);
        totalDebit = roundCurrency(totalDebit + dr);
        running = roundCurrency(running + (cr - dr));

        return {
          ...entry,
          credit: cr,
          debit: dr,
          runningBalance: running,
          balanceType: running > 0 ? "Cr" : running < 0 ? "Dr" : "Nil",
        };
      });

      const displayLedger = [...ledger].reverse();
      const fin = workerFinancialsMap.get(target.id);
      const pending = roundCurrency(fin ? fin.pending : (totalCredit - totalDebit));
      const storedAdvance = roundCurrency(target.advanceAmount || 0);
      const effectiveAdvance = roundCurrency(fin ? fin.effectiveAdvance : (pending < 0 ? Math.abs(pending) : storedAdvance));
      const isAdvance = fin ? fin.isAdvance : (pending < 0 || (pending === 0 && storedAdvance > 0));

      return {
        type: "worker",
        name: target.name,
        subtitle: `${target.role || "Worker"} • ${isPieceRate ? "Piece-Rate System" : "Time-Based Wage System"}`,
        netBalance: isAdvance ? -effectiveAdvance : pending,
        isAdvance,
        totalIncurred: totalCredit,
        totalPaid: totalDebit,
        totalCredit,
        totalDebit,
        ledger,
        displayLedger,
        breakdownStats: [
          { label: "Shift Wages (Cr)", value: attEarned, icon: "construction", color: colors.accent.primary },
          { label: "Loading Charges (Cr)", value: loadEarned, icon: "inventory-2", color: colors.accent.info },
          { label: "Unloading Charges (Cr)", value: unloadEarned, icon: "move-to-inbox", color: "#8b5cf6" },
          { label: "Total Paid (Dr)", value: totalDebit, icon: "payments", color: colors.accent.success },
          { label: isAdvance ? "Advance Paid (Dr)" : "Pending Wage Due (Cr)", value: isAdvance ? effectiveAdvance : Math.abs(pending), icon: "account-balance-wallet", color: isAdvance ? colors.accent.success : colors.accent.danger },
        ],
      };
    }

    if (type === "delivery") {
      const pId = target.id;
      const rawEntries: any[] = [];

      (deliveryTrips || []).forEach((t: any) => {
        if (String(t.partnerId) !== String(pId)) return;
        const d = parseDate(t.createdAt || t.tripDate);
        const load = Number(t.loadingCharge || 0);
        const unload = Number(t.unloadingCharge || 0);

        let base = 0;
        if (t.baseDeliveryCharge !== undefined && t.baseDeliveryCharge !== null) {
          base = Number(t.baseDeliveryCharge);
        } else if (t.deliveryCharge !== undefined && t.deliveryCharge !== null) {
          const rawDelCharge = Number(t.deliveryCharge || 0);
          if (rawDelCharge >= load + unload) {
            base = rawDelCharge - load - unload;
          } else {
            base = rawDelCharge;
          }
        }

        const total = (t.deliveryCharge !== undefined && Number(t.deliveryCharge) > 0)
          ? Math.max(Number(t.deliveryCharge), base + load + unload)
          : (base + load + unload);

        let subtitle = `Freight: ₹${base}`;
        if (load > 0) subtitle += ` + Load: ₹${load}`;
        if (unload > 0) subtitle += ` + Unload: ₹${unload}`;
        if (t.destination) subtitle += ` • ${t.destination}`;

        rawEntries.push({
          id: `trip-${t.id}`,
          date: d,
          type: "trip",
          title: `Delivery Trip #${t.id.slice(-6).toUpperCase()}`,
          subtitle,
          creditAmount: total,
          debitAmount: 0,
          incurredAmount: total,
          paidAmount: 0,
          baseFreight: base,
          loadingUnloading: load + unload,
          notes: t.notes || "",
          raw: t,
        });
      });

      (deliveryBonuses || []).forEach((b: any) => {
        if (String(b.partnerId) !== String(pId)) return;
        const amt = Number(b.amount || 0);
        if (amt > 0) {
          rawEntries.push({
            id: `bonus-${b.id}`,
            date: parseDate(b.createdAt || b.date),
            type: "bonus",
            title: `⭐ Delivery Bonus: ${b.reason || "Bonus"}`,
            subtitle: b.notes || "Performance Reward",
            creditAmount: amt,
            debitAmount: 0,
            incurredAmount: amt,
            paidAmount: 0,
            notes: b.notes || "",
            raw: b,
          });
        }
      });

      (deliveryPayments || []).forEach((p: any) => {
        if (String(p.partnerId) !== String(pId)) return;
        const amt = Number(p.amount || 0);
        const isRepay = amt < 0;
        rawEntries.push({
          id: `pay-${p.id}`,
          date: parseDate(p.createdAt || p.date),
          type: "payment",
          title: isRepay ? "Advance Repaid by Driver" : "Driver Payout Disbursed",
          subtitle: `${p.paymentMethod || "Cash"}${p.notes ? ` • ${p.notes}` : ""}`,
          creditAmount: isRepay ? Math.abs(amt) : 0,
          debitAmount: isRepay ? 0 : amt,
          incurredAmount: 0,
          paidAmount: amt,
          notes: p.notes || "",
          raw: p,
        });
      });

      // Product Orders Purchased by Delivery Partner as Customer
      (orders || []).forEach((o: any) => {
        if (
          String(o.customerId) === String(pId) ||
          String(o.customerId) === `partner_${pId}` ||
          String(o.customerId) === `dp_${pId}`
        ) {
          const d = parseDate(o.createdAt || o.date);
          const total = Number(o.total || 0);
          const paid = Number(o.paidAmount || 0);
          const balDue = o.balanceDue !== undefined && o.balanceDue !== null ? Number(o.balanceDue) : Math.max(0, total - paid);
          // In double-entry partner accounting, product orders purchased by the delivery partner offset/reduce what the business owes them.
          // Therefore, the unpaid order amount is a debit (Dr / deduction) against the partner's balance.
          const orderOffset = balDue > 0 ? balDue : (paid === 0 ? total : 0);
          const totalQty = o.items && o.items.length > 0
            ? o.items.reduce((s: number, itm: any) => s + Number(itm.quantity || 0), 0)
            : Number(o.quantity || 0);

          let subtitle = `${totalQty > 0 ? `${totalQty.toLocaleString("en-IN")} pcs` : ""}${o.itemName ? ` • ${o.itemName}` : ""}`;
          if (paid > 0) subtitle += ` • Paid: ₹${paid.toLocaleString("en-IN")}`;
          if (balDue > 0) subtitle += ` • Due: ₹${balDue.toLocaleString("en-IN")}`;
          if (o.notes) subtitle += ` • ${o.notes}`;

          rawEntries.push({
            id: `order-${o.id}`,
            date: d,
            type: "order",
            title: `Product Purchase #${o.id ? o.id.slice(-6).toUpperCase() : ""}`,
            subtitle,
            creditAmount: 0,
            debitAmount: orderOffset,
            incurredAmount: 0,
            paidAmount: orderOffset,
            orderTotal: total,
            orderPaid: paid,
            orderBalanceDue: balDue,
            notes: o.notes || "",
            raw: o,
          });
        }
      });

      rawEntries.sort((a, b) => a.date.getTime() - b.date.getTime());

      let running = 0;
      let totalCredit = 0;
      let totalDebit = 0;
      let baseFreight = 0;
      let loadUnload = 0;
      let bonusEarned = 0;
      let totalOrderOffsets = 0;
      let totalPaidDirect = 0;

      const ledger = rawEntries.map((entry) => {
        const cr = roundCurrency(entry.creditAmount || 0);
        const dr = roundCurrency(entry.debitAmount || 0);

        if (entry.type === "trip") {
          const b = roundCurrency(entry.baseFreight !== undefined ? entry.baseFreight : (entry.raw.baseDeliveryCharge || 0));
          const lu = roundCurrency(entry.loadingUnloading !== undefined ? entry.loadingUnloading : (cr - b));
          baseFreight = roundCurrency(baseFreight + b);
          loadUnload = roundCurrency(loadUnload + lu);
        } else if (entry.type === "bonus") {
          bonusEarned = roundCurrency(bonusEarned + cr);
        } else if (entry.type === "payment") {
          totalPaidDirect = roundCurrency(totalPaidDirect + dr);
        } else if (entry.type === "order") {
          totalOrderOffsets = roundCurrency(totalOrderOffsets + dr);
        }

        totalCredit = roundCurrency(totalCredit + cr);
        totalDebit = roundCurrency(totalDebit + dr);
        running = roundCurrency(running + (cr - dr));

        return {
          ...entry,
          credit: cr,
          debit: dr,
          runningBalance: running,
          balanceType: running > 0 ? "Cr" : running < 0 ? "Dr" : "Nil",
        };
      });

      const displayLedger = [...ledger].reverse();
      const fin = deliveryFinancialsMap.get(target.id);
      const pending = roundCurrency(fin ? fin.pending : (totalCredit - totalDebit));
      const isAdvance = pending < 0;

      return {
        type: "delivery",
        name: target.name,
        subtitle: `Vehicle: ${target.vehicleNo || "N/A"}${target.phone ? ` • ${target.phone}` : ""}`,
        netBalance: pending,
        isAdvance,
        totalIncurred: totalCredit,
        totalPaid: totalDebit,
        totalCredit,
        totalDebit,
        totalOrderOffsets,
        totalPaidDirect,
        ledger,
        displayLedger,
        breakdownStats: [
          { label: "Base Trip Freight (Cr)", value: baseFreight, icon: "local-shipping", color: colors.accent.info },
          ...(loadUnload > 0 ? [{ label: "Loading / Unloading (Cr)", value: loadUnload, icon: "inventory-2", color: "#8b5cf6" }] : []),
          ...(bonusEarned > 0 ? [{ label: "Driver Bonuses (Cr)", value: bonusEarned, icon: "stars", color: "#f59e0b" }] : []),
          { label: "Driver Payouts Paid (Dr)", value: totalPaidDirect, icon: "payments", color: colors.accent.success },
          { label: isAdvance ? "Advance Paid (Dr)" : "Balance Due (Cr)", value: Math.abs(pending), icon: "account-balance-wallet", color: isAdvance ? colors.accent.success : colors.accent.danger },
        ],
      };
    }

    return null;
  }, [logs, orders, workerAttendance, workerPayments, deliveryTrips, deliveryPayments, deliveryBonuses, workerFinancialsMap, deliveryFinancialsMap, colors]);

  const calcAccountDetails = useMemo(() => {
    if (!calcTarget || !calcTargetType) return null;
    return getAccountDetails(calcTarget, calcTargetType);
  }, [calcTarget, calcTargetType, getAccountDetails]);

  // Maps calculated account details into CustomerShareData for CustomerShareBottomSheet
  const buildAccountShareData = React.useCallback((target: any, type: "supplier" | "worker" | "delivery", details: any): CustomerShareData => {
    const rawLedger = details?.ledger || [];
    const ledger = rawLedger.map((entry: any, idx: number) => {
      const isOrderOffset = (type === "supplier" || type === "delivery") && entry.type === "order";
      const isAdjustmentReduction = type === "supplier" && entry.type === "adjustment" && Number(entry.debitAmount || 0) > 0;
      // In the share statement (CustomerStatementView & AppaEstimateBillView):
      // - 'order' items are placed in the Debit (+) column (increases balance due)
      // - 'payment' items are placed in the Credit (-) column (reduces balance due)
      // For a supplier or delivery partner statement:
      // Product orders and adjustment reductions taken by the partner offset/reduce what the business owes them.
      // Therefore, they must calculate to Credit (-), not Debit (+).
      const isCreditReduction = (entry.debitAmount > 0 && (!entry.creditAmount || entry.creditAmount === 0)) || isOrderOffset || isAdjustmentReduction;

      const isOpening = entry.type === "opening" || (entry.type === "adjustment" && String(entry.id).startsWith("opening-"));

      const shareSubtitle =
        entry.type === "payment" && entry.raw?.paymentMethod
          ? `${formatSharePaymentMethod(entry.raw.paymentMethod)}${entry.notes ? ` • ${entry.notes}` : ""}`
          : entry.subtitle;

      return {
        id: entry.id || String(idx),
        date: entry.date instanceof Date ? entry.date : new Date(entry.date),
        type: isOpening ? ("opening" as const) : isCreditReduction ? ("payment" as const) : ("order" as const),
        description: entry.title + (shareSubtitle ? `\n• ${shareSubtitle}` : ""),
        notes: entry.notes || "",
        amount: isCreditReduction ? 0 : Number(entry.creditAmount || entry.incurredAmount || 0),
        paid: isCreditReduction ? Number(entry.debitAmount || entry.paidAmount || 0) : Number(entry.debitAmount || entry.paidAmount || 0),
        balance: Number(entry.runningBalance || 0),
      };
    });

    const netBal = Number(details?.netBalance || 0);
    const totalIncurred = Number(details?.totalCredit || details?.totalIncurred || 0);
    const totalPaid = Number(details?.totalDebit || details?.totalPaid || 0);
    const openingEntry = ledger.find((l: any) => l.type === 'opening');
    const oldBalanceDue = openingEntry ? Number(openingEntry.amount || 0) : 0;

    let roleTag = '';
    if (type === 'supplier') roleTag = ' (Supplier)';
    else if (type === 'worker') roleTag = ` (${target?.role || 'Worker'})`;
    else if (type === 'delivery') roleTag = ' (Delivery Partner)';

    return {
      customer: {
        id: String(target?.id || Math.random()),
        name: (target?.name || 'Account') + roleTag,
        phone: target?.phone || target?.mobile || target?.contactPhone || '',
        phoneNumbers: target?.phone ? [target.phone] : [],
        address: target?.address || target?.city || (target?.vehicleNo ? `Vehicle: ${target.vehicleNo}` : ''),
        openingBalance: oldBalanceDue,
        totalBalance: Math.abs(netBal),
      },
      summary: {
        totalOrdersCount: ledger.filter((l: any) => l.type === 'order' || l.type === 'opening').length,
        totalSalesAmount: totalIncurred,
        totalPaidAmount: totalPaid,
        oldBalanceDue,
        netBalanceDue: netBal,
      },
      ledger,
      options: {
        includeProfileInfo: true,
        includeDueDates: false,
        includeSummary: true,
        includeLedger: true,
      },
    };
  }, []);

  const handleShareAccountStatement = React.useCallback((target: any, type: "supplier" | "worker" | "delivery") => {
    if (!target || !type) return;
    const details = getAccountDetails(target, type);
    if (!details) {
      Alert.alert('No Records', 'No transactions found for this account.');
      return;
    }
    const shareData = buildAccountShareData(target, type, details);
    setSelectedShareAccountData(shareData);
    setShareAccountModalVisible(true);
  }, [getAccountDetails, buildAccountShareData]);

  // Sorted ledger items based on user's sort selection ("desc" = newest first, "asc" = oldest first)
  const displayedLedger = useMemo(() => {
    if (!calcAccountDetails?.ledger) return [];
    return ledgerSortOrder === "desc"
      ? [...calcAccountDetails.ledger].reverse()
      : calcAccountDetails.ledger;
  }, [calcAccountDetails, ledgerSortOrder]);

  const handleToggleExpand = useCallback((id: string) => {
    setExpandedExpenseId((prev) => (prev === id ? null : id));
  }, []);

  const handleOpenSupplierDetails = useCallback(
    (id: string) => {
      router.push({ pathname: "/settings/raw-materials/suppliers/details", params: { id } } as any);
    },
    [router]
  );

  const handleOpenWorkerDetails = useCallback(
    (id: string) => {
      router.push({ pathname: "/settings/workers/details", params: { id } } as any);
    },
    [router]
  );

  const handleOpenDeliveryDetails = useCallback(
    (id: string) => {
      router.push({ pathname: "/settings/delivery-partners/details", params: { id } } as any);
    },
    [router]
  );

  const mainFeedData = useMemo<ExpenseBalanceFeedItem[]>(() => {
    if (loading) return [];
    if (activeTab === "pending") {
      const rows: ExpenseBalanceFeedItem[] = [];
      let hasSectionBefore = false;

      if (pendingExpenses.length > 0) {
        rows.push({
          kind: "sectionHeader",
          id: "section-expenses",
          title: `Pending Expenses (${pendingExpenses.length})`,
          isFirst: true,
        });
        pendingExpenses.forEach((expense: any, index: number) => {
          rows.push({ kind: "expense", id: `exp-${expense.id || index}`, expense, index });
        });
        hasSectionBefore = true;
      }

      if (pendingSuppliers.length > 0) {
        rows.push({
          kind: "sectionHeader",
          id: "section-suppliers",
          title: `Pending Supplier Balances (${pendingSuppliers.length})`,
          color: colors.accent.warning,
          isFirst: !hasSectionBefore,
        });
        pendingSuppliers.forEach((supplier: any, index: number) => {
          rows.push({ kind: "supplier", id: `sup-${supplier.id || index}`, supplier, index });
        });
        hasSectionBefore = true;
      }

      if (pendingWorkers.length > 0) {
        rows.push({
          kind: "sectionHeader",
          id: "section-workers",
          title: `Worker Accounts & Balances (${pendingWorkers.length})`,
          color: colors.accent.primary,
          isFirst: !hasSectionBefore,
        });
        pendingWorkers.forEach((worker: any, index: number) => {
          rows.push({ kind: "worker", id: `wrk-${worker.id || index}`, worker, index });
        });
        hasSectionBefore = true;
      }

      if (pendingDeliveries.length > 0) {
        rows.push({
          kind: "sectionHeader",
          id: "section-deliveries",
          title: `Delivery Partner Accounts (${pendingDeliveries.length})`,
          color: colors.accent.info,
          isFirst: !hasSectionBefore,
        });
        pendingDeliveries.forEach((partner: any, index: number) => {
          rows.push({ kind: "delivery", id: `del-${partner.id || index}`, partner, index });
        });
      }

      return rows;
    }

    if (filteredPayments.length === 0) return [];
    const historyRows: ExpenseBalanceFeedItem[] = [
      {
        kind: "sectionHeader",
        id: "section-history",
        title: `Due Payments List (${filteredPayments.length})`,
        isFirst: true,
      },
    ];
    filteredPayments.forEach((payment: any, i: number) => {
      historyRows.push({
        kind: "payment",
        id: String(payment.id || `pay-${i}`),
        payment,
      });
    });
    return historyRows;
  }, [
    loading,
    activeTab,
    pendingExpenses,
    pendingSuppliers,
    pendingWorkers,
    pendingDeliveries,
    filteredPayments,
    colors.accent.warning,
    colors.accent.primary,
    colors.accent.info,
  ]);

  const feedKeyExtractor = useCallback((item: ExpenseBalanceFeedItem) => item.id, []);

  const renderFeedItem = useCallback(
    ({ item }: { item: ExpenseBalanceFeedItem }) => {
      switch (item.kind) {
        case "sectionHeader":
          return (
            <Text
              style={[
                styles.sectionTitle,
                item.color ? { color: item.color } : undefined,
                !item.isFirst && styles.sectionHeaderSpacing,
              ]}
            >
              {item.title}
            </Text>
          );
        case "expense":
          return (
            <PendingExpenseCard
              expense={item.expense}
              index={item.index}
              isExpanded={expandedExpenseId === item.expense.id}
              onToggleExpand={handleToggleExpand}
              onPay={handleOpenPayModal}
              styles={styles}
              colors={colors}
            />
          );
        case "supplier": {
          const stats = supplierStatsMap.get(item.supplier.id);
          return (
            <PendingSupplierCard
              supplier={item.supplier}
              index={item.index}
              totalPurchased={stats?.totalPurchased || 0}
              totalPaid={stats?.totalPaid || 0}
              onOpenDetails={handleOpenSupplierDetails}
              onOpenCalcModal={handleOpenCalcModal}
              onPay={handleOpenPayModal}
              onShare={handleShareAccountStatement}
              styles={styles}
              colors={colors}
            />
          );
        }
        case "worker":
          return (
            <PendingWorkerCard
              worker={item.worker}
              index={item.index}
              fin={workerFinancialsMap.get(item.worker.id)}
              onOpenDetails={handleOpenWorkerDetails}
              onOpenCalcModal={handleOpenCalcModal}
              onPay={handleOpenPayModal}
              onShare={handleShareAccountStatement}
              styles={styles}
              colors={colors}
            />
          );
        case "delivery":
          return (
            <PendingDeliveryCard
              partner={item.partner}
              index={item.index}
              fin={deliveryFinancialsMap.get(item.partner.id)}
              onOpenDetails={handleOpenDeliveryDetails}
              onOpenCalcModal={handleOpenCalcModal}
              onPay={handleOpenPayModal}
              onShare={handleShareAccountStatement}
              styles={styles}
              colors={colors}
            />
          );
        case "payment":
          return (
            <PaymentHistoryRow
              payment={item.payment}
              onUndo={handleUndoPayment}
              styles={styles}
            />
          );
      }
    },
    [
      styles,
      colors,
      expandedExpenseId,
      handleToggleExpand,
      handleOpenPayModal,
      supplierStatsMap,
      handleOpenSupplierDetails,
      handleOpenCalcModal,
      handleShareAccountStatement,
      workerFinancialsMap,
      handleOpenWorkerDetails,
      deliveryFinancialsMap,
      handleOpenDeliveryDetails,
      handleUndoPayment,
    ]
  );

  const ledgerKeyExtractor = useCallback(
    (entry: any, idx: number) => String(entry.id || `ledger-${idx}`),
    []
  );

  const renderLedgerRow = useCallback(
    ({ item, index }: { item: any; index: number }) => (
      <AccountLedgerRow entry={item} idx={index} styles={styles} colors={colors} />
    ),
    [styles, colors]
  );

  const mainListHeader = activeTab === "pending" ? (
    <View>
      {/* Unified KPI Dashboard Card */}
      <Animated.View entering={FadeInDown.duration(200)} style={styles.unifiedCard}>
        <View style={styles.unifiedHeader}>
          <View style={[styles.unifiedIconWrap, { backgroundColor: `${colors.accent.danger}18` }]}>
            <MaterialIcons name="account-balance-wallet" size={24} color={colors.accent.danger} />
          </View>
          <View style={styles.unifiedHeaderInfo}>
            <Text style={styles.unifiedLabel}>Total Outstanding Dues</Text>
            <AnimatedCounter
              value={totalOutstandingBalance + totalSupplierBalance + totalWorkerPending + totalDeliveryPending}
              prefix="₹"
              style={styles.unifiedValue}
            />
          </View>
        </View>

        <View style={styles.unifiedDivider} />

        <View style={styles.breakdownRow}>
          <View style={styles.breakdownCol}>
            <Text style={styles.breakdownLabel} {...compactBadgeTextProps}>EXPENSES</Text>
            <Text style={[styles.breakdownValue, { color: colors.accent.danger }]} {...currencyKpiTextProps}>
              ₹{totalOutstandingBalance.toLocaleString("en-IN")}
            </Text>
          </View>
          <View style={styles.verticalDivider} />
          <View style={styles.breakdownCol}>
            <Text style={styles.breakdownLabel} {...compactBadgeTextProps}>SUPPLIERS</Text>
            <Text style={[styles.breakdownValue, { color: colors.accent.warning }]} {...currencyKpiTextProps}>
              ₹{totalSupplierBalance.toLocaleString("en-IN")}
            </Text>
          </View>
          <View style={styles.verticalDivider} />
          <View style={styles.breakdownCol}>
            <Text style={styles.breakdownLabel} {...compactBadgeTextProps}>WORKERS</Text>
            <Text style={[styles.breakdownValue, { color: colors.accent.primary }]} {...currencyKpiTextProps}>
              ₹{totalWorkerPending.toLocaleString("en-IN")}
            </Text>
          </View>
          <View style={styles.verticalDivider} />
          <View style={styles.breakdownCol}>
            <Text style={styles.breakdownLabel} {...compactBadgeTextProps}>DELIVERY</Text>
            <Text style={[styles.breakdownValue, { color: colors.accent.info }]} {...currencyKpiTextProps}>
              ₹{totalDeliveryPending.toLocaleString("en-IN")}
            </Text>
          </View>
        </View>
      </Animated.View>

      {totalAdvancePaid > 0 && (
        <Animated.View
          entering={FadeInDown.duration(200)}
          style={[styles.unifiedCard, { marginTop: 10, borderColor: `${colors.accent.success}40` }]}
        >
          <View style={styles.unifiedHeader}>
            <View style={[styles.unifiedIconWrap, { backgroundColor: `${colors.accent.success}18` }]}>
              <MaterialIcons name="paid" size={24} color={colors.accent.success} />
            </View>
            <View style={styles.unifiedHeaderInfo}>
              <Text style={styles.unifiedLabel}>Total Advance Paid</Text>
              <AnimatedCounter
                value={totalAdvancePaid}
                prefix="₹"
                style={[styles.unifiedValue, { color: colors.accent.success }]}
              />
            </View>
          </View>

          <View style={styles.unifiedDivider} />

          <View style={styles.breakdownRow}>
            <View style={styles.breakdownCol}>
              <Text style={styles.breakdownLabel} {...compactBadgeTextProps}>SUPPLIERS</Text>
              <Text style={[styles.breakdownValue, { color: colors.accent.success }]} {...currencyKpiTextProps}>
                ₹{totalSupplierAdvance.toLocaleString("en-IN")}
              </Text>
            </View>
            <View style={styles.verticalDivider} />
            <View style={styles.breakdownCol}>
              <Text style={styles.breakdownLabel} {...compactBadgeTextProps}>WORKERS</Text>
              <Text style={[styles.breakdownValue, { color: colors.accent.success }]} {...currencyKpiTextProps}>
                ₹{totalWorkerAdvance.toLocaleString("en-IN")}
              </Text>
            </View>
            <View style={styles.verticalDivider} />
            <View style={styles.breakdownCol}>
              <Text style={styles.breakdownLabel} {...compactBadgeTextProps}>DELIVERY</Text>
              <Text style={[styles.breakdownValue, { color: colors.accent.success }]} {...currencyKpiTextProps}>
                ₹{totalDeliveryAdvance.toLocaleString("en-IN")}
              </Text>
            </View>
            {totalExpenseAdvance > 0 && (
              <>
                <View style={styles.verticalDivider} />
                <View style={styles.breakdownCol}>
                  <Text style={styles.breakdownLabel} {...compactBadgeTextProps}>EXPENSES</Text>
                  <Text style={[styles.breakdownValue, { color: colors.accent.success }]} {...currencyKpiTextProps}>
                    ₹{totalExpenseAdvance.toLocaleString("en-IN")}
                  </Text>
                </View>
              </>
            )}
          </View>
        </Animated.View>
      )}

      {/* Search Bar */}
      <View style={styles.searchBarBox}>
        <MaterialIcons name="search" size={20} color={colors.text.muted} style={{ marginRight: 8 }} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search pending by title or category..."
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholderTextColor={colors.text.muted}
        />
        {searchQuery !== "" && (
          <Pressable onPress={() => setSearchQuery("")}>
            <MaterialIcons name="close" size={20} color="#5A5F72" />
          </Pressable>
        )}
      </View>
    </View>
  ) : (
    <View>
      {/* KPI Stats Grid Card */}
      <Animated.View entering={FadeInDown.duration(200)} style={styles.receivedCard}>
        <View style={styles.receivedHeader}>
          <View>
            <Text style={styles.receivedCardEmoji}>💸</Text>
            <Text style={styles.receivedCardTitle}>Due Balance Payments</Text>
          </View>
        </View>

        <View style={styles.receivedDivider} />

        <View style={styles.receivedStatsGrid}>
          <View style={styles.receivedStatCol}>
            <Text style={styles.receivedStatLabel}>Total Paid Today</Text>
            <AnimatedCounter value={totalPaidToday} prefix="₹" style={styles.receivedStatValue} />
          </View>
          <View style={styles.receivedStatCol}>
            <Text style={styles.receivedStatLabel}>Total Paid This Month</Text>
            <AnimatedCounter value={totalPaidThisMonth} prefix="₹" style={styles.receivedStatValue} />
          </View>
        </View>
      </Animated.View>

      {/* Search Bar */}
      <View style={styles.searchBarBox}>
        <MaterialIcons name="search" size={20} color="#5A5F72" style={{ marginRight: 8 }} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search history by title, method or notes..."
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholderTextColor="#5A5F72"
        />
        {searchQuery !== "" && (
          <Pressable onPress={() => setSearchQuery("")}>
            <MaterialIcons name="close" size={20} color="#5A5F72" />
          </Pressable>
        )}
      </View>
    </View>
  );

  const mainListEmpty = loading ? (
    <View style={styles.loaderContainer}>
      <ActivityIndicator size="large" color={colors.accent.danger} />
      <Text style={styles.loadingText}>
        {activeTab === "pending" ? "Fetching pending balances..." : "Fetching payment history..."}
      </Text>
    </View>
  ) : activeTab === "pending" ? (
    <View style={styles.emptyState}>
      <View style={styles.emptyCircle}>
        <MaterialIcons name="check-circle" size={48} color={colors.accent.success} />
      </View>
      <Text style={styles.emptyHeading}>All Balances Cleared! 🎉</Text>
      <Text style={styles.emptyText}>
        There are no pending expense, supplier, worker, or delivery partner balances matching your query.
      </Text>
    </View>
  ) : (
    <View style={styles.emptyState}>
      <View style={styles.emptyCircle}>
        <MaterialIcons name="history" size={48} color="#363B4D" />
      </View>
      <Text style={styles.emptyHeading}>No Payments Found</Text>
      <Text style={styles.emptyText}>
        No payments towards outstanding balances matched your search query.
      </Text>
    </View>
  );

  const ledgerTableHeader = (
    <View style={styles.ledgerHeaderRow}>
      <Text style={styles.ledgerHeaderDateCol} {...compactBadgeTextProps}>Date & Particulars</Text>
      <Text style={[styles.ledgerHeaderDrCol, { color: colors.accent.success }]} {...compactBadgeTextProps}>Debit (Dr)</Text>
      <Text style={[styles.ledgerHeaderCrCol, { color: colors.accent.danger }]} {...compactBadgeTextProps}>Credit (Cr)</Text>
      <Text style={[styles.ledgerHeaderBalCol, { color: colors.text.primary }]} {...compactBadgeTextProps}>Balance</Text>
    </View>
  );

  const ledgerTableEmpty = (
    <View style={styles.ledgerEmptyWrap}>
      <MaterialIcons name="receipt-long" size={38} color={colors.text.muted} />
      <Text style={styles.ledgerEmptyText}>No ledger entries logged yet for this account.</Text>
    </View>
  );

  const ledgerTableFooter =
    displayedLedger.length > 0 ? (
      <View style={styles.ledgerFooterRow}>
        <View style={styles.ledgerFooterTitleCol}>
          <Text style={styles.ledgerFooterTitle}>Total / Closing</Text>
          <Text style={styles.ledgerFooterSub}>Account Totals</Text>
        </View>

        <View style={styles.ledgerAmountCol}>
          <Text style={styles.ledgerDrValue}>
            ₹{Number(calcAccountDetails?.totalDebit || 0).toLocaleString("en-IN")}
          </Text>
          <Text style={styles.ledgerDrSub}>Total Dr</Text>
        </View>

        <View style={styles.ledgerAmountCol}>
          <Text style={styles.ledgerCrValue}>
            ₹{Number(calcAccountDetails?.totalCredit || 0).toLocaleString("en-IN")}
          </Text>
          <Text style={styles.ledgerCrSub}>Total Cr</Text>
        </View>

        <View style={styles.ledgerBalCol}>
          <Text
            style={[
              styles.ledgerBalValue,
              { color: calcAccountDetails?.isAdvance ? colors.accent.success : colors.accent.danger },
            ]}
          >
            ₹{Math.abs(calcAccountDetails?.netBalance || 0).toLocaleString("en-IN")}
          </Text>
          <Text
            style={[
              styles.ledgerBalBadgeText,
              { color: calcAccountDetails?.isAdvance ? colors.accent.success : colors.accent.danger },
            ]}
          >
            {calcAccountDetails?.isAdvance ? "Dr (Advance Paid)" : "Cr (Outstanding Due)"}
          </Text>
        </View>
      </View>
    ) : undefined;

  const calcHeroAndSwitcher = (
    <View style={styles.calcHeroWrapper}>
      <View
        style={[
          styles.calcHeroCard,
          {
            borderColor: calcAccountDetails?.isAdvance
              ? `${colors.accent.success}40`
              : `${colors.accent.danger}40`,
          },
        ]}
      >
        <View style={styles.calcHeroTopRow}>
          <View>
            <Text style={styles.calcHeroLabel}>Net Accounting Position</Text>
            <Text
              style={[
                styles.calcHeroValue,
                { color: calcAccountDetails?.isAdvance ? colors.accent.success : colors.accent.danger },
              ]}
            >
              {calcAccountDetails?.isAdvance
                ? `₹${Math.abs(calcAccountDetails.netBalance).toLocaleString("en-IN")} Advance Paid`
                : `₹${Math.abs(calcAccountDetails?.netBalance || 0).toLocaleString("en-IN")} Outstanding Due`}
            </Text>
          </View>
          <View
            style={[
              styles.calcStatusChip,
              {
                backgroundColor: calcAccountDetails?.isAdvance
                  ? `${colors.accent.success}18`
                  : `${colors.accent.danger}18`,
              },
            ]}
          >
            <Text
              style={[
                styles.calcStatusChipText,
                { color: calcAccountDetails?.isAdvance ? colors.accent.success : colors.accent.danger },
              ]}
            >
              {calcAccountDetails?.isAdvance ? "Dr (Advance Paid)" : "Cr (Outstanding Due)"}
            </Text>
          </View>
        </View>

        <View style={styles.calcEquationRow}>
          <View style={styles.calcEquationColWide}>
            <Text style={styles.calcEquationLabel}>Total Credit (Cr)</Text>
            <Text style={[styles.calcEquationVal, { color: colors.accent.danger }]}>
              ₹{(calcAccountDetails?.totalCredit || 0).toLocaleString("en-IN")}
            </Text>
          </View>
          <Text style={styles.calcEquationOp}>-</Text>
          <View style={styles.calcEquationCol}>
            <Text style={styles.calcEquationLabel}>Total Debit (Dr)</Text>
            <Text style={[styles.calcEquationVal, { color: colors.accent.success }]}>
              ₹{(calcAccountDetails?.totalDebit || 0).toLocaleString("en-IN")}
            </Text>
          </View>
          <Text style={styles.calcEquationOp}>=</Text>
          <View style={styles.calcEquationColRight}>
            <Text style={styles.calcEquationLabel}>Closing Balance</Text>
            <Text
              style={[
                styles.calcEquationClosingVal,
                { color: calcAccountDetails?.isAdvance ? colors.accent.success : colors.accent.danger },
              ]}
            >
              ₹{Math.abs(calcAccountDetails?.netBalance || 0).toLocaleString("en-IN")}{" "}
              {calcAccountDetails?.isAdvance ? "Dr" : "Cr"}
            </Text>
          </View>
        </View>
      </View>

      <View style={styles.calcTabSwitchRow}>
        <Pressable
          style={[
            styles.calcTabSwitchBtn,
            calcViewTab === "ledger" && styles.calcTabSwitchBtnActive,
          ]}
          onPress={() => setCalcViewTab("ledger")}
        >
          <Text
            style={[
              styles.calcTabSwitchText,
              calcViewTab === "ledger" && styles.calcTabSwitchTextActive,
            ]}
          >
            Accounting Ledger ({displayedLedger.length})
          </Text>
        </Pressable>

        <Pressable
          style={[
            styles.calcTabSwitchBtn,
            calcViewTab === "breakdown" && styles.calcTabSwitchBtnActive,
          ]}
          onPress={() => setCalcViewTab("breakdown")}
        >
          <Text
            style={[
              styles.calcTabSwitchText,
              calcViewTab === "breakdown" && styles.calcTabSwitchTextActive,
            ]}
          >
            Formula Breakdown
          </Text>
        </Pressable>
      </View>
    </View>
  );

  const calcModalActionsFooter = (
    <View style={styles.calcFooterActions}>
      <Pressable
        style={styles.calcShareActionBtn}
        onPress={() => {
          if (calcTarget && calcTargetType) {
            handleShareAccountStatement(calcTarget, calcTargetType);
          }
        }}
      >
        <MaterialIcons name="share" size={18} color={colors.accent.primary} />
        <Text style={styles.calcShareActionText}>
          Share Account Statement (அறிக்கை பகிர்)
        </Text>
      </Pressable>

      <Pressable
        style={styles.calcPayActionBtn}
        onPress={() => {
          const tgt = calcTarget;
          const type = calcTargetType;
          handleCloseCalcModal();
          if (tgt && type) {
            setTimeout(() => {
              handleOpenPayModal(tgt, type as any, false);
            }, 200);
          }
        }}
      >
        <MaterialIcons name="payment" size={18} color="#1A1D27" />
        <Text style={styles.calcPayActionText}>Record / Settle Payment</Text>
      </Pressable>

      <Pressable
        style={styles.calcProfileActionBtn}
        onPress={() => {
          const tgt = calcTarget;
          const type = calcTargetType;
          handleCloseCalcModal();
          if (type === "supplier") {
            router.push({ pathname: "/settings/raw-materials/suppliers/details", params: { id: tgt.id } } as any);
          } else if (type === "worker") {
            router.push({ pathname: "/settings/workers/details", params: { id: tgt.id } } as any);
          } else if (type === "delivery") {
            router.push({ pathname: "/settings/delivery-partners/details", params: { id: tgt.id } } as any);
          }
        }}
      >
        <MaterialIcons name="person" size={18} color={colors.text.primary} />
        <Text style={styles.calcProfileActionText}>Open Full Profile & History Page</Text>
      </Pressable>
    </View>
  );

  return (
    <AnimatedPage style={{ flex: 1, backgroundColor: colors.bg.primary }}>
      {/* Header Bar */}
      <View style={styles.header}>
        <BackButton label="Back" onPress={() => router.back()} />
        <Text style={styles.headerTitle}>Expense Balances</Text>
        <Pressable
          style={({ pressed }) => [
            {
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: colors.accent.success,
              justifyContent: "center",
              alignItems: "center",
              opacity: pressed ? 0.8 : 1,
            },
          ]}
          onPress={handleOpenAddModal}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <MaterialIcons name="add" size={22} color="#ffffff" />
        </Pressable>
      </View>

      {/* Tab Selector */}
      <View style={styles.tabBar}>
        {(["pending", "history"] as const).map((tab) => {
          const isActive = activeTab === tab;
          return (
            <Pressable
              key={tab}
              onPress={() => setActiveTab(tab)}
              style={[styles.tabItem, isActive && styles.activeTabItem]}
            >
              <MaterialIcons
                name={tab === "pending" ? "pending-actions" : "history"}
                size={18}
                color={isActive ? colors.accent.danger : colors.text.muted}
              />
              <Text style={[styles.tabText, isActive && styles.activeTabText]}>
                {tab === "pending" ? "Pending Balances" : "Payment History"}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <FlatList
        ref={scrollViewRef}
        data={mainFeedData}
        keyExtractor={feedKeyExtractor}
        renderItem={renderFeedItem}
        ListHeaderComponent={mainListHeader}
        ListEmptyComponent={mainListEmpty}
        contentContainerStyle={[styles.scrollContainer, { paddingBottom: scrollBottomPadding }]}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={handleScroll}
        onContentSizeChange={handleContentSizeChange}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={7}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[colors.accent.danger]}
            tintColor={colors.accent.danger}
          />
        }
      />

      {/* Pay Balance Modal */}
      <Modal
        visible={isPayModalOpen}
        animationType="slide"
        transparent={true}
        onRequestClose={handleClosePayModal}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 16) }]}>
          <Pressable style={styles.modalFlexSpacer} onPress={handleClosePayModal} />

          <View style={[styles.modalContent, { paddingBottom: Math.max(insets.bottom + 12, 20) }]}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {payTargetType === "expense"
                  ? "💸 Pay Expense Balance"
                  : payTargetType === "supplier"
                    ? "💸 Pay Supplier Balance"
                    : payTargetType === "worker"
                      ? "💸 Pay Worker Pending Dues"
                      : "💸 Pay Delivery Partner Balance"}
              </Text>
              <Pressable style={styles.modalCloseBtn} onPress={handleClosePayModal}>
                <MaterialIcons name="close" size={24} color="#5A5F72" />
              </Pressable>
            </View>

            {showSuccessAnim ? (
              <View style={styles.successContainer}>
                <MaterialIcons name="check-circle" size={80} color="#00D68F" />
                <Text style={styles.successTitle}>Transaction Recorded!</Text>
                <Text style={styles.successSub}>
                  {payTargetType === "expense"
                    ? "Expense balance updated successfully"
                    : payTargetType === "supplier"
                      ? "Supplier balance updated successfully"
                      : payTargetType === "worker"
                        ? "Worker pending dues updated successfully"
                        : "Delivery partner balance updated successfully"}
                </Text>
              </View>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {/* Outstanding Card details */}
                <View style={styles.selectedExpenseDetails}>
                  <Text style={styles.selectedExpenseTitle}>
                    {selectedTarget?.title || selectedTarget?.name}
                  </Text>
                  <Text style={styles.selectedExpenseCategory}>
                    {payTargetType === "expense"
                      ? `Category: ${selectedTarget?.category}`
                      : payTargetType === "supplier"
                        ? `Agent: ${selectedTarget?.contactPerson || "N/A"}`
                        : payTargetType === "worker"
                          ? `Role: ${selectedTarget?.role}`
                          : `Vehicle: ${selectedTarget?.vehicleNo || "N/A"}`}
                  </Text>

                  <View style={styles.modalGrid}>
                    <View style={styles.modalGridCol}>
                      <Text style={styles.modalGridLabel}>
                        {payTargetType === "expense" ? "Total Cost" : payTargetType === "supplier" ? "Owed Balance" : payTargetType === "worker" ? "Total Earned" : "Total Owed"}
                      </Text>
                      <Text style={styles.modalGridVal}>
                        ₹{(() => {
                          if (!selectedTarget) return "0";
                          if (payTargetType === "expense") {
                            return Number(selectedTarget.amount || selectedTarget.totalAmount || 0).toLocaleString("en-IN");
                          } else if (payTargetType === "supplier") {
                            return Number(selectedTarget.balance || 0).toLocaleString("en-IN");
                          } else if (payTargetType === "worker") {
                            const fin = workerFinancialsMap.get(selectedTarget.id);
                            return Number(fin ? fin.totalEarned : (selectedTarget.totalWages || 0)).toLocaleString("en-IN");
                          } else {
                            return Number(selectedTarget.totalPayable || 0).toLocaleString("en-IN");
                          }
                        })()}
                      </Text>
                    </View>
                    <View style={styles.modalGridCol}>
                      <Text style={styles.modalGridLabel}>Outstanding</Text>
                      <Text style={[styles.modalGridVal, { color: "#ef4444" }]}>
                        ₹{(() => {
                          if (!selectedTarget) return "0";
                          if (payTargetType === "expense") {
                            return (selectedTarget.remainingAmount !== undefined
                              ? Number(selectedTarget.remainingAmount)
                              : (selectedTarget.paymentMethod === "Balance" ? Number(selectedTarget.amount || 0) : 0)
                            ).toLocaleString("en-IN");
                          } else if (payTargetType === "supplier") {
                            return Number(selectedTarget.balance || 0).toLocaleString("en-IN");
                          } else if (payTargetType === "worker") {
                            const fin = workerFinancialsMap.get(selectedTarget.id);
                            return (fin ? fin.pending : (Number(selectedTarget.totalWages || 0) - Number(selectedTarget.totalPaid || 0))).toLocaleString("en-IN");
                          } else {
                            return Number(selectedTarget.totalPending || 0).toLocaleString("en-IN");
                          }
                        })()}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Transaction Mode Selector */}
                {payTargetType !== "expense" && (
                  <View style={{ marginBottom: 14 }}>
                    <Text style={styles.fieldLabel}>Transaction Type</Text>
                    <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
                      <Pressable
                        style={{
                          flex: 1,
                          height: 38,
                          borderRadius: 8,
                          justifyContent: "center",
                          alignItems: "center",
                          flexDirection: "row",
                          gap: 4,
                          backgroundColor: !isRepayMode ? colors.accent.primary : colors.bg.primary,
                          borderWidth: 1,
                          borderColor: !isRepayMode ? colors.accent.primary : colors.border.medium,
                        }}
                        onPress={() => setIsRepayMode(false)}
                      >
                        <MaterialIcons name="add" size={16} color={!isRepayMode ? "#ffffff" : colors.text.secondary} />
                        <Text style={{ fontSize: 12, fontWeight: "700", color: !isRepayMode ? "#ffffff" : colors.text.secondary }}>
                          Pay / Give Advance
                        </Text>
                      </Pressable>

                      <Pressable
                        style={{
                          flex: 1,
                          height: 38,
                          borderRadius: 8,
                          justifyContent: "center",
                          alignItems: "center",
                          flexDirection: "row",
                          gap: 4,
                          backgroundColor: isRepayMode ? "#ef4444" : colors.bg.primary,
                          borderWidth: 1,
                          borderColor: isRepayMode ? "#ef4444" : colors.border.medium,
                        }}
                        onPress={() => setIsRepayMode(true)}
                      >
                        <MaterialIcons name="remove" size={16} color={isRepayMode ? "#ffffff" : colors.text.secondary} />
                        <Text style={{ fontSize: 12, fontWeight: "700", color: isRepayMode ? "#ffffff" : colors.text.secondary }}>
                          Repayable Advance
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                )}

                {/* Amount input */}
                <Text style={styles.fieldLabel}>
                  {isRepayMode ? "Amount to Repay (₹) *" : "Amount to Pay (₹) *"}
                </Text>
                <TextInput
                  style={styles.amountInput}
                  keyboardType="numeric"
                  value={payAmount}
                  onChangeText={setPayAmount}
                  placeholder="Enter amount to pay"
                  placeholderTextColor="#5A5F72"
                />

                {/* Advance Banner Indicator */}
                {(() => {
                  const numVal = parseFloat(payAmount);
                  if (isNaN(numVal) || numVal <= 0) return null;
                  if (isRepayMode) {
                    return (
                      <View style={{ backgroundColor: "#ef444415", padding: 10, borderRadius: 8, marginTop: 8, borderWidth: 1, borderColor: "#ef444440", flexDirection: "row", alignItems: "center" }}>
                        <MaterialIcons name="stars" size={18} color="#ef4444" style={{ marginRight: 6 }} />
                        <Text style={{ fontSize: 12, color: "#ef4444", fontWeight: "700" }}>
                          Deducts ₹{numVal.toLocaleString("en-IN")} from Advance/Paid Balance
                        </Text>
                      </View>
                    );
                  }
                  let rem = 0;
                  if (selectedTarget) {
                    if (payTargetType === "expense") {
                      rem = selectedTarget.remainingAmount !== undefined
                        ? Number(selectedTarget.remainingAmount)
                        : (selectedTarget.paymentMethod === "Balance" ? Number(selectedTarget.amount || 0) : 0);
                    } else if (payTargetType === "supplier") {
                      rem = Number(selectedTarget.balance || 0);
                    } else if (payTargetType === "worker") {
                      const fin = workerFinancialsMap.get(selectedTarget.id);
                      rem = fin ? fin.pending : (Number(selectedTarget.totalWages || 0) - Number(selectedTarget.totalPaid || 0));
                    } else if (payTargetType === "delivery") {
                      const delivFin = deliveryFinancialsMap.get(selectedTarget.id);
                      rem = delivFin ? delivFin.pending : Number(selectedTarget.totalPending || 0);
                    }
                  }
                  const excess = numVal - Math.max(0, rem);
                  if (excess > 0 && payTargetType !== "expense") {
                    return (
                      <View style={{ backgroundColor: "#10b98115", padding: 10, borderRadius: 8, marginTop: 8, borderWidth: 1, borderColor: "#10b98140", flexDirection: "row", alignItems: "center" }}>
                        <MaterialIcons name="stars" size={18} color="#10b981" style={{ marginRight: 6 }} />
                        <Text style={{ fontSize: 12, color: "#10b981", fontWeight: "700" }}>
                          Includes ₹{excess.toLocaleString("en-IN")} Advance Payment
                        </Text>
                      </View>
                    );
                  }
                  return null;
                })()}

                {/* Quick actions */}
                <View style={styles.shortcutRow}>
                  <Pressable
                    style={styles.shortcutBtn}
                    onPress={() => {
                      if (!selectedTarget) return;
                      let remaining = 0;
                      if (payTargetType === "expense") {
                        remaining = selectedTarget.remainingAmount !== undefined
                          ? Number(selectedTarget.remainingAmount)
                          : (selectedTarget.paymentMethod === "Balance" ? Number(selectedTarget.amount || 0) : 0);
                      } else if (payTargetType === "supplier") {
                        remaining = Number(selectedTarget.balance || 0);
                      } else if (payTargetType === "worker") {
                        const fin = workerFinancialsMap.get(selectedTarget.id);
                        remaining = fin ? fin.pending : (Number(selectedTarget.totalWages || 0) - Number(selectedTarget.totalPaid || 0));
                      } else if (payTargetType === "delivery") {
                        const delivFin = deliveryFinancialsMap.get(selectedTarget.id);
                        remaining = delivFin ? delivFin.pending : Number(selectedTarget.totalPending || 0);
                      }
                      setPayAmount(String(Math.max(0, remaining)));
                    }}
                  >
                    <Text style={styles.shortcutBtnText}>Full Pay</Text>
                  </Pressable>
                  {payTargetType !== "expense" && (
                    <Pressable
                      style={[styles.shortcutBtn, { backgroundColor: `${colors.accent.primary}18`, borderColor: colors.accent.primary }]}
                      onPress={() => {
                        if (!selectedTarget) return;
                        let rem = 0;
                        if (payTargetType === "supplier") rem = Number(selectedTarget.balance || 0);
                        else if (payTargetType === "worker") {
                          const fin = workerFinancialsMap.get(selectedTarget.id);
                          rem = fin ? fin.pending : (Number(selectedTarget.totalWages || 0) - Number(selectedTarget.totalPaid || 0));
                        }
                        else if (payTargetType === "delivery") {
                          const delivFin = deliveryFinancialsMap.get(selectedTarget.id);
                          rem = delivFin ? delivFin.pending : Number(selectedTarget.totalPending || 0);
                        }
                        const advanceTarget = Math.max(0, rem) + 1000;
                        setPayAmount(String(advanceTarget));
                      }}
                    >
                      <Text style={[styles.shortcutBtnText, { color: colors.accent.primary, fontWeight: "700" }]}>+ Advance</Text>
                    </Pressable>
                  )}
                  <Pressable style={styles.shortcutBtn} onPress={() => setPayAmount("1000")}>
                    <Text style={styles.shortcutBtnText}>₹1,000</Text>
                  </Pressable>
                  <Pressable style={styles.shortcutBtn} onPress={() => setPayAmount("5000")}>
                    <Text style={styles.shortcutBtnText}>₹5,000</Text>
                  </Pressable>
                </View>

                {/* Payment Method Selector Grid */}
                <Text style={styles.fieldLabel}>Payment Method *</Text>
                <View style={styles.methodGrid}>
                  {[
                    { key: "Cash", icon: "payments", color: "#10b981" },
                    { key: "UPI", icon: "phone-android", color: "#3b82f6" },
                    { key: "Bank Transfer", icon: "account-balance", color: "#8b5cf6" },
                    { key: "Card", icon: "credit-card", color: "#f59e0b" },
                    { key: "Other", icon: "more-horiz", color: "#64748b" },
                  ].map((method) => {
                    const isSelected = payMethod === method.key;
                    return (
                      <Pressable
                        key={method.key}
                        style={[
                          styles.methodChip,
                          isSelected && {
                            borderColor: method.color,
                            backgroundColor: `${method.color}08`,
                          },
                        ]}
                        onPress={() => setPayMethod(method.key)}
                      >
                        <MaterialIcons
                          name={method.icon as any}
                          size={20}
                          color={isSelected ? method.color : "#5A5F72"}
                        />
                        <Text
                          style={[
                            styles.methodChipText,
                            isSelected && {
                              color: method.color,
                              fontWeight: "700",
                            },
                          ]}
                        >
                          {method.key}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {/* Payment Date Selector */}
                <Text style={styles.fieldLabel}>Payment Date</Text>
                <Pressable
                  style={styles.datePickerBtn}
                  onPress={() => setIsPayCalendarOpen(true)}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <MaterialIcons name="event" size={20} color={colors.accent.primary} />
                    <Text style={styles.datePickerBtnText}>
                      {payDate.toLocaleDateString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })}
                    </Text>
                  </View>
                  <View style={styles.datePickerChangeChip}>
                    <MaterialIcons name="edit-calendar" size={14} color={colors.accent.primary} />
                    <Text style={styles.datePickerChangeChipText}>
                      Change Date
                    </Text>
                  </View>
                </Pressable>

                {/* Notes */}
                <Text style={styles.fieldLabel}>Notes (Optional)</Text>
                <TextInput
                  style={[
                    styles.amountInput,
                    {
                      height: 60,
                      textAlignVertical: "top",
                      paddingVertical: 10,
                    },
                  ]}
                  multiline={true}
                  numberOfLines={2}
                  value={payNotes}
                  onChangeText={setPayNotes}
                  placeholder="Reference, receiver name, remarks..."
                  placeholderTextColor="#5A5F72"
                />

                {/* Submit Payment button */}
                <Pressable
                  style={styles.submitPaymentBtn}
                  onPress={handleSavePayment}
                  disabled={isSavingPayment}
                >
                  {isSavingPayment ? (
                    <ActivityIndicator size="small" color="#1A1D27" />
                  ) : (
                    <Text style={styles.submitPaymentBtnText}>
                      Submit Payment
                    </Text>
                  )}
                </Pressable>
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Pay Balance Calendar Modal */}
      <EasyCalendarModal
        visible={isPayCalendarOpen}
        date={payDate}
        onSelectDate={(d) => {
          setPayDate(d);
          setIsPayCalendarOpen(false);
        }}
        onClose={() => setIsPayCalendarOpen(false)}
        title="Select Payment Date"
      />

      {/* Add Expense Modal */}
      <Modal
        visible={isAddExpenseModalOpen}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setIsAddExpenseModalOpen(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 16) }]}>
          <Pressable
            style={styles.modalFlexSpacer}
            onPress={() => setIsAddExpenseModalOpen(false)}
          />
          <View style={[styles.modalContent, { paddingBottom: Math.max(insets.bottom + 12, 20) }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Log New Expense</Text>
              <Pressable
                style={styles.modalCloseBtn}
                onPress={() => setIsAddExpenseModalOpen(false)}
              >
                <MaterialIcons name="close" size={24} color={colors.text.secondary} />
              </Pressable>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* Title */}
              <Text style={styles.fieldLabel}>Expense Title *</Text>
              <TextInput
                style={styles.amountInput}
                value={addTitle}
                onChangeText={setAddTitle}
                placeholder="e.g. Fuel for Delivery Van, Office Rent"
                placeholderTextColor={colors.text.muted}
              />

              {/* Category */}
              <Text style={styles.fieldLabel}>Category</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 16 }}>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {Object.keys(CATEGORY_CONFIG).map((cat) => {
                    const isSelected = addCategory === cat;
                    return (
                      <Pressable
                        key={cat}
                        onPress={() => setAddCategory(cat)}
                        style={{
                          paddingVertical: 6,
                          paddingHorizontal: 12,
                          borderRadius: 20,
                          backgroundColor: isSelected ? colors.accent.primary : colors.bg.primary,
                          borderWidth: 1,
                          borderColor: isSelected ? colors.accent.primary : colors.border.subtle,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: "700",
                            color: isSelected ? "#ffffff" : colors.text.secondary,
                          }}
                        >
                          {cat}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>

              {/* Total Amount */}
              <Text style={styles.fieldLabel}>Total Amount (₹) *</Text>
              <TextInput
                style={styles.amountInput}
                value={addTotalAmount}
                onChangeText={setAddTotalAmount}
                placeholder="0.00"
                keyboardType="numeric"
                placeholderTextColor={colors.text.muted}
              />

              {/* Status Selector */}
              <Text style={styles.fieldLabel}>Payment Status</Text>
              <View style={{ flexDirection: "row", gap: 10, marginBottom: 16 }}>
                <Pressable
                  onPress={() => setAddStatus("Paid")}
                  style={{
                    flex: 1,
                    paddingVertical: 10,
                    alignItems: "center",
                    borderRadius: 10,
                    backgroundColor: addStatus === "Paid" ? colors.accent.success : colors.bg.primary,
                    borderWidth: 1,
                    borderColor: addStatus === "Paid" ? colors.accent.success : colors.border.subtle,
                  }}
                >
                  <Text style={{ fontWeight: "700", color: addStatus === "Paid" ? "#ffffff" : colors.text.secondary }}>
                    Fully Paid
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => setAddStatus("Balance")}
                  style={{
                    flex: 1,
                    paddingVertical: 10,
                    alignItems: "center",
                    borderRadius: 10,
                    backgroundColor: addStatus === "Balance" ? colors.accent.warning : colors.bg.primary,
                    borderWidth: 1,
                    borderColor: addStatus === "Balance" ? colors.accent.warning : colors.border.subtle,
                  }}
                >
                  <Text style={{ fontWeight: "700", color: addStatus === "Balance" ? "#ffffff" : colors.text.secondary }}>
                    Partial / Unpaid
                  </Text>
                </Pressable>
              </View>

              {/* If Partial / Unpaid, ask for Paid Amount */}
              {addStatus === "Balance" && (
                <View style={{ marginBottom: 16 }}>
                  <Text style={styles.fieldLabel}>Paid Amount So Far (₹)</Text>
                  <TextInput
                    style={styles.amountInput}
                    value={addPaidAmount}
                    onChangeText={setAddPaidAmount}
                    placeholder="0.00"
                    keyboardType="numeric"
                    placeholderTextColor={colors.text.muted}
                  />
                </View>
              )}

              {/* Payment Method */}
              <Text style={styles.fieldLabel}>Payment Method</Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
                {["Cash", "UPI", "Bank Transfer", "Card", "Other"].map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => setAddPaymentMethod(m)}
                    style={{
                      paddingVertical: 8,
                      paddingHorizontal: 14,
                      borderRadius: 10,
                      backgroundColor: addPaymentMethod === m ? colors.accent.primary : colors.bg.primary,
                      borderWidth: 1,
                      borderColor: addPaymentMethod === m ? colors.accent.primary : colors.border.subtle,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "700", color: addPaymentMethod === m ? "#ffffff" : colors.text.secondary }}>
                      {m}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {/* Notes */}
              <Text style={styles.fieldLabel}>Notes / Remarks</Text>
              <TextInput
                style={[styles.amountInput, { height: 70, textAlignVertical: "top" }]}
                value={addNotes}
                onChangeText={setAddNotes}
                multiline
                placeholder="Optional notes or details..."
                placeholderTextColor={colors.text.muted}
              />

              {/* Submit Button */}
              <Pressable
                style={[styles.submitPaymentBtn, { backgroundColor: colors.accent.success, marginTop: 16 }]}
                onPress={handleSaveAddExpense}
                disabled={isSavingAddExpense}
              >
                {isSavingAddExpense ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={[styles.submitPaymentBtnText, { color: "#ffffff" }]}>
                    Save Expense
                  </Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Full Calculation Details & Account Ledger Modal (Press and Hold Triggered) */}
      <Modal
        visible={isCalcModalOpen}
        animationType="slide"
        transparent={true}
        onRequestClose={handleCloseCalcModal}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBackdrop, { paddingTop: Math.max(insets.top, 16) }]}>
          <Pressable style={styles.modalFlexSpacer} onPress={handleCloseCalcModal} />

          <View style={[styles.modalContent, { maxHeight: "88%", paddingBottom: Math.max(insets.bottom + 12, 16) }]}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1 }}>
                <View
                  style={{
                    width: 42,
                    height: 42,
                    borderRadius: 12,
                    backgroundColor:
                      calcTargetType === "supplier"
                        ? `${colors.accent.warning}20`
                        : calcTargetType === "worker"
                          ? `${colors.accent.primary}20`
                          : `${colors.accent.info}20`,
                    justifyContent: "center",
                    alignItems: "center",
                  }}
                >
                  <MaterialIcons
                    name={
                      calcTargetType === "supplier"
                        ? "local-shipping"
                        : calcTargetType === "worker"
                          ? "engineering"
                          : "local-shipping"
                    }
                    size={22}
                    color={
                      calcTargetType === "supplier"
                        ? colors.accent.warning
                        : calcTargetType === "worker"
                          ? colors.accent.primary
                          : colors.accent.info
                    }
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Text style={[styles.modalTitle, { fontSize: 16 }]} numberOfLines={1}>
                      {calcAccountDetails?.name || "Account Statement"}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 11, color: colors.text.muted }} numberOfLines={1}>
                    {calcAccountDetails?.subtitle || "Live Calculation Statement"}
                  </Text>
                </View>
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Pressable
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 10,
                    backgroundColor: `${colors.accent.primary}15`,
                    borderWidth: 1,
                    borderColor: `${colors.accent.primary}40`,
                  }}
                  onPress={() => {
                    if (calcTarget && calcTargetType) {
                      handleShareAccountStatement(calcTarget, calcTargetType);
                    }
                  }}
                >
                  <MaterialIcons name="share" size={16} color={colors.accent.primary} />
                  <Text style={{ fontSize: 12, fontWeight: "700", color: colors.accent.primary }}>
                    Share
                  </Text>
                </Pressable>

                <Pressable style={styles.modalCloseBtn} onPress={handleCloseCalcModal}>
                  <MaterialIcons name="close" size={24} color={colors.text.secondary} />
                </Pressable>
              </View>
            </View>

            {/* Calc Modal Body (Ledger uses FlatList outside vertical ScrollView) */}
            {calcViewTab === "ledger" ? (
              <View style={styles.calcLedgerTabWrapper}>
                {calcHeroAndSwitcher}
                <View style={styles.calcSubHeaderRow}>
                  <View style={styles.calcSubBadgesRow}>
                    <View style={styles.calcSubBadgeCr}>
                      <Text style={styles.calcSubBadgeCrText}>Cr = Payable</Text>
                    </View>
                    <View style={styles.calcSubBadgeDr}>
                      <Text style={styles.calcSubBadgeDrText}>Dr = Paid</Text>
                    </View>
                  </View>
                  <Pressable
                    style={styles.calcSortBtn}
                    onPress={() => setLedgerSortOrder((prev) => (prev === "desc" ? "asc" : "desc"))}
                  >
                    <MaterialIcons
                      name={ledgerSortOrder === "desc" ? "arrow-downward" : "arrow-upward"}
                      size={13}
                      color={colors.accent.primary}
                    />
                    <Text style={styles.calcSortBtnText}>
                      {ledgerSortOrder === "desc" ? "Newest First" : "Oldest First"}
                    </Text>
                  </Pressable>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={true}
                  nestedScrollEnabled={true}
                  style={styles.ledgerHorizontalWrap}
                  contentContainerStyle={styles.ledgerTableMinWidth}
                >
                  <FlatList
                    data={displayedLedger}
                    keyExtractor={ledgerKeyExtractor}
                    renderItem={renderLedgerRow}
                    ListHeaderComponent={ledgerTableHeader}
                    ListEmptyComponent={ledgerTableEmpty}
                    ListFooterComponent={ledgerTableFooter}
                    nestedScrollEnabled={true}
                    showsVerticalScrollIndicator={true}
                    style={styles.ledgerFlatList}
                    initialNumToRender={12}
                    maxToRenderPerBatch={12}
                    windowSize={7}
                  />
                </ScrollView>
                {calcModalActionsFooter}
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.calcScrollContent}>
                {calcHeroAndSwitcher}
                <View style={styles.calcBreakdownList}>
                  {calcAccountDetails?.breakdownStats?.map((stat: any, idx: number) => (
                    <View key={idx} style={styles.calcBreakdownRow}>
                      <View style={styles.calcBreakdownLeft}>
                        <View style={[styles.calcBreakdownIconBox, { backgroundColor: `${stat.color}18` }]}>
                          <MaterialIcons name={stat.icon as any} size={18} color={stat.color} />
                        </View>
                        <Text style={styles.calcBreakdownLabel}>{stat.label}</Text>
                      </View>
                      <Text style={[styles.calcBreakdownValue, { color: stat.color }]}>
                        ₹{Number(stat.value || 0).toLocaleString("en-IN")}
                      </Text>
                    </View>
                  ))}
                </View>
                {calcModalActionsFooter}
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {selectedShareAccountData && (
        <CustomerShareBottomSheet
          visible={shareAccountModalVisible}
          onClose={() => setShareAccountModalVisible(false)}
          customerData={selectedShareAccountData}
          company={companyInfo}
          isDark={theme.isDark}
        />
      )}
    </AnimatedPage>
  );
}

const getStyles = (theme: any) => {
  const { colors, spacing, radius, shadows } = theme;
  return StyleSheet.create({
    unifiedCard: {
      backgroundColor: colors.bg.card,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: spacing.lg,
      marginBottom: spacing.md,
      ...shadows.card,
    },
    unifiedHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
    },
    unifiedIconWrap: {
      width: 48,
      height: 48,
      borderRadius: radius.md,
      justifyContent: "center",
      alignItems: "center",
    },
    unifiedHeaderInfo: {
      flex: 1,
    },
    unifiedLabel: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.text.secondary,
      marginBottom: 2,
    },
    unifiedValue: {
      fontSize: 28,
      fontWeight: "800",
      color: colors.text.primary,
    },
    unifiedDivider: {
      height: 1,
      backgroundColor: colors.border.subtle,
      marginVertical: spacing.md,
    },
    breakdownRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      rowGap: 8,
      alignItems: "center",
      justifyContent: "space-between",
    },
    breakdownCol: {
      flex: 1,
      minWidth: 70,
      alignItems: "center",
    },
    breakdownLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.text.muted,
      marginBottom: 4,
      letterSpacing: 0.5,
    },
    breakdownValue: {
      fontSize: 14,
      fontWeight: "800",
    },
    verticalDivider: {
      width: 1,
      height: 24,
      backgroundColor: colors.border.subtle,
    },
    header: {
      height: 56,
      backgroundColor: colors.bg.card,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 12,
    },
    backBtn: {
      width: 40,
      height: 40,
      justifyContent: "center",
      alignItems: "center",
      borderRadius: 20,
    },
    headerTitle: {
      fontSize: 18,
      fontWeight: "700",
      color: colors.text.primary,
    },
    tabBar: {
      flexDirection: "row",
      height: 48,
      backgroundColor: colors.bg.card,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    tabItem: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderBottomWidth: 2,
      borderBottomColor: "transparent",
    },
    activeTabItem: {
      borderBottomColor: "#ef4444",
    },
    tabText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.text.muted,
    },
    activeTabText: {
      color: colors.accent.danger,
      fontWeight: "700",
    },
    scrollContainer: {
      padding: 16,
      paddingBottom: 40,
      flexGrow: 1,
    },
    kpiContainer: {
      flexDirection: "row",
      gap: 12,
      marginBottom: 20,
    },
    summaryCard: {
      borderRadius: 16,
      padding: 16,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.15,
      shadowRadius: 10,
      elevation: 6,
    },
    summaryIconWrapper: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: "rgba(255, 255, 255, 0.2)",
      justifyContent: "center",
      alignItems: "center",
      marginBottom: 12,
    },
    summaryLabel: {
      fontSize: 13,
      color: "rgba(255, 255, 255, 0.8)",
      fontWeight: "600",
      marginBottom: 4,
    },
    summaryValue: {
      fontSize: 28,
      fontWeight: "800",
      color: colors.text.inverse,
    },
    searchBarBox: {
      flexDirection: "row",
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.border.medium,
      borderRadius: 12,
      paddingHorizontal: 12,
      height: 44,
      backgroundColor: colors.bg.card,
      marginBottom: 20,
    },
    searchInput: {
      flex: 1,
      fontSize: 14,
      color: colors.text.primary,
    },
    loaderContainer: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      paddingVertical: 60,
    },
    loadingText: {
      marginTop: 12,
      color: colors.text.muted,
      fontSize: 14,
      fontWeight: "600",
    },
    emptyState: {
      alignItems: "center",
      paddingVertical: 60,
    },
    emptyCircle: {
      width: 80,
      height: 80,
      borderRadius: 40,
      backgroundColor: colors.bg.elevated,
      justifyContent: "center",
      alignItems: "center",
      marginBottom: 16,
    },
    emptyHeading: {
      fontSize: 18,
      fontWeight: "700",
      color: colors.text.primary,
      marginBottom: 6,
    },
    emptyText: {
      fontSize: 13,
      color: colors.text.muted,
      textAlign: "center",
      paddingHorizontal: 24,
      lineHeight: 18,
    },
    listContainer: {
      flex: 1,
    },
    sectionTitle: {
      fontSize: 15,
      fontWeight: "700",
      color: colors.text.secondary,
      marginBottom: 12,
    },
    expenseCard: {
      backgroundColor: colors.bg.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: 16,
      marginBottom: 12,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.02,
      shadowRadius: 10,
      elevation: 2,
    },
    cardHeader: {
      flexDirection: "row",
      alignItems: "center",
    },
    categoryBadge: {
      width: 36,
      height: 36,
      borderRadius: 18,
      justifyContent: "center",
      alignItems: "center",
      marginRight: 12,
    },
    cardHeaderInfo: {
      flex: 1,
      marginRight: 8,
    },
    expenseTitle: {
      fontSize: 15,
      fontWeight: "700",
      color: colors.text.primary,
      flexShrink: 1,
    },
    categoryLabel: {
      fontSize: 11,
      color: colors.text.muted,
      marginTop: 2,
      fontWeight: "500",
    },
    expenseDateText: {
      fontSize: 12,
      color: colors.text.muted,
      fontWeight: "500",
    },
    divider: {
      height: 1,
      backgroundColor: colors.bg.elevated,
      marginVertical: 12,
    },
    cardDetailsRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      marginBottom: 14,
    },
    detailCol: {
      flex: 1,
    },
    detailLabel: {
      fontSize: 11,
      color: colors.text.muted,
      fontWeight: "600",
      marginBottom: 4,
    },
    detailValue: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.primary,
    },
    payBtn: {
      backgroundColor: colors.accent.danger,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 10,
      height: 36,
      gap: 6,
    },
    payBtnText: {
      color: colors.text.inverse,
      fontSize: 12,
      fontWeight: "700",
    },
    cardBtnRow: {
      flexDirection: "row",
      gap: 8,
      marginTop: 12,
    },
    payBtnFlex: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 10,
      height: 36,
      gap: 4,
    },
    repayBtnFlex: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 10,
      borderWidth: 1.5,
      height: 36,
      gap: 4,
    },
    repayBtnText: {
      fontSize: 12,
      fontWeight: "700",
    },
    shareBtnFlex: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 10,
      borderWidth: 1,
      height: 36,
      paddingHorizontal: 12,
      gap: 4,
    },

    // Received Payments card styles (mirrors Home.tsx)
    receivedCard: {
      backgroundColor: colors.bg.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.03,
      shadowRadius: 12,
      elevation: 3,
      padding: 16,
      marginBottom: 20,
    },
    receivedHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    receivedCardEmoji: {
      fontSize: 24,
      marginBottom: 4,
    },
    receivedCardTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.text.primary,
    },
    receivedDivider: {
      height: 1,
      backgroundColor: colors.bg.elevated,
      marginVertical: 14,
    },
    receivedStatsGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      gap: 12,
    },
    receivedStatCol: {
      flex: 1,
      backgroundColor: colors.bg.primary,
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    receivedStatLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.muted,
      marginBottom: 6,
    },
    receivedStatValue: {
      fontSize: 20,
      fontWeight: "800",
      color: colors.accent.success,
    },

    // History List styles
    historyList: {
      flex: 1,
    },
    historyRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      backgroundColor: colors.bg.card,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: 12,
      marginBottom: 10,
    },
    historyLeft: {
      flexDirection: "row",
      alignItems: "center",
      flex: 1,
    },
    dotIndicator: {
      width: 6,
      height: 6,
      borderRadius: 3,
      marginRight: 10,
    },
    historyTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.primary,
    },
    historyDetails: {
      fontSize: 12,
      color: colors.text.muted,
      marginTop: 2,
    },
    historyAmt: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.accent.success,
    },
    historyTime: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 2,
    },

    // Modal styles
    modalBackdrop: {
      flex: 1,
      backgroundColor: colors.bg.overlay,
      justifyContent: "flex-end",
    },
    modalFlexSpacer: {
      flex: 1,
    },
    modalContent: {
      width: "100%",
      maxWidth: 560,
      alignSelf: "center",
      backgroundColor: colors.bg.card,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      maxHeight: "90%",
      flexShrink: 1,
      padding: 20,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: -10 },
      shadowOpacity: 0.1,
      shadowRadius: 20,
      elevation: 10,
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
    selectedExpenseDetails: {
      backgroundColor: colors.bg.primary,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: 14,
      marginBottom: 16,
    },
    selectedExpenseTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: colors.text.primary,
    },
    selectedExpenseCategory: {
      fontSize: 12,
      color: colors.text.muted,
      marginTop: 2,
      fontWeight: "500",
    },
    modalGrid: {
      flexDirection: "row",
      justifyContent: "space-between",
      marginTop: 12,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
    },
    modalGridCol: {
      flex: 1,
    },
    modalGridLabel: {
      fontSize: 11,
      color: colors.text.muted,
      fontWeight: "600",
      marginBottom: 4,
    },
    modalGridVal: {
      fontSize: 16,
      fontWeight: "800",
      color: colors.text.primary,
    },
    fieldLabel: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.secondary,
      marginBottom: 8,
    },
    datePickerBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.medium,
      borderRadius: 12,
      paddingHorizontal: 14,
      height: 48,
      marginBottom: 16,
    },
    datePickerBtnText: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.text.primary,
    },
    datePickerChangeChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: `${colors.accent.primary}15`,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    datePickerChangeChipText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    amountInput: {
      borderWidth: 1,
      borderColor: colors.border.medium,
      borderRadius: 12,
      paddingHorizontal: 14,
      height: 48,
      fontSize: 16,
      color: colors.text.primary,
      backgroundColor: colors.bg.primary,
      marginBottom: 12,
      fontWeight: "600",
    },
    shortcutRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 8,
      marginBottom: 18,
    },
    shortcutBtn: {
      flex: 1,
      backgroundColor: colors.bg.elevated,
      borderWidth: 1,
      borderColor: colors.border.medium,
      borderRadius: 10,
      height: 36,
      justifyContent: "center",
      alignItems: "center",
    },
    shortcutBtnText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.secondary,
    },
    methodGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 18,
    },
    methodChip: {
      width: "48%",
      flexGrow: 1,
      minWidth: 130,
      flexDirection: "row",
      alignItems: "center",
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 12,
      gap: 8,
      backgroundColor: colors.bg.card,
    },
    methodChipText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.muted,
    },
    submitPaymentBtn: {
      backgroundColor: colors.accent.danger,
      borderRadius: 14,
      height: 50,
      justifyContent: "center",
      alignItems: "center",
      shadowColor: "#ef4444",
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.2,
      shadowRadius: 8,
      elevation: 4,
      marginTop: 10,
      marginBottom: 20,
    },
    submitPaymentBtnText: {
      color: colors.text.inverse,
      fontSize: 15,
      fontWeight: "700",
    },
    successContainer: {
      alignItems: "center",
      paddingVertical: 40,
    },
    successTitle: {
      fontSize: 20,
      fontWeight: "800",
      color: colors.text.primary,
      marginTop: 16,
      marginBottom: 6,
    },
    successSub: {
      fontSize: 13,
      color: colors.text.muted,
      textAlign: "center",
    },
    undoPaymentBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      marginTop: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: colors.accent.dangerMuted,
    },
    undoPaymentBtnText: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.accent.danger,
    },
    longPressHintChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 8,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      flexShrink: 0,
    },
    longPressHintText: {
      fontSize: 9,
      fontWeight: "700",
      letterSpacing: 0.2,
    },
    sectionHeaderSpacing: {
      marginTop: 20,
    },
    pressedCardFade: {
      opacity: 0.85,
    },
    cardDateChevronRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    cardTitleChipRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    repayBtnSurface: {
      borderColor: "#10b981",
      backgroundColor: "#10b98115",
    },
    shareBtnLabel: {
      fontSize: 12,
      fontWeight: "700",
    },
    expenseExpandedBox: {
      marginTop: 4,
      padding: 12,
      backgroundColor: colors.bg.primary,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      marginBottom: 12,
    },
    expenseExpandedLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.secondary,
      marginBottom: 4,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    expenseExpandedDesc: {
      fontSize: 13,
      color: colors.text.primary,
      lineHeight: 18,
      marginBottom: 10,
    },
    expenseExpandedNoDesc: {
      fontSize: 13,
      color: colors.text.muted,
      fontStyle: "italic",
      marginBottom: 10,
    },
    expenseMetaRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 16,
    },
    expenseMetaCol: {
      flex: 1,
    },
    expenseMetaLabel: {
      fontSize: 10,
      color: colors.text.muted,
      textTransform: "uppercase",
      fontWeight: "600",
    },
    expenseMetaValue: {
      fontSize: 13,
      color: colors.text.primary,
      fontWeight: "600",
      marginTop: 2,
    },
    expenseInvoiceWrap: {
      marginTop: 12,
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
      paddingTop: 12,
    },
    expenseInvoiceLabel: {
      fontSize: 10,
      color: colors.text.muted,
      textTransform: "uppercase",
      fontWeight: "600",
      marginBottom: 6,
    },
    expenseInvoiceImg: {
      width: "100%",
      height: 160,
      borderRadius: 8,
      backgroundColor: colors.bg.elevated,
    },
    historyIconBox: {
      width: 38,
      height: 38,
      borderRadius: 10,
      justifyContent: "center",
      alignItems: "center",
    },
    historyInfoCol: {
      flex: 1,
      marginLeft: 10,
      marginRight: 8,
    },
    historyRightCol: {
      alignItems: "flex-end",
    },
    alignEnd: {
      alignItems: "flex-end",
    },
    ledgerHorizontalWrap: {
      flexShrink: 1,
    },
    ledgerTableMinWidth: {
      minWidth: 540,
      flexDirection: "column",
    },
    ledgerFlatList: {
      maxHeight: 300,
      flexGrow: 0,
    },
    ledgerHeaderRow: {
      flexDirection: "row",
      backgroundColor: colors.bg.card,
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      marginBottom: 6,
    },
    ledgerHeaderDateCol: {
      width: 175,
      fontSize: 10,
      fontWeight: "800",
      color: colors.text.muted,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    ledgerHeaderDrCol: {
      width: 110,
      fontSize: 10,
      fontWeight: "800",
      textAlign: "right",
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    ledgerHeaderCrCol: {
      width: 110,
      fontSize: 10,
      fontWeight: "800",
      textAlign: "right",
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    ledgerHeaderBalCol: {
      width: 125,
      fontSize: 10,
      fontWeight: "800",
      textAlign: "right",
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    ledgerDataRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 9,
      paddingHorizontal: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      borderRadius: 6,
    },
    ledgerDateCol: {
      width: 175,
      paddingRight: 8,
    },
    ledgerTypeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
    },
    ledgerTypeBadge: {
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 4,
    },
    ledgerTypeBadgeText: {
      fontSize: 8,
      fontWeight: "800",
      textTransform: "uppercase",
    },
    ledgerDateText: {
      fontSize: 10,
      color: colors.text.muted,
      fontWeight: "600",
    },
    ledgerTitleText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.text.primary,
      marginTop: 3,
    },
    ledgerSubtitleText: {
      fontSize: 10,
      color: colors.text.secondary,
      marginTop: 1,
      lineHeight: 14,
    },
    ledgerAmountCol: {
      width: 110,
      alignItems: "flex-end",
      paddingRight: 6,
    },
    ledgerDrValue: {
      fontSize: 13,
      fontWeight: "800",
      color: colors.accent.success,
    },
    ledgerDrSub: {
      fontSize: 8,
      fontWeight: "700",
      color: colors.accent.success,
    },
    ledgerCrValue: {
      fontSize: 13,
      fontWeight: "800",
      color: colors.accent.danger,
    },
    ledgerCrSub: {
      fontSize: 8,
      fontWeight: "700",
      color: colors.accent.danger,
    },
    ledgerDashText: {
      fontSize: 13,
      color: colors.text.muted,
      fontWeight: "600",
    },
    ledgerBalCol: {
      width: 125,
      alignItems: "flex-end",
    },
    ledgerBalValue: {
      fontSize: 13,
      fontWeight: "800",
    },
    ledgerBalBadge: {
      marginTop: 2,
      paddingHorizontal: 5,
      paddingVertical: 1,
      borderRadius: 4,
    },
    ledgerBalBadgeText: {
      fontSize: 9,
      fontWeight: "800",
    },
    ledgerEmptyWrap: {
      padding: 28,
      alignItems: "center",
      justifyContent: "center",
    },
    ledgerEmptyText: {
      fontSize: 12,
      color: colors.text.muted,
      marginTop: 8,
    },
    ledgerFooterRow: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.bg.card,
      paddingVertical: 10,
      paddingHorizontal: 10,
      borderRadius: 8,
      borderTopWidth: 2,
      borderTopColor: colors.border.medium,
      marginTop: 6,
    },
    ledgerFooterTitleCol: {
      width: 175,
    },
    ledgerFooterTitle: {
      fontSize: 11,
      fontWeight: "800",
      color: colors.text.primary,
      textTransform: "uppercase",
    },
    ledgerFooterSub: {
      fontSize: 9,
      color: colors.text.muted,
      fontWeight: "600",
    },
    calcLedgerTabWrapper: {
      flexShrink: 1,
    },
    calcScrollContent: {
      paddingBottom: 20,
    },
    calcHeroWrapper: {
      flexShrink: 0,
    },
    calcHeroCard: {
      backgroundColor: colors.bg.primary,
      borderRadius: 14,
      padding: 14,
      marginVertical: 10,
      borderWidth: 1.5,
    },
    calcHeroTopRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    calcHeroLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    calcHeroValue: {
      fontSize: 22,
      fontWeight: "800",
      marginTop: 2,
    },
    calcStatusChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 20,
    },
    calcStatusChipText: {
      fontSize: 11,
      fontWeight: "700",
    },
    calcEquationRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 12,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
    },
    calcEquationColWide: {
      flex: 1.1,
    },
    calcEquationCol: {
      flex: 1,
    },
    calcEquationColRight: {
      flex: 1.1,
      alignItems: "flex-end",
    },
    calcEquationLabel: {
      fontSize: 9,
      color: colors.text.muted,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    calcEquationVal: {
      fontSize: 13,
      fontWeight: "700",
      marginTop: 2,
    },
    calcEquationClosingVal: {
      fontSize: 13,
      fontWeight: "800",
      marginTop: 2,
    },
    calcEquationOp: {
      fontSize: 15,
      fontWeight: "800",
      color: colors.text.muted,
      paddingHorizontal: 4,
    },
    calcTabSwitchRow: {
      flexDirection: "row",
      gap: 8,
      marginBottom: 12,
      marginTop: 2,
    },
    calcTabSwitchBtn: {
      flex: 1,
      paddingVertical: 9,
      borderRadius: 10,
      alignItems: "center",
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    calcTabSwitchBtnActive: {
      backgroundColor: colors.accent.primary,
      borderColor: colors.accent.primary,
    },
    calcTabSwitchText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.text.secondary,
    },
    calcTabSwitchTextActive: {
      color: "#ffffff",
    },
    calcSubHeaderRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 8,
    },
    calcSubBadgesRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    calcSubBadgeCr: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: `${colors.accent.danger}15`,
    },
    calcSubBadgeCrText: {
      fontSize: 9,
      fontWeight: "700",
      color: colors.accent.danger,
    },
    calcSubBadgeDr: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: `${colors.accent.success}15`,
    },
    calcSubBadgeDrText: {
      fontSize: 9,
      fontWeight: "700",
      color: colors.accent.success,
    },
    calcSortBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.bg.primary,
      paddingVertical: 5,
      paddingHorizontal: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    calcSortBtnText: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.text.secondary,
    },
    calcBreakdownList: {
      gap: 8,
    },
    calcBreakdownRow: {
      backgroundColor: colors.bg.primary,
      borderRadius: 12,
      padding: 12,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    calcBreakdownLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    calcBreakdownIconBox: {
      width: 36,
      height: 36,
      borderRadius: 10,
      justifyContent: "center",
      alignItems: "center",
    },
    calcBreakdownLabel: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.text.primary,
    },
    calcBreakdownValue: {
      fontSize: 14,
      fontWeight: "800",
    },
    calcFooterActions: {
      marginTop: 14,
      gap: 8,
      flexShrink: 0,
    },
    calcShareActionBtn: {
      backgroundColor: `${colors.accent.primary}18`,
      borderRadius: 12,
      height: 46,
      borderWidth: 1.5,
      borderColor: colors.accent.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    calcShareActionText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    calcPayActionBtn: {
      backgroundColor: colors.accent.primary,
      borderRadius: 12,
      height: 46,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    calcPayActionText: {
      fontSize: 14,
      fontWeight: "700",
      color: "#1A1D27",
    },
    calcProfileActionBtn: {
      backgroundColor: colors.bg.primary,
      borderRadius: 12,
      height: 44,
      borderWidth: 1,
      borderColor: colors.border.medium,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    calcProfileActionText: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.primary,
    },
  });
};
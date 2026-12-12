import { MaterialIcons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useContext, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useResponsive } from "../../../../utils/responsive";
import {
  buildSupplierStatement,
  filterSupplierStatement,
  isSupplierOrderMatch,
} from "../../../../utils/supplierStatement";
import {
  exportSupplierStatementCsv,
  exportSupplierStatementPdf,
  printSupplierStatement,
  shareSupplierStatementText,
} from "../../../../src/services/sharing/supplierStatementService";
import BackButton from "../../../../src/components/BackButton";
import EasyCalendarModal from "../../../../src/components/EasyCalendarModal";
import ProtectedRoute from "../../../../src/components/ProtectedRoute";
import { ItemContext } from "../../../../src/context/ItemContext";
import { OrderContext } from "../../../../src/context/OrderContext";
import { RawMaterialContext } from "../../../../src/context/RawMaterialContext";
import { RawMaterialSupplierContext } from "../../../../src/context/RawMaterialSupplierContext";
import { useTheme } from "../../../../src/context/ThemeContext";
import { UserContext } from "../../../../src/context/UserContext";

const STMT_TYPE_CONFIG = {
  opening: { label: "Opening Bal.", icon: "account-balance-wallet", color: "#4f46e5", bg: "#e0e7ff" },
  purchase: { label: "Purchase", icon: "add-shopping-cart", color: "#dc2626", bg: "#fef2f2" },
  payment: { label: "Payout", icon: "payment", color: "#059669", bg: "#ecfdf5" },
  order: { label: "Brick Order", icon: "shopping-bag", color: "#2563eb", bg: "#eff6ff" },
  adjustment: { label: "Adjustment", icon: "tune", color: "#d97706", bg: "#fef3c7" },
};

const formatStmtMoney = (val, symbol) => {
  const num = Number(val || 0);
  return `${symbol}${Math.abs(num).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
};

const formatStmtBalSuffix = (val) => {
  const num = Number(val || 0);
  if (Math.abs(num) < 0.01) return "Settled";
  return num > 0 ? "Due" : "Adv";
};

function SupplierDetailsScreen() {
  const { theme } = useTheme();
  const { colors, spacing, radius, shadows } = theme;
  const { insets, kavBehavior, hp, scrollBottomPadding } = useResponsive();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const router = useRouter();
  const { id } = useLocalSearchParams();

  const { suppliers, deleteSupplier, updateSupplier } = useContext(RawMaterialSupplierContext);
  const { logs, loading: logsLoading, addTransaction, deleteTransaction, updateTransaction } = useContext(RawMaterialContext);
  const { profile } = useContext(UserContext);
  const { items } = useContext(ItemContext);
  const { orders, loading: ordersLoading } = useContext(OrderContext) || { orders: [], loading: false };

  const currencySymbol = profile?.currency || "$";

  // Modals visibility state
  const [deleteSupplierModal, setDeleteSupplierModal] = useState(false);
  const [paymentModal, setPaymentModal] = useState(false);
  const [purchaseModal, setPurchaseModal] = useState(false);
  const [billedModal, setBilledModal] = useState(false);
  const [deleteLogModal, setDeleteLogModal] = useState(false);
  const [editBalanceModal, setEditBalanceModal] = useState(false);

  // Direct payment form states
  const [paymentMode, setPaymentMode] = useState("balance"); // "balance" | "advance"
  const [paymentAmt, setPaymentAmt] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");
  const [paymentDate, setPaymentDate] = useState(new Date());
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);

  // Add Billed (+) form states
  const [billedTitle, setBilledTitle] = useState("");
  const [billedAmt, setBilledAmt] = useState("");
  const [billedPaidNow, setBilledPaidNow] = useState("");
  const [billedNotes, setBilledNotes] = useState("");
  const [billedDate, setBilledDate] = useState(new Date());
  const [isBilledCalendarOpen, setIsBilledCalendarOpen] = useState(false);

  // Purchase form states (for editing purchases)
  const [txQty, setTxQty] = useState("");
  const [txCost, setTxCost] = useState("");
  const [txAmountPaid, setTxAmountPaid] = useState("");
  const [txNotes, setTxNotes] = useState("");

  // Edit Balance form states
  const [newBalanceAmt, setNewBalanceAmt] = useState("");
  const [balanceType, setBalanceType] = useState("owed"); // "owed" or "advance"
  const [adjustNotes, setAdjustNotes] = useState("");

  const [activeLogId, setActiveLogId] = useState(null);
  const [editingLog, setEditingLog] = useState(null);

  // Account Statement View, Filters & Export States
  const [stmtViewMode, setStmtViewMode] = useState("all"); // "all" | "daily"
  const [stmtDatePreset, setStmtDatePreset] = useState("all"); // "all" | "today" | "week" | "month" | "year" | "custom"
  const [stmtStartDate, setStmtStartDate] = useState(null);
  const [stmtEndDate, setStmtEndDate] = useState(null);
  const [isStmtCalendarOpen, setIsStmtCalendarOpen] = useState(false);
  const [stmtCalendarMode, setStmtCalendarMode] = useState("start");
  const [stmtSearchQuery, setStmtSearchQuery] = useState("");
  const [stmtTypeFilter, setStmtTypeFilter] = useState("all"); // "all" | "purchase" | "payment" | "order" | "adjustment"
  const [stmtDirectionFilter, setStmtDirectionFilter] = useState("all"); // "all" | "credit" | "debit"
  const [stmtSortOrder, setStmtSortOrder] = useState("newest"); // "newest" | "oldest"
  const [exportModalVisible, setExportModalVisible] = useState(false);
  const [exportingAction, setExportingAction] = useState(null);

  // Operations loading states
  const [deletingSupplier, setDeletingSupplier] = useState(false);
  const [loggingPayment, setLoggingPayment] = useState(false);
  const [loggingTx, setLoggingTx] = useState(false);
  const [deletingLog, setDeletingLog] = useState(false);
  const [savingBalance, setSavingBalance] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Find supplier details
  const supplier = suppliers.find((s) => s.id === id);

  // Helper to safely parse dates
  const parseLogDate = (val) => {
    if (!val) return new Date();
    if (val instanceof Date) return val;
    if (typeof val?.toDate === "function") return val.toDate();
    const d = new Date(val);
    return isNaN(d.getTime()) ? new Date() : d;
  };

  // Filter transaction ledger logs for this supplier (linked purchases, payments, adjustments)
  const ledgerLogs = useMemo(() => {
    if (!supplier?.id) return [];
    return (logs || [])
      .filter((log) => log.supplierId === supplier.id)
      .sort((a, b) => parseLogDate(b.date).getTime() - parseLogDate(a.date).getTime());
  }, [logs, supplier?.id]);

  // Build double-entry chronological Supplier Account Statement
  const chronologicalStatement = useMemo(() => {
    if (!supplier?.id) return [];
    return buildSupplierStatement({
      supplier,
      logs: ledgerLogs,
      orders,
    });
  }, [supplier, ledgerLogs, orders]);

  const balance = useMemo(() => {
    if (chronologicalStatement.length > 0) {
      return Number(chronologicalStatement[chronologicalStatement.length - 1].runningBalance || 0);
    }
    return Number(supplier?.balance || 0);
  }, [chronologicalStatement, supplier?.balance]);

  useEffect(() => {
    if (logsLoading || ordersLoading || !supplier?.id || chronologicalStatement.length === 0) return;
    const storedBal = Number(supplier.balance || 0);
    if (Math.abs(storedBal - balance) > 0.01) {
      updateSupplier(supplier.id, { balance });
    }
  }, [logsLoading, ordersLoading, supplier?.id, supplier?.balance, chronologicalStatement.length, balance, updateSupplier]);

  const {
    filteredChronological,
    summary: stmtSummary,
    dailySummaries,
  } = useMemo(() => {
    return filterSupplierStatement({
      chronologicalEntries: chronologicalStatement,
      currentBalance: balance,
      datePreset: stmtDatePreset,
      customStart: stmtStartDate,
      customEnd: stmtEndDate,
      typeFilter: stmtTypeFilter,
      directionFilter: stmtDirectionFilter,
      searchQuery: stmtSearchQuery,
    });
  }, [
    chronologicalStatement,
    balance,
    stmtDatePreset,
    stmtStartDate,
    stmtEndDate,
    stmtTypeFilter,
    stmtDirectionFilter,
    stmtSearchQuery,
  ]);

  const displayedStatementEntries = useMemo(() => {
    return stmtSortOrder === "newest"
      ? [...filteredChronological].reverse()
      : filteredChronological;
  }, [filteredChronological, stmtSortOrder]);

  const displayedDailySummaries = useMemo(() => {
    return stmtSortOrder === "newest"
      ? [...dailySummaries].reverse()
      : dailySummaries;
  }, [dailySummaries, stmtSortOrder]);

  const statementPeriodLabel = useMemo(() => {
    if (stmtDatePreset === "all") return "All Time";
    if (stmtDatePreset === "today") return "Today";
    if (stmtDatePreset === "week") return "This Week";
    if (stmtDatePreset === "month") return "This Month";
    if (stmtDatePreset === "year") return "This Year";
    if (stmtDatePreset === "custom") {
      const sLabel = stmtStartDate ? stmtStartDate.toLocaleDateString("en-IN") : "Start";
      const eLabel = stmtEndDate ? stmtEndDate.toLocaleDateString("en-IN") : "Today";
      return `${sLabel} - ${eLabel}`;
    }
    return "All Time";
  }, [stmtDatePreset, stmtStartDate, stmtEndDate]);

  const supplierOrders = useMemo(() => {
    if (!supplier?.id) return [];
    return (orders || []).filter((o) => isSupplierOrderMatch(o, supplier.id));
  }, [orders, supplier?.id]);

  const orderSummary = useMemo(() => {
    let totalOrderValue = 0;
    let totalOrderPaid = 0;
    let totalOrderDue = 0;

    supplierOrders.forEach((o) => {
      totalOrderValue += Number(o.total || 0);
      totalOrderPaid += Number(o.paidAmount || 0);
      totalOrderDue += Number(o.balanceDue || 0);
    });

    return {
      count: supplierOrders.length,
      totalValue: totalOrderValue,
      totalPaid: totalOrderPaid,
      totalDue: totalOrderDue,
    };
  }, [supplierOrders]);

  const openingBalanceVal = useMemo(() => {
    if (!supplier) return 0;
    if (supplier.openingBalance !== undefined) return Number(supplier.openingBalance || 0);
    const openingEntry = chronologicalStatement.find((l) => l.type === "opening");
    if (openingEntry) return openingEntry.runningBalance;
    return 0;
  }, [supplier, chronologicalStatement]);

  const suppliedMaterialsList = useMemo(() => {
    if (!supplier?.suppliedMaterials) return [];
    return items.filter((item) => supplier.suppliedMaterials.includes(item.id));
  }, [items, supplier?.suppliedMaterials]);

  const purchases = useMemo(() => ledgerLogs.filter((l) => l.type === "purchase"), [ledgerLogs]);
  const payments = useMemo(() => ledgerLogs.filter((l) => l.type === "payment"), [ledgerLogs]);
  const totalPurchases = useMemo(() => purchases.reduce((sum, l) => sum + Number(l.totalCost || 0), 0), [purchases]);
  const totalPaid = useMemo(
    () => purchases.reduce((sum, l) => sum + Number(l.amountPaid || 0), 0) + payments.reduce((sum, l) => sum + Number(l.amount || 0), 0),
    [purchases, payments]
  );

  const handleOpenStatementExport = () => {
    if (chronologicalStatement.length === 0 && filteredChronological.length === 0) {
      alert("No statement entries available to export.");
      return;
    }
    setExportModalVisible(true);
  };

  const handleRunStatementExport = async (mode) => {
    if (!supplier) return;
    setExportingAction(mode);
    try {
      const payload = {
        supplier,
        currencySymbol,
        periodLabel: statementPeriodLabel,
        entries: displayedStatementEntries,
        dailySummaries: displayedDailySummaries,
        summary: stmtSummary,
        suppliedMaterials: suppliedMaterialsList.map((m) => m.itemName).filter(Boolean),
        company: profile || {},
      };
      if (mode === "pdf") {
        await exportSupplierStatementPdf(payload);
      } else if (mode === "csv") {
        await exportSupplierStatementCsv(payload);
      } else if (mode === "text") {
        await shareSupplierStatementText(payload);
      } else if (mode === "print") {
        await printSupplierStatement(payload);
      }
      setExportModalVisible(false);
    } finally {
      setExportingAction(null);
    }
  };

  const handleDeleteSupplier = async () => {
    if (!supplier?.id) return;
    const targetSupplierId = supplier.id;
    setDeletingSupplier(true);
    try {
      const ok = await deleteSupplier(targetSupplierId);
      setDeleteSupplierModal(false);
      if (ok) {
        router.replace("/settings/raw-materials/suppliers");
      } else {
        alert("Failed to delete supplier from database.");
      }
    } catch (e) {
      alert("An error occurred during deletion.");
    } finally {
      setDeletingSupplier(false);
    }
  };

  if (!supplier) {
    if (deletingSupplier) {
      return (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.accent.primary} />
          <Text style={styles.loadingText}>Deleting supplier...</Text>
        </View>
      );
    }
    return (
      <View style={styles.errorContainer}>
        <MaterialIcons name="error-outline" size={48} color={colors.accent.danger} />
        <Text style={styles.errorTitle}>Supplier Not Found</Text>
        <Text style={styles.errorDesc}>The supplier you are looking for does not exist or has been deleted.</Text>
        <Pressable style={styles.backLink} onPress={() => router.replace("/settings/raw-materials/suppliers")}>
          <Text style={styles.backLinkText}>Return to List</Text>
        </Pressable>
      </View>
    );
  }

  const handleOpenPayment = () => {
    setEditingLog(null);
    setPaymentMode("balance");
    setPaymentAmt("");
    setPaymentNotes("");
    setPaymentDate(new Date());
    setErrorMsg("");
    setPaymentModal(true);
  };

  const handleOpenAdvancePayment = () => {
    setEditingLog(null);
    setPaymentMode("advance");
    setPaymentAmt("");
    setPaymentNotes("Advance Payment to Supplier");
    setPaymentDate(new Date());
    setErrorMsg("");
    setPaymentModal(true);
  };

  const handleClosePayment = () => {
    setPaymentModal(false);
    setEditingLog(null);
    setIsCalendarOpen(false);
  };

  const handleClosePurchase = () => {
    setPurchaseModal(false);
    setEditingLog(null);
  };

  const handleOpenAddBilled = () => {
    setBilledTitle(supplier?.materialType || "");
    setBilledAmt("");
    setBilledPaidNow("");
    setBilledNotes("");
    setBilledDate(new Date());
    setErrorMsg("");
    setBilledModal(true);
  };

  const handleCloseBilled = () => {
    setBilledModal(false);
    setIsBilledCalendarOpen(false);
  };

  const handleSaveBilled = async () => {
    setErrorMsg("");
    const totalVal = parseFloat(billedAmt);
    if (isNaN(totalVal) || totalVal <= 0) {
      setErrorMsg("Billed amount must be a valid positive number.");
      return;
    }

    const paidVal = billedPaidNow.trim() ? parseFloat(billedPaidNow) : 0;
    if (isNaN(paidVal) || paidVal < 0 || paidVal > totalVal) {
      setErrorMsg(`Paid now must be between 0 and ${currencySymbol}${totalVal.toFixed(2)}.`);
      return;
    }

    const remainingVal = totalVal - paidVal;
    const billName = billedTitle.trim() || supplier?.materialType || "Supplier Bill";
    const finalNotes = billedNotes.trim() || `Direct Billed (+Due) from ${supplier.name}`;

    const now = new Date();
    const saveDate = new Date(billedDate);
    if (
      saveDate.getFullYear() === now.getFullYear() &&
      saveDate.getMonth() === now.getMonth() &&
      saveDate.getDate() === now.getDate()
    ) {
      saveDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
    }

    setLoggingTx(true);
    try {
      const success = await addTransaction({
        materialId: null,
        materialName: billName,
        type: "purchase",
        quantity: 0,
        costPerUnit: totalVal,
        totalCost: totalVal,
        amountPaid: paidVal,
        remainingBalance: remainingVal,
        supplierId: supplier.id,
        supplierName: supplier.name,
        notes: finalNotes,
        date: saveDate,
      });

      if (success) {
        setBilledModal(false);
      } else {
        setErrorMsg("Failed to record billed entry in database.");
      }
    } catch (e) {
      setErrorMsg(e.message || "An unexpected error occurred.");
    } finally {
      setLoggingTx(false);
    }
  };

  const handleOpenEditLog = (log) => {
    setEditingLog(log);
    setErrorMsg("");
    if (log.type === "payment") {
      const isAdv = Boolean(
        log.isAdvance ||
        log.materialName === "Supplier Advance" ||
        String(log.notes || "").toLowerCase().includes("advance")
      );
      setPaymentMode(isAdv ? "advance" : "balance");
      setPaymentAmt(String(log.amount || ""));
      setPaymentNotes(log.notes || "");
      setPaymentDate(log.date ? new Date(log.date) : new Date());
      setPaymentModal(true);
    } else if (log.type === "purchase") {
      setTxQty(String(log.quantity || ""));
      setTxCost(String(log.costPerUnit || ""));
      setTxAmountPaid(String(log.amountPaid !== undefined ? log.amountPaid : ""));
      setTxNotes(log.notes || "");
      setPurchaseModal(true);
    }
  };

  const handleSavePayment = async () => {
    setErrorMsg("");
    const amount = parseFloat(paymentAmt);

    if (isNaN(amount) || amount <= 0) {
      setErrorMsg("Payment amount must be a valid positive number.");
      return;
    }

    const isAdvanceMode = paymentMode === "advance";
    if (!isAdvanceMode) {
      const maxAllowed = editingLog
        ? Math.max(0, balance) + Number(editingLog.amount || 0)
        : Math.max(0, balance);
      if (amount > maxAllowed + 0.01) {
        setErrorMsg(
          `Amount exceeds outstanding balance (${currencySymbol}${maxAllowed.toFixed(2)}). Use 'Pay Advance' for excess amounts.`
        );
        return;
      }
    }

    const defaultNotes = isAdvanceMode
      ? `Advance Payment to ${supplier.name}`
      : `Balance Payment to ${supplier.name}`;
    const finalNotes = paymentNotes.trim() || defaultNotes;

    const now = new Date();
    const saveDate = new Date(paymentDate);
    if (
      saveDate.getFullYear() === now.getFullYear() &&
      saveDate.getMonth() === now.getMonth() &&
      saveDate.getDate() === now.getDate()
    ) {
      saveDate.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
    }

    setLoggingPayment(true);
    try {
      let success = false;
      if (editingLog) {
        success = await updateTransaction(editingLog.id, {
          amount: amount,
          materialName: isAdvanceMode ? "Supplier Advance" : "Supplier Balance Payment",
          isAdvance: isAdvanceMode,
          notes: finalNotes,
          date: saveDate,
        });
      } else {
        success = await addTransaction({
          materialId: null,
          materialName: isAdvanceMode ? "Supplier Advance" : "Supplier Balance Payment",
          type: "payment",
          isAdvance: isAdvanceMode,
          quantity: 0,
          amount: amount,
          supplierId: supplier.id,
          supplierName: supplier.name,
          notes: finalNotes,
          date: saveDate,
        });
      }

      if (success) {
        setPaymentModal(false);
        setEditingLog(null);
      } else {
        setErrorMsg("Failed to record payment in database.");
      }
    } catch (e) {
      setErrorMsg(e.message || "An unexpected error occurred.");
    } finally {
      setLoggingPayment(false);
    }
  };

  const handleSavePurchase = async () => {
    setErrorMsg("");
    const qty = parseFloat(txQty);
    const unitCost = parseFloat(txCost) || 0;

    if (isNaN(qty) || qty <= 0) {
      setErrorMsg("Quantity must be a valid positive number.");
      return;
    }
    if (unitCost < 0) {
      setErrorMsg("Cost price cannot be negative.");
      return;
    }

    const totalVal = qty * unitCost;
    const paidVal = txAmountPaid.trim() ? parseFloat(txAmountPaid) : totalVal;
    if (isNaN(paidVal) || paidVal < 0 || paidVal > totalVal) {
      setErrorMsg(`Amount Paid must be between 0 and the total cost (${currencySymbol}${totalVal.toFixed(2)}).`);
      return;
    }

    const remainingVal = totalVal - paidVal;

    setLoggingTx(true);
    try {
      let success = false;
      if (editingLog) {
        success = await updateTransaction(editingLog.id, {
          quantity: qty,
          costPerUnit: unitCost,
          totalCost: totalVal,
          amountPaid: paidVal,
          remainingBalance: remainingVal,
          notes: txNotes.trim(),
        });
      }

      if (success) {
        setPurchaseModal(false);
        setEditingLog(null);
      } else {
        setErrorMsg("Database transaction failed. Try again.");
      }
    } catch (e) {
      setErrorMsg(e.message || "An unexpected error occurred.");
    } finally {
      setLoggingTx(false);
    }
  };

  const handleOpenDeleteLog = (logId) => {
    setActiveLogId(logId);
    setDeleteLogModal(true);
  };

  const handleOpenEditBalance = () => {
    setErrorMsg("");
    setNewBalanceAmt(Math.abs(balance).toString());
    setBalanceType(balance < 0 ? "advance" : "owed");
    setAdjustNotes("Balance adjustment");
    setEditBalanceModal(true);
  };

  const handleSaveBalance = async () => {
    setErrorMsg("");
    const amt = parseFloat(newBalanceAmt);
    if (isNaN(amt) || amt < 0) {
      setErrorMsg("Balance amount must be a valid non-negative number.");
      return;
    }

    const finalVal = balanceType === "advance" ? -amt : amt;

    setSavingBalance(true);
    try {
      const ok = await updateSupplier(supplier.id, {
        balance: finalVal,
      });

      if (ok) {
        if (adjustNotes.trim()) {
          await addTransaction({
            materialId: null,
            materialName: "Balance Adjustment",
            type: "adjustment",
            quantity: 0,
            amount: finalVal,
            supplierId: supplier.id,
            supplierName: supplier.name,
            notes: adjustNotes.trim(),
            date: new Date(),
          });
        }
        setEditBalanceModal(false);
      } else {
        setErrorMsg("Failed to update supplier balance.");
      }
    } catch (e) {
      setErrorMsg(e.message || "An unexpected error occurred.");
    } finally {
      setSavingBalance(false);
    }
  };

  const handleDeleteLog = async () => {
    setDeletingLog(true);
    try {
      const success = await deleteTransaction(activeLogId);
      setDeleteLogModal(false);
      if (!success) {
        alert("Failed to rollback/delete the ledger record.");
      }
    } catch (e) {
      alert("Error occurred while deleting transaction.");
    } finally {
      setDeletingLog(false);
      setActiveLogId(null);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={[
        styles.container,
        { paddingTop: Math.max(insets.top + 8, 16), paddingBottom: scrollBottomPadding },
      ]}
    >
      {/* Header Navigation */}
      <View style={styles.header}>
        <BackButton label="Suppliers" onPress={() => router.push("/settings/raw-materials/suppliers")} />
        <View style={styles.headerActions}>
          <Pressable
            style={({ pressed }) => [styles.actionButton, styles.editAction, pressed && styles.buttonPressed]}
            onPress={() => router.push({ pathname: "/settings/raw-materials/suppliers/edit", params: { id: supplier.id } })}
          >
            <MaterialIcons name="edit" size={18} color={colors.accent.primary} />
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.actionButton, styles.deleteAction, pressed && styles.buttonPressed]}
            onPress={() => setDeleteSupplierModal(true)}
          >
            <MaterialIcons name="delete" size={18} color={colors.accent.danger} />
          </Pressable>
        </View>
      </View>

      {/* Supplier Profile Info */}
      <View style={styles.profileCard}>
        <View style={styles.profileHeader}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarText}>
              {supplier.name ? supplier.name.substring(0, 2).toUpperCase() : "S"}
            </Text>
          </View>
          <View style={styles.profileDetails}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Text style={styles.companyTitle}>{supplier.name}</Text>
              <View style={[styles.statusBadge, supplier.status === "inactive" ? styles.statusBadgeInactive : styles.statusBadgeActive]}>
                <Text style={[styles.statusBadgeText, supplier.status === "inactive" ? styles.statusBadgeTextInactive : styles.statusBadgeTextActive]}>
                  {supplier.status === "inactive" ? "Inactive" : "Active"}
                </Text>
              </View>
            </View>
            <Text style={styles.agentSubText}>Contact Person: {supplier.contactPerson || "None listed"}</Text>
          </View>
        </View>

        <View style={styles.divider} />

        <View style={styles.detailsRow}>
          {supplier.phone ? (
            <View style={styles.detailItem}>
              <MaterialIcons name="phone" size={16} color={colors.text.muted} />
              <Text style={styles.detailItemText}>{supplier.phone}</Text>
            </View>
          ) : null}

          {supplier.email ? (
            <View style={styles.detailItem}>
              <MaterialIcons name="email" size={16} color={colors.text.muted} />
              <Text style={styles.detailItemText}>{supplier.email}</Text>
            </View>
          ) : null}

          {supplier.address ? (
            <View style={styles.detailItem}>
              <MaterialIcons name="location-on" size={16} color={colors.text.muted} />
              <Text style={styles.detailItemText}>{supplier.address}</Text>
            </View>
          ) : null}
        </View>

        {suppliedMaterialsList.length > 0 ? (
          <View style={styles.suppliedSection}>
            <Text style={styles.notesTitle}>Supplied Materials</Text>
            <View style={styles.suppliedTagsGrid}>
              {suppliedMaterialsList.map((item) => (
                <View key={item.id} style={styles.suppliedBadge}>
                  <MaterialIcons name="layers" size={12} color={colors.accent.warning} />
                  <Text style={styles.suppliedBadgeText}>{item.itemName}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {supplier.notes ? (
          <View style={styles.notesWrapper}>
            <Text style={styles.notesTitle}>Vendor Notes</Text>
            <Text style={styles.notesText}>{supplier.notes}</Text>
          </View>
        ) : null}
      </View>

      {/* Balance Metrics Grid */}
      <Text style={[styles.sectionTitle, { marginBottom: 8 }]}>Raw Material Purchases & Balance</Text>
      <View style={[styles.metricsGrid, { flexWrap: "wrap" }]}>
        <View style={[styles.metricCardItem, { minWidth: "47%" }]}>
          <Text style={styles.metricCardLabel}>Opening Balance</Text>
          <Text style={[styles.metricCardVal, { color: colors.accent.primary }]}>
            {currencySymbol}{openingBalanceVal.toFixed(2)}
          </Text>
        </View>
        <View style={[styles.metricCardItem, { minWidth: "47%" }]}>
          <Text style={styles.metricCardLabel}>Total Purchased</Text>
          <Text style={styles.metricCardVal}>{currencySymbol}{totalPurchases.toFixed(2)}</Text>
        </View>
        <View style={[styles.metricCardItem, { minWidth: "47%" }]}>
          <Text style={styles.metricCardLabel}>Total Paid</Text>
          <Text style={styles.metricCardVal}>{currencySymbol}{totalPaid.toFixed(2)}</Text>
        </View>
        <Pressable
          style={({ pressed }) => [styles.metricCardItem, { minWidth: "47%" }, pressed && styles.buttonPressed]}
          onPress={handleOpenEditBalance}
        >
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
            <Text style={styles.metricCardLabel}>{balance < 0 ? "Advance Credit" : "Outstanding Owed"}</Text>
            <MaterialIcons name="edit" size={14} color={colors.accent.primary} />
          </View>
          <Text style={[styles.metricCardVal, balance > 0 ? styles.debtText : styles.clearText]}>
            {currencySymbol}{Math.abs(balance).toFixed(2)}
          </Text>
        </Pressable>
      </View>

      {/* Product Orders Summary Card */}
      <View style={{ marginBottom: spacing.lg }}>
        <Text style={[styles.sectionTitle, { marginBottom: 8 }]}>
          Product Orders Summary
        </Text>
        <View style={styles.metricsGrid}>
          <View style={[styles.metricCardItem, { flex: 1, backgroundColor: `${colors.accent.primary}0D`, borderColor: `${colors.accent.primary}30` }]}>
            <Text style={styles.metricCardLabel}>Total Orders Count</Text>
            <Text style={[styles.metricCardVal, { color: colors.accent.primary }]}>
              {orderSummary.count} order(s)
            </Text>
          </View>
          <View style={[styles.metricCardItem, { flex: 1, backgroundColor: `${colors.accent.primary}0D`, borderColor: `${colors.accent.primary}30` }]}>
            <Text style={styles.metricCardLabel}>Total Order Value</Text>
            <Text style={[styles.metricCardVal, { color: colors.accent.primary }]}>
              {currencySymbol}{orderSummary.totalValue.toFixed(2)}
            </Text>
          </View>
        </View>
      </View>

      {/* Payment, Advance & Add Billed Action Row */}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginBottom: spacing.lg }}>
        {balance > 0 ? (
          <Pressable
            style={({ pressed }) => [
              styles.recordPaymentBtnFull,
              { flex: 1, minWidth: "46%", marginBottom: 0 },
              pressed && styles.buttonPressed,
            ]}
            onPress={handleOpenPayment}
          >
            <MaterialIcons name="payment" size={18} color={colors.bg.card} style={{ marginRight: 6 }} />
            <Text style={styles.recordPaymentBtnTextFull}>Pay Balance</Text>
          </Pressable>
        ) : null}

        <Pressable
          style={({ pressed }) => [
            styles.recordPaymentBtnFull,
            { flex: 1, minWidth: "46%", marginBottom: 0, backgroundColor: colors.accent.success, borderColor: colors.accent.success },
            pressed && styles.buttonPressed
          ]}
          onPress={handleOpenAdvancePayment}
        >
          <MaterialIcons name="add-circle-outline" size={18} color="#ffffff" style={{ marginRight: 6 }} />
          <Text style={[styles.recordPaymentBtnTextFull, { color: "#ffffff" }]}>Pay Advance</Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [
            styles.recordPaymentBtnFull,
            { flex: 1, minWidth: "46%", marginBottom: 0, backgroundColor: colors.accent.danger, borderColor: colors.accent.danger },
            pressed && styles.buttonPressed
          ]}
          onPress={handleOpenAddBilled}
        >
          <MaterialIcons name="add-shopping-cart" size={18} color="#ffffff" style={{ marginRight: 6 }} />
          <Text style={[styles.recordPaymentBtnTextFull, { color: "#ffffff" }]}>Add Billed (+)</Text>
        </Pressable>
      </View>



      {/* Supplier Account Statement Section */}
      <View style={styles.stmtHeaderRow}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
          <Text style={[styles.sectionTitle, { marginBottom: 0, marginLeft: 0 }]}>
            Supplier Account Statement
          </Text>
          <View style={{ backgroundColor: colors.accent.primary + "20", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12 }}>
            <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }}>
              {stmtSummary.entryCount}
            </Text>
          </View>
        </View>
        <Pressable
          style={({ pressed }) => [styles.stmtExportBtn, pressed && styles.buttonPressed]}
          onPress={handleOpenStatementExport}
        >
          <MaterialIcons name="receipt-long" size={14} color={colors.accent.primary} />
          <Text style={styles.stmtExportBtnText}>Statement</Text>
        </Pressable>
      </View>

      {/* Account Statement Summary KPI Grid (2x2) */}
      <View style={styles.stmtSummaryGrid}>
        <View style={styles.stmtSummaryCard}>
          <Text style={styles.stmtSummaryLabel}>OPENING BALANCE</Text>
          <Text
            style={[
              styles.stmtSummaryValue,
              {
                color:
                  stmtSummary.openingBalance > 0
                    ? "#dc2626"
                    : stmtSummary.openingBalance < 0
                      ? "#059669"
                      : colors.text.primary,
              },
            ]}
          >
            {formatStmtMoney(stmtSummary.openingBalance, currencySymbol)}
          </Text>
          <Text style={styles.stmtSummarySub}>
            {formatStmtBalSuffix(stmtSummary.openingBalance)} • {statementPeriodLabel}
          </Text>
        </View>

        <View style={[styles.stmtSummaryCard, { backgroundColor: "#fef2f2", borderColor: "#fecaca" }]}>
          <Text style={[styles.stmtSummaryLabel, { color: "#b91c1c" }]}>TOTAL BILLED (+DUE)</Text>
          <Text style={[styles.stmtSummaryValue, { color: "#dc2626" }]}>
            +{formatStmtMoney(stmtSummary.totalCredit, currencySymbol)}
          </Text>
          <Text style={[styles.stmtSummarySub, { color: "#b91c1c" }]}>
            {stmtSummary.purchaseCount} purchases
          </Text>
        </View>

        <View style={[styles.stmtSummaryCard, { backgroundColor: "#ecfdf5", borderColor: "#a7f3d0" }]}>
          <Text style={[styles.stmtSummaryLabel, { color: "#047857" }]}>PAID &amp; ORDERS (-)</Text>
          <Text style={[styles.stmtSummaryValue, { color: "#059669" }]}>
            -{formatStmtMoney(stmtSummary.totalDebit, currencySymbol)}
          </Text>
          <Text style={[styles.stmtSummarySub, { color: "#047857" }]}>
            {stmtSummary.paymentCount} payouts • {stmtSummary.orderCount} orders
          </Text>
        </View>

        <View
          style={[
            styles.stmtSummaryCard,
            {
              backgroundColor: colors.accent.primary + "10",
              borderColor: colors.accent.primary + "35",
            },
          ]}
        >
          <Text style={[styles.stmtSummaryLabel, { color: colors.accent.primary }]}>CLOSING BALANCE</Text>
          <Text
            style={[
              styles.stmtSummaryValue,
              {
                color:
                  stmtSummary.closingBalance > 0
                    ? "#dc2626"
                    : stmtSummary.closingBalance < 0
                      ? "#059669"
                      : colors.accent.primary,
              },
            ]}
          >
            {formatStmtMoney(stmtSummary.closingBalance, currencySymbol)}
          </Text>
          <Text style={[styles.stmtSummarySub, { color: colors.accent.primary }]}>
            {formatStmtBalSuffix(stmtSummary.closingBalance)}
          </Text>
        </View>
      </View>

      {/* Breakdown Accounting Strip */}
      <View style={styles.stmtValueStrip}>
        <View style={styles.stmtValueStripItem}>
          <Text style={styles.stmtValueStripLabel}>Purchases</Text>
          <Text style={styles.stmtValueStripVal}>
            {formatStmtMoney(stmtSummary.totalPurchasesCost, currencySymbol)}
          </Text>
        </View>
        <View style={styles.stmtValueStripItem}>
          <Text style={styles.stmtValueStripLabel}>Direct Payouts</Text>
          <Text style={[styles.stmtValueStripVal, { color: "#059669" }]}>
            {formatStmtMoney(stmtSummary.totalPaidAtPurchase + stmtSummary.totalDirectPayouts, currencySymbol)}
          </Text>
        </View>
        <View style={styles.stmtValueStripItem}>
          <Text style={styles.stmtValueStripLabel}>Brick Offsets</Text>
          <Text style={[styles.stmtValueStripVal, { color: "#2563eb" }]}>
            {formatStmtMoney(stmtSummary.totalOrderOffsets, currencySymbol)}
          </Text>
        </View>
        <View style={styles.stmtValueStripItem}>
          <Text style={styles.stmtValueStripLabel}>Net Change</Text>
          <Text
            style={[
              styles.stmtValueStripVal,
              { color: stmtSummary.netChange > 0 ? "#dc2626" : stmtSummary.netChange < 0 ? "#059669" : colors.text.primary },
            ]}
          >
            {stmtSummary.netChange > 0 ? "+" : stmtSummary.netChange < 0 ? "-" : ""}
            {formatStmtMoney(stmtSummary.netChange, currencySymbol)}
          </Text>
        </View>
      </View>

      {/* Statement Search and Filter Controls */}
      <View style={styles.stmtFilterContainer}>
        <View style={{ marginBottom: 4 }}>
          <Text style={{ fontSize: 10, fontWeight: "700", color: colors.text.muted, marginBottom: 4, textTransform: "uppercase" }}>
            Statement Period
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
            {[
              { key: "all", label: "All Time" },
              { key: "today", label: "Today" },
              { key: "week", label: "This Week" },
              { key: "month", label: "This Month" },
              { key: "year", label: "This Year" },
              { key: "custom", label: "Custom Range" },
            ].map((preset) => {
              const isSel = stmtDatePreset === preset.key;
              return (
                <Pressable
                  key={preset.key}
                  style={[
                    styles.stmtFilterChip,
                    isSel && { backgroundColor: "#059669", borderColor: "#059669" },
                  ]}
                  onPress={() => {
                    setStmtDatePreset(preset.key);
                    if (preset.key === "custom" && !stmtStartDate) {
                      setStmtStartDate(new Date());
                    }
                  }}
                >
                  <Text style={[styles.stmtFilterChipText, isSel && { color: "#ffffff", fontWeight: "700" }]}>
                    {preset.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {stmtDatePreset === "custom" && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8, backgroundColor: colors.bg.primary, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border.subtle }}>
              <Pressable
                style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.bg.card, paddingHorizontal: 10, height: 36, borderRadius: 8, borderWidth: 1, borderColor: colors.border.medium }}
                onPress={() => {
                  setStmtCalendarMode("start");
                  setIsStmtCalendarOpen(true);
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>
                  {stmtStartDate ? stmtStartDate.toLocaleDateString("en-IN") : "Start Date"}
                </Text>
                <MaterialIcons name="event" size={16} color={colors.text.muted} />
              </Pressable>

              <Text style={{ fontSize: 12, color: colors.text.muted, fontWeight: "600" }}>to</Text>

              <Pressable
                style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.bg.card, paddingHorizontal: 10, height: 36, borderRadius: 8, borderWidth: 1, borderColor: colors.border.medium }}
                onPress={() => {
                  setStmtCalendarMode("end");
                  setIsStmtCalendarOpen(true);
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>
                  {stmtEndDate ? stmtEndDate.toLocaleDateString("en-IN") : "End Date"}
                </Text>
                <MaterialIcons name="event" size={16} color={colors.text.muted} />
              </Pressable>

              {(stmtStartDate || stmtEndDate) && (
                <Pressable
                  onPress={() => {
                    setStmtStartDate(null);
                    setStmtEndDate(null);
                  }}
                  style={{ padding: 6 }}
                >
                  <MaterialIcons name="cancel" size={18} color={colors.accent.danger} />
                </Pressable>
              )}
            </View>
          )}
        </View>

        {/* Search Box */}
        <View style={styles.stmtSearchBox}>
          <MaterialIcons name="search" size={16} color={colors.text.muted} />
          <TextInput
            style={styles.stmtSearchInput}
            value={stmtSearchQuery}
            onChangeText={setStmtSearchQuery}
            placeholder="Search material, order ID, notes, amount..."
            placeholderTextColor={colors.text.muted}
          />
          {stmtSearchQuery.length > 0 && (
            <Pressable onPress={() => setStmtSearchQuery("")} style={{ padding: 2 }}>
              <MaterialIcons name="cancel" size={16} color={colors.text.muted} />
            </Pressable>
          )}
        </View>

        {/* Type Chips */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 4 }}>
          {[
            { key: "all", label: "All Types" },
            { key: "purchase", label: "Purchases" },
            { key: "payment", label: "Payouts" },
            { key: "order", label: "Brick Orders" },
            { key: "adjustment", label: "Adjustments" },
          ].map((t) => {
            const isSel = stmtTypeFilter === t.key;
            return (
              <Pressable
                key={t.key}
                style={[
                  styles.stmtFilterChip,
                  isSel && { backgroundColor: colors.accent.primary, borderColor: colors.accent.primary },
                ]}
                onPress={() => setStmtTypeFilter(t.key)}
              >
                <Text style={[styles.stmtFilterChipText, isSel && { color: "#ffffff", fontWeight: "700" }]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Sub-Filters: View Mode + Direction + Sorting */}
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
          <View style={styles.stmtModeSwitcher}>
            <Pressable
              style={[styles.stmtModeBtn, stmtViewMode === "all" && styles.stmtModeBtnActive]}
              onPress={() => setStmtViewMode("all")}
            >
              <Text style={[styles.stmtModeBtnText, stmtViewMode === "all" && styles.stmtModeBtnTextActive]}>
                All Entries
              </Text>
            </Pressable>
            <Pressable
              style={[styles.stmtModeBtn, stmtViewMode === "daily" && styles.stmtModeBtnActive]}
              onPress={() => setStmtViewMode("daily")}
            >
              <Text style={[styles.stmtModeBtnText, stmtViewMode === "daily" && styles.stmtModeBtnTextActive]}>
                Daily Summary
              </Text>
            </Pressable>
          </View>

          <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
            {[
              { value: "all", label: "All" },
              { value: "credit", label: "+ Due" },
              { value: "debit", label: "- Paid" },
            ].map((d) => {
              const isSel = stmtDirectionFilter === d.value;
              return (
                <Pressable
                  key={d.value}
                  style={[
                    styles.stmtDirChip,
                    isSel && d.value === "credit" && { backgroundColor: "#fef2f2", borderColor: "#dc2626" },
                    isSel && d.value === "debit" && { backgroundColor: "#ecfdf5", borderColor: "#059669" },
                    isSel && d.value === "all" && { backgroundColor: colors.accent.primary + "15", borderColor: colors.accent.primary },
                  ]}
                  onPress={() => setStmtDirectionFilter(d.value)}
                >
                  <Text
                    style={[
                      styles.stmtDirChipText,
                      isSel && d.value === "credit" && { color: "#dc2626", fontWeight: "700" },
                      isSel && d.value === "debit" && { color: "#059669", fontWeight: "700" },
                      isSel && d.value === "all" && { color: colors.accent.primary, fontWeight: "700" },
                    ]}
                  >
                    {d.label}
                  </Text>
                </Pressable>
              );
            })}

            <Pressable
              style={({ pressed }) => [styles.stmtSortBtn, pressed && styles.buttonPressed]}
              onPress={() => setStmtSortOrder((prev) => (prev === "newest" ? "oldest" : "newest"))}
            >
              <MaterialIcons name="swap-vert" size={14} color={colors.text.secondary} />
              <Text style={styles.stmtSortBtnText}>
                {stmtSortOrder === "newest" ? "Newest" : "Oldest"}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>

      {/* Columnar Account Statement Table */}
      {(stmtViewMode === "all" ? displayedStatementEntries.length === 0 : displayedDailySummaries.length === 0) ? (
        <View style={styles.emptyLogsCard}>
          <MaterialIcons name="receipt-long" size={32} color={colors.border.medium} />
          <Text style={styles.emptyLogsTitle}>No Statement Entries Found</Text>
          <Text style={styles.emptyLogsDesc}>
            {chronologicalStatement.length === 0
              ? "Purchases, payouts, and brick order offsets for this supplier will appear here."
              : "No entries match your selected statement filters."}
          </Text>
          {(stmtSearchQuery !== "" || stmtTypeFilter !== "all" || stmtDirectionFilter !== "all" || stmtDatePreset !== "all") && (
            <Pressable
              style={styles.stmtResetFiltersBtn}
              onPress={() => {
                setStmtSearchQuery("");
                setStmtTypeFilter("all");
                setStmtDirectionFilter("all");
                setStmtDatePreset("all");
                setStmtStartDate(null);
                setStmtEndDate(null);
              }}
            >
              <Text style={styles.stmtResetFiltersBtnText}>Reset All Filters</Text>
            </Pressable>
          )}
        </View>
      ) : stmtViewMode === "all" ? (
        <View style={styles.stmtTableWrapper}>
          <View style={styles.stmtTableHeader}>
            <Text style={[styles.stmtTh, styles.stmtColDate]}>Date</Text>
            <Text style={[styles.stmtTh, styles.stmtColPart]}>Particulars</Text>
            <Text style={[styles.stmtTh, styles.stmtColAmt, styles.stmtThRight]}>Billed (+)</Text>
            <Text style={[styles.stmtTh, styles.stmtColAmt, styles.stmtThRight]}>Paid (-)</Text>
            <Text style={[styles.stmtTh, styles.stmtColBal, styles.stmtThRight]}>Bal</Text>
          </View>

          {displayedStatementEntries.map((entry, idx) => {
            const dateDay = entry.date
              ? entry.date.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })
              : "-";
            const dateTime = entry.date
              ? entry.date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
              : "";
            const isOpening = entry.type === "opening";
            const cfg = STMT_TYPE_CONFIG[entry.type] || STMT_TYPE_CONFIG.adjustment;
            const balColor =
              entry.runningBalance > 0
                ? "#dc2626"
                : entry.runningBalance < 0
                  ? "#059669"
                  : colors.text.muted;

            const showEditBtn = entry.editable || isOpening;
            const showDeleteBtn = entry.deletable && Boolean(entry.originalLog?.id);

            return (
              <View
                key={entry.id}
                style={[styles.stmtRow, idx % 2 === 1 && styles.stmtRowEven]}
              >
                {/* Date */}
                <View style={styles.stmtColDate}>
                  <Text style={styles.stmtDateDay}>{dateDay}</Text>
                  <Text style={styles.stmtDateTime}>{dateTime}</Text>
                </View>

                {/* Particulars */}
                <View style={styles.stmtColPart}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                    <View style={[styles.stmtTypePill, { backgroundColor: cfg.bg }]}>
                      <View style={[styles.stmtTypePillDot, { backgroundColor: cfg.color }]} />
                      <Text style={[styles.stmtTypePillText, { color: cfg.color }]} numberOfLines={1}>
                        {cfg.label}
                      </Text>
                    </View>
                    {(showEditBtn || showDeleteBtn) && (
                      <View style={styles.stmtInlineActions}>
                        {showEditBtn && (
                          <Pressable
                            style={({ pressed }) => [styles.stmtInlineBtn, pressed && styles.buttonPressed]}
                            onPress={() =>
                              isOpening
                                ? handleOpenEditBalance()
                                : handleOpenEditLog(entry.originalLog)
                            }
                            hitSlop={6}
                          >
                            <MaterialIcons name="edit" size={12} color={colors.text.secondary} />
                          </Pressable>
                        )}
                        {showDeleteBtn && (
                          <Pressable
                            style={({ pressed }) => [styles.stmtInlineBtn, pressed && styles.buttonPressed]}
                            onPress={() => handleOpenDeleteLog(entry.originalLog.id)}
                            hitSlop={6}
                          >
                            <MaterialIcons name="delete" size={12} color={colors.accent.danger} />
                          </Pressable>
                        )}
                      </View>
                    )}
                  </View>

                  <Text style={styles.stmtPartTitle} numberOfLines={2}>
                    {entry.title}
                  </Text>
                  {entry.subtitle ? (
                    <Text style={styles.stmtPartMeta} numberOfLines={1}>
                      {entry.subtitle}
                    </Text>
                  ) : null}
                  {!isOpening && (
                    <Text style={styles.stmtPartMeta} numberOfLines={1}>
                      Prev {formatStmtMoney(entry.previousBalance, currencySymbol)} ➔{" "}
                      {formatStmtMoney(entry.runningBalance, currencySymbol)} {formatStmtBalSuffix(entry.runningBalance)}
                    </Text>
                  )}
                  {entry.notes ? (
                    <Text style={styles.stmtPartNotes} numberOfLines={2}>
                      {entry.notes}
                    </Text>
                  ) : null}
                </View>

                {/* Billed (+Due) */}
                <View style={styles.stmtColAmt}>
                  <Text
                    style={[
                      styles.stmtAmtText,
                      {
                        color:
                          !isOpening && entry.creditAmount > 0
                            ? "#dc2626"
                            : colors.text.muted,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {!isOpening && entry.creditAmount > 0
                      ? `+${formatStmtMoney(entry.creditAmount, currencySymbol)}`
                      : "-"}
                  </Text>
                </View>

                {/* Paid / Offset (-) */}
                <View style={styles.stmtColAmt}>
                  <Text
                    style={[
                      styles.stmtAmtText,
                      {
                        color:
                          !isOpening && entry.debitAmount > 0
                            ? "#059669"
                            : colors.text.muted,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {!isOpening && entry.debitAmount > 0
                      ? `-${formatStmtMoney(entry.debitAmount, currencySymbol)}`
                      : "-"}
                  </Text>
                </View>

                {/* Running Balance */}
                <View style={styles.stmtColBal}>
                  <Text style={[styles.stmtBalText, { color: balColor }]} numberOfLines={1}>
                    {formatStmtMoney(entry.runningBalance, currencySymbol)}
                  </Text>
                  <Text style={[styles.stmtBalTag, { color: balColor }]}>
                    {formatStmtBalSuffix(entry.runningBalance)}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <View style={styles.stmtTableWrapper}>
          <View style={styles.stmtTableHeader}>
            <Text style={[styles.stmtTh, styles.stmtColPart]}>Date</Text>
            <Text style={[styles.stmtTh, styles.stmtColAmt, styles.stmtThRight]}>Billed (+)</Text>
            <Text style={[styles.stmtTh, styles.stmtColAmt, styles.stmtThRight]}>Paid (-)</Text>
            <Text style={[styles.stmtTh, styles.stmtColAmt, styles.stmtThRight]}>Net</Text>
            <Text style={[styles.stmtTh, styles.stmtColBal, styles.stmtThRight]}>Closing</Text>
          </View>

          {displayedDailySummaries.map((row, idx) => {
            const balColor =
              row.closingBalance > 0
                ? "#dc2626"
                : row.closingBalance < 0
                  ? "#059669"
                  : colors.text.muted;
            const netColor =
              row.netEffect > 0
                ? "#dc2626"
                : row.netEffect < 0
                  ? "#059669"
                  : colors.text.muted;

            return (
              <View
                key={row.dateKey}
                style={[styles.stmtRow, idx % 2 === 1 && styles.stmtRowEven]}
              >
                <View style={styles.stmtColPart}>
                  <Text style={styles.stmtDateDay}>{row.formattedDate}</Text>
                  <Text style={styles.stmtDateTime}>
                    {row.entryCount} {row.entryCount === 1 ? "entry" : "entries"}
                  </Text>
                </View>
                <View style={styles.stmtColAmt}>
                  <Text
                    style={[
                      styles.stmtAmtText,
                      { color: row.creditTotal > 0 ? "#dc2626" : colors.text.muted },
                    ]}
                    numberOfLines={1}
                  >
                    {row.creditTotal > 0 ? `+${formatStmtMoney(row.creditTotal, currencySymbol)}` : "-"}
                  </Text>
                </View>
                <View style={styles.stmtColAmt}>
                  <Text
                    style={[
                      styles.stmtAmtText,
                      { color: row.debitTotal > 0 ? "#059669" : colors.text.muted },
                    ]}
                    numberOfLines={1}
                  >
                    {row.debitTotal > 0 ? `-${formatStmtMoney(row.debitTotal, currencySymbol)}` : "-"}
                  </Text>
                </View>
                <View style={styles.stmtColAmt}>
                  <Text style={[styles.stmtAmtText, { color: netColor }]} numberOfLines={1}>
                    {row.netEffect === 0
                      ? "-"
                      : `${row.netEffect > 0 ? "+" : "-"}${formatStmtMoney(row.netEffect, currencySymbol)}`}
                  </Text>
                </View>
                <View style={styles.stmtColBal}>
                  <Text style={[styles.stmtBalText, { color: balColor }]} numberOfLines={1}>
                    {formatStmtMoney(row.closingBalance, currencySymbol)}
                  </Text>
                  <Text style={[styles.stmtBalTag, { color: balColor }]}>
                    {formatStmtBalSuffix(row.closingBalance)}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}

      {/* Modal 1: Delete Supplier Confirmation */}
      <Modal
        visible={deleteSupplierModal}
        transparent
        animationType="fade"
        onRequestClose={() => !deletingSupplier && setDeleteSupplierModal(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={styles.modalContent}>
            <MaterialIcons name="warning" size={40} color={colors.accent.danger} style={{ marginBottom: 12 }} />
            <Text style={styles.modalTitle}>Delete Supplier?</Text>
            <Text style={styles.modalDesc}>
              This will permanently delete this supplier account. This does not delete linked material stock logs.
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalBtn, styles.modalCancelBtn]}
                onPress={() => !deletingSupplier && setDeleteSupplierModal(false)}
                disabled={deletingSupplier}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, styles.modalDeleteBtn]}
                onPress={handleDeleteSupplier}
                disabled={deletingSupplier}
              >
                {deletingSupplier ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={styles.modalDeleteText}>Yes, Delete</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal 2: Record Payment */}
      <Modal
        visible={paymentModal}
        transparent
        animationType="slide"
        onRequestClose={() => !loggingPayment && handleClosePayment()}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={[styles.modalContent, styles.logModalContent]}>
            <View style={styles.logModalHeader}>
              <Text style={styles.logModalTitle}>
                {editingLog
                  ? paymentMode === "advance"
                    ? "Edit Advance Payment"
                    : "Edit Balance Payment"
                  : paymentMode === "advance"
                    ? "Pay Advance to Supplier"
                    : "Pay Supplier Balance"}
              </Text>
              <Pressable onPress={() => !loggingPayment && handleClosePayment()}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            {errorMsg ? (
              <View style={styles.modalError}>
                <MaterialIcons name="error-outline" size={16} color={colors.accent.danger} />
                <Text style={styles.modalErrorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 10 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {paymentMode === "balance" ? (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    backgroundColor: `${colors.accent.primary}10`,
                    borderWidth: 1,
                    borderColor: `${colors.accent.primary}30`,
                    borderRadius: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    marginBottom: 12,
                  }}
                >
                  <View>
                    <Text style={{ fontSize: 11, fontWeight: "600", color: colors.text.secondary }}>
                      Outstanding Owed
                    </Text>
                    <Text style={{ fontSize: 15, fontWeight: "800", color: colors.accent.danger }}>
                      {currencySymbol}{Math.max(0, balance).toFixed(2)}
                    </Text>
                  </View>
                  {!editingLog && balance > 0 ? (
                    <Pressable
                      style={({ pressed }) => [
                        {
                          backgroundColor: colors.accent.primary,
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 8,
                        },
                        pressed && styles.buttonPressed,
                      ]}
                      onPress={() => setPaymentAmt(Math.max(0, balance).toFixed(2))}
                      disabled={loggingPayment}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "700", color: "#ffffff" }}>Pay Full</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    backgroundColor: `${colors.accent.success}12`,
                    borderWidth: 1,
                    borderColor: `${colors.accent.success}35`,
                    borderRadius: 10,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    marginBottom: 12,
                  }}
                >
                  <MaterialIcons name="add-circle-outline" size={18} color={colors.accent.success} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: colors.accent.success }}>
                      Advance Payment
                    </Text>
                    <Text style={{ fontSize: 11, color: colors.text.secondary }}>
                      {balance < 0
                        ? `Current Advance Credit: ${currencySymbol}${Math.abs(balance).toFixed(2)}`
                        : "Credited to supplier for upcoming purchases"}
                    </Text>
                  </View>
                </View>
              )}

              <Text style={styles.modalInputLabel}>
                {paymentMode === "advance" ? `Advance Amount (${currencySymbol}) *` : `Amount to Pay (${currencySymbol}) *`}
              </Text>
              <TextInput
                style={styles.modalTextInput}
                value={paymentAmt}
                onChangeText={setPaymentAmt}
                placeholder={
                  editingLog
                    ? `Original: ${currencySymbol}${editingLog.amount}`
                    : paymentMode === "advance"
                      ? "Enter advance amount"
                      : `Max due: ${currencySymbol}${Math.max(0, balance).toFixed(2)}`
                }
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!loggingPayment}
              />

              <Text style={styles.modalInputLabel}>Payment Date</Text>
              <Pressable
                style={styles.datePickerBtn}
                onPress={() => !loggingPayment && setIsCalendarOpen(true)}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <MaterialIcons name="event" size={18} color={colors.accent.primary} />
                  <Text style={styles.datePickerBtnText}>
                    {paymentDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                  </Text>
                </View>
                <View style={styles.datePickerChangeChip}>
                  <MaterialIcons name="edit-calendar" size={13} color={colors.accent.primary} />
                  <Text style={styles.datePickerChangeChipText}>Change Date</Text>
                </View>
              </Pressable>

              <Text style={styles.modalInputLabel}>Transaction Notes / Ref ID</Text>
              <TextInput
                style={[styles.modalTextInput, styles.modalTextArea]}
                value={paymentNotes}
                onChangeText={setPaymentNotes}
                placeholder="e.g. Paid in Cash, Check #402, GPay transfer"
                placeholderTextColor={colors.text.muted}
                multiline
                numberOfLines={2}
                editable={!loggingPayment}
              />

              <Pressable
                style={({ pressed }) => [
                  styles.submitLogBtn,
                  paymentMode === "advance" && { backgroundColor: colors.accent.success },
                  pressed && styles.buttonPressed,
                  loggingPayment && styles.disabledBtn,
                ]}
                onPress={handleSavePayment}
                disabled={loggingPayment}
              >
                {loggingPayment ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={styles.submitLogBtnText}>
                    {editingLog
                      ? "Save Changes"
                      : paymentMode === "advance"
                        ? "Pay Advance"
                        : "Pay Balance"}
                  </Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Payment Calendar Modal */}
      <EasyCalendarModal
        visible={isCalendarOpen}
        date={paymentDate}
        onSelectDate={(d) => {
          setPaymentDate(d);
          setIsCalendarOpen(false);
        }}
        onClose={() => setIsCalendarOpen(false)}
        title="Select Payment Date"
      />

      {/* Modal 2.5: Edit Purchase */}
      <Modal
        visible={purchaseModal}
        transparent
        animationType="slide"
        onRequestClose={() => !loggingTx && handleClosePurchase()}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={[styles.modalContent, styles.logModalContent]}>
            <View style={styles.logModalHeader}>
              <Text style={styles.logModalTitle}>Edit Purchase (Stock In)</Text>
              <Pressable onPress={() => !loggingTx && handleClosePurchase()}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            {errorMsg ? (
              <View style={styles.modalError}>
                <MaterialIcons name="error-outline" size={16} color={colors.accent.danger} />
                <Text style={styles.modalErrorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 10 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={styles.modalInputLabel}>Quantity to Intake *</Text>
              <TextInput
                style={styles.modalTextInput}
                value={txQty}
                onChangeText={setTxQty}
                placeholder="e.g. 50"
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!loggingTx}
              />

              <Text style={styles.modalInputLabel}>Cost price per unit ({currencySymbol}) *</Text>
              <TextInput
                style={styles.modalTextInput}
                value={txCost}
                onChangeText={setTxCost}
                placeholder="e.g. 10.00"
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!loggingTx}
              />

              {/* Cost Calculations */}
              {txQty && txCost ? (
                <View style={styles.calcRow}>
                  <Text style={styles.calcLabel}>Total Cost: </Text>
                  <Text style={styles.calcVal}>{currencySymbol}{(Number(txQty) * Number(txCost)).toFixed(2)}</Text>
                </View>
              ) : null}

              {/* Amount Paid */}
              <Text style={styles.modalInputLabel}>Amount Paid ({currencySymbol})</Text>
              <TextInput
                style={styles.modalTextInput}
                value={txAmountPaid}
                onChangeText={setTxAmountPaid}
                placeholder={`Prefilled with full cost: ${currencySymbol}${(Number(txQty) * Number(txCost) || 0).toFixed(2)}`}
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!loggingTx}
              />

              <Text style={styles.modalInputLabel}>Purchase Notes</Text>
              <TextInput
                style={[styles.modalTextInput, styles.modalTextArea]}
                value={txNotes}
                onChangeText={setTxNotes}
                placeholder="e.g. Invoice #2034, batch order"
                placeholderTextColor={colors.text.muted}
                multiline
                numberOfLines={2}
                editable={!loggingTx}
              />

              <Pressable
                style={({ pressed }) => [styles.submitLogBtn, pressed && styles.buttonPressed, loggingTx && styles.disabledBtn]}
                onPress={handleSavePurchase}
                disabled={loggingTx}
              >
                {loggingTx ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={styles.submitLogBtnText}>Save Changes</Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>


      {/* Modal 2.6: Add Billed (+) */}
      <Modal
        visible={billedModal}
        transparent
        animationType="slide"
        onRequestClose={() => !loggingTx && handleCloseBilled()}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={[styles.modalContent, styles.logModalContent]}>
            <View style={styles.logModalHeader}>
              <Text style={styles.logModalTitle}>Add Billed (+Due)</Text>
              <Pressable onPress={() => !loggingTx && handleCloseBilled()}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            {errorMsg ? (
              <View style={styles.modalError}>
                <MaterialIcons name="error-outline" size={16} color={colors.accent.danger} />
                <Text style={styles.modalErrorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 10 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  backgroundColor: `${colors.accent.danger}12`,
                  borderWidth: 1,
                  borderColor: `${colors.accent.danger}35`,
                  borderRadius: 10,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  marginBottom: 12,
                }}
              >
                <MaterialIcons name="add-shopping-cart" size={18} color={colors.accent.danger} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: colors.accent.danger }}>
                    Direct Billed Entry (+Due)
                  </Text>
                  <Text style={{ fontSize: 11, color: colors.text.secondary }}>
                    Adds directly to Total Billed & Supplier Balance without changing stock
                  </Text>
                </View>
              </View>

              <Text style={styles.modalInputLabel}>Bill / Material Title</Text>
              <TextInput
                style={styles.modalTextInput}
                value={billedTitle}
                onChangeText={setBilledTitle}
                placeholder={supplier?.materialType ? `e.g. ${supplier.materialType} or Bill #102` : "e.g. Cement, Sand, Bill #102"}
                placeholderTextColor={colors.text.muted}
                editable={!loggingTx}
              />

              <Text style={styles.modalInputLabel}>Billed Amount ({currencySymbol}) *</Text>
              <TextInput
                style={styles.modalTextInput}
                value={billedAmt}
                onChangeText={setBilledAmt}
                placeholder="Enter total billed amount"
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!loggingTx}
              />

              <Text style={styles.modalInputLabel}>Paid Now ({currencySymbol}) (Optional)</Text>
              <TextInput
                style={styles.modalTextInput}
                value={billedPaidNow}
                onChangeText={setBilledPaidNow}
                placeholder="0 (leave blank for full credit)"
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!loggingTx}
              />

              <Text style={styles.modalInputLabel}>Bill Date</Text>
              <Pressable
                style={styles.datePickerBtn}
                onPress={() => !loggingTx && setIsBilledCalendarOpen(true)}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <MaterialIcons name="event" size={18} color={colors.accent.primary} />
                  <Text style={styles.datePickerBtnText}>
                    {billedDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                  </Text>
                </View>
                <View style={styles.datePickerChangeChip}>
                  <MaterialIcons name="edit-calendar" size={13} color={colors.accent.primary} />
                  <Text style={styles.datePickerChangeChipText}>Change Date</Text>
                </View>
              </Pressable>

              <Text style={styles.modalInputLabel}>Notes / Ref ID</Text>
              <TextInput
                style={[styles.modalTextInput, styles.modalTextArea]}
                value={billedNotes}
                onChangeText={setBilledNotes}
                placeholder="e.g. Invoice #405, lorry load"
                placeholderTextColor={colors.text.muted}
                multiline
                numberOfLines={2}
                editable={!loggingTx}
              />

              <Pressable
                style={({ pressed }) => [
                  styles.submitLogBtn,
                  { backgroundColor: colors.accent.danger },
                  pressed && styles.buttonPressed,
                  loggingTx && styles.disabledBtn,
                ]}
                onPress={handleSaveBilled}
                disabled={loggingTx}
              >
                {loggingTx ? (
                  <ActivityIndicator size="small" color="#ffffff" />
                ) : (
                  <Text style={[styles.submitLogBtnText, { color: "#ffffff" }]}>Add Billed (+)</Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Billed Date Calendar Modal */}
      <EasyCalendarModal
        visible={isBilledCalendarOpen}
        date={billedDate}
        onSelectDate={(d) => {
          setBilledDate(d);
          setIsBilledCalendarOpen(false);
        }}
        onClose={() => setIsBilledCalendarOpen(false)}
        title="Select Bill Date"
      />

      {/* Modal 3: Delete Log/Rollback Confirmation */}
      <Modal
        visible={deleteLogModal}
        transparent
        animationType="fade"
        onRequestClose={() => !deletingLog && setDeleteLogModal(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={styles.modalContent}>
            <MaterialIcons name="warning" size={40} color="#e11d48" style={{ marginBottom: 12 }} />
            <Text style={styles.modalTitle}>Delete Ledger Record?</Text>
            <Text style={styles.modalDesc}>
              This will remove this record and automatically recalculate/rollback the supplier balance. Stock will be restored if applicable.
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalBtn, styles.modalCancelBtn]}
                onPress={() => !deletingLog && setDeleteLogModal(false)}
                disabled={deletingLog}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, styles.modalDeleteBtn]}
                onPress={handleDeleteLog}
                disabled={deletingLog}
              >
                {deletingLog ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={styles.modalDeleteText}>Yes, Rollback</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal 4: Edit Outstanding Owed Balance */}
      <Modal
        visible={editBalanceModal}
        transparent
        animationType="slide"
        onRequestClose={() => !savingBalance && setEditBalanceModal(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={[styles.modalContent, styles.logModalContent]}>
            <View style={styles.logModalHeader}>
              <Text style={styles.logModalTitle}>Edit Outstanding Balance</Text>
              <Pressable onPress={() => !savingBalance && setEditBalanceModal(false)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            {errorMsg ? (
              <View style={styles.modalError}>
                <MaterialIcons name="error-outline" size={16} color={colors.accent.danger} />
                <Text style={styles.modalErrorText}>{errorMsg}</Text>
              </View>
            ) : null}

            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 10 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              <Text style={styles.modalInputLabel}>Balance Type</Text>
              <View style={{ flexDirection: "row", gap: 10, marginBottom: 16 }}>
                <Pressable
                  style={[
                    { flex: 1, height: 42, borderRadius: 10, borderWidth: 1.5, borderColor: colors.border.medium, justifyContent: "center", alignItems: "center" },
                    balanceType === "owed" && { borderColor: colors.accent.danger, backgroundColor: "#fef2f2" },
                  ]}
                  onPress={() => setBalanceType("owed")}
                  disabled={savingBalance}
                >
                  <Text style={{ fontWeight: "700", color: balanceType === "owed" ? colors.accent.danger : colors.text.muted, fontSize: 13 }}>
                    Debt Owed (Due)
                  </Text>
                </Pressable>

                <Pressable
                  style={[
                    { flex: 1, height: 42, borderRadius: 10, borderWidth: 1.5, borderColor: colors.border.medium, justifyContent: "center", alignItems: "center" },
                    balanceType === "advance" && { borderColor: colors.accent.success, backgroundColor: "#f0fdf4" },
                  ]}
                  onPress={() => setBalanceType("advance")}
                  disabled={savingBalance}
                >
                  <Text style={{ fontWeight: "700", color: balanceType === "advance" ? colors.accent.success : colors.text.muted, fontSize: 13 }}>
                    Advance Credit
                  </Text>
                </Pressable>
              </View>

              <Text style={styles.modalInputLabel}>Outstanding Amount ({currencySymbol}) *</Text>
              <TextInput
                style={styles.modalTextInput}
                value={newBalanceAmt}
                onChangeText={setNewBalanceAmt}
                placeholder="0.00"
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!savingBalance}
              />

              <Text style={styles.modalInputLabel}>Reason / Adjustment Note</Text>
              <TextInput
                style={[styles.modalTextInput, styles.modalTextArea]}
                value={adjustNotes}
                onChangeText={setAdjustNotes}
                placeholder="e.g. Initial balance correction, discount applied"
                placeholderTextColor={colors.text.muted}
                multiline
                numberOfLines={2}
                editable={!savingBalance}
              />

              <Pressable
                style={({ pressed }) => [styles.submitLogBtn, pressed && styles.buttonPressed, savingBalance && styles.disabledBtn]}
                onPress={handleSaveBalance}
                disabled={savingBalance}
              >
                {savingBalance ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={styles.submitLogBtnText}>Save Balance Changes</Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal 5: Account Statement Export & Share */}
      <Modal
        visible={exportModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !exportingAction && setExportModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={[styles.modalContent, { maxWidth: 440, alignItems: "stretch" }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                <MaterialIcons name="receipt-long" size={22} color={colors.accent.primary} />
                <Text style={[styles.modalTitle, { marginBottom: 0 }]} numberOfLines={1}>
                  Supplier Statement
                </Text>
              </View>
              <Pressable onPress={() => !exportingAction && setExportModalVisible(false)} style={{ padding: 4 }}>
                <MaterialIcons name="close" size={20} color={colors.text.muted} />
              </Pressable>
            </View>

            <View style={styles.exportStmtSummaryBox}>
              <Text style={styles.exportStmtItemTitle}>
                {supplier.name} • {statementPeriodLabel}
              </Text>
              <View style={styles.exportStmtStatsRow}>
                <View style={styles.exportStmtStatCell}>
                  <Text style={styles.exportStmtStatLbl}>Opening</Text>
                  <Text style={styles.exportStmtStatVal}>
                    {formatStmtMoney(stmtSummary.openingBalance, currencySymbol)}
                  </Text>
                </View>
                <View style={styles.exportStmtStatCell}>
                  <Text style={styles.exportStmtStatLbl}>Billed (+)</Text>
                  <Text style={[styles.exportStmtStatVal, { color: "#dc2626" }]}>
                    +{formatStmtMoney(stmtSummary.totalCredit, currencySymbol)}
                  </Text>
                </View>
                <View style={styles.exportStmtStatCell}>
                  <Text style={styles.exportStmtStatLbl}>Paid (-)</Text>
                  <Text style={[styles.exportStmtStatVal, { color: "#059669" }]}>
                    -{formatStmtMoney(stmtSummary.totalDebit, currencySymbol)}
                  </Text>
                </View>
                <View style={styles.exportStmtStatCell}>
                  <Text style={styles.exportStmtStatLbl}>Closing</Text>
                  <Text style={[styles.exportStmtStatVal, { color: colors.accent.primary }]}>
                    {formatStmtMoney(stmtSummary.closingBalance, currencySymbol)} {formatStmtBalSuffix(stmtSummary.closingBalance)}
                  </Text>
                </View>
              </View>
            </View>

            <View style={{ gap: 10, marginTop: 6 }}>
              <Pressable
                style={({ pressed }) => [
                  styles.exportOptionBtn,
                  { backgroundColor: "#eff6ff", borderColor: "#bfdbfe" },
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => handleRunStatementExport("pdf")}
                disabled={Boolean(exportingAction)}
              >
                <View style={[styles.exportOptionIcon, { backgroundColor: "#2563eb" }]}>
                  {exportingAction === "pdf" ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <MaterialIcons name="picture-as-pdf" size={18} color="#ffffff" />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.exportOptionTitle, { color: "#1e3a8a" }]}>Export PDF Statement</Text>
                  <Text style={styles.exportOptionSub}>Formal A4 ledger with running balance</Text>
                </View>
                <MaterialIcons name="chevron-right" size={20} color="#2563eb" />
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.exportOptionBtn,
                  { backgroundColor: "#ecfdf5", borderColor: "#a7f3d0" },
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => handleRunStatementExport("csv")}
                disabled={Boolean(exportingAction)}
              >
                <View style={[styles.exportOptionIcon, { backgroundColor: "#059669" }]}>
                  {exportingAction === "csv" ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <MaterialIcons name="table-view" size={18} color="#ffffff" />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.exportOptionTitle, { color: "#065f46" }]}>Export Excel / CSV</Text>
                  <Text style={styles.exportOptionSub}>Spreadsheet-ready columns &amp; summary</Text>
                </View>
                <MaterialIcons name="chevron-right" size={20} color="#059669" />
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.exportOptionBtn,
                  { backgroundColor: "#f0fdfa", borderColor: "#99f6e4" },
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => handleRunStatementExport("text")}
                disabled={Boolean(exportingAction)}
              >
                <View style={[styles.exportOptionIcon, { backgroundColor: "#0d9488" }]}>
                  {exportingAction === "text" ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <MaterialIcons name="share" size={18} color="#ffffff" />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.exportOptionTitle, { color: "#134e4a" }]}>Share via WhatsApp / Text</Text>
                  <Text style={styles.exportOptionSub}>Send statement summary &amp; entries</Text>
                </View>
                <MaterialIcons name="chevron-right" size={20} color="#0d9488" />
              </Pressable>

              <Pressable
                style={({ pressed }) => [
                  styles.exportOptionBtn,
                  { backgroundColor: colors.bg.primary, borderColor: colors.border.medium },
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => handleRunStatementExport("print")}
                disabled={Boolean(exportingAction)}
              >
                <View style={[styles.exportOptionIcon, { backgroundColor: "#475569" }]}>
                  {exportingAction === "print" ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <MaterialIcons name="print" size={18} color="#ffffff" />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.exportOptionTitle, { color: colors.text.primary }]}>Print Statement</Text>
                  <Text style={styles.exportOptionSub}>Send directly to system printer</Text>
                </View>
                <MaterialIcons name="chevron-right" size={20} color={colors.text.muted} />
              </Pressable>
            </View>

            <View style={[styles.modalActions, { marginTop: 16 }]}>
              <Pressable
                style={[styles.modalBtn, styles.modalCancelBtn]}
                onPress={() => !exportingAction && setExportModalVisible(false)}
                disabled={Boolean(exportingAction)}
              >
                <Text style={styles.modalCancelText}>Close</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Statement Custom Range Calendar Modal */}
      <EasyCalendarModal
        visible={isStmtCalendarOpen}
        date={stmtCalendarMode === "start" ? (stmtStartDate || new Date()) : (stmtEndDate || new Date())}
        onSelectDate={(selectedDate) => {
          if (stmtCalendarMode === "start") {
            setStmtStartDate(selectedDate);
          } else {
            setStmtEndDate(selectedDate);
          }
          setIsStmtCalendarOpen(false);
        }}
        onClose={() => setIsStmtCalendarOpen(false)}
        title={stmtCalendarMode === "start" ? "Select Start Date" : "Select End Date"}
      />
    </ScrollView>
  );
}

export default function DetailsRoute() {
  return (
    <ProtectedRoute>
      <SupplierDetailsScreen />
    </ProtectedRoute>
  );
}

const getStyles = (theme) => {
  const { colors, spacing, radius, shadows } = theme;
  return StyleSheet.create({
    container: {
      padding: 16,
      backgroundColor: colors.bg.card,
      flexGrow: 1,
    },
    errorContainer: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
      padding: 24,
      minHeight: 300,
    },
    errorTitle: {
      fontSize: 20,
      fontWeight: "700",
      color: colors.text.primary,
      marginTop: 12,
      marginBottom: 6,
    },
    errorDesc: {
      fontSize: 14,
      color: colors.text.muted,
      textAlign: "center",
      marginBottom: 20,
    },
    backLink: {
      paddingVertical: 10,
      paddingHorizontal: 20,
      backgroundColor: colors.accent.primary,
      borderRadius: 10,
    },
    backLinkText: {
      color: colors.bg.card,
      fontWeight: "700",
    },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 20,
    },
    backButton: {
      flexDirection: "row",
      alignItems: "center",
    },
    backText: {
      fontSize: 15,
      fontWeight: "600",
      color: colors.text.secondary,
      marginLeft: 6,
    },
    headerActions: {
      flexDirection: "row",
      gap: 8,
    },
    actionButton: {
      width: 38,
      height: 38,
      borderRadius: 19,
      justifyContent: "center",
      alignItems: "center",
      borderWidth: 1.5,
    },
    editAction: {
      backgroundColor: "#6C5CE720",
      borderColor: "#6C5CE740",
    },
    deleteAction: {
      backgroundColor: "#fff5f5",
      borderColor: "#fecaca",
    },
    buttonPressed: {
      opacity: 0.75,
    },
    profileCard: {
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 16,
      padding: 16,
      marginBottom: 20,
      shadowColor: colors.text.primary,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.04,
      shadowRadius: 10,
      elevation: 2,
    },
    profileHeader: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 16,
    },
    avatarCircle: {
      width: 54,
      height: 54,
      borderRadius: 27,
      backgroundColor: "#6C5CE720",
      justifyContent: "center",
      alignItems: "center",
    },
    avatarText: {
      color: "#0284c7",
      fontSize: 20,
      fontWeight: "700",
    },
    profileDetails: {
      marginLeft: 14,
      flex: 1,
    },
    companyTitle: {
      fontSize: 18,
      fontWeight: "800",
      color: colors.text.primary,
      marginBottom: 4,
    },
    agentSubText: {
      fontSize: 12,
      color: colors.text.muted,
      fontWeight: "500",
    },
    divider: {
      height: 1,
      backgroundColor: colors.border.subtle,
      marginBottom: 14,
    },
    detailsRow: {
      gap: 10,
    },
    detailItem: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    detailItemText: {
      fontSize: 13,
      color: colors.text.secondary,
      fontWeight: "500",
      flex: 1,
    },
    notesWrapper: {
      marginTop: 14,
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
      paddingTop: 12,
    },
    notesTitle: {
      fontSize: 11,
      fontWeight: "700",
      textTransform: "uppercase",
      color: colors.text.muted,
      letterSpacing: 0.5,
      marginBottom: 6,
    },
    notesText: {
      fontSize: 13,
      color: colors.text.secondary,
      lineHeight: 18,
    },
    balanceSection: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 16,
      padding: 16,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 24,
    },
    balanceInfo: {
      flex: 1,
    },
    balanceLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
      letterSpacing: 0.5,
      marginBottom: 4,
    },
    balanceValue: {
      fontSize: 22,
      fontWeight: "800",
      marginBottom: 4,
    },
    debtText: {
      color: colors.accent.danger,
    },
    clearText: {
      color: "#16a34a",
    },
    balanceSub: {
      fontSize: 10,
      color: colors.text.muted,
      fontWeight: "500",
    },
    recordPaymentBtn: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.accent.success,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 10,
      gap: 6,
    },
    recordPaymentBtnText: {
      color: colors.bg.card,
      fontWeight: "700",
      fontSize: 13,
    },
    sectionTitle: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
      letterSpacing: 0.8,
      marginBottom: 12,
      marginLeft: 4,
    },
    ledgerContainer: {
      gap: 12,
      paddingBottom: 30,
    },
    emptyLedgerCard: {
      padding: 24,
      alignItems: "center",
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: colors.border.medium,
      borderRadius: 12,
      backgroundColor: "#fafafa",
    },
    emptyLedgerTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.muted,
      marginTop: 8,
      marginBottom: 2,
    },
    emptyLedgerDesc: {
      fontSize: 12,
      color: colors.text.muted,
      textAlign: "center",
    },
    ledgerItem: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
      backgroundColor: colors.bg.card,
    },
    ledgerItemLeft: {
      flexDirection: "row",
      gap: 10,
      flex: 1,
    },
    ledgerIndicatorCircle: {
      width: 28,
      height: 28,
      borderRadius: 14,
      justifyContent: "center",
      alignItems: "center",
      marginTop: 2,
    },
    ledgerItemTitle: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.primary,
    },
    ledgerItemDate: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 2,
      marginBottom: 6,
    },
    ledgerValues: {
      backgroundColor: colors.bg.primary,
      padding: 8,
      borderRadius: 6,
      gap: 2,
    },
    ledgerValText: {
      fontSize: 11,
      color: colors.text.secondary,
      fontWeight: "500",
    },
    ledgerNotes: {
      fontSize: 11,
      color: colors.text.muted,
      backgroundColor: colors.bg.primary,
      padding: 6,
      borderRadius: 6,
      marginTop: 6,
      lineHeight: 14,
    },
    deleteLogBtn: {
      padding: 6,
    },
    modalBg: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.55)",
      justifyContent: "center",
      alignItems: "center",
      padding: 16,
    },
    modalContent: {
      backgroundColor: colors.bg.card,
      borderRadius: 16,
      padding: 20,
      width: "92%",
      maxWidth: 400,
      maxHeight: "88%",
      alignItems: "center",
      shadowColor: colors.text.primary,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.1,
      shadowRadius: 15,
      elevation: 5,
    },
    logModalContent: {
      maxWidth: 440,
      alignItems: "stretch",
    },
    logModalHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 16,
    },
    logModalTitle: {
      fontSize: 16,
      fontWeight: "800",
      color: colors.text.primary,
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: "800",
      color: colors.text.primary,
      marginBottom: 8,
    },
    modalDesc: {
      fontSize: 13,
      color: colors.text.muted,
      textAlign: "center",
      lineHeight: 18,
      marginBottom: 20,
    },
    modalActions: {
      flexDirection: "row",
      gap: 10,
      width: "100%",
    },
    modalBtn: {
      flex: 1,
      height: 40,
      borderRadius: 8,
      justifyContent: "center",
      alignItems: "center",
    },
    modalCancelBtn: {
      borderWidth: 1.5,
      borderColor: colors.border.medium,
      backgroundColor: colors.bg.card,
    },
    modalDeleteBtn: {
      backgroundColor: colors.accent.danger,
    },
    modalCancelText: {
      color: colors.text.muted,
      fontWeight: "700",
    },
    modalDeleteText: {
      color: colors.bg.card,
      fontWeight: "700",
    },
    modalError: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#fef2f2",
      borderWidth: 1,
      borderColor: "#fca5a5",
      borderRadius: 8,
      padding: 8,
      gap: 6,
      marginBottom: 12,
    },
    modalErrorText: {
      color: "#b91c1c",
      fontSize: 12,
      fontWeight: "600",
      flex: 1,
    },
    modalInputLabel: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.secondary,
      textTransform: "uppercase",
      marginBottom: 6,
      marginTop: 8,
    },
    modalTextInput: {
      backgroundColor: colors.bg.card,
      borderWidth: 1.5,
      borderColor: colors.border.medium,
      borderRadius: 8,
      paddingHorizontal: 10,
      height: 40,
      fontSize: 14,
      color: colors.text.primary,
      marginBottom: 10,
    },
    datePickerBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.bg.card,
      borderWidth: 1.5,
      borderColor: colors.border.medium,
      borderRadius: 8,
      paddingHorizontal: 10,
      height: 40,
      marginBottom: 10,
    },
    datePickerBtnText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.text.primary,
    },
    datePickerChangeChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: `${colors.accent.primary}15`,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    datePickerChangeChipText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    modalTextArea: {
      height: 60,
      paddingVertical: 8,
    },
    submitLogBtn: {
      backgroundColor: colors.accent.success,
      height: 44,
      borderRadius: 8,
      justifyContent: "center",
      alignItems: "center",
      marginTop: 10,
    },
    submitLogBtnText: {
      color: colors.bg.card,
      fontWeight: "700",
      fontSize: 14,
    },
    disabledBtn: {
      opacity: 0.6,
    },
    statusBadge: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
    },
    statusBadgeActive: {
      backgroundColor: "#ecfdf5",
    },
    statusBadgeInactive: {
      backgroundColor: colors.border.subtle,
    },
    statusBadgeText: {
      fontSize: 9,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    statusBadgeTextActive: {
      color: "#059669",
    },
    statusBadgeTextInactive: {
      color: colors.text.muted,
    },
    suppliedSection: {
      marginTop: 14,
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
      paddingTop: 12,
    },
    suppliedTagsGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginTop: 6,
    },
    suppliedBadge: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#fffbeb",
      borderWidth: 1,
      borderColor: "#fde68a",
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
      gap: 4,
    },
    suppliedBadgeText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.accent.warning,
    },
    metricsGrid: {
      flexDirection: "row",
      gap: 10,
      marginBottom: 16,
    },
    metricCardItem: {
      flex: 1,
      backgroundColor: colors.bg.primary,
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
    },
    metricCardLabel: {
      fontSize: 9,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
      marginBottom: 4,
    },
    metricCardVal: {
      fontSize: 14,
      fontWeight: "800",
      color: colors.text.primary,
    },
    recordPaymentBtnFull: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.accent.success,
      height: 44,
      borderRadius: 10,
      marginBottom: 24,
    },
    recordPaymentBtnTextFull: {
      color: colors.bg.card,
      fontWeight: "700",
      fontSize: 14,
    },
    logsContainer: {
      gap: 12,
      marginBottom: 24,
    },
    emptyLogsCard: {
      backgroundColor: colors.bg.card,
      borderWidth: 1.5,
      borderColor: colors.border.medium,
      borderRadius: 12,
      padding: 20,
      alignItems: "center",
      justifyContent: "center",
    },
    emptyLogsTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.secondary,
      marginTop: 8,
      marginBottom: 2,
    },
    emptyLogsDesc: {
      fontSize: 12,
      color: colors.text.muted,
      textAlign: "center",
    },
    logItem: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
      backgroundColor: colors.bg.card,
    },
    logItemLeft: {
      flexDirection: "row",
      gap: 10,
      flex: 1,
    },
    logIndicatorCircle: {
      width: 28,
      height: 28,
      borderRadius: 14,
      justifyContent: "center",
      alignItems: "center",
      marginTop: 2,
    },
    logItemTitle: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.primary,
    },
    logQtyText: {
      fontSize: 13,
      fontWeight: "800",
    },
    logItemDate: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 2,
    },
    logItemCostText: {
      fontSize: 11,
      color: colors.text.secondary,
      fontWeight: "600",
      marginTop: 4,
    },
    logItemNotes: {
      fontSize: 11,
      color: colors.text.muted,
      backgroundColor: colors.bg.primary,
      padding: 6,
      borderRadius: 6,
      marginTop: 6,
      lineHeight: 15,
    },
    stmtHeaderRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 10,
      gap: 8,
    },
    stmtExportBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.accent.primary + "12",
      borderWidth: 1,
      borderColor: colors.accent.primary + "35",
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    stmtExportBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    stmtSummaryGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 10,
    },
    stmtSummaryCard: {
      flexBasis: "48%",
      flexGrow: 1,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 10,
      padding: 10,
      gap: 2,
    },
    stmtSummaryLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.text.muted,
      letterSpacing: 0.3,
    },
    stmtSummaryValue: {
      fontSize: 16,
      fontWeight: "800",
      color: colors.text.primary,
    },
    stmtSummarySub: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    stmtValueStrip: {
      flexDirection: "row",
      flexWrap: "wrap",
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 10,
      justifyContent: "space-between",
      marginBottom: 12,
    },
    stmtValueStripItem: {
      flexDirection: "column",
      gap: 1,
    },
    stmtValueStripLabel: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.text.muted,
    },
    stmtValueStripVal: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.text.primary,
    },
    stmtFilterContainer: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 10,
      marginBottom: 12,
      gap: 6,
    },
    stmtSearchBox: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 8,
      paddingHorizontal: 10,
      height: 34,
      gap: 6,
    },
    stmtSearchInput: {
      flex: 1,
      fontSize: 12,
      color: colors.text.primary,
      paddingVertical: 0,
    },
    stmtFilterChip: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 14,
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    stmtFilterChipText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    stmtModeSwitcher: {
      flexDirection: "row",
      backgroundColor: colors.bg.card,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      padding: 2,
    },
    stmtModeBtn: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 6,
    },
    stmtModeBtnActive: {
      backgroundColor: colors.accent.primary,
    },
    stmtModeBtnText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    stmtModeBtnTextActive: {
      color: "#ffffff",
      fontWeight: "700",
    },
    stmtDirChip: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    stmtDirChipText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.muted,
    },
    stmtSortBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 4,
    },
    stmtSortBtnText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    stmtResetFiltersBtn: {
      marginTop: 10,
      backgroundColor: colors.accent.primary + "15",
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 8,
    },
    stmtResetFiltersBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    stmtTableWrapper: {
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      overflow: "hidden",
      marginBottom: 24,
    },
    stmtTableHeader: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.bg.primary,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.medium,
      paddingVertical: 8,
      paddingHorizontal: 8,
    },
    stmtTh: {
      fontSize: 10,
      fontWeight: "800",
      color: colors.text.secondary,
      textTransform: "uppercase",
      letterSpacing: 0.3,
    },
    stmtThRight: {
      textAlign: "right",
    },
    stmtRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      paddingVertical: 9,
      paddingHorizontal: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    stmtRowEven: {
      backgroundColor: colors.bg.primary + "60",
    },
    stmtColDate: {
      width: 46,
      paddingRight: 4,
    },
    stmtColPart: {
      flex: 1,
      paddingRight: 6,
      gap: 2,
    },
    stmtColAmt: {
      width: 54,
      alignItems: "flex-end",
      paddingRight: 4,
    },
    stmtColBal: {
      width: 54,
      alignItems: "flex-end",
    },
    stmtDateDay: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.primary,
    },
    stmtDateTime: {
      fontSize: 9,
      color: colors.text.muted,
      marginTop: 1,
    },
    stmtTypePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 5,
      alignSelf: "flex-start",
      maxWidth: "70%",
    },
    stmtTypePillDot: {
      width: 5,
      height: 5,
      borderRadius: 3,
    },
    stmtTypePillText: {
      fontSize: 9.5,
      fontWeight: "700",
    },
    stmtInlineActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    stmtInlineBtn: {
      padding: 3,
      borderRadius: 4,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    stmtPartTitle: {
      fontSize: 11.5,
      fontWeight: "700",
      color: colors.text.primary,
      marginTop: 1,
    },
    stmtPartMeta: {
      fontSize: 10,
      color: colors.text.secondary,
    },
    stmtPartNotes: {
      fontSize: 10,
      color: colors.text.muted,
      fontStyle: "italic",
    },
    stmtAmtText: {
      fontSize: 11,
      fontWeight: "700",
    },
    stmtBalText: {
      fontSize: 11.5,
      fontWeight: "800",
    },
    stmtBalTag: {
      fontSize: 9,
      fontWeight: "700",
    },
    exportStmtSummaryBox: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 10,
      padding: 12,
      marginVertical: 8,
      gap: 8,
    },
    exportStmtItemTitle: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.primary,
    },
    exportStmtStatsRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      gap: 8,
    },
    exportStmtStatCell: {
      flex: 1,
    },
    exportStmtStatLbl: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.text.muted,
    },
    exportStmtStatVal: {
      fontSize: 12,
      fontWeight: "800",
      color: colors.text.primary,
      marginTop: 1,
    },
    exportOptionBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
    },
    exportOptionIcon: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    exportOptionTitle: {
      fontSize: 13,
      fontWeight: "700",
    },
    exportOptionSub: {
      fontSize: 11,
      color: colors.text.muted,
      marginTop: 1,
    },
  });
};
import { MaterialIcons } from "@expo/vector-icons";
import LowStockConsumptionWarning from "../../../src/components/LowStockConsumptionWarning";
import { useLocalSearchParams, useRouter } from "expo-router";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import React, { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { db, normalizeDateValue } from "../../../src/config/firebase";
import {
  exportRawMaterialStatementCsv,
  exportRawMaterialStatementPdf,
  printRawMaterialStatement,
  shareRawMaterialStatementText,
} from "../../../src/services/sharing/rawMaterialStatementService";
import { roundCurrency } from "../../../utils/currency";
import {
  buildPresentedDatesSet,
  computeMaterialAveragePurchaseDays,
  computeMaterialLastPurchaseInterval,
} from "../../../utils/rawMaterialIntervals";
import {
  buildRawMaterialStatement,
  filterRawMaterialStatement,
} from "../../../utils/rawMaterialStatement";
import { useResponsive } from "../../../utils/responsive";
import BackButton from "../../../src/components/BackButton";
import EasyCalendarModal from "../../../src/components/EasyCalendarModal";
import ProtectedRoute from "../../../src/components/ProtectedRoute";
import { ItemContext } from "../../../src/context/ItemContext";
import { RawMaterialContext } from "../../../src/context/RawMaterialContext";
import { RawMaterialSupplierContext } from "../../../src/context/RawMaterialSupplierContext";
import { useTheme } from "../../../src/context/ThemeContext";
import { UserContext } from "../../../src/context/UserContext";

const MaterialStatementRow = React.memo(function MaterialStatementRow({
  entry,
  unitSuffix,
  currencySymbol,
  styles,
  colors,
  onEdit,
  onDelete,
}) {
  const isOpening = entry.type === "opening";
  const isPurchase = entry.type === "purchase";
  const isConsumption = entry.type === "consumption";
  const isSale = entry.type === "sale";
  const isIn = entry.stockDelta > 0;
  const isOut = entry.stockDelta < 0;

  const dateStr = entry.date
    ? entry.date.toLocaleDateString("en-IN", { day: "2-digit", month: "2-digit", year: "2-digit" })
    : "N/A";
  const timeStr = entry.date
    ? entry.date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "";

  return (
    <View style={styles.statementItemContainer}>
      <View style={[styles.statementRow, isOpening && { opacity: 0.9 }]}>
        {/* Date & Time */}
        <View style={{ flex: 1.35, paddingRight: 4 }}>
          {isOpening ? (
            <Text style={{ fontSize: 10.5, fontWeight: "700", color: colors.accent.primary }}>
              Opening
            </Text>
          ) : (
            <Text style={styles.stmtDateText} numberOfLines={1}>
              {dateStr}
            </Text>
          )}
          {!isOpening && timeStr ? (
            <Text style={styles.stmtTimeText} numberOfLines={1}>
              {timeStr}
            </Text>
          ) : null}
        </View>

        {/* Particulars / Supplier / Notes */}
        <View style={{ flex: 2.35, paddingRight: 4 }}>
          <Text style={styles.stmtParticularsTitle} numberOfLines={2}>
            {entry.label}
          </Text>
          {entry.supplierName ? (
            <Text style={styles.stmtSupplierTag} numberOfLines={1}>
              Supplier: {entry.supplierName}
            </Text>
          ) : null}
          {isPurchase && entry.costPerUnit > 0 ? (
            <Text style={styles.stmtSubMeta} numberOfLines={1}>
              @{currencySymbol}{Number(entry.costPerUnit).toFixed(2)}/{unitSuffix}
              {entry.remainingBalance > 0
                ? ` • Due ${currencySymbol}${Number(entry.remainingBalance).toFixed(0)}`
                : " • Paid"}
            </Text>
          ) : null}
          {entry.notes ? (
            <Text style={styles.stmtNotesText} numberOfLines={2}>
              {entry.notes}
            </Text>
          ) : null}
          {entry.editable && entry.originalLog ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 4 }}>
              <Pressable
                style={({ pressed }) => [styles.stmtInlineActionBtn, pressed && styles.buttonPressed]}
                onPress={() => onEdit(entry.originalLog)}
                hitSlop={6}
              >
                <MaterialIcons name="edit" size={13} color={colors.accent.primary} />
                <Text style={[styles.stmtInlineActionText, { color: colors.accent.primary }]}>Edit</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.stmtInlineActionBtn, pressed && styles.buttonPressed]}
                onPress={() => onDelete(entry.originalLog.id)}
                hitSlop={6}
              >
                <MaterialIcons name="delete-outline" size={13} color={colors.accent.danger} />
                <Text style={[styles.stmtInlineActionText, { color: colors.accent.danger }]}>Delete</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* In / Out Qty */}
        <View style={{ flex: 1.15, alignItems: "flex-end", paddingRight: 4 }}>
          {isOpening ? (
            <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.muted }}>
              {entry.runningStock}
            </Text>
          ) : (
            <Text
              style={[
                styles.stmtQtyText,
                { color: isIn ? "#059669" : isOut ? "#dc2626" : colors.text.secondary },
              ]}
              numberOfLines={1}
            >
              {isIn ? `+${entry.inQty}` : isOut ? `-${entry.outQty}` : "0"}
            </Text>
          )}
          <Text style={styles.stmtUnitMini} numberOfLines={1}>
            {unitSuffix}
          </Text>
        </View>

        {/* Value / Cost */}
        <View style={{ flex: 1.25, alignItems: "flex-end", paddingRight: 4 }}>
          <Text
            style={[
              styles.stmtCostText,
              {
                color: isPurchase
                  ? colors.text.primary
                  : isSale
                    ? "#2563eb"
                    : isConsumption
                      ? colors.text.muted
                      : colors.text.muted,
              },
            ]}
            numberOfLines={1}
          >
            {isPurchase || (isSale && Number(entry.totalCost || 0) > 0)
              ? `${currencySymbol}${Number(entry.totalCost || 0).toLocaleString("en-IN")}`
              : "—"}
          </Text>
        </View>

        {/* Running Stock Balance */}
        <View style={{ flex: 1.2, alignItems: "flex-end" }}>
          <Text style={styles.stmtRunningBalText} numberOfLines={1}>
            {entry.runningStock}
          </Text>
          <Text style={styles.stmtUnitMini} numberOfLines={1}>
            {unitSuffix}
          </Text>
        </View>
      </View>
    </View>
  );
});

const MaterialDailySummaryRow = React.memo(function MaterialDailySummaryRow({
  row,
  unitSuffix,
  currencySymbol,
  styles,
  colors,
}) {
  return (
    <View style={styles.statementItemContainer}>
      <View style={styles.statementRow}>
        <View style={{ flex: 1.8, paddingRight: 4 }}>
          <Text style={styles.stmtDateText} numberOfLines={1}>
            {row.formattedDate}
          </Text>
          <Text style={styles.stmtTimeText}>
            {row.entryCount} {row.entryCount === 1 ? "entry" : "entries"}
          </Text>
        </View>
        <Text
          style={[
            styles.stmtQtyText,
            { flex: 1.1, textAlign: "right", paddingRight: 4, color: row.inQty > 0 ? "#059669" : colors.text.muted },
          ]}
          numberOfLines={1}
        >
          {row.inQty > 0 ? `+${row.inQty}` : "—"}
        </Text>
        <Text
          style={[
            styles.stmtQtyText,
            { flex: 1.1, textAlign: "right", paddingRight: 4, color: row.outQty > 0 ? "#dc2626" : colors.text.muted },
          ]}
          numberOfLines={1}
        >
          {row.outQty > 0 ? `-${row.outQty}` : "—"}
        </Text>
        <Text
          style={[styles.stmtCostText, { flex: 1.5, textAlign: "right", paddingRight: 4 }]}
          numberOfLines={1}
        >
          {row.purchaseCost > 0 ? `${currencySymbol}${row.purchaseCost.toLocaleString("en-IN")}` : "—"}
        </Text>
        <View style={{ flex: 1.3, alignItems: "flex-end" }}>
          <Text style={styles.stmtRunningBalText} numberOfLines={1}>
            {row.closingStock}
          </Text>
          <Text style={styles.stmtUnitMini} numberOfLines={1}>
            {unitSuffix}
          </Text>
        </View>
      </View>
    </View>
  );
});

function RawMaterialDetailsScreen() {
  const { theme } = useTheme();
  const { colors, spacing, radius, shadows } = theme;
  const { insets, kavBehavior, hp, scrollBottomPadding, currencyKpiTextProps } = useResponsive();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const router = useRouter();
  const { id } = useLocalSearchParams();

  const { items, deleteItem } = useContext(ItemContext);
  const { logs, addTransaction, deleteTransaction, updateTransaction } = useContext(RawMaterialContext);
  const { profile } = useContext(UserContext);
  const { suppliers } = useContext(RawMaterialSupplierContext);

  const currencySymbol = profile?.currency || "$";

  // Modal visibility states
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [txAmountPaid, setTxAmountPaid] = useState("");
  const [showSupplierDropdown, setShowSupplierDropdown] = useState(false);
  const [deleteMaterialModal, setDeleteMaterialModal] = useState(false);
  const [purchaseModal, setPurchaseModal] = useState(false);
  const [consumptionModal, setConsumptionModal] = useState(false);
  const [deleteLogModal, setDeleteLogModal] = useState(false);

  // Form states for Logging Transactions
  const [txQty, setTxQty] = useState("");
  const [txCost, setTxCost] = useState("");
  const [txNotes, setTxNotes] = useState("");
  const [txDate, setTxDate] = useState(new Date());
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [activeLogId, setActiveLogId] = useState(null);
  const [editingLog, setEditingLog] = useState(null);

  // Operation loading states
  const [deletingMaterial, setDeletingMaterial] = useState(false);
  const [loggingTx, setLoggingTx] = useState(false);
  const [deletingLog, setDeletingLog] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Raw Material Account Statement states
  const [itemStockLogs, setItemStockLogs] = useState([]);
  const [stmtDatePreset, setStmtDatePreset] = useState("all");
  const [stmtStartDate, setStmtStartDate] = useState(null);
  const [stmtEndDate, setStmtEndDate] = useState(null);
  const [isStmtCalendarOpen, setIsStmtCalendarOpen] = useState(false);
  const [stmtCalendarMode, setStmtCalendarMode] = useState("start");
  const [stmtTypeFilter, setStmtTypeFilter] = useState("all");
  const [stmtSearchQuery, setStmtSearchQuery] = useState("");
  const [stmtViewMode, setStmtViewMode] = useState("all"); // "all" | "daily"
  const [stmtSortOrder, setStmtSortOrder] = useState("desc"); // "desc" | "asc"
  const [exportModalVisible, setExportModalVisible] = useState(false);
  const [exportingAction, setExportingAction] = useState(null);

  // Worker Attendance listener to calculate actual working/presented days
  const [workerAttendance, setWorkerAttendance] = useState([]);

  useEffect(() => {
    const attCol = collection(db, "workerAttendance");
    const unsubscribe = onSnapshot(
      attCol,
      (snapshot) => {
        const records = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
          createdAt: normalizeDateValue(d.data().createdAt),
        }));
        setWorkerAttendance(records);
      },
      (error) => {
        console.error("Worker attendance listener error in RawMaterialDetails:", error);
      }
    );
    return () => unsubscribe();
  }, []);

  // Set of calendar dates (YYYY-MM-DD) where at least one worker was present (excluding absent-only days)
  const presentedDates = useMemo(
    () => buildPresentedDatesSet(workerAttendance),
    [workerAttendance]
  );

  // Find material details
  const material = useMemo(() => (items || []).find((itm) => itm.id === id), [items, id]);

  // Subscribe to item_stock_logs for initial registration & manual adjustments
  useEffect(() => {
    if (!material?.id) {
      setItemStockLogs([]);
      return;
    }
    const q = query(collection(db, "item_stock_logs"), where("itemId", "==", material.id));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        setItemStockLogs(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => {
        console.warn("item_stock_logs listener error in RawMaterialDetails:", err);
      }
    );
    return () => unsubscribe();
  }, [material?.id]);

  // Filter logs for this specific material
  const materialLogs = useMemo(() => {
    if (!material?.id) return [];
    return (logs || []).filter((log) => log.materialId === material.id);
  }, [logs, material?.id]);

  const currentStock = Number(material?.openingStock !== undefined ? material.openingStock : (material?.stock || 0));
  const reorderThreshold = Number(material?.reorderLevel !== undefined ? material.reorderLevel : 5);
  const unitSuffix = material?.rateType || "unit";

  // Build chronological Raw Material Account Statement with running stock balance
  const chronologicalStatement = useMemo(
    () =>
      buildRawMaterialStatement({
        material,
        materialLogs,
        itemStockLogs,
      }),
    [material, materialLogs, itemStockLogs]
  );

  const {
    filteredChronological,
    summary: stmtSummary,
    dailySummaries,
  } = useMemo(
    () =>
      filterRawMaterialStatement({
        chronologicalEntries: chronologicalStatement,
        currentStock,
        datePreset: stmtDatePreset,
        customStart: stmtStartDate,
        customEnd: stmtEndDate,
        typeFilter: stmtTypeFilter,
        searchQuery: stmtSearchQuery,
      }),
    [
      chronologicalStatement,
      currentStock,
      stmtDatePreset,
      stmtStartDate,
      stmtEndDate,
      stmtTypeFilter,
      stmtSearchQuery,
    ]
  );

  const displayedStatementEntries = useMemo(
    () => (stmtSortOrder === "desc" ? [...filteredChronological].reverse() : filteredChronological),
    [filteredChronological, stmtSortOrder]
  );

  const displayedDailySummaries = useMemo(
    () => (stmtSortOrder === "desc" ? [...dailySummaries].reverse() : dailySummaries),
    [dailySummaries, stmtSortOrder]
  );

  const statementPeriodLabel = useMemo(() => {
    switch (stmtDatePreset) {
      case "today":
        return "Today";
      case "week":
        return "This Week";
      case "month":
        return "This Month";
      case "year":
        return "This Year";
      case "custom":
        return `${stmtStartDate ? stmtStartDate.toLocaleDateString("en-IN") : "Start"} – ${stmtEndDate ? stmtEndDate.toLocaleDateString("en-IN") : "End"}`;
      case "all":
      default:
        return "All Time";
    }
  }, [stmtDatePreset, stmtStartDate, stmtEndDate]);

  const companyInfo = useMemo(
    () => ({
      name: profile?.businessName || profile?.companyName || "Business Suite",
      businessName: profile?.businessName || profile?.companyName || "Business Suite",
      phone: profile?.mobile || profile?.phone || "",
      address: profile?.address || "",
    }),
    [profile]
  );

  // Linked wastage product for this raw material (if wastage tracking is enabled)
  const linkedWastageProduct = useMemo(() => {
    if (!material?.trackWastage) return null;
    return (items || []).find(
      (itm) =>
        itm.id === material.wastageItemId ||
        (itm.rawMaterialId === material.id && itm.isWastage)
    );
  }, [items, material]);

  // Calculate total stock purchased/bought
  const totalStockBought = useMemo(() => {
    return materialLogs
      .filter((log) => log.type === "purchase")
      .reduce((sum, log) => sum + Number(log.quantity || 0), 0);
  }, [materialLogs]);

  // Calculate total stock purchased/bought valuation
  const totalStockBoughtValuation = useMemo(() => {
    return roundCurrency(
      materialLogs
        .filter((log) => log.type === "purchase")
        .reduce((sum, log) => {
          const cost =
            log.totalCost !== undefined
              ? Number(log.totalCost)
              : Number(log.quantity || 0) * Number(log.costPerUnit || material?.costPrice || 0);
          return sum + cost;
        }, 0)
    );
  }, [materialLogs, material?.costPrice]);


  // Calculate average purchase days (interval in days between consecutive purchases, counting only worker presented days)
  const averagePurchaseDays = useMemo(
    () => computeMaterialAveragePurchaseDays(materialLogs, workerAttendance, presentedDates),
    [materialLogs, workerAttendance, presentedDates]
  );

  // Calculate days between previous purchase and latest (current) purchase, counting only worker presented days
  const lastPurchaseInterval = useMemo(
    () => computeMaterialLastPurchaseInterval(materialLogs, workerAttendance, presentedDates),
    [materialLogs, workerAttendance, presentedDates]
  );

  const handleOpenEditLog = useCallback((log) => {
    setEditingLog(log);
    setTxQty(String(log.quantity));
    setTxNotes(log.notes || "");
    setErrorMsg("");
    setTxDate(
      log.date
        ? log.date instanceof Date
          ? log.date
          : log.date?.toDate
            ? log.date.toDate()
            : new Date(log.date)
        : new Date()
    );

    if (log.type === "purchase") {
      setTxCost(String(log.costPerUnit || ""));
      setSelectedSupplierId(log.supplierId || "");
      setTxAmountPaid(String(log.amountPaid !== undefined ? log.amountPaid : ""));
      setShowSupplierDropdown(false);
      setPurchaseModal(true);
    } else if (log.type === "consumption") {
      setConsumptionModal(true);
    }
  }, []);

  const handleOpenDeleteLog = useCallback((logId) => {
    setActiveLogId(logId);
    setDeleteLogModal(true);
  }, []);

  const keyExtractor = useCallback((item) => item.id || item.dateKey, []);

  const renderStatementItem = useCallback(
    ({ item }) =>
      stmtViewMode === "daily" ? (
        <MaterialDailySummaryRow
          row={item}
          unitSuffix={unitSuffix}
          currencySymbol={currencySymbol}
          styles={styles}
          colors={colors}
        />
      ) : (
        <MaterialStatementRow
          entry={item}
          unitSuffix={unitSuffix}
          currencySymbol={currencySymbol}
          styles={styles}
          colors={colors}
          onEdit={handleOpenEditLog}
          onDelete={handleOpenDeleteLog}
        />
      ),
    [stmtViewMode, unitSuffix, currencySymbol, styles, colors, handleOpenEditLog, handleOpenDeleteLog]
  );

  const handleDeleteMaterial = async () => {
    if (!material?.id) return;
    const targetMaterialId = material.id;
    setDeletingMaterial(true);
    try {
      const ok = await deleteItem(targetMaterialId);
      setDeleteMaterialModal(false);
      if (ok) {
        router.replace("/settings/raw-materials");
      } else {
        alert("Failed to delete raw material from database.");
      }
    } catch (e) {
      alert("An error occurred while deleting.");
    } finally {
      setDeletingMaterial(false);
    }
  };

  if (!material) {
    if (deletingMaterial) {
      return (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.accent.primary} />
          <Text style={styles.loadingText}>Deleting material...</Text>
        </View>
      );
    }
    return (
      <View style={styles.errorContainer}>
        <MaterialIcons name="error-outline" size={48} color={colors.accent.danger} />
        <Text style={styles.errorTitle}>Material Not Found</Text>
        <Text style={styles.errorDesc}>The raw material you are trying to view does not exist or has been deleted.</Text>
        <Pressable style={styles.backLink} onPress={() => router.replace("/settings/raw-materials")}>
          <Text style={styles.backLinkText}>Return to Hub</Text>
        </Pressable>
      </View>
    );
  }

  let status = "Healthy";
  let statusColor = "#10b981";
  let statusBg = "#ecfdf5";

  if (currentStock === 0) {
    status = "Out of Stock";
    statusColor = "#ef4444";
    statusBg = "#fef2f2";
  } else if (currentStock <= reorderThreshold) {
    status = "Low Stock Warn";
    statusColor = "#f59e0b";
    statusBg = "#fffbeb";
  }

  const handleOpenPurchase = () => {
    setEditingLog(null);
    setTxDate(new Date());
    const lastPurchase = (materialLogs || []).find((l) => l.type === "purchase");
    if (lastPurchase) {
      setTxQty(lastPurchase.quantity !== undefined && lastPurchase.quantity !== null ? String(lastPurchase.quantity) : "");
      setTxCost(
        lastPurchase.costPerUnit !== undefined && lastPurchase.costPerUnit !== null
          ? String(lastPurchase.costPerUnit)
          : lastPurchase.rate !== undefined && lastPurchase.rate !== null
            ? String(lastPurchase.rate)
            : ""
      );
    } else {
      setTxQty("");
      setTxCost("");
    }
    setTxNotes("");

    // Find default supplier who supplies this raw material
    const lastSupplier = lastPurchase?.supplierId
      ? suppliers.find(s => s.id === lastPurchase.supplierId && s.status !== "inactive")
      : null;

    const defaultSupplier = lastSupplier || suppliers.find(s =>
      s.status !== "inactive" &&
      s.suppliedMaterials &&
      s.suppliedMaterials.includes(material.id)
    );
    setSelectedSupplierId(defaultSupplier ? defaultSupplier.id : "");

    setTxAmountPaid("");
    setShowSupplierDropdown(false);
    setErrorMsg("");
    setPurchaseModal(true);
  };

  const handleClosePurchase = () => {
    setPurchaseModal(false);
    setEditingLog(null);
  };

  const handleOpenConsumption = () => {
    setEditingLog(null);
    setTxDate(new Date());
    const lastConsumption = (materialLogs || []).find(
      (l) => l.type === "consumption" && Number(l.quantity || 0) > 0,
    );
    if (lastConsumption && lastConsumption.quantity !== undefined && lastConsumption.quantity !== null) {
      setTxQty(String(lastConsumption.quantity));
    } else {
      setTxQty("");
    }
    setTxNotes("");
    setErrorMsg("");
    setConsumptionModal(true);
  };

  const handleCloseConsumption = () => {
    setConsumptionModal(false);
    setEditingLog(null);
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
    const supplierObj = suppliers.find(s => s.id === selectedSupplierId);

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
          supplierId: selectedSupplierId || null,
          supplierName: supplierObj ? supplierObj.name : null,
          notes: txNotes.trim(),
          date: txDate,
        });
      } else {
        success = await addTransaction({
          materialId: material.id,
          materialName: material.itemName,
          type: "purchase",
          quantity: qty,
          costPerUnit: unitCost,
          totalCost: totalVal,
          amountPaid: paidVal,
          remainingBalance: remainingVal,
          supplierId: selectedSupplierId || null,
          supplierName: supplierObj ? supplierObj.name : null,
          unit: unitSuffix,
          notes: txNotes.trim(),
          date: txDate,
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

  const handleSaveConsumption = async () => {
    setErrorMsg("");
    const qty = parseFloat(txQty);

    if (isNaN(qty) || qty <= 0) {
      setErrorMsg("Quantity must be a valid positive number.");
      return;
    }

    const oldQty = editingLog ? Number(editingLog.quantity) : 0;
    const maxAvailable = currentStock + oldQty;

    if (qty > maxAvailable) {
      setErrorMsg(`Not enough stock. Maximum available: ${maxAvailable} ${unitSuffix}`);
      return;
    }

    setLoggingTx(true);
    try {
      let success = false;
      if (editingLog) {
        success = await updateTransaction(editingLog.id, {
          quantity: qty,
          notes: txNotes.trim(),
          date: txDate,
        });
      } else {
        success = await addTransaction({
          materialId: material.id,
          materialName: material.itemName,
          type: "consumption",
          quantity: qty,
          unit: unitSuffix,
          notes: txNotes.trim(),
          date: txDate,
        });
      }

      if (success) {
        setConsumptionModal(false);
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

  const handleDeleteLog = async () => {
    setDeletingLog(true);
    try {
      const success = await deleteTransaction(activeLogId);
      setDeleteLogModal(false);
      if (!success) {
        alert("Failed to rollback/delete the transaction log.");
      }
    } catch (e) {
      alert("Error occurred while deleting transaction.");
    } finally {
      setDeletingLog(false);
      setActiveLogId(null);
    }
  };

  const handleExportStatement = async (mode) => {
    if (!material) return;
    setExportingAction(mode);
    const payload = {
      material,
      unitSuffix,
      currencySymbol,
      periodLabel: statementPeriodLabel,
      entries: filteredChronological,
      dailySummaries,
      summary: stmtSummary,
      company: companyInfo,
    };
    try {
      if (mode === "pdf") {
        await exportRawMaterialStatementPdf(payload);
      } else if (mode === "csv") {
        await exportRawMaterialStatementCsv(payload);
      } else if (mode === "print") {
        await printRawMaterialStatement(payload);
      } else if (mode === "text") {
        await shareRawMaterialStatementText(payload);
      }
    } finally {
      setExportingAction(null);
    }
  };

  const statementDataList = stmtViewMode === "daily" ? displayedDailySummaries : displayedStatementEntries;

  const listEmptyComponent = (
    <View style={styles.statementEmptyWrap}>
      <MaterialIcons name="receipt-long" size={32} color={colors.text.muted} />
      <Text style={styles.emptyLogsTitle}>No Statement Entries</Text>
      <Text style={styles.emptyLogsDesc}>
        {chronologicalStatement.length === 0
          ? "Purchases, production consumptions, and adjustments will appear in this account statement."
          : "No statement entries match your selected period, type, or search filter."}
      </Text>
      {(stmtDatePreset !== "all" || stmtTypeFilter !== "all" || stmtSearchQuery !== "") && (
        <Pressable
          style={styles.resetStmtFiltersBtn}
          onPress={() => {
            setStmtDatePreset("all");
            setStmtStartDate(null);
            setStmtEndDate(null);
            setStmtTypeFilter("all");
            setStmtSearchQuery("");
          }}
        >
          <Text style={styles.resetStmtFiltersText}>Reset All Filters</Text>
        </Pressable>
      )}
    </View>
  );

  const listFooterComponent = <View style={styles.statementCardFooter} />;

  const listHeader = (
    <>
      {/* Navigation Header */}
      <View style={styles.header}>
        <BackButton
          label="Materials"
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.push("/settings/raw-materials");
            }
          }}
        />
        <View style={styles.headerActions}>
          <Pressable
            style={({ pressed }) => [styles.actionButton, styles.editAction, pressed && styles.buttonPressed]}
            onPress={() => router.push({ pathname: "/settings/raw-materials/edit", params: { id: material.id } })}
          >
            <MaterialIcons name="edit" size={18} color={colors.accent.primary} />
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.actionButton, styles.deleteAction, pressed && styles.buttonPressed]}
            onPress={() => setDeleteMaterialModal(true)}
          >
            <MaterialIcons name="delete" size={18} color={colors.accent.danger} />
          </Pressable>
        </View>
      </View>

      {/* Main Details Card */}
      <View style={styles.detailsCard}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.titleWrapper}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 }}>
              <View style={styles.unitBadge}>
                <Text style={styles.unitBadgeText}>{unitSuffix}</Text>
              </View>
              <View style={[styles.statusBadge, { backgroundColor: statusBg }]}>
                <Text style={[styles.statusBadgeText, { color: statusColor }]}>{status}</Text>
              </View>
            </View>
            <Text style={styles.materialTitle}>{material.itemName}</Text>
          </View>
        </View>

        {/* Info Grid */}
        <View style={styles.gridContainer}>
          <View style={styles.gridCell}>
            <Text style={styles.gridLabel}>Available Stock</Text>
            <Text style={[styles.gridValue, status === "Low Stock Warn" && styles.warningText, status === "Out of Stock" && styles.dangerText]}>
              {currentStock} <Text style={styles.gridUnit}>{unitSuffix}</Text>
            </Text>
          </View>

          <View style={styles.gridCell}>
            <Text style={styles.gridLabel}>Material Unit Cost</Text>
            <Text style={styles.gridValue} {...currencyKpiTextProps}>
              {currencySymbol}{Number(material.costPrice || 0).toFixed(2)}
            </Text>
          </View>

          <View style={styles.gridCell}>
            <Text style={styles.gridLabel}>Alert Threshold</Text>
            <Text style={styles.gridValue}>
              {reorderThreshold} <Text style={styles.gridUnit}>{unitSuffix}</Text>
            </Text>
          </View>

          <View style={styles.gridCell}>
            <Text style={styles.gridLabel}>Inventory Valuation</Text>
            <Text style={styles.gridValue} {...currencyKpiTextProps}>
              {currencySymbol}{(currentStock * Number(material.costPrice || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </Text>
          </View>

          <View style={styles.gridCell}>
            <Text style={styles.gridLabel}>Total Stock Buyed</Text>
            <Text style={styles.gridValue}>
              {totalStockBought} <Text style={styles.gridUnit}>{unitSuffix}</Text>
            </Text>
          </View>

          <View style={styles.gridCell}>
            <Text style={styles.gridLabel}>Total Stock Buyed Valuation</Text>
            <Text style={styles.gridValue} {...currencyKpiTextProps}>
              {currencySymbol}{totalStockBoughtValuation.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </Text>
          </View>

          <View style={styles.gridCell}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={styles.gridLabel}>Average Purchase Days</Text>
              <MaterialIcons name="date-range" size={13} color={colors.accent.primary} />
            </View>
            <Text style={styles.gridValue}>
              {averagePurchaseDays.formatted}{" "}
              {averagePurchaseDays.unit ? (
                <Text style={styles.gridUnit}>{averagePurchaseDays.unit}</Text>
              ) : null}
            </Text>
            {averagePurchaseDays.subtext ? (
              <Text style={{ fontSize: 9.5, color: colors.text.muted, marginTop: 2 }} numberOfLines={1}>
                {averagePurchaseDays.subtext}
              </Text>
            ) : null}
          </View>

          <View style={styles.gridCell}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={styles.gridLabel}>Last - Current Purchase</Text>
              <MaterialIcons name="history" size={13} color={colors.accent.primary} />
            </View>
            <Text style={styles.gridValue}>
              {lastPurchaseInterval.formatted}{" "}
              {lastPurchaseInterval.unit ? (
                <Text style={styles.gridUnit}>{lastPurchaseInterval.unit}</Text>
              ) : null}
            </Text>
            {lastPurchaseInterval.subtext ? (
              <Text style={{ fontSize: 9.5, color: colors.text.muted, marginTop: 2 }} numberOfLines={1}>
                {lastPurchaseInterval.subtext}
              </Text>
            ) : null}
          </View>
        </View>

        {material.description ? (
          <View style={styles.descWrapper}>
            <Text style={styles.descTitle}>Description & Storage Notes</Text>
            <Text style={styles.descText}>{material.description}</Text>
          </View>
        ) : null}

        {material.trackWastage && (
          <View style={styles.wastageOverviewCard}>
            <View style={styles.wastageOverviewHeader}>
              <View style={styles.wastageOverviewIcon}>
                <MaterialIcons name="recycling" size={20} color="#d97706" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.wastageOverviewTitle}>Wastage Tracking Active</Text>
                <Text style={styles.wastageOverviewSub}>
                  Shown in + Bill as: <Text style={{ fontWeight: "700", color: colors.text.primary }}>{material.wastageName || linkedWastageProduct?.itemName || "Wastage"}</Text>
                </Text>
              </View>
            </View>
            <View style={styles.wastageOverviewStats}>
              <View style={styles.wastageStatBox}>
                <Text style={styles.wastageStatLabel}>Available Wastage Stock</Text>
                <Text style={styles.wastageStatValue}>
                  {Number(linkedWastageProduct?.openingStock !== undefined ? linkedWastageProduct.openingStock : (linkedWastageProduct?.stock || 0))} {linkedWastageProduct?.rateType || "units"}
                </Text>
              </View>
              <View style={styles.wastageStatBox}>
                <Text style={styles.wastageStatLabel}>Billing Rate</Text>
                <Text style={styles.wastageStatValue}>
                  ₹{Number(linkedWastageProduct?.sellingRate || 0)}
                </Text>
              </View>
            </View>
          </View>
        )}
      </View>

      {/* Stock Transaction Actions */}
      <Text style={styles.sectionTitle}>Stock Actions</Text>
      <View style={styles.actionsContainer}>
        <Pressable
          style={({ pressed }) => [styles.stockActionButton, styles.stockInBtn, pressed && styles.buttonPressed]}
          onPress={handleOpenPurchase}
        >
          <MaterialIcons name="add-circle" size={24} color={colors.bg.card} />
          <View>
            <Text style={styles.stockActionBtnTitle}>Log Stock In</Text>
            <Text style={styles.stockActionBtnDesc}>Record raw material purchase</Text>
          </View>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.stockActionButton, styles.stockOutBtn, pressed && styles.buttonPressed]}
          onPress={handleOpenConsumption}
        >
          <MaterialIcons name="remove-circle" size={24} color={colors.bg.card} />
          <View>
            <Text style={styles.stockActionBtnTitle}>Log Stock Out</Text>
            <Text style={styles.stockActionBtnDesc}>Record material consumption</Text>
          </View>
        </Pressable>
      </View>

      {/* Raw Material Account Statement Section Cap */}
      <View style={styles.statementCardTop}>
        <View style={styles.statementHeaderRow}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
            <MaterialIcons name="receipt-long" size={18} color={colors.accent.primary} />
            <Text style={styles.statementHeaderTitle} numberOfLines={1}>
              Raw Material Account Statement
            </Text>
            <View style={styles.statementCountBadge}>
              <Text style={styles.statementCountText}>{stmtSummary.entryCount}</Text>
            </View>
          </View>
          <Pressable
            style={({ pressed }) => [styles.statementExportBtn, pressed && styles.buttonPressed]}
            onPress={() => setExportModalVisible(true)}
          >
            <MaterialIcons name="share" size={14} color={colors.accent.primary} />
            <Text style={styles.statementExportBtnText}>Statement</Text>
          </Pressable>
        </View>

        {/* Statement Summary KPI Row */}
        <View style={styles.statementKpiRow}>
          <View style={styles.statementKpiBox}>
            <Text style={styles.statementKpiLabel}>Opening</Text>
            <Text style={styles.statementKpiVal} numberOfLines={1}>
              {stmtSummary.openingStock} <Text style={styles.statementKpiUnit}>{unitSuffix}</Text>
            </Text>
          </View>
          <View style={[styles.statementKpiBox, { borderColor: "#A7F3D0", backgroundColor: theme.isDark ? "#064E3B25" : "#ECFDF5" }]}>
            <Text style={[styles.statementKpiLabel, { color: "#047857" }]}>Stock In (+)</Text>
            <Text style={[styles.statementKpiVal, { color: "#059669" }]} numberOfLines={1}>
              +{stmtSummary.totalInQty} <Text style={styles.statementKpiUnit}>{unitSuffix}</Text>
            </Text>
          </View>
          <View style={[styles.statementKpiBox, { borderColor: "#FECACA", backgroundColor: theme.isDark ? "#7F1D1D25" : "#FEF2F2" }]}>
            <Text style={[styles.statementKpiLabel, { color: "#B91C1C" }]}>Stock Out (-)</Text>
            <Text style={[styles.statementKpiVal, { color: "#DC2626" }]} numberOfLines={1}>
              -{stmtSummary.totalOutQty} <Text style={styles.statementKpiUnit}>{unitSuffix}</Text>
            </Text>
          </View>
          <View style={[styles.statementKpiBox, { borderColor: `${colors.accent.primary}40`, backgroundColor: `${colors.accent.primary}10` }]}>
            <Text style={[styles.statementKpiLabel, { color: colors.accent.primary }]}>Closing</Text>
            <Text style={[styles.statementKpiVal, { color: colors.accent.primary }]} numberOfLines={1}>
              {stmtSummary.closingStock} <Text style={styles.statementKpiUnit}>{unitSuffix}</Text>
            </Text>
          </View>
        </View>

        {/* Purchase Financial Strip */}
        {stmtSummary.totalPurchaseCost > 0 && (
          <View style={styles.statementFinanceStrip}>
            <Text style={styles.statementFinanceText}>
              Purchases: <Text style={{ fontWeight: "800", color: colors.text.primary }}>{currencySymbol}{stmtSummary.totalPurchaseCost.toLocaleString("en-IN")}</Text>
            </Text>
            <Text style={[styles.statementFinanceText, { color: "#059669" }]}>
              Paid: {currencySymbol}{stmtSummary.totalAmountPaid.toLocaleString("en-IN")}
            </Text>
            {stmtSummary.totalSupplierDue > 0 && (
              <Text style={[styles.statementFinanceText, { color: "#DC2626", fontWeight: "700" }]}>
                Due: {currencySymbol}{stmtSummary.totalSupplierDue.toLocaleString("en-IN")}
              </Text>
            )}
          </View>
        )}

        {/* Date Period Filter Pills */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingBottom: 8 }}>
          {[
            { key: "all", label: "All Time" },
            { key: "today", label: "Today" },
            { key: "week", label: "This Week" },
            { key: "month", label: "This Month" },
            { key: "year", label: "This Year" },
            { key: "custom", label: "Custom" },
          ].map((preset) => {
            const active = stmtDatePreset === preset.key;
            return (
              <Pressable
                key={preset.key}
                style={[styles.stmtFilterChip, active && styles.stmtFilterChipActive]}
                onPress={() => {
                  setStmtDatePreset(preset.key);
                  if (preset.key === "custom" && !stmtStartDate) {
                    setStmtStartDate(new Date());
                  }
                }}
              >
                <Text style={[styles.stmtFilterChipText, active && styles.stmtFilterChipTextActive]}>
                  {preset.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {stmtDatePreset === "custom" && (
          <View style={styles.stmtCustomRangeRow}>
            <Pressable
              style={styles.stmtCustomDateBtn}
              onPress={() => {
                setStmtCalendarMode("start");
                setIsStmtCalendarOpen(true);
              }}
            >
              <MaterialIcons name="event" size={14} color={colors.accent.primary} />
              <Text style={styles.stmtCustomDateText}>
                {stmtStartDate ? stmtStartDate.toLocaleDateString("en-IN") : "From Date"}
              </Text>
            </Pressable>
            <Text style={{ fontSize: 11, color: colors.text.muted, fontWeight: "600" }}>to</Text>
            <Pressable
              style={styles.stmtCustomDateBtn}
              onPress={() => {
                setStmtCalendarMode("end");
                setIsStmtCalendarOpen(true);
              }}
            >
              <MaterialIcons name="event" size={14} color={colors.accent.primary} />
              <Text style={styles.stmtCustomDateText}>
                {stmtEndDate ? stmtEndDate.toLocaleDateString("en-IN") : "To Date"}
              </Text>
            </Pressable>
          </View>
        )}

        {/* Search Input */}
        <View style={styles.stmtSearchBox}>
          <MaterialIcons name="search" size={16} color={colors.text.muted} />
          <TextInput
            style={styles.stmtSearchInput}
            value={stmtSearchQuery}
            onChangeText={setStmtSearchQuery}
            placeholder="Search supplier, notes, qty..."
            placeholderTextColor={colors.text.muted}
          />
          {stmtSearchQuery.length > 0 && (
            <Pressable onPress={() => setStmtSearchQuery("")} hitSlop={6}>
              <MaterialIcons name="cancel" size={16} color={colors.text.muted} />
            </Pressable>
          )}
        </View>

        {/* Type Filter + View Mode & Sort Controls */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginBottom: 8 }}>
          {[
            { key: "all", label: "All Types" },
            { key: "purchase", label: "Purchases (+)" },
            { key: "consumption", label: "Used (-)" },
            { key: "sale", label: "Orders / Sales (-)" },
            { key: "rollback", label: "Rollbacks (+)" },
            { key: "adjustment", label: "Adjustments" },
          ].map((t) => {
            const active = stmtTypeFilter === t.key;
            return (
              <Pressable
                key={t.key}
                style={[styles.stmtTypeChip, active && styles.stmtTypeChipActive]}
                onPress={() => setStmtTypeFilter(t.key)}
              >
                <Text style={[styles.stmtTypeChipText, active && styles.stmtTypeChipTextActive]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.stmtControlsRow}>
          <View style={styles.stmtModeToggle}>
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
                📊 Daily Summary
              </Text>
            </Pressable>
          </View>

          <Pressable
            style={styles.stmtSortBtn}
            onPress={() => setStmtSortOrder((prev) => (prev === "desc" ? "asc" : "desc"))}
          >
            <MaterialIcons
              name={stmtSortOrder === "desc" ? "arrow-upward" : "arrow-downward"}
              size={13}
              color={colors.accent.primary}
            />
            <Text style={styles.stmtSortBtnText}>
              {stmtSortOrder === "desc" ? "Newest" : "Oldest"}
            </Text>
          </Pressable>
        </View>

        {/* Table Column Headers */}
        {statementDataList.length > 0 && (
          stmtViewMode === "daily" ? (
            <View style={styles.stmtTableHeaderRow}>
              <Text style={[styles.stmtTableHeaderCell, { flex: 1.8 }]}>Date</Text>
              <Text style={[styles.stmtTableHeaderCell, { flex: 1.1, textAlign: "right" }]}>In (+)</Text>
              <Text style={[styles.stmtTableHeaderCell, { flex: 1.1, textAlign: "right" }]}>Out (-)</Text>
              <Text style={[styles.stmtTableHeaderCell, { flex: 1.5, textAlign: "right" }]}>Value</Text>
              <Text style={[styles.stmtTableHeaderCell, { flex: 1.3, textAlign: "right" }]}>Closing</Text>
            </View>
          ) : (
            <View style={styles.stmtTableHeaderRow}>
              <Text style={[styles.stmtTableHeaderCell, { flex: 1.35 }]}>Date</Text>
              <Text style={[styles.stmtTableHeaderCell, { flex: 2.35 }]}>Particulars</Text>
              <Text style={[styles.stmtTableHeaderCell, { flex: 1.15, textAlign: "right" }]}>Qty</Text>
              <Text style={[styles.stmtTableHeaderCell, { flex: 1.25, textAlign: "right" }]}>Cost</Text>
              <Text style={[styles.stmtTableHeaderCell, { flex: 1.2, textAlign: "right" }]}>Bal</Text>
            </View>
          )
        )}
      </View>
    </>
  );

  return (
    <View style={styles.screenWrapper}>
      <FlatList
        data={statementDataList}
        keyExtractor={keyExtractor}
        renderItem={renderStatementItem}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmptyComponent}
        ListFooterComponent={listFooterComponent}
        contentContainerStyle={[
          styles.container,
          { paddingTop: Math.max(insets.top + 8, 16), paddingBottom: scrollBottomPadding },
        ]}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={6}
      />

      {/* Modal 1: Delete Material Confirmation */}
      <Modal
        visible={deleteMaterialModal}
        transparent
        animationType="fade"
        onRequestClose={() => !deletingMaterial && setDeleteMaterialModal(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={styles.modalContent}>
            <MaterialIcons name="warning" size={40} color={colors.accent.danger} style={{ marginBottom: 12 }} />
            <Text style={styles.modalTitle}>Delete Raw Material?</Text>
            <Text style={styles.modalDesc}>
              This will permanently delete &quot;{material.itemName}&quot; from the catalog. This action is irreversible.
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalBtn, styles.modalCancelBtn]}
                onPress={() => !deletingMaterial && setDeleteMaterialModal(false)}
                disabled={deletingMaterial}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, styles.modalDeleteBtn]}
                onPress={handleDeleteMaterial}
                disabled={deletingMaterial}
              >
                {deletingMaterial ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={styles.modalDeleteText}>Yes, Delete</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal 2: Log Purchase (Stock In) */}
      <Modal
        visible={purchaseModal}
        transparent
        animationType="slide"
        onRequestClose={() => !loggingTx && handleClosePurchase()}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={[styles.modalContent, styles.logModalContent]}>
            <View style={styles.logModalHeader}>
              <Text style={styles.logModalTitle}>{editingLog ? "Edit Purchase (Stock In)" : "Log Purchase (Stock In)"}</Text>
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
              <Text style={styles.modalInputLabel}>Transaction Date</Text>
              <Pressable
                style={styles.dateSelector}
                onPress={() => !loggingTx && setIsCalendarOpen(true)}
              >
                <MaterialIcons name="calendar-today" size={18} color={colors.accent.primary} style={{ marginRight: 8 }} />
                <Text style={styles.dateSelectorText}>
                  {txDate.toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </Text>
                <MaterialIcons name="edit-calendar" size={16} color={colors.text.muted} style={{ marginLeft: "auto" }} />
              </Pressable>

              <Text style={styles.modalInputLabel}>Quantity to Intake ({unitSuffix}) *</Text>
              <TextInput
                style={styles.modalTextInput}
                value={txQty}
                onChangeText={setTxQty}
                placeholder="e.g. 50"
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!loggingTx}
              />

              <Text style={styles.modalInputLabel}>Cost price per {unitSuffix} ({currencySymbol}) *</Text>
              <TextInput
                style={styles.modalTextInput}
                value={txCost}
                onChangeText={setTxCost}
                placeholder="e.g. 10.00"
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!loggingTx}
              />

              {/* Supplier Dropdown Selector */}
              <Text style={styles.modalInputLabel}>Link Supplier</Text>
              <Pressable
                style={styles.dropdownSelector}
                onPress={() => !loggingTx && setShowSupplierDropdown(!showSupplierDropdown)}
              >
                <Text style={styles.dropdownSelectorText}>
                  {suppliers.find(s => s.id === selectedSupplierId)?.name || "Select Supplier (Optional)"}
                </Text>
                <MaterialIcons name={showSupplierDropdown ? "keyboard-arrow-up" : "keyboard-arrow-down"} size={20} color={colors.text.muted} />
              </Pressable>

              {showSupplierDropdown && (
                <View style={styles.dropdownListContainer}>
                  <ScrollView style={styles.dropdownList} nestedScrollEnabled={true} keyboardShouldPersistTaps="handled">
                    <Pressable
                      style={styles.dropdownListItem}
                      onPress={() => {
                        setSelectedSupplierId("");
                        setShowSupplierDropdown(false);
                      }}
                    >
                      <Text style={styles.dropdownListItemText}>None (No Supplier)</Text>
                    </Pressable>
                    {suppliers.filter(s => s.status !== "inactive").map((s) => (
                      <Pressable
                        key={s.id}
                        style={styles.dropdownListItem}
                        onPress={() => {
                          setSelectedSupplierId(s.id);
                          setShowSupplierDropdown(false);
                        }}
                      >
                        <Text style={styles.dropdownListItemText}>{s.name}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              )}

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

              {/* Credit Owed alert */}
              {selectedSupplierId && (Number(txQty) * Number(txCost) - (txAmountPaid.trim() ? parseFloat(txAmountPaid) : (Number(txQty) * Number(txCost)))) > 0 ? (
                <View style={styles.creditInfoAlert}>
                  <MaterialIcons name="info-outline" size={14} color="#d97706" />
                  <Text style={styles.creditInfoAlertText}>
                    {"Outstanding debt of "}<Text style={{ fontWeight: "700" }}>{currencySymbol}{(Number(txQty) * Number(txCost) - (txAmountPaid.trim() ? parseFloat(txAmountPaid) : (Number(txQty) * Number(txCost)))).toFixed(2)}</Text>{" will be added to this supplier's balance."}
                  </Text>
                </View>
              ) : null}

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
                  <Text style={styles.submitLogBtnText}>{editingLog ? "Save Changes" : "Log Stock In"}</Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal 3: Log Consumption (Stock Out) */}
      <Modal
        visible={consumptionModal}
        transparent
        animationType="slide"
        onRequestClose={() => !loggingTx && handleCloseConsumption()}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={[styles.modalContent, styles.logModalContent]}>
            <View style={styles.logModalHeader}>
              <Text style={styles.logModalTitle}>{editingLog ? "Edit Stock Out (Consumption)" : "Log Stock Out (Consumption)"}</Text>
              <Pressable onPress={() => !loggingTx && handleCloseConsumption()}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 10 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">

              {errorMsg ? (
                <View style={styles.modalError}>
                  <MaterialIcons name="error-outline" size={16} color={colors.accent.danger} />
                  <Text style={styles.modalErrorText}>{errorMsg}</Text>
                </View>
              ) : null}

              <Text style={styles.modalInputLabel}>Transaction Date</Text>
              <Pressable
                style={styles.dateSelector}
                onPress={() => !loggingTx && setIsCalendarOpen(true)}
              >
                <MaterialIcons name="calendar-today" size={18} color={colors.accent.primary} style={{ marginRight: 8 }} />
                <Text style={styles.dateSelectorText}>
                  {txDate.toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </Text>
                <MaterialIcons name="edit-calendar" size={16} color={colors.text.muted} style={{ marginLeft: "auto" }} />
              </Pressable>

              <Text style={styles.modalInputLabel}>Quantity to Consume ({unitSuffix}) *</Text>
              <TextInput
                style={styles.modalTextInput}
                value={txQty}
                onChangeText={setTxQty}
                placeholder={`Available: ${currentStock + (editingLog ? Number(editingLog.quantity) : 0)}`}
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                editable={!loggingTx}
              />

              <LowStockConsumptionWarning
                currentStock={currentStock + (editingLog ? Number(editingLog.quantity) : 0)}
                reorderThreshold={reorderThreshold}
                qtyInput={txQty}
                unit={unitSuffix}
              />

              <Text style={styles.modalInputLabel}>Production Notes / Job ID</Text>
              <TextInput
                style={[styles.modalTextInput, styles.modalTextArea]}
                value={txNotes}
                onChangeText={setTxNotes}
                placeholder="e.g. Batch block production, Shift A"
                placeholderTextColor={colors.text.muted}
                multiline
                numberOfLines={2}
                editable={!loggingTx}
              />

              <Pressable
                style={({ pressed }) => [styles.submitLogBtn, styles.submitOutBtn, pressed && styles.buttonPressed, loggingTx && styles.disabledBtn]}
                onPress={handleSaveConsumption}
                disabled={loggingTx}
              >
                {loggingTx ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={styles.submitLogBtnText}>{editingLog ? "Save Changes" : "Log Stock Out"}</Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal 4: Delete/Rollback Log Entry */}
      <Modal
        visible={deleteLogModal}
        transparent
        animationType="fade"
        onRequestClose={() => !deletingLog && setDeleteLogModal(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={styles.modalContent}>
            <MaterialIcons name="warning" size={40} color="#e11d48" style={{ marginBottom: 12 }} />
            <Text style={styles.modalTitle}>Delete Log Entry?</Text>
            <Text style={styles.modalDesc}>
              {logs.find((l) => l.id === activeLogId)?.attendanceId
                ? "This consumption log is linked to a worker attendance entry. Deleting it will automatically mark that worker attendance as Absent and roll back worker wages, attendance days, finished product stock, and raw material stock."
                : "This will remove the transaction record and roll back the stock adjustment (reverse stock count effect)."}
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

      {/* Date Picker Modal */}
      <EasyCalendarModal
        visible={isCalendarOpen}
        date={txDate}
        onSelectDate={(newDate) => {
          setTxDate(newDate);
          setIsCalendarOpen(false);
        }}
        onClose={() => setIsCalendarOpen(false)}
        title="Select Transaction Date"
      />

      {/* Statement Custom Range Calendar Picker */}
      <EasyCalendarModal
        visible={isStmtCalendarOpen}
        date={(stmtCalendarMode === "start" ? stmtStartDate : stmtEndDate) || new Date()}
        onSelectDate={(selectedDate) => {
          if (stmtCalendarMode === "start") {
            setStmtStartDate(selectedDate);
          } else {
            setStmtEndDate(selectedDate);
          }
          setIsStmtCalendarOpen(false);
        }}
        onClose={() => setIsStmtCalendarOpen(false)}
        title={stmtCalendarMode === "start" ? "Statement From Date" : "Statement To Date"}
      />

      {/* Modal 5: Share / Export Raw Material Account Statement */}
      <Modal
        visible={exportModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !exportingAction && setExportModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 16) }]}>
          <View style={[styles.modalContent, styles.logModalContent]}>
            <View style={styles.logModalHeader}>
              <View>
                <Text style={styles.logModalTitle}>Raw Material Statement</Text>
                <Text style={{ fontSize: 11, color: colors.text.muted, marginTop: 2 }}>
                  {material.itemName} • {statementPeriodLabel} ({filteredChronological.length} entries)
                </Text>
              </View>
              <Pressable onPress={() => !exportingAction && setExportModalVisible(false)}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            <View style={styles.exportSummaryBox}>
              <Text style={styles.exportSummaryLine}>
                Opening: <Text style={{ fontWeight: "800" }}>{stmtSummary.openingStock} {unitSuffix}</Text>  •  Closing: <Text style={{ fontWeight: "800", color: colors.accent.primary }}>{stmtSummary.closingStock} {unitSuffix}</Text>
              </Text>
              <Text style={styles.exportSummaryLine}>
                In (+): <Text style={{ fontWeight: "700", color: "#059669" }}>+{stmtSummary.totalInQty}</Text>  •  Out (-): <Text style={{ fontWeight: "700", color: "#DC2626" }}>-{stmtSummary.totalOutQty}</Text>
              </Text>
            </View>

            <View style={{ gap: 10 }}>
              <Pressable
                disabled={!!exportingAction}
                style={({ pressed }) => [styles.exportOptionBtn, { borderColor: `${colors.accent.primary}40`, backgroundColor: `${colors.accent.primary}10` }, pressed && styles.buttonPressed]}
                onPress={() => handleExportStatement("pdf")}
              >
                {exportingAction === "pdf" ? (
                  <ActivityIndicator size="small" color={colors.accent.primary} />
                ) : (
                  <MaterialIcons name="picture-as-pdf" size={20} color={colors.accent.primary} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={[styles.exportOptionTitle, { color: colors.accent.primary }]}>Export PDF Statement</Text>
                  <Text style={styles.exportOptionSub}>Official A4 stock & purchase statement</Text>
                </View>
                <MaterialIcons name="chevron-right" size={18} color={colors.accent.primary} />
              </Pressable>

              <Pressable
                disabled={!!exportingAction}
                style={({ pressed }) => [styles.exportOptionBtn, { borderColor: "#10B98140", backgroundColor: "#10B98110" }, pressed && styles.buttonPressed]}
                onPress={() => handleExportStatement("csv")}
              >
                {exportingAction === "csv" ? (
                  <ActivityIndicator size="small" color="#059669" />
                ) : (
                  <MaterialIcons name="grid-on" size={20} color="#059669" />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={[styles.exportOptionTitle, { color: "#059669" }]}>Export Excel / CSV</Text>
                  <Text style={styles.exportOptionSub}>Spreadsheet with running balance & costs</Text>
                </View>
                <MaterialIcons name="chevron-right" size={18} color="#059669" />
              </Pressable>

              <Pressable
                disabled={!!exportingAction}
                style={({ pressed }) => [styles.exportOptionBtn, { borderColor: "#25D36640", backgroundColor: "#25D36610" }, pressed && styles.buttonPressed]}
                onPress={() => handleExportStatement("text")}
              >
                {exportingAction === "text" ? (
                  <ActivityIndicator size="small" color="#16A34A" />
                ) : (
                  <MaterialIcons name="share" size={20} color="#16A34A" />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={[styles.exportOptionTitle, { color: "#16A34A" }]}>Share via WhatsApp / Text</Text>
                  <Text style={styles.exportOptionSub}>Formatted account statement summary</Text>
                </View>
                <MaterialIcons name="chevron-right" size={18} color="#16A34A" />
              </Pressable>

              <Pressable
                disabled={!!exportingAction}
                style={({ pressed }) => [styles.exportOptionBtn, pressed && styles.buttonPressed]}
                onPress={() => handleExportStatement("print")}
              >
                {exportingAction === "print" ? (
                  <ActivityIndicator size="small" color={colors.text.primary} />
                ) : (
                  <MaterialIcons name="print" size={20} color={colors.text.primary} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.exportOptionTitle}>Print Statement</Text>
                  <Text style={styles.exportOptionSub}>Send directly to printer</Text>
                </View>
                <MaterialIcons name="chevron-right" size={18} color={colors.text.muted} />
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

export default function DetailsRoute() {
  return (
    <ProtectedRoute>
      <RawMaterialDetailsScreen />
    </ProtectedRoute>
  );
}

const getStyles = (theme) => {
  const { colors, spacing, radius, shadows } = theme;
  return StyleSheet.create({
    screenWrapper: {
      flex: 1,
      backgroundColor: colors.bg.card,
    },
    container: {
      padding: 16,
      paddingBottom: 46,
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
    detailsCard: {
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 16,
      padding: 20,
      marginBottom: 24,
      shadowColor: colors.text.primary,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.04,
      shadowRadius: 10,
      elevation: 2,
    },
    cardHeaderRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      marginBottom: 16,
    },
    titleWrapper: {
      flex: 1,
    },
    unitBadge: {
      backgroundColor: colors.border.subtle,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    unitBadgeText: {
      fontSize: 10,
      fontWeight: "700",
      textTransform: "uppercase",
      color: colors.text.muted,
    },
    statusBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    statusBadgeText: {
      fontSize: 10,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    materialTitle: {
      fontSize: 22,
      fontWeight: "800",
      color: colors.text.primary,
    },
    gridContainer: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 12,
    },
    gridCell: {
      flexGrow: 1,
      flexBasis: "45%",
      minWidth: 126,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
    },
    gridLabel: {
      fontSize: 10,
      color: colors.text.muted,
      fontWeight: "600",
      marginBottom: 4,
    },
    gridValue: {
      fontSize: 15,
      fontWeight: "800",
      color: colors.text.primary,
    },
    gridUnit: {
      fontSize: 11,
      fontWeight: "500",
      color: colors.text.muted,
    },
    warningText: {
      color: colors.accent.warning,
    },
    dangerText: {
      color: colors.accent.danger,
    },
    descWrapper: {
      marginTop: 16,
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
      paddingTop: 14,
    },
    descTitle: {
      fontSize: 11,
      fontWeight: "700",
      textTransform: "uppercase",
      color: colors.text.muted,
      letterSpacing: 0.5,
      marginBottom: 6,
    },
    descText: {
      fontSize: 14,
      color: colors.text.secondary,
      lineHeight: 20,
    },
    wastageOverviewCard: {
      marginTop: 12,
      backgroundColor: "#fffbeb",
      borderWidth: 1,
      borderColor: "#fde68a",
      borderRadius: 12,
      padding: 12,
      gap: 10,
    },
    wastageOverviewHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    wastageOverviewIcon: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: "#fef3c7",
      justifyContent: "center",
      alignItems: "center",
    },
    wastageOverviewTitle: {
      fontSize: 13,
      fontWeight: "700",
      color: "#b45309",
    },
    wastageOverviewSub: {
      fontSize: 12,
      color: colors.text.secondary,
      marginTop: 1,
    },
    wastageOverviewStats: {
      flexDirection: "row",
      gap: 10,
      backgroundColor: colors.bg.card,
      borderRadius: 8,
      padding: 8,
    },
    wastageStatBox: {
      flex: 1,
    },
    wastageStatLabel: {
      fontSize: 10,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
    },
    wastageStatValue: {
      fontSize: 14,
      fontWeight: "800",
      color: "#b45309",
      marginTop: 2,
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
      letterSpacing: 0.8,
      marginBottom: 12,
      marginLeft: 4,
    },
    actionsContainer: {
      flexDirection: "row",
      gap: 12,
      marginBottom: 24,
    },
    stockActionButton: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      padding: 14,
      borderRadius: 12,
      gap: 10,
    },
    stockInBtn: {
      backgroundColor: colors.accent.success,
    },
    stockOutBtn: {
      backgroundColor: "#3b82f6",
    },
    stockActionBtnTitle: {
      color: colors.bg.card,
      fontWeight: "700",
      fontSize: 14,
    },
    stockActionBtnDesc: {
      color: "rgba(255, 255, 255, 0.8)",
      fontSize: 9,
      fontWeight: "500",
    },
    logsContainer: {
      gap: 10,
      paddingBottom: 30,
    },
    emptyLogsCard: {
      padding: 24,
      alignItems: "center",
      borderWidth: 1.5,
      borderStyle: "dashed",
      borderColor: colors.border.subtle,
      borderRadius: 12,
      backgroundColor: "#fafafa",
    },
    emptyLogsTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.muted,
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
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
      marginBottom: 10,
      backgroundColor: colors.bg.card,
    },
    logPurchaseCircleBg: {
      backgroundColor: "#ecfdf5",
    },
    logConsumeCircleBg: {
      backgroundColor: "#fee2e2",
    },
    logContentFlex: {
      flex: 1,
    },
    logTitleRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    logActionButtonsRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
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
    submitOutBtn: {
      backgroundColor: "#3b82f6",
    },
    submitLogBtnText: {
      color: colors.bg.card,
      fontWeight: "700",
      fontSize: 14,
    },
    disabledBtn: {
      opacity: 0.6,
    },
    dateSelector: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.bg.card,
      borderWidth: 1.5,
      borderColor: colors.border.medium,
      borderRadius: 8,
      paddingHorizontal: 10,
      height: 40,
      marginBottom: 10,
    },
    dateSelectorText: {
      fontSize: 14,
      color: colors.text.primary,
      fontWeight: "500",
    },
    dropdownSelector: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      backgroundColor: colors.bg.card,
      borderWidth: 1.5,
      borderColor: colors.border.medium,
      borderRadius: 8,
      paddingHorizontal: 10,
      height: 40,
      marginBottom: 10,
    },
    dropdownSelectorText: {
      fontSize: 14,
      color: colors.text.primary,
      fontWeight: "500",
    },
    dropdownListContainer: {
      maxHeight: 120,
      borderWidth: 1.5,
      borderColor: colors.border.medium,
      borderRadius: 8,
      marginBottom: 10,
      backgroundColor: colors.bg.primary,
      overflow: "hidden",
    },
    dropdownList: {
      padding: 2,
    },
    dropdownListItem: {
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    dropdownListItemText: {
      fontSize: 13,
      color: colors.text.primary,
    },
    calcRow: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#f0fdf4",
      padding: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: "#bbf7d0",
      marginBottom: 10,
    },
    calcLabel: {
      fontSize: 12,
      fontWeight: "600",
      color: "#166534",
    },
    calcVal: {
      fontSize: 13,
      fontWeight: "800",
      color: "#166534",
    },
    creditInfoAlert: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: "#fffbeb",
      borderWidth: 1,
      borderColor: "#fde68a",
      padding: 8,
      borderRadius: 8,
      gap: 6,
      marginBottom: 10,
    },
    creditInfoAlertText: {
      color: "#92400e",
      fontSize: 11,
      fontWeight: "600",
      flex: 1,
    },
    statementCardTop: {
      backgroundColor: colors.bg.card,
      borderTopLeftRadius: 16,
      borderTopRightRadius: 16,
      paddingTop: 14,
      paddingHorizontal: 14,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: colors.border.subtle,
    },
    statementItemContainer: {
      backgroundColor: colors.bg.card,
      paddingHorizontal: 14,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: colors.border.subtle,
    },
    statementCardFooter: {
      backgroundColor: colors.bg.card,
      borderBottomLeftRadius: 16,
      borderBottomRightRadius: 16,
      paddingBottom: 14,
      borderWidth: 1,
      borderTopWidth: 0,
      borderColor: colors.border.subtle,
      marginBottom: 18,
    },
    statementEmptyWrap: {
      backgroundColor: colors.bg.card,
      padding: 24,
      alignItems: "center",
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderColor: colors.border.subtle,
    },
    statementHeaderRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
      paddingBottom: 10,
      marginBottom: 12,
      gap: 8,
    },
    statementHeaderTitle: {
      fontSize: 13.5,
      fontWeight: "800",
      color: colors.text.primary,
      textTransform: "uppercase",
      letterSpacing: 0.4,
      flexShrink: 1,
    },
    statementCountBadge: {
      backgroundColor: `${colors.accent.primary}18`,
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 10,
    },
    statementCountText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    statementExportBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: `${colors.accent.primary}15`,
      borderWidth: 1,
      borderColor: `${colors.accent.primary}35`,
    },
    statementExportBtnText: {
      fontSize: 11.5,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    statementKpiRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
      marginBottom: 10,
    },
    statementKpiBox: {
      flex: 1,
      minWidth: "22%",
      backgroundColor: colors.bg.primary,
      borderRadius: 10,
      paddingVertical: 8,
      paddingHorizontal: 8,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    statementKpiLabel: {
      fontSize: 9.5,
      fontWeight: "700",
      color: colors.text.muted,
      textTransform: "uppercase",
    },
    statementKpiVal: {
      fontSize: 12.5,
      fontWeight: "800",
      color: colors.text.primary,
      marginTop: 2,
    },
    statementKpiUnit: {
      fontSize: 9.5,
      fontWeight: "600",
      color: colors.text.muted,
    },
    statementFinanceStrip: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.bg.primary,
      borderRadius: 8,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      marginBottom: 10,
    },
    statementFinanceText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    stmtFilterChip: {
      paddingVertical: 5,
      paddingHorizontal: 11,
      borderRadius: 16,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.medium,
    },
    stmtFilterChipActive: {
      backgroundColor: colors.accent.primary,
      borderColor: colors.accent.primary,
    },
    stmtFilterChipText: {
      fontSize: 11.5,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    stmtFilterChipTextActive: {
      color: "#FFFFFF",
      fontWeight: "700",
    },
    stmtCustomRangeRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginBottom: 8,
    },
    stmtCustomDateBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.medium,
      borderRadius: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    stmtCustomDateText: {
      fontSize: 11.5,
      fontWeight: "600",
      color: colors.text.primary,
    },
    stmtSearchBox: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.medium,
      borderRadius: 8,
      paddingHorizontal: 10,
      height: 36,
      marginBottom: 8,
    },
    stmtSearchInput: {
      flex: 1,
      fontSize: 12,
      color: colors.text.primary,
      paddingVertical: 0,
    },
    stmtTypeChip: {
      paddingVertical: 4,
      paddingHorizontal: 10,
      borderRadius: 8,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    stmtTypeChipActive: {
      backgroundColor: `${colors.accent.primary}18`,
      borderColor: colors.accent.primary,
    },
    stmtTypeChipText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    stmtTypeChipTextActive: {
      color: colors.accent.primary,
      fontWeight: "700",
    },
    stmtControlsRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
      marginBottom: 8,
    },
    stmtModeToggle: {
      flexDirection: "row",
      backgroundColor: colors.bg.primary,
      borderRadius: 8,
      padding: 2,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    stmtModeBtn: {
      paddingVertical: 5,
      paddingHorizontal: 10,
      borderRadius: 6,
    },
    stmtModeBtnActive: {
      backgroundColor: colors.accent.primary,
    },
    stmtModeBtnText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.secondary,
    },
    stmtModeBtnTextActive: {
      color: "#FFFFFF",
    },
    stmtSortBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingVertical: 5,
      paddingHorizontal: 9,
      borderRadius: 6,
      backgroundColor: `${colors.accent.primary}15`,
      borderWidth: 1,
      borderColor: `${colors.accent.primary}30`,
    },
    stmtSortBtnText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    stmtTableHeaderRow: {
      flexDirection: "row",
      paddingVertical: 8,
      paddingHorizontal: 4,
      borderBottomWidth: 1.5,
      borderBottomColor: colors.border.medium,
      backgroundColor: colors.bg.primary,
      borderRadius: 6,
    },
    stmtTableHeaderCell: {
      fontSize: 10,
      fontWeight: "800",
      color: colors.text.muted,
      textTransform: "uppercase",
    },
    statementRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      paddingVertical: 10,
      paddingHorizontal: 4,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    stmtDateText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.primary,
    },
    stmtTimeText: {
      fontSize: 9,
      color: colors.text.muted,
      marginTop: 1,
    },
    stmtParticularsTitle: {
      fontSize: 11.5,
      fontWeight: "700",
      color: colors.text.primary,
    },
    stmtSupplierTag: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.accent.primary,
      marginTop: 1,
    },
    stmtSubMeta: {
      fontSize: 9.5,
      fontWeight: "600",
      color: colors.text.secondary,
      marginTop: 1,
    },
    stmtNotesText: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 2,
    },
    stmtInlineActionBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
    },
    stmtInlineActionText: {
      fontSize: 10,
      fontWeight: "700",
    },
    stmtQtyText: {
      fontSize: 11.5,
      fontWeight: "800",
    },
    stmtCostText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.primary,
    },
    stmtRunningBalText: {
      fontSize: 12,
      fontWeight: "800",
      color: colors.accent.primary,
    },
    stmtUnitMini: {
      fontSize: 8.5,
      color: colors.text.muted,
    },
    resetStmtFiltersBtn: {
      marginTop: 10,
      paddingVertical: 6,
      paddingHorizontal: 14,
      borderRadius: 8,
      backgroundColor: `${colors.accent.primary}18`,
    },
    resetStmtFiltersText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    exportSummaryBox: {
      backgroundColor: colors.bg.primary,
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      marginBottom: 14,
      gap: 4,
    },
    exportSummaryLine: {
      fontSize: 12,
      color: colors.text.secondary,
    },
    exportOptionBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      backgroundColor: colors.bg.primary,
    },
    exportOptionTitle: {
      fontSize: 13.5,
      fontWeight: "700",
      color: colors.text.primary,
    },
    exportOptionSub: {
      fontSize: 11,
      color: colors.text.muted,
      marginTop: 1,
    },
  })
};
;
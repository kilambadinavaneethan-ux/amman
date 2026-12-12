import React, { useContext, useState, useMemo, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ScrollView,
  TextInput,
  Pressable,
  ActivityIndicator,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { useRouter } from "expo-router";
import { MaterialIcons } from "@expo/vector-icons";
import {
  buildPresentedDatesSet,
  computeAveragePurchaseDaysMap,
  computeBeforeLastIntervalMap,
  computePurchaseIntervalMap,
} from "../utils/rawMaterialIntervals";
import { useTheme } from "../src/context/ThemeContext";
import { ItemContext } from "../src/context/ItemContext";
import { RawMaterialContext } from "../src/context/RawMaterialContext";
import { RawMaterialSupplierContext } from "../src/context/RawMaterialSupplierContext";
import { UserContext } from "../src/context/UserContext";
import { WorkerContext } from "../src/context/WorkerContext";
import ProtectedRoute from "../src/components/ProtectedRoute";
import BackButton from "../src/components/BackButton";
import EasyCalendarModal from "../src/components/EasyCalendarModal";
import { useScrollRestoration } from "../src/context/ScrollContext";
import { useResponsive } from "../utils/responsive";
import LowStockConsumptionWarning from "../src/components/LowStockConsumptionWarning";

const DEFAULT_INTERVAL = {
  formatted: "N/A",
  unit: "",
  subtext: "No purchases logged",
  fullSubtext: "No purchases logged",
  workingDays: null,
};

const DEFAULT_BEFORE_LAST_INTERVAL = {
  formatted: "N/A",
  unit: "",
  subtext: "Need 3+ purchases",
  fullSubtext: "Log at least 3 purchases to compare the previous interval",
  workingDays: null,
};

const DEFAULT_AVERAGE_DAYS = {
  formatted: "N/A",
  unit: "",
  subtext: "No purchases logged",
  daysNumber: null,
};

function PurchaseIntervalRows({ averageDays, interval, beforeLastInterval, unitSuffix = "units", styles, colors }) {
  const rows = [
    {
      key: "avg",
      icon: "date-range",
      title: "Avg Purchase Days",
      data: averageDays,
    },
    {
      key: "last",
      icon: "history",
      title: "Last - Current",
      data: interval,
    },
    {
      key: "beforeLast",
      icon: "update",
      title: "Before Last",
      data: beforeLastInterval,
    },
  ];

  const formatQtyValue = (val) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return "0";
    return Number.isInteger(num) ? num.toLocaleString("en-IN") : num.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  };

  return (
    <>
      {rows.map((row) => {
        const isIntervalRow = row.key === "last" || row.key === "beforeLast";
        const hasLastQty = isIntervalRow && row.data?.lastQty !== undefined && row.data?.lastQty !== null;
        const hasCurrentQty = isIntervalRow && row.data?.currentQty !== undefined && row.data?.currentQty !== null;
        return (
          <View key={row.key} style={styles.modalIntervalRow}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", width: "100%", flexWrap: "wrap", gap: 6 }}>
              <View style={styles.modalIntervalHeader}>
                <MaterialIcons name={row.icon} size={15} color={colors.accent.primary} />
                <Text style={styles.modalIntervalTitle}>{row.title}</Text>
              </View>
              <Text style={styles.modalIntervalValue}>
                {row.data.formatted}
                {row.data.unit ? ` ${row.data.unit}` : ""}
                {row.data.subtext ? (
                  <Text style={styles.modalIntervalSubtext}> ({row.data.subtext})</Text>
                ) : null}
              </Text>
            </View>
            {(hasLastQty || hasCurrentQty) && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginLeft: 21, flexWrap: "wrap" }}>
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.secondary }}>
                  {row.key === "beforeLast"
                    ? `Qty: Before Last ${formatQtyValue(row.data.lastQty)} ${unitSuffix}  •  Last ${formatQtyValue(row.data.currentQty)} ${unitSuffix}`
                    : hasLastQty && hasCurrentQty
                      ? `Qty: Last ${formatQtyValue(row.data.lastQty)} ${unitSuffix}  •  Current ${formatQtyValue(row.data.currentQty)} ${unitSuffix}`
                      : `Qty: Current ${formatQtyValue(row.data.currentQty)} ${unitSuffix}`}
                </Text>
              </View>
            )}
          </View>
        );
      })}
    </>
  );
}

const MaterialStockCard = React.memo(function MaterialStockCard({
  material,
  currencySymbol,
  styles,
  colors,
  onOpenLog,
  onOpenInfo,
}) {
  const stock = Number(
    material.openingStock !== undefined ? material.openingStock : material.stock || 0
  );
  const threshold = Number(
    material.reorderLevel !== undefined ? material.reorderLevel : 5
  );

  let badge = { text: "Healthy", color: "#10B981", bg: "#ECFDF5" };
  if (stock === 0) {
    badge = { text: "Out of Stock", color: "#EF4444", bg: "#FEF2F2" };
  } else if (stock <= threshold) {
    badge = { text: "Low Stock", color: colors.accent.warning, bg: "#FFFBEB" };
  }

  return (
    <View style={styles.materialCard}>
      <View style={styles.cardHeader}>
        <View style={styles.cardInfo}>
          <Text style={styles.materialName}>{material.itemName}</Text>
          <Text style={styles.unitSuffix}>Unit: {material.rateType || "unit"}</Text>
        </View>
        <View style={styles.headerRightGroup}>
          <Pressable
            onPress={() => onOpenInfo(material)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Purchase info for ${material.itemName}`}
            style={({ pressed }) => [styles.infoBtn, pressed && styles.actionBtnPressed]}
          >
            <MaterialIcons name="info-outline" size={18} color={colors.accent.primary} />
          </Pressable>
          <View style={[styles.badge, { backgroundColor: badge.bg }]}>
            <Text style={[styles.badgeText, { color: badge.color }]} maxFontSizeMultiplier={1.15}>{badge.text}</Text>
          </View>
        </View>
      </View>

      <View style={styles.metricsRow}>
        <View style={styles.metricItem}>
          <Text style={styles.metricLabel} maxFontSizeMultiplier={1.15}>Current Stock</Text>
          <Text style={styles.metricValue} adjustsFontSizeToFit numberOfLines={1} minimumFontScale={0.75}>
            {stock} <Text style={styles.metricUnit}>{material.rateType || "units"}</Text>
          </Text>
        </View>
        <View style={styles.metricItem}>
          <Text style={styles.metricLabel} maxFontSizeMultiplier={1.15}>Unit Cost</Text>
          <Text style={styles.metricValue} adjustsFontSizeToFit numberOfLines={1} minimumFontScale={0.75}>
            {currencySymbol}{Number(material.costPrice || 0).toFixed(2)}
          </Text>
        </View>
      </View>

      {/* Log buttons */}
      <View style={styles.cardActions}>
        <Pressable
          style={({ pressed }) => [
            styles.actionBtn,
            styles.stockInBtn,
            pressed && styles.actionBtnPressed,
          ]}
          onPress={() => onOpenLog(material, "in")}
        >
          <MaterialIcons name="add-circle-outline" size={18} color={colors.accent.success} />
          <Text style={[styles.actionBtnText, styles.stockInBtnText]}>Log Stock In</Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [
            styles.actionBtn,
            styles.stockOutBtn,
            pressed && styles.actionBtnPressed,
          ]}
          onPress={() => onOpenLog(material, "out")}
        >
          <MaterialIcons name="remove-circle-outline" size={18} color={colors.accent.danger} />
          <Text style={[styles.actionBtnText, styles.stockOutBtnText]}>Log Stock Out</Text>
        </Pressable>
      </View>
    </View>
  );
});

function RawMaterialStockManager() {
  const { theme } = useTheme();
  const { colors, spacing, radius, shadows } = theme;
  const { scrollBottomPadding, kavBehavior, insets } = useResponsive();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const router = useRouter();
  const { scrollViewRef, handleScroll, handleContentSizeChange } = useScrollRestoration("/raw-material-stock");
  const { items, loading: itemsLoading } = useContext(ItemContext);
  const { addTransaction, logs } = useContext(RawMaterialContext);
  const { suppliers, loading: suppliersLoading } = useContext(RawMaterialSupplierContext);
  const { profile } = useContext(UserContext);
  const { allAttendance: workerAttendance } = useContext(WorkerContext);

  const currencySymbol = profile?.currency || "$";

  const [searchQuery, setSearchQuery] = useState("");
  const [activeMaterial, setActiveMaterial] = useState(null);
  const [infoMaterial, setInfoMaterial] = useState(null);
  const [logType, setLogType] = useState(null); // "in" | "out"
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [isPrefilledFromLast, setIsPrefilledFromLast] = useState(false);

  // Form Fields
  const [qty, setQty] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("balance"); // "fully" | "balance"
  const [amountPaid, setAmountPaid] = useState("0");
  const [selectedSupplierId, setSelectedSupplierId] = useState("");
  const [notes, setNotes] = useState("");
  const [showSupplierDropdown, setShowSupplierDropdown] = useState(false);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Set of calendar dates (YYYY-MM-DD) where at least one worker was present (excluding absent-only days)
  const presentedDates = useMemo(
    () => buildPresentedDatesSet(workerAttendance),
    [workerAttendance]
  );

  // Calculate average purchase days across all purchases, counting only worker working days
  const averagePurchaseDaysMap = useMemo(
    () =>
      computeAveragePurchaseDaysMap(logs, workerAttendance, presentedDates, {
        strictWorkingDaysOnly: true,
      }),
    [logs, workerAttendance, presentedDates]
  );

  // Calculate days between previous purchase and latest (current) purchase, counting only worker presented days
  const purchaseIntervalMap = useMemo(
    () => computePurchaseIntervalMap(logs, workerAttendance, presentedDates),
    [logs, workerAttendance, presentedDates]
  );

  // Calculate days between the 3rd-last purchase and 2nd-last (previous) purchase
  const beforeLastIntervalMap = useMemo(
    () => computeBeforeLastIntervalMap(logs, workerAttendance, presentedDates),
    [logs, workerAttendance, presentedDates]
  );

  // Get raw materials
  const rawMaterials = useMemo(
    () => (items || []).filter((item) => item.itemType === "raw_material"),
    [items]
  );

  // Search filtered raw materials
  const filteredMaterials = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return rawMaterials.filter((item) => {
      const nameMatch = (item.itemName || "").toLowerCase().includes(q);
      const descMatch = (item.description || "").toLowerCase().includes(q);
      return nameMatch || descMatch;
    });
  }, [rawMaterials, searchQuery]);

  const handleOpenLogModal = useCallback((material, type) => {
    setActiveMaterial(material);
    setLogType(type);
    setSelectedDate(new Date());
    setNotes("");
    setErrorMsg("");

    if (type === "in") {
      // Find the last purchase log for this specific raw material
      const lastPurchase = (logs || []).find(
        (l) => l.materialId === material.id && l.type === "purchase"
      );

      if (lastPurchase) {
        setQty(lastPurchase.quantity !== undefined && lastPurchase.quantity !== null ? String(lastPurchase.quantity) : "");
        setCostPrice(
          lastPurchase.costPerUnit !== undefined && lastPurchase.costPerUnit !== null
            ? String(lastPurchase.costPerUnit)
            : lastPurchase.rate !== undefined && lastPurchase.rate !== null
            ? String(lastPurchase.rate)
            : ""
        );
        setIsPrefilledFromLast(true);
      } else {
        setQty("");
        setCostPrice("");
        setIsPrefilledFromLast(false);
      }

      // Default to last purchase supplier or first supplier supplying this material if any
      const lastSupplier = lastPurchase?.supplierId
        ? suppliers.find((s) => s.id === lastPurchase.supplierId && s.status !== "inactive")
        : null;

      const defaultSupplier = lastSupplier || suppliers.find(
        (s) =>
          s.status !== "inactive" &&
          s.suppliedMaterials &&
          s.suppliedMaterials.includes(material.id)
      );
      setSelectedSupplierId(defaultSupplier ? defaultSupplier.id : "");
      setAmountPaid("0");
      setPaymentStatus("balance");
    } else if (type === "out") {
      // Find the last consumption log for this specific raw material
      const lastConsumption = (logs || []).find(
        (l) => l.materialId === material.id && l.type === "consumption"
      );

      if (lastConsumption && lastConsumption.quantity !== undefined && lastConsumption.quantity !== null) {
        setQty(String(lastConsumption.quantity));
        setIsPrefilledFromLast(true);
      } else {
        setQty("");
        setIsPrefilledFromLast(false);
      }
      setCostPrice("");
    } else {
      setQty("");
      setCostPrice("");
      setIsPrefilledFromLast(false);
    }
    
    setIsModalOpen(true);
  }, [logs, suppliers]);

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setActiveMaterial(null);
    setLogType(null);
    setQty("");
    setCostPrice("");
    setIsPrefilledFromLast(false);
    setShowSupplierDropdown(false);
  };

  // Helper to dynamically calculate total cost for Stock In
  const calculatedTotal = parseFloat(qty) * (parseFloat(costPrice) || 0);
  const isNotesRequired = logType === "in" && Boolean(activeMaterial?.isNotesCompulsory);

  const handleSaveTransaction = async () => {
    setErrorMsg("");
    const parsedQty = parseFloat(qty);

    if (isNaN(parsedQty) || parsedQty <= 0) {
      setErrorMsg("Quantity must be a valid positive number.");
      return;
    }

    const unitSuffix = activeMaterial.rateType || "unit";
    const currentStock = Number(
      activeMaterial.openingStock !== undefined
        ? activeMaterial.openingStock
        : activeMaterial.stock || 0
    );

    if (logType === "out") {
      if (parsedQty > currentStock) {
        setErrorMsg(`Not enough stock. Available: ${currentStock} ${unitSuffix}`);
        return;
      }

      setSaving(true);
      try {
        const success = await addTransaction({
          materialId: activeMaterial.id,
          materialName: activeMaterial.itemName,
          type: "consumption",
          quantity: parsedQty,
          unit: unitSuffix,
          notes: notes.trim(),
          date: selectedDate,
        });

        if (success) {
          handleCloseModal();
        } else {
          setErrorMsg("Failed to save transaction log. Please try again.");
        }
      } catch (err) {
        setErrorMsg(err.message || "An unexpected error occurred.");
      } finally {
        setSaving(false);
      }
    } else if (logType === "in") {
      if (isNotesRequired && !notes.trim()) {
        setErrorMsg("Notes / Reference is required for this material.");
        return;
      }

      const unitCost = parseFloat(costPrice) || 0;
      if (unitCost < 0) {
        setErrorMsg("Cost price cannot be negative.");
        return;
      }

      const totalVal = parsedQty * unitCost;
      let paidVal = totalVal;
      let remainingVal = 0;

      if (paymentStatus === "balance") {
        paidVal = amountPaid.trim() ? parseFloat(amountPaid) : 0;

        if (isNaN(paidVal) || paidVal < 0 || paidVal > totalVal) {
          setErrorMsg(
            `Amount Paid must be between 0 and total cost (${currencySymbol}${totalVal.toFixed(2)}).`
          );
          return;
        }
        remainingVal = totalVal - paidVal;

        if (remainingVal > 0 && !selectedSupplierId) {
          setErrorMsg("Please select a supplier to log a purchase with an outstanding balance.");
          return;
        }
      }
      const supplierObj = suppliers.find((s) => s.id === selectedSupplierId);

      setSaving(true);
      try {
        const success = await addTransaction({
          materialId: activeMaterial.id,
          materialName: activeMaterial.itemName,
          type: "purchase",
          quantity: parsedQty,
          costPerUnit: unitCost,
          totalCost: totalVal,
          amountPaid: paidVal,
          remainingBalance: remainingVal,
          supplierId: selectedSupplierId || null,
          supplierName: supplierObj ? supplierObj.name : null,
          unit: unitSuffix,
          notes: notes.trim(),
          date: selectedDate,
        });

        if (success) {
          handleCloseModal();
        } else {
          setErrorMsg("Failed to save transaction log. Please try again.");
        }
      } catch (err) {
        setErrorMsg(err.message || "An unexpected error occurred.");
      } finally {
        setSaving(false);
      }
    }
  };

  const handleOpenInfoModal = useCallback((material) => {
    setInfoMaterial(material);
  }, []);

  const handleCloseInfoModal = useCallback(() => {
    setInfoMaterial(null);
  }, []);

  const renderMaterialItem = useCallback(
    ({ item: material }) => (
      <MaterialStockCard
        material={material}
        currencySymbol={currencySymbol}
        styles={styles}
        colors={colors}
        onOpenLog={handleOpenLogModal}
        onOpenInfo={handleOpenInfoModal}
      />
    ),
    [currencySymbol, styles, colors, handleOpenLogModal, handleOpenInfoModal]
  );

  const keyExtractor = useCallback((material) => material.id, []);

  const loadingState = itemsLoading || suppliersLoading;

  return (
    <View style={styles.screen}>
      {/* Header */}
      <View style={styles.header}>
        <BackButton label="Home" onPress={() => router.push("/")} />
        <Text style={styles.headerTitle}>Material Quick Log</Text>
      </View>

      {/* Search bar */}
      <View style={styles.searchContainer}>
        <MaterialIcons name="search" size={20} color={colors.text.muted} style={styles.searchIcon} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search materials..."
          placeholderTextColor={colors.text.muted}
          value={searchQuery}
          onChangeText={setSearchQuery}
        />
        {searchQuery ? (
          <Pressable onPress={() => setSearchQuery("")}>
            <MaterialIcons name="close" size={20} color={colors.text.muted} />
          </Pressable>
        ) : null}
      </View>

      {loadingState ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={colors.accent.primary} />
          <Text style={styles.loadingText}>Syncing materials data...</Text>
        </View>
      ) : filteredMaterials.length === 0 ? (
        <View style={styles.centerContainer}>
          <MaterialIcons name="layers-clear" size={48} color={colors.border.medium} />
          <Text style={styles.noDataTitle}>No Materials Found</Text>
          <Text style={styles.noDataDesc}>
            Try searching for another name or add new raw materials in Settings.
          </Text>
        </View>
      ) : (
        <FlatList
          ref={scrollViewRef}
          data={filteredMaterials}
          keyExtractor={keyExtractor}
          renderItem={renderMaterialItem}
          contentContainerStyle={[styles.listContent, { paddingBottom: scrollBottomPadding }]}
          scrollEventThrottle={32}
          onScroll={handleScroll}
          onContentSizeChange={handleContentSizeChange}
          initialNumToRender={10}
          maxToRenderPerBatch={10}
          windowSize={5}
          removeClippedSubviews={true}
        />
      )}

      {/* Log Transaction Modal */}
      <Modal
        visible={isModalOpen}
        animationType="slide"
        transparent={true}
        onRequestClose={handleCloseModal}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={styles.modalOverlay}
        >
          <Pressable style={styles.modalDismiss} onPress={handleCloseModal} />
          
          <View style={styles.modalContent}>
            {/* Header */}
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {logType === "in" ? "📥 Log Stock In (Purchase)" : "📤 Log Stock Out (Consumption)"}
              </Text>
              <Pressable onPress={handleCloseModal} disabled={saving}>
                <MaterialIcons name="close" size={24} color={colors.text.muted} />
              </Pressable>
            </View>

            {errorMsg ? (
              <View style={styles.errorAlert}>
                <MaterialIcons name="error-outline" size={16} color={colors.accent.danger} />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            {activeMaterial && (
              <ScrollView style={styles.modalForm} keyboardShouldPersistTaps="handled">
                <Text style={styles.materialMetaLabel}>
                  Material: <Text style={styles.materialMetaVal}>{activeMaterial.itemName}</Text>
                </Text>

                {(() => {
                  const activeInterval = purchaseIntervalMap[activeMaterial.id] || DEFAULT_INTERVAL;
                  const activeBeforeLast = beforeLastIntervalMap[activeMaterial.id] || DEFAULT_BEFORE_LAST_INTERVAL;
                  const activeAverage = averagePurchaseDaysMap[activeMaterial.id] || DEFAULT_AVERAGE_DAYS;
                  return (
                    <View style={styles.modalIntervalBanner}>
                      <PurchaseIntervalRows
                        averageDays={activeAverage}
                        interval={activeInterval}
                        beforeLastInterval={activeBeforeLast}
                        unitSuffix={activeMaterial.rateType || "units"}
                        styles={styles}
                        colors={colors}
                      />
                    </View>
                  );
                })()}

                {isPrefilledFromLast && (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      marginTop: 4,
                      marginBottom: 8,
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      backgroundColor: `${colors.accent.primary}15`,
                      borderRadius: 6,
                      alignSelf: "flex-start",
                    }}
                  >
                    <MaterialIcons name="history" size={13} color={colors.accent.primary} />
                    <Text style={{ fontSize: 11, fontWeight: "600", color: colors.accent.primary }}>
                      {logType === "in"
                        ? "Auto-filled from last purchase transaction"
                        : "Auto-filled from last consumption transaction"}
                    </Text>
                  </View>
                )}

                {/* Transaction Date Selector */}
                <View style={styles.formGroup}>
                  <Text style={styles.inputLabel}>Date</Text>
                  <Pressable
                    style={styles.dateSelector}
                    onPress={() => !saving && setIsDatePickerOpen(true)}
                  >
                    <MaterialIcons
                      name="calendar-today"
                      size={18}
                      color={colors.accent.primary}
                      style={{ marginRight: 8 }}
                    />
                    <Text style={styles.dateSelectorText}>
                      {selectedDate.toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </Text>
                    <MaterialIcons
                      name="edit-calendar"
                      size={16}
                      color={colors.text.muted}
                      style={{ marginLeft: "auto" }}
                    />
                  </Pressable>
                </View>

                {logType === "out" ? (
                  <>
                    <View style={styles.formGroup}>
                      <Text style={styles.inputLabel}>
                        Quantity to Remove ({activeMaterial.rateType || "unit"})
                      </Text>
                      <TextInput
                        style={styles.input}
                        keyboardType="numeric"
                        placeholder={`Available: ${Number(
                          activeMaterial.openingStock !== undefined
                            ? activeMaterial.openingStock
                            : activeMaterial.stock || 0
                        )}`}
                        value={qty}
                        onChangeText={setQty}
                        editable={!saving}
                      />
                    </View>
                    <LowStockConsumptionWarning
                      currentStock={Number(
                        activeMaterial.openingStock !== undefined
                          ? activeMaterial.openingStock
                          : activeMaterial.stock || 0
                      )}
                      reorderThreshold={Number(
                        activeMaterial.reorderLevel !== undefined
                          ? activeMaterial.reorderLevel
                          : 5
                      )}
                      qtyInput={qty}
                      unit={activeMaterial.rateType || "unit"}
                    />
                  </>
                ) : (
                  <>
                    <View style={styles.formGroup}>
                      <Text style={styles.inputLabel}>
                        Quantity to Add ({activeMaterial.rateType || "unit"})
                      </Text>
                      <TextInput
                        style={styles.input}
                        keyboardType="numeric"
                        placeholder="Enter quantity"
                        placeholderTextColor={colors.text.muted}
                        value={qty}
                        onChangeText={setQty}
                        editable={!saving}
                      />
                    </View>

                    <View style={styles.formGroup}>
                      <Text style={styles.inputLabel}>Cost per Unit ({currencySymbol})</Text>
                      <TextInput
                        style={styles.input}
                        keyboardType="numeric"
                        placeholder="Enter cost per unit"
                        placeholderTextColor={colors.text.muted}
                        value={costPrice}
                        onChangeText={setCostPrice}
                        editable={!saving}
                      />
                    </View>

                    {/* Total summary info */}
                    {!isNaN(calculatedTotal) && calculatedTotal > 0 ? (
                      <View style={styles.totalSummary}>
                        <Text style={styles.totalSummaryLabel}>Total Cost Price:</Text>
                        <Text style={styles.totalSummaryVal}>
                          {currencySymbol}
                          {calculatedTotal.toFixed(2)}
                        </Text>
                      </View>
                    ) : null}

                    {/* Supplier Selector */}
                    <View style={styles.formGroup}>
                      <Text style={styles.inputLabel}>Select Supplier</Text>
                      <Pressable
                        style={styles.dropdownToggle}
                        onPress={() => !saving && setShowSupplierDropdown(!showSupplierDropdown)}
                      >
                        <Text style={styles.dropdownToggleText}>
                          {selectedSupplierId
                            ? suppliers.find((s) => s.id === selectedSupplierId)?.name || "Select Supplier"
                            : "No Supplier / Spot Purchase"}
                        </Text>
                        <MaterialIcons
                          name={showSupplierDropdown ? "arrow-drop-up" : "arrow-drop-down"}
                          size={24}
                          color={colors.text.muted}
                        />
                      </Pressable>

                      {showSupplierDropdown && (
                        <View style={styles.dropdownList}>
                          <Pressable
                            style={styles.dropdownItem}
                            onPress={() => {
                              setSelectedSupplierId("");
                              setShowSupplierDropdown(false);
                            }}
                          >
                            <Text style={styles.dropdownItemText}>No Supplier / Spot Purchase</Text>
                          </Pressable>
                          {suppliers
                            .filter((s) => s.status !== "inactive")
                            .map((supp) => (
                              <Pressable
                                key={supp.id}
                                style={styles.dropdownItem}
                                onPress={() => {
                                  setSelectedSupplierId(supp.id);
                                  setShowSupplierDropdown(false);
                                }}
                              >
                                <Text style={styles.dropdownItemText}>{supp.name}</Text>
                              </Pressable>
                            ))}
                        </View>
                      )}
                    </View>

                    <View style={styles.formGroup}>
                      <Text style={styles.inputLabel}>Payment Status</Text>
                      <View style={styles.statusGroup}>
                        <Pressable
                          style={[
                            styles.statusBtn,
                            paymentStatus === "fully" && styles.statusBtnActiveFully,
                          ]}
                          onPress={() => {
                            setPaymentStatus("fully");
                            setAmountPaid("");
                          }}
                          disabled={saving}
                        >
                          <MaterialIcons
                            name="check-circle"
                            size={16}
                            color={paymentStatus === "fully" ? "#1A1D27" : colors.text.muted}
                          />
                          <Text
                            style={[
                              styles.statusBtnText,
                              paymentStatus === "fully" && styles.statusBtnTextActive,
                            ]}
                          >
                            Fully Paid
                          </Text>
                        </Pressable>

                        <Pressable
                          style={[
                            styles.statusBtn,
                            paymentStatus === "balance" && styles.statusBtnActiveBalance,
                          ]}
                          onPress={() => {
                            setPaymentStatus("balance");
                            setAmountPaid("0");
                          }}
                          disabled={saving}
                        >
                          <MaterialIcons
                            name="account-balance"
                            size={16}
                            color={paymentStatus === "balance" ? "#1A1D27" : colors.text.muted}
                          />
                          <Text
                            style={[
                              styles.statusBtnText,
                              paymentStatus === "balance" && styles.statusBtnTextActive,
                            ]}
                          >
                            With Balance
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    {paymentStatus === "balance" && (
                      <View style={styles.formGroup}>
                        <Text style={styles.inputLabel}>
                          Amount Paid ({currencySymbol})
                        </Text>
                        <TextInput
                          style={styles.input}
                          keyboardType="numeric"
                          placeholder="e.g. 0 for full credit"
                          value={amountPaid}
                          onChangeText={setAmountPaid}
                          editable={!saving}
                        />
                      </View>
                    )}
                  </>
                )}

                <View style={styles.formGroup}>
                  <View style={styles.notesLabelRow}>
                    <Text style={[styles.inputLabel, { marginBottom: 0 }]}>
                      {isNotesRequired ? "Notes / Reference *" : "Notes / Reference"}
                    </Text>
                    {logType === "in" && (
                      <View
                        style={[
                          styles.notesStatusBadge,
                          isNotesRequired && styles.notesImportantBadge,
                        ]}
                      >
                        <Text
                          style={[
                            styles.notesStatusBadgeText,
                            isNotesRequired && styles.notesImportantBadgeText,
                          ]}
                        >
                          {isNotesRequired ? "Important • Required" : "Optional"}
                        </Text>
                      </View>
                    )}
                  </View>
                  <TextInput
                    style={[
                      styles.input,
                      styles.textArea,
                      isNotesRequired && !notes.trim() && styles.inputRequiredHighlight,
                    ]}
                    placeholder={
                      isNotesRequired
                        ? "Important: Enter bill number, supplier note, or reference (required)"
                        : "Reference logs, purchase bill numbers, etc."
                    }
                    placeholderTextColor={colors.text.muted}
                    multiline
                    numberOfLines={3}
                    value={notes}
                    onChangeText={setNotes}
                    editable={!saving}
                  />
                </View>

                {/* Submit button */}
                <Pressable
                  style={({ pressed }) => [
                    styles.submitBtn,
                    logType === "in" ? styles.submitBtnIn : styles.submitBtnOut,
                    pressed && styles.submitBtnPressed,
                    saving && styles.submitBtnDisabled,
                  ]}
                  onPress={handleSaveTransaction}
                  disabled={saving}
                >
                  {saving ? (
                    <ActivityIndicator size="small" color={colors.bg.card} />
                  ) : (
                    <Text style={styles.submitBtnText}>
                      {logType === "in" ? "Log Stock In" : "Log Stock Out"}
                    </Text>
                  )}
                </Pressable>
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Purchase Working Days Info Popup */}
      <Modal
        visible={Boolean(infoMaterial)}
        animationType="fade"
        transparent={true}
        onRequestClose={handleCloseInfoModal}
      >
        <View style={styles.infoModalOverlay}>
          <Pressable style={styles.infoModalBackdrop} onPress={handleCloseInfoModal} />
          {infoMaterial ? (
            <View style={styles.infoModalCard}>
              <View style={styles.infoModalHeader}>
                <View style={styles.infoModalTitleWrap}>
                  <Text style={styles.infoModalTitle} numberOfLines={2}>
                    {infoMaterial.itemName}
                  </Text>
                  <Text style={styles.infoModalSubtitle}>Purchase Working Days</Text>
                </View>
                <Pressable
                  onPress={handleCloseInfoModal}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Close info popup"
                  style={styles.infoModalCloseBtn}
                >
                  <MaterialIcons name="close" size={20} color={colors.text.muted} />
                </Pressable>
              </View>
              <View style={[styles.modalIntervalBanner, { marginTop: 0, marginBottom: 0 }]}>
                <PurchaseIntervalRows
                  averageDays={averagePurchaseDaysMap[infoMaterial.id] || DEFAULT_AVERAGE_DAYS}
                  interval={purchaseIntervalMap[infoMaterial.id] || DEFAULT_INTERVAL}
                  beforeLastInterval={beforeLastIntervalMap[infoMaterial.id] || DEFAULT_BEFORE_LAST_INTERVAL}
                  unitSuffix={infoMaterial.rateType || "units"}
                  styles={styles}
                  colors={colors}
                />
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Date Picker Modal */}
      <EasyCalendarModal
        visible={isDatePickerOpen}
        date={selectedDate}
        onSelectDate={(newDate) => {
          setSelectedDate(newDate);
          setIsDatePickerOpen(false);
        }}
        onClose={() => setIsDatePickerOpen(false)}
        title={logType === "in" ? "Select Stock In Date" : "Select Stock Out Date"}
      />
    </View>
  );
}

const getStyles = (theme) => {
  const { colors, spacing, radius, shadows } = theme;
  return StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg.primary,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingTop: 16,
    paddingBottom: 16,
    paddingHorizontal: 16,
    backgroundColor: colors.bg.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    marginRight: 16,
  },
  backText: {
    fontSize: 15,
    fontWeight: "600",
    color: colors.text.primary,
    marginLeft: 4,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: colors.text.primary,
  },
  searchContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.bg.card,
    borderRadius: 12,
    margin: 16,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    height: 44,
    fontSize: 14,
    color: colors.text.primary,
  },
  centerContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 32,
  },
  loadingText: {
    marginTop: 12,
    color: colors.text.muted,
    fontSize: 14,
  },
  noDataTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.text.secondary,
    marginTop: 16,
    marginBottom: 4,
  },
  noDataDesc: {
    fontSize: 13,
    color: colors.text.muted,
    textAlign: "center",
    lineHeight: 18,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 32,
  },
  materialCard: {
    backgroundColor: colors.bg.card,
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 12,
  },
  cardInfo: {
    flex: 1,
  },
  materialName: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.text.primary,
    marginBottom: 2,
  },
  unitSuffix: {
    fontSize: 12,
    color: colors.text.muted,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  headerRightGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  infoBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: `${colors.accent.primary}12`,
    borderWidth: 1,
    borderColor: `${colors.accent.primary}28`,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: "700",
  },
  metricsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    borderTopWidth: 1,
    borderTopColor: colors.border.subtle,
    paddingTop: 12,
    marginBottom: 16,
    gap: 12,
  },
  metricItem: {
    flexGrow: 1,
    flexBasis: "45%",
    minWidth: 120,
  },
  metricLabel: {
    fontSize: 11,
    color: colors.text.muted,
    fontWeight: "600",
    marginBottom: 2,
  },
  historyIconRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  metricValue: {
    fontSize: 14,
    fontWeight: "700",
    color: colors.text.primary,
  },
  metricUnit: {
    fontSize: 12,
    fontWeight: "normal",
    color: colors.text.muted,
  },
  metricSubtext: {
    fontSize: 9.5,
    color: colors.text.muted,
    marginTop: 2,
  },
  cardActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
  },
  actionBtn: {
    flex: 1,
    minWidth: 124,
    flexDirection: "row",
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
  },
  stockInBtn: {
    backgroundColor: "#ecfdf5",
    borderColor: "#a7f3d0",
  },
  stockOutBtn: {
    backgroundColor: "#fef2f2",
    borderColor: "#fecaca",
  },
  actionBtnPressed: {
    opacity: 0.7,
  },
  actionBtnText: {
    fontSize: 13,
    fontWeight: "700",
  },
  stockInBtnText: {
    color: "#065f46",
  },
  stockOutBtnText: {
    color: "#991b1b",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    justifyContent: "flex-end",
  },
  modalDismiss: {
    flex: 1,
  },
  modalContent: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    backgroundColor: colors.bg.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: Platform.OS === "ios" ? 40 : 24,
    maxHeight: "88%",
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.text.primary,
  },
  errorAlert: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fef2f2",
    borderRadius: 8,
    padding: 10,
    marginBottom: 16,
    gap: 8,
  },
  errorText: {
    color: colors.accent.danger,
    fontSize: 12,
    fontWeight: "600",
    flex: 1,
  },
  modalForm: {
    flexGrow: 0,
  },
  materialMetaLabel: {
    fontSize: 13,
    color: colors.text.muted,
    marginBottom: 16,
  },
  materialMetaVal: {
    fontWeight: "700",
    color: colors.text.primary,
  },
  modalIntervalBanner: {
    gap: 6,
    backgroundColor: `${colors.accent.primary}10`,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 6,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: `${colors.accent.primary}25`,
  },
  infoModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 20,
  },
  infoModalBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  infoModalCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: colors.bg.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 8,
  },
  infoModalHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 12,
  },
  infoModalTitleWrap: {
    flex: 1,
  },
  infoModalTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.text.primary,
  },
  infoModalSubtitle: {
    fontSize: 11.5,
    color: colors.text.muted,
    marginTop: 2,
  },
  infoModalCloseBtn: {
    padding: 4,
    borderRadius: 8,
  },
  modalIntervalRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 6,
  },
  modalIntervalHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  modalIntervalTitle: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.text.primary,
  },
  modalIntervalValue: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.accent.primary,
  },
  modalIntervalSubtext: {
    fontSize: 11,
    fontWeight: "400",
    color: colors.text.muted,
  },
  formGroup: {
    marginBottom: 16,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.text.secondary,
    marginBottom: 6,
  },
  notesLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 6,
  },
  notesStatusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: colors.bg.primary,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  notesImportantBadge: {
    backgroundColor: `${colors.accent.primary}15`,
    borderColor: colors.accent.primary,
  },
  notesStatusBadgeText: {
    fontSize: 10.5,
    fontWeight: "700",
    color: colors.text.muted,
  },
  notesImportantBadgeText: {
    color: colors.accent.primary,
  },
  inputRequiredHighlight: {
    borderColor: colors.accent.primary,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border.medium,
    borderRadius: 10,
    padding: 12,
    backgroundColor: colors.bg.primary,
    color: colors.text.primary,
    fontSize: 14,
  },
  textArea: {
    height: 72,
    textAlignVertical: "top",
  },
  totalSummary: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: colors.bg.primary,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  totalSummaryLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.text.muted,
  },
  totalSummaryVal: {
    fontSize: 15,
    fontWeight: "700",
    color: colors.text.primary,
  },
  dateSelector: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border.medium,
    borderRadius: 10,
    height: 44,
    paddingHorizontal: 12,
    backgroundColor: colors.bg.primary,
  },
  dateSelectorText: {
    fontSize: 14,
    color: colors.text.primary,
    fontWeight: "500",
  },
  dropdownToggle: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.border.medium,
    borderRadius: 10,
    padding: 12,
    backgroundColor: colors.bg.primary,
  },
  dropdownToggleText: {
    fontSize: 14,
    color: colors.text.primary,
  },
  dropdownList: {
    backgroundColor: colors.bg.card,
    borderWidth: 1,
    borderColor: colors.border.medium,
    borderRadius: 10,
    marginTop: 4,
    maxHeight: 150,
    overflow: "scroll",
    zIndex: 999,
  },
  dropdownItem: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  dropdownItemText: {
    fontSize: 14,
    color: colors.text.primary,
  },
  submitBtn: {
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    marginTop: 8,
  },
  submitBtnIn: {
    backgroundColor: colors.accent.success,
  },
  submitBtnOut: {
    backgroundColor: colors.accent.danger,
  },
  submitBtnPressed: {
    opacity: 0.85,
  },
  submitBtnDisabled: {
    backgroundColor: colors.text.muted,
  },
  submitBtnText: {
    color: colors.bg.card,
    fontWeight: "700",
    fontSize: 15,
  },
  statusGroup: {
    flexDirection: "row",
    gap: 12,
  },
  statusBtn: {
    flex: 1,
    flexDirection: "row",
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.border.medium,
    backgroundColor: colors.bg.card,
    gap: 6,
  },
  statusBtnActiveFully: {
    backgroundColor: colors.accent.success,
    borderColor: colors.accent.success,
  },
  statusBtnActiveBalance: {
    backgroundColor: colors.accent.warning,
    borderColor: colors.accent.warning,
  },
  statusBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.text.muted,
  },
  statusBtnTextActive: {
    color: colors.bg.card,
  },
});
};

export default function RawMaterialStockRoute() {
  return (
    <ProtectedRoute>
      <RawMaterialStockManager />
    </ProtectedRoute>
  );
}

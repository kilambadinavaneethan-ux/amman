import { MaterialIcons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
    addDoc,
    collection,
    deleteDoc,
    doc,
    onSnapshot,
    orderBy,
    query,
    updateDoc,
    where,
} from "firebase/firestore";
import { useContext, useEffect, useMemo, useState } from "react";
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from "react-native";
import AnimatedPage from "../../../src/components/AnimatedPage";
import BackButton from "../../../src/components/BackButton";
import EasyCalendarModal from "../../../src/components/EasyCalendarModal";
import ProtectedRoute from "../../../src/components/ProtectedRoute";
import { ItemContext } from "../../../src/context/ItemContext";
import { CustomerContext } from "../../../src/context/CustomerContext";
import { WorkerContext } from "../../../src/context/WorkerContext";
import { RawMaterialContext } from "../../../src/context/RawMaterialContext";
import { RawMaterialSupplierContext } from "../../../src/context/RawMaterialSupplierContext";
import { DeliveryPartnerContext } from "../../../src/context/DeliveryPartnerContext";
import { useTheme } from "../../../src/context/ThemeContext";
import { UserContext } from "../../../src/context/UserContext";
import { useResponsive } from "../../../utils/responsive";
import {
  buildItemAccountStatement,
  filterItemAccountStatement,
} from "../../../utils/itemStatement";
import {
  exportItemStatementCsv,
  exportItemStatementPdf,
  printItemStatement,
  shareItemStatementText,
} from "../../../src/services/sharing/itemStatementService";
import { db } from "../../../src/config/firebase";

const RATE_TYPE_LABELS = {
  piece: "Piece Rate",
  unit: "Unit Rate",
  bag: "Bag Rate",
};

const RATE_TYPE_SUFFIX = {
  piece: "piece",
  unit: "unit",
  bag: "bag",
};

const LOG_TYPE_CONFIG = {
  initial: { label: "Initial Stock", icon: "add-box", color: "#4f46e5", bg: "#e0e7ff" },
  opening: { label: "Opening Bal.", icon: "account-balance-wallet", color: "#4f46e5", bg: "#e0e7ff" },
  production: { label: "Production", icon: "build", color: "#059669", bg: "#d1fae5" },
  production_adjustment: { label: "Prod. Edit", icon: "build", color: "#059669", bg: "#d1fae5" },
  production_rollback: { label: "Prod. Rollback", icon: "history", color: "#d97706", bg: "#fef3c7" },
  sale: { label: "Billed Sale", icon: "shopping-cart", color: "#2563eb", bg: "#dbeafe" },
  purchase: { label: "Purchase Intake", icon: "add-shopping-cart", color: "#0d9488", bg: "#ccfbf1" },
  consumption: { label: "Consumption", icon: "trending-down", color: "#e11d48", bg: "#ffe4e6" },
  adjustment: { label: "Manual Audit", icon: "edit", color: "#7c3aed", bg: "#ede9fe" },
  rollback: { label: "Order Rollback", icon: "history", color: "#d97706", bg: "#fef3c7" },
};

function ItemDetailsScreen() {
  const { theme } = useTheme();
  const { colors, spacing, radius, shadows } = theme;
  const { insets, kavBehavior, hp, scrollBottomPadding } = useResponsive();
  const styles = useMemo(() => getStyles(theme), [theme]);
  const router = useRouter();
  const { id } = useLocalSearchParams();
  const { items, deleteItem, updateItem } = useContext(ItemContext);
  const { profile } = useContext(UserContext);
  const { customers } = useContext(CustomerContext) || {};
  const { workers } = useContext(WorkerContext) || {};
  const { logs: rawMaterialLogs, loading: loadingRawLogs } = useContext(RawMaterialContext) || {};
  const { suppliers } = useContext(RawMaterialSupplierContext) || {};
  const { partners } = useContext(DeliveryPartnerContext) || {};

  const item = items.find((itm) => itm.id === id);

  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [isEditingUnits, setIsEditingUnits] = useState(false);
  const [unitsInput, setUnitsInput] = useState("50");

  // Inline Opening Stock Quick Edit State
  const [isEditingOpeningStock, setIsEditingOpeningStock] = useState(false);
  const [openingStockInput, setOpeningStockInput] = useState("0");
  const [savingInlineStock, setSavingInlineStock] = useState(false);

  // Stock Logs CRUD & Audit Log State
  const [logModalVisible, setLogModalVisible] = useState(false);
  const [logModalMode, setLogModalMode] = useState("add"); // "add" | "edit"
  const [logBeingEdited, setLogBeingEdited] = useState(null);
  
  const [logType, setLogType] = useState("adjustment");
  const [logDirectionMode, setLogDirectionMode] = useState("add"); // "add" | "deduct"
  const [logQuantity, setLogQuantity] = useState("");
  const [logNotes, setLogNotes] = useState("");
  const [savingLog, setSavingLog] = useState(false);

  const [logSearchQuery, setLogSearchQuery] = useState("");
  const [logTypeFilter, setLogTypeFilter] = useState("All");
  const [logDirectionFilter, setLogDirectionFilter] = useState("All"); // "All" | "inflow" | "outflow"
  const [logSortOrder, setLogSortOrder] = useState("newest"); // "newest" | "oldest"
  const [stmtViewMode, setStmtViewMode] = useState("all"); // "all" | "daily"

  // Date Period / Customize Filter State for Audit Log
  const [logDatePreset, setLogDatePreset] = useState("all"); // "all" | "today" | "week" | "month" | "year" | "custom"
  const [logStartDate, setLogStartDate] = useState(null);
  const [logEndDate, setLogEndDate] = useState(null);
  const [isLogCalendarOpen, setIsLogCalendarOpen] = useState(false);
  const [logCalendarMode, setLogCalendarMode] = useState("start"); // "start" | "end"

  const [exportModalVisible, setExportModalVisible] = useState(false);
  const [exportingAction, setExportingAction] = useState(null);

  const [deleteLogModalVisible, setDeleteLogModalVisible] = useState(false);
  const [logBeingDeleted, setLogBeingDeleted] = useState(null);
  const [deletingLog, setDeletingLog] = useState(false);

  // Slot-wise Stock CRUD Modal State
  const [slotModalVisible, setSlotModalVisible] = useState(false);
  const [editingSlots, setEditingSlots] = useState([]);
  const [savingSlots, setSavingSlots] = useState(false);
  const [modalOpeningStock, setModalOpeningStock] = useState("0");
  const [modalStockNotes, setModalStockNotes] = useState("");

  const handleSaveInlineOpeningStock = async () => {
    setIsEditingOpeningStock(false);
    const parsed = parseInt(openingStockInput, 10);
    if (isNaN(parsed) || parsed < 0) {
      alert("Please enter a valid non-negative integer for opening stock.");
      setOpeningStockInput(
        String(item?.openingStock !== undefined ? item.openingStock : item?.stock || "0")
      );
      return;
    }

    const currentStockVal = Number(item?.openingStock !== undefined ? item.openingStock : item?.stock || 0);
    if (parsed === currentStockVal) return;

    setSavingInlineStock(true);
    try {
      let updatedSlots = Array.isArray(item?.openingStockSlots) && item.openingStockSlots.length > 0
        ? [...item.openingStockSlots]
        : [{ id: "1", slotName: "Main Stock", quantity: parsed, slotType: "o" }];

      if (updatedSlots.length === 1) {
        updatedSlots[0] = { ...updatedSlots[0], quantity: parsed };
      } else {
        const otherSlotsSum = updatedSlots.slice(1).reduce((acc, s) => acc + (Number(s.quantity) || 0), 0);
        if (parsed >= otherSlotsSum) {
          updatedSlots[0] = { ...updatedSlots[0], quantity: parsed - otherSlotsSum };
        } else {
          updatedSlots = updatedSlots.map((s, idx) => ({
            ...s,
            quantity: idx === 0 ? parsed : 0,
          }));
        }
      }

      await updateItem(item.id, {
        openingStock: parsed,
        openingStockSlots: updatedSlots,
      });
    } catch (e) {
      alert("Failed to update opening stock.");
    } finally {
      setSavingInlineStock(false);
    }
  };

  const handleOpenSlotModal = () => {
    const currentStockVal = Number(item?.openingStock !== undefined ? item.openingStock : item?.stock || 0);
    setModalOpeningStock(String(currentStockVal));
    setModalStockNotes("");

    let currentSlots = Array.isArray(item?.openingStockSlots) && item.openingStockSlots.length > 0
      ? item.openingStockSlots
      : [{ id: "1", slotName: "Slot 1", quantity: String(currentStockVal) }];

    setEditingSlots(
      currentSlots.map((s, idx) => ({
        id: s.id || String(idx + 1),
        slotName: s.slotName || `Slot ${idx + 1}`,
        quantity: String(s.quantity !== undefined ? s.quantity : (idx === 0 ? currentStockVal : 0)),
      }))
    );
    setSlotModalVisible(true);
  };

  const handleModalOpeningStockChange = (text) => {
    setModalOpeningStock(text);
  };

  const handleAutoBalanceSlots = () => {
    const targetStock = parseInt(modalOpeningStock, 10) || 0;
    if (editingSlots.length === 0) {
      setEditingSlots([{ id: "1", slotName: "Slot 1", quantity: String(targetStock) }]);
      return;
    }
    setEditingSlots((prev) => {
      const updated = [...prev];
      const otherSum = updated.slice(1).reduce((acc, cur) => acc + (parseInt(cur.quantity, 10) || 0), 0);
      updated[0] = {
        ...updated[0],
        quantity: String(Math.max(0, targetStock - otherSum)),
      };
      return updated;
    });
  };

  const handleDistributeEvenly = () => {
    const targetStock = parseInt(modalOpeningStock, 10) || 0;
    if (editingSlots.length === 0) return;
    const count = editingSlots.length;
    const base = Math.floor(targetStock / count);
    const remainder = targetStock % count;

    setEditingSlots((prev) =>
      prev.map((s, idx) => ({
        ...s,
        quantity: String(base + (idx === 0 ? remainder : 0)),
      }))
    );
  };

  const handleResetToSingleSlot = () => {
    const targetStock = parseInt(modalOpeningStock, 10) || 0;
    setEditingSlots([
      { id: "1", slotName: "Main Stock", quantity: String(targetStock) },
    ]);
  };

  const handleAddSlotInModal = () => {
    const targetStock = parseInt(modalOpeningStock, 10) || 0;
    const nextNum = editingSlots.length + 1;
    setEditingSlots((prev) => {
      const updated = [
        ...prev,
        { id: Date.now().toString(), slotName: `Slot ${nextNum}`, quantity: "0" },
      ];
      const otherSum = updated.slice(1).reduce((acc, cur) => acc + (parseInt(cur.quantity, 10) || 0), 0);
      updated[0].quantity = String(Math.max(0, targetStock - otherSum));
      return updated;
    });
  };

  const handleRemoveSlotInModal = (id) => {
    if (editingSlots.length <= 1) return;
    const targetStock = parseInt(modalOpeningStock, 10) || 0;
    setEditingSlots((prev) => {
      const updated = prev.filter((s) => s.id !== id);
      const otherSum = updated.slice(1).reduce((acc, cur) => acc + (parseInt(cur.quantity, 10) || 0), 0);
      updated[0].quantity = String(Math.max(0, targetStock - otherSum));
      return updated;
    });
  };

  const handleSlotNameChangeInModal = (id, text) => {
    setEditingSlots((prev) =>
      prev.map((s) => (s.id === id ? { ...s, slotName: text } : s))
    );
  };

  const handleSlotQtyChangeInModal = (id, text) => {
    const targetStock = parseInt(modalOpeningStock, 10) || 0;
    setEditingSlots((prev) => {
      const targetIndex = prev.findIndex((s) => s.id === id);
      if (targetIndex === -1) return prev;

      const updated = prev.map((s) => (s.id === id ? { ...s, quantity: text } : s));
      const parsedVal = parseInt(text, 10) || 0;

      if (targetIndex !== 0) {
        const otherSum = updated.slice(1).reduce((acc, cur) => acc + (parseInt(cur.quantity, 10) || 0), 0);
        updated[0].quantity = String(Math.max(0, targetStock - otherSum));
      } else if (targetIndex === 0 && updated.length > 1) {
        const otherSumExcept1 = updated.slice(2).reduce((acc, cur) => acc + (parseInt(cur.quantity, 10) || 0), 0);
        updated[1].quantity = String(Math.max(0, targetStock - parsedVal - otherSumExcept1));
      }

      return updated;
    });
  };

  const handleSaveSlotModal = async () => {
    const targetStock = parseInt(modalOpeningStock, 10);
    if (isNaN(targetStock) || targetStock < 0) {
      alert("Please enter a valid non-negative integer for total Opening Stock.");
      return;
    }

    setSavingSlots(true);
    try {
      const formatted = [];
      const totalSlots = editingSlots.length;
      for (let idx = 0; idx < totalSlots; idx++) {
        const slot = editingSlots[idx];
        if (!slot.slotName.trim()) {
          alert("Slot name cannot be empty.");
          setSavingSlots(false);
          return;
        }
        const q = parseInt(slot.quantity, 10);
        if (isNaN(q) || q < 0) {
          alert(`Invalid quantity for ${slot.slotName}`);
          setSavingSlots(false);
          return;
        }
        let computedRole = "o";
        if (idx === 0) computedRole = "-";
        else if (idx === totalSlots - 1 && totalSlots > 1) computedRole = "+";
        else computedRole = "o";

        formatted.push({
          id: slot.id,
          slotName: slot.slotName.trim(),
          quantity: q,
          slotType: computedRole,
        });
      }

      const totalFromSlots = formatted.reduce((acc, s) => acc + s.quantity, 0);
      if (totalFromSlots !== targetStock) {
        alert(`Sum of slot quantities (${totalFromSlots}) must equal total Opening Stock (${targetStock}). Use "Auto-Balance" or adjust slot quantities.`);
        setSavingSlots(false);
        return;
      }

      const previousStockVal = Number(item?.openingStock !== undefined ? item.openingStock : item?.stock || 0);

      await updateItem(item.id, {
        openingStock: targetStock,
        openingStockSlots: formatted,
      });

      if (modalStockNotes.trim() && targetStock !== previousStockVal) {
        const createdByName = profile?.name || profile?.businessName || profile?.email || "Admin";
        await addDoc(collection(db, "item_stock_logs"), {
          itemId: item.id,
          itemName: item.itemName,
          itemType: item.itemType || "product",
          type: "adjustment",
          quantity: targetStock - previousStockVal,
          previousStock: previousStockVal,
          newStock: targetStock,
          notes: modalStockNotes.trim(),
          createdBy: createdByName,
          date: new Date(),
          createdAt: new Date(),
        });
      }

      setSlotModalVisible(false);
    } catch (e) {
      alert("Failed to save slot stock split.");
    } finally {
      setSavingSlots(false);
    }
  };

  const handleOpenAddLog = () => {
    setLogModalMode("add");
    setLogBeingEdited(null);
    setLogType("adjustment");
    setLogDirectionMode("add");
    setLogQuantity("");
    setLogNotes("");
    setLogModalVisible(true);
  };

  const handleOpenEditLog = (log) => {
    setLogModalMode("edit");
    setLogBeingEdited(log);
    setLogType(log.type || "adjustment");
    const qNum = Number(log.quantity || 0);
    if (qNum < 0) {
      setLogDirectionMode("deduct");
      setLogQuantity(String(Math.abs(qNum)));
    } else {
      setLogDirectionMode("add");
      setLogQuantity(String(qNum));
    }
    setLogNotes(log.notes || "");
    setLogModalVisible(true);
  };

  const handleConfirmDeleteLog = (log) => {
    setLogBeingDeleted(log);
    setDeleteLogModalVisible(true);
  };

  const adjustSlotsHelper = (slots, changeQty, isProduction = false) => {
    if (!Array.isArray(slots) || slots.length === 0) return slots;
    let updatedSlots = slots.map((s) => ({ ...s }));
    const totalSlots = updatedSlots.length;

    if (isProduction) {
      // Production entry or production rollback targets Last Slot (+ Mfg)
      const lastIdx = totalSlots - 1;
      const currentQty = Number(updatedSlots[lastIdx].quantity || 0);
      const newQty = currentQty + changeQty;

      if (newQty >= 0) {
        updatedSlots[lastIdx].quantity = newQty;
      } else {
        // If + Mfg slot goes negative during rollback, zero out + Mfg slot and drain deficit backwards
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
    } else {
      if (changeQty < 0) {
        // Sales/Billed Deduction: FIFO drain starting from Slot 1 (- Bill)
        let deductRemaining = Math.abs(changeQty);
        const initialCount = updatedSlots.length;

        while (deductRemaining > 0 && updatedSlots.length > 0) {
          const firstQty = Number(updatedSlots[0].quantity || 0);
          if (firstQty <= deductRemaining) {
            deductRemaining -= firstQty;
            updatedSlots.shift();
          } else {
            updatedSlots[0].quantity = firstQty - deductRemaining;
            deductRemaining = 0;
          }
        }

        const deletedCount = initialCount - updatedSlots.length;
        if (deletedCount > 0) {
          for (let k = 0; k < deletedCount; k++) {
            updatedSlots.push({
              id: (Date.now() + k).toString(),
              slotName: `Slot ${updatedSlots.length + 1}`,
              quantity: 0,
            });
          }
        }
      } else if (changeQty > 0) {
        // Sales order cancellation/refund: Add back to Slot 1 (- Bill)
        const currentQty = Number(updatedSlots[0].quantity || 0);
        updatedSlots[0].quantity = currentQty + changeQty;
      }
    }

    const total = updatedSlots.length;
    return updatedSlots.map((s, idx) => ({
      ...s,
      slotName: s.slotName && !s.slotName.startsWith("Slot ") ? s.slotName : `Slot ${idx + 1}`,
      slotType: idx === 0 ? "-" : (idx === total - 1 && total > 1 ? "+" : "o"),
    }));
  };

  const handleSaveLog = async () => {
    const absVal = Math.abs(Number(logQuantity));
    if (isNaN(absVal) || absVal === 0) {
      alert("Please enter a valid non-zero quantity.");
      return;
    }
    const signedQty = logDirectionMode === "deduct" ? -absVal : absVal;

    setSavingLog(true);
    try {
      const currentStock = Number(item.openingStock !== undefined ? item.openingStock : item.stock || 0);
      const currentSlots = Array.isArray(item.openingStockSlots) ? item.openingStockSlots : [];
      const isProd = logType === "production" || logType === "production_adjustment";
      const createdByName = profile?.name || profile?.businessName || profile?.email || "Admin";

      if (logModalMode === "add") {
        const newStock = currentStock + signedQty;
        const newSlots = adjustSlotsHelper(currentSlots, signedQty, isProd);

        // 1. Add Log Entry
        await addDoc(collection(db, "item_stock_logs"), {
          itemId: item.id,
          itemName: item.itemName,
          itemType: item.itemType || "product",
          type: logType,
          quantity: signedQty,
          previousStock: currentStock,
          newStock: newStock,
          notes: logNotes.trim(),
          createdBy: createdByName,
          date: new Date(),
          createdAt: new Date(),
        });

        // 2. Update Item Current Stock directly in Firestore
        await updateDoc(doc(db, "items", item.id), {
          openingStock: newStock,
          openingStockSlots: newSlots,
          updatedAt: new Date(),
        });

      } else if (logModalMode === "edit" && logBeingEdited) {
        const oldQty = Number(logBeingEdited.quantity);
        const difference = signedQty - oldQty;
        const newItemStock = currentStock + difference;
        const isPrevProd = logBeingEdited.type === "production" || logBeingEdited.type === "production_adjustment";
        const newSlots = adjustSlotsHelper(currentSlots, difference, isPrevProd || isProd);

        // 1. Update Log Entry
        await updateDoc(doc(db, "item_stock_logs", logBeingEdited.id), {
          type: logType,
          quantity: signedQty,
          newStock: logBeingEdited.previousStock + signedQty,
          notes: logNotes.trim(),
          updatedAt: new Date(),
        });

        // 2. Update Item Current Stock directly in Firestore
        await updateDoc(doc(db, "items", item.id), {
          openingStock: newItemStock,
          openingStockSlots: newSlots,
          updatedAt: new Date(),
        });
      }

      setLogModalVisible(false);
    } catch (e) {
      alert("Failed to save stock movement log.");
    } finally {
      setSavingLog(false);
    }
  };

  const handleDeleteLog = async () => {
    if (!logBeingDeleted) return;
    setDeletingLog(true);
    try {
      const currentStock = Number(item.openingStock !== undefined ? item.openingStock : item.stock || 0);
      const qty = Number(logBeingDeleted.quantity);
      const newItemStock = currentStock - qty;
      const currentSlots = Array.isArray(item.openingStockSlots) ? item.openingStockSlots : [];
      const isProd = logBeingDeleted.type === "production" || logBeingDeleted.type === "production_adjustment";
      const newSlots = adjustSlotsHelper(currentSlots, -qty, isProd);

      // 1. Delete Log Entry
      await deleteDoc(doc(db, "item_stock_logs", logBeingDeleted.id));

      // 2. Adjust Item Stock directly in Firestore
      await updateDoc(doc(db, "items", item.id), {
        openingStock: newItemStock,
        openingStockSlots: newSlots,
        updatedAt: new Date(),
      });

      setDeleteLogModalVisible(false);
      setLogBeingDeleted(null);
    } catch (e) {
      alert("Failed to delete stock movement log.");
    } finally {
      setDeletingLog(false);
    }
  };

  useEffect(() => {
    if (item) {
      setUnitsInput(
        String(item.unitsPerBag !== undefined ? item.unitsPerBag : "50"),
      );
      setOpeningStockInput(
        String(item.openingStock !== undefined ? item.openingStock : item.stock || "0"),
      );
    }
  }, [item]);

  const handleSaveUnits = async () => {
    setIsEditingUnits(false);
    const parsed = parseInt(unitsInput, 10);
    if (isNaN(parsed) || parsed <= 0) {
      alert("Please enter a valid positive integer for units per bag.");
      setUnitsInput(
        String(item.unitsPerBag !== undefined ? item.unitsPerBag : "50"),
      );
      return;
    }
    try {
      await updateItem(item.id, {
        unitsPerBag: parsed,
      });
    } catch (e) {
      alert("Failed to update units per bag.");
    }
  };

  const currencySymbol = profile?.currency || "$";

  const [editingCustomerId, setEditingCustomerId] = useState(null);
  const [editingRateInput, setEditingRateInput] = useState("");

  const [stockLogs, setStockLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(true);

  useEffect(() => {
    if (!item?.id) {
      setStockLogs([]);
      return;
    }
    setStockLogs([]);
    setLoadingLogs(true);
    const logsCollection = collection(db, "item_stock_logs");
    const q = query(
      logsCollection,
      where("itemId", "==", item.id),
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const dbLogs = snapshot.docs.map((doc) => {
          const data = doc.data();
          return {
            id: doc.id,
            ...data,
            date: data.date
              ? data.date.toDate
                ? data.date.toDate()
                : new Date(data.date)
              : new Date(),
          };
        });

        // Sort in memory by date descending to avoid Firebase index error
        dbLogs.sort((a, b) => b.date.getTime() - a.date.getTime());

        setStockLogs(dbLogs);
        setLoadingLogs(false);
      },
      (error) => {
        setLoadingLogs(false);
      },
    );

    return () => unsubscribe();
  }, [item?.id]);

  const isRawMaterialItem = item?.itemType === "raw_material";
  const loadingStatement = loadingLogs || (isRawMaterialItem && Boolean(loadingRawLogs));

  const scopedStockLogs = useMemo(() => {
    if (!item?.id) return [];
    return (stockLogs || []).filter((log) => !log?.itemId || log.itemId === item.id);
  }, [stockLogs, item?.id]);

  const scopedRawMaterialLogs = useMemo(() => {
    if (!item?.id || !isRawMaterialItem) return [];
    return (rawMaterialLogs || []).filter(
      (log) => (log?.materialId ?? log?.itemId) === item.id
    );
  }, [rawMaterialLogs, item?.id, isRawMaterialItem]);

  const chronologicalStatement = useMemo(() => {
    if (!item?.id) return [];
    return buildItemAccountStatement({
      item,
      stockLogs: scopedStockLogs,
      rawMaterialLogs: scopedRawMaterialLogs,
    });
  }, [item, scopedStockLogs, scopedRawMaterialLogs]);

  const itemCurrentStockNum = Number(
    item?.openingStock !== undefined ? item?.openingStock : item?.stock || 0
  );

  const {
    filteredChronological,
    summary: stmtSummary,
    dailySummaries,
  } = useMemo(() => {
    return filterItemAccountStatement({
      item,
      chronologicalEntries: chronologicalStatement,
      currentStock: itemCurrentStockNum,
      datePreset: logDatePreset,
      customStart: logStartDate,
      customEnd: logEndDate,
      typeFilter: logTypeFilter,
      directionFilter: logDirectionFilter,
      searchQuery: logSearchQuery,
    });
  }, [
    item,
    chronologicalStatement,
    itemCurrentStockNum,
    logDatePreset,
    logStartDate,
    logEndDate,
    logTypeFilter,
    logDirectionFilter,
    logSearchQuery,
  ]);

  const displayedStatementEntries = useMemo(() => {
    return logSortOrder === "newest"
      ? [...filteredChronological].reverse()
      : filteredChronological;
  }, [filteredChronological, logSortOrder]);

  const displayedDailySummaries = useMemo(() => {
    return logSortOrder === "newest"
      ? [...dailySummaries].reverse()
      : dailySummaries;
  }, [dailySummaries, logSortOrder]);

  const statementPeriodLabel = useMemo(() => {
    if (logDatePreset === "all") return "All Time";
    if (logDatePreset === "today" || logDatePreset === "day") return "Today";
    if (logDatePreset === "week") return "Last 7 Days";
    if (logDatePreset === "month") return "This Month";
    if (logDatePreset === "year" || logDatePreset === "years") return "This Year";
    if (logDatePreset === "custom") {
      const sLabel = logStartDate ? logStartDate.toLocaleDateString("en-IN") : "Start";
      const eLabel = logEndDate ? logEndDate.toLocaleDateString("en-IN") : "Today";
      return `${sLabel} - ${eLabel}`;
    }
    return "All Time";
  }, [logDatePreset, logStartDate, logEndDate]);

  const handleOpenStatementExport = () => {
    if (chronologicalStatement.length === 0 && filteredChronological.length === 0) {
      alert("No statement entries available to export.");
      return;
    }
    setExportModalVisible(true);
  };

  const handleRunStatementExport = async (mode) => {
    if (!item) return;
    setExportingAction(mode);
    try {
      const payload = {
        item,
        unitSuffix: RATE_TYPE_SUFFIX[item?.rateType] || (isRawMaterialItem ? "bag" : "piece"),
        currencySymbol,
        periodLabel: statementPeriodLabel,
        entries: displayedStatementEntries,
        dailySummaries: displayedDailySummaries,
        summary: stmtSummary,
        company: profile || {},
      };
      if (mode === "pdf") {
        await exportItemStatementPdf(payload);
      } else if (mode === "csv") {
        await exportItemStatementCsv(payload);
      } else if (mode === "text") {
        await shareItemStatementText(payload);
      } else if (mode === "print") {
        await printItemStatement(payload);
      }
      setExportModalVisible(false);
    } finally {
      setExportingAction(null);
    }
  };

  const specialCustomers = useMemo(() => {
    const list = [];
    (customers || []).forEach((c) => {
      if (c.isSpecial) {
        list.push({
          id: c.id,
          name: c.name || "Unnamed Customer",
          badgeText: null,
          badgeColor: colors.accent.primary,
          entityType: "customer",
        });
      }
    });
    (workers || []).forEach((w) => {
      if (w.isSpecial) {
        list.push({
          id: w.id,
          name: w.name || "Unnamed Worker",
          badgeText: "Worker",
          badgeColor: colors.accent.info,
          entityType: "worker",
        });
      }
    });
    (suppliers || []).forEach((s) => {
      if (s.isSpecial) {
        list.push({
          id: s.id,
          name: s.name || s.supplierName || "Unnamed Supplier",
          badgeText: "Supplier",
          badgeColor: colors.accent.warning,
          entityType: "supplier",
        });
      }
    });
    (partners || []).forEach((p) => {
      if (p.isSpecial) {
        list.push({
          id: p.id,
          name: p.name || "Unnamed Partner",
          badgeText: "Delivery Partner",
          badgeColor: "#9B51E0",
          entityType: "delivery_partner",
        });
      }
    });
    return list;
  }, [customers, workers, suppliers, partners, colors]);

  if (!item) {
    return (
      <View style={styles.errorContainer}>
        <MaterialIcons
          name="error-outline"
          size={48}
          color={colors.accent.danger}
        />
        <Text style={styles.errorTitle}>Item Not Found</Text>
        <Text style={styles.errorDesc}>
          The item you are trying to view does not exist or has been deleted.
        </Text>
        <Pressable
          style={styles.backLink}
          onPress={() => router.push("/settings/items")}
        >
          <Text style={styles.backLinkText}>Return to Catalog</Text>
        </Pressable>
      </View>
    );
  }

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const ok = await deleteItem(item.id);
      setDeleteModalVisible(false);
      if (ok) {
        router.push("/settings/items");
      } else {
        alert("Failed to delete the item from database.");
      }
    } catch (e) {
      alert("An error occurred during deletion.");
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveSpecialRate = async (customerId) => {
    const rateValue = parseFloat(editingRateInput);
    if (isNaN(rateValue) || rateValue < 0) {
      alert("Please enter a valid rate.");
      return;
    }

    const currentSpecialRates = item.specialRates || {};
    const updatedRates = {
      ...currentSpecialRates,
      [customerId]: rateValue,
    };

    try {
      await updateItem(item.id, {
        specialRates: updatedRates,
      });
      setEditingCustomerId(null);
    } catch (e) {
      alert("Failed to save special rate.");
    }
  };

  const handleRemoveSpecialRate = async (customerId) => {
    const currentSpecialRates = { ...(item.specialRates || {}) };
    delete currentSpecialRates[customerId];

    try {
      await updateItem(item.id, {
        specialRates: currentSpecialRates,
      });
    } catch (e) {
      alert("Failed to remove special rate.");
    }
  };

  // Pricing calculations
  const sRate = Number(item.sellingRate || item.sellingPrice || 0);
  const cPrice = Number(item.costPrice || 0);
  const unitProfit = sRate - cPrice;
  const marginPercent = sRate > 0 ? (unitProfit / sRate) * 100 : 0;
  const markupPercent = cPrice > 0 ? (unitProfit / cPrice) * 100 : 0;

  const currentStock =
    item.openingStock !== undefined ? item.openingStock : item.stock || 0;
  const isLowStock = Number(currentStock) <= 5;
  const typeLabel = RATE_TYPE_LABELS[item.rateType] || "Piece Rate";
  const suffix = RATE_TYPE_SUFFIX[item.rateType] || "piece";

  let profitColor = "#5A5F72";
  if (unitProfit > 0)
    profitColor = "#10b981"; // green
  else if (unitProfit < 0) profitColor = "#ef4444"; // red

  return (
    <ScrollView
      contentContainerStyle={[
        styles.container,
        { paddingTop: Math.max(insets.top + 8, 16), paddingBottom: scrollBottomPadding },
      ]}
    >
      {/* Header Navigation */}
      <View style={styles.header}>
        <BackButton
          label="Catalog"
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.push("/settings/items");
            }
          }}
        />
        <View style={styles.headerActions}>
          <Pressable
            style={({ pressed }) => [
              styles.actionButton,
              styles.editAction,
              pressed && styles.buttonPressed,
            ]}
            onPress={() =>
              router.push({
                pathname: "/settings/items/edit",
                params: { itemId: item.id },
              })
            }
          >
            <MaterialIcons
              name="edit"
              size={18}
              color={colors.accent.primary}
            />
          </Pressable>
          <Pressable
            style={({ pressed }) => [
              styles.actionButton,
              styles.deleteAction,
              pressed && styles.buttonPressed,
            ]}
            onPress={() => setDeleteModalVisible(true)}
          >
            <MaterialIcons
              name="delete"
              size={18}
              color={colors.accent.danger}
            />
          </Pressable>
        </View>
      </View>

      {/* Details Card */}
      <View style={styles.detailsCard}>
        <View style={styles.contentBody}>
          {/* Rate Type Tag */}
          <View style={styles.categoryRow}>
            <View
              style={{ flexDirection: "row", gap: 8, alignItems: "center" }}
            >
              <Text style={styles.categoryTag}>{typeLabel}</Text>
              <Text
                style={[
                  styles.categoryTag,
                  item.itemType === "raw_material"
                    ? {
                        color: colors.accent.warning,
                        backgroundColor: "#fef3c7",
                      }
                    : {
                        color: colors.accent.primary,
                        backgroundColor: "#6C5CE720",
                      },
                ]}
              >
                {item.itemType === "raw_material"
                  ? "Raw Material"
                  : "Finished Product"}
              </Text>
              <View
                style={[
                  styles.categoryTag,
                  item.status === "Inactive"
                    ? {
                        color: colors.accent.danger,
                        backgroundColor: "#fef2f2",
                      }
                    : {
                        color: colors.accent.success,
                        backgroundColor: "#ecfdf5",
                      },
                  { flexDirection: "row", alignItems: "center", gap: 4 },
                ]}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor:
                      item.status === "Inactive"
                        ? "#ef4444"
                        : colors.accent.success,
                  }}
                />
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "700",
                    color:
                      item.status === "Inactive"
                        ? "#ef4444"
                        : colors.accent.success,
                  }}
                >
                  {item.status || "Active"}
                </Text>
              </View>
            </View>
            {isLowStock ? (
              <View
                style={[styles.stockAlertBadge, { backgroundColor: "#fffbeb" }]}
              >
                <MaterialIcons name="warning" size={12} color="#ea580c" />
                <Text style={[styles.stockAlertText, { color: "#ea580c" }]}>
                  Low Stock Warn
                </Text>
              </View>
            ) : (
              <View
                style={[styles.stockAlertBadge, { backgroundColor: "#ecfdf5" }]}
              >
                <MaterialIcons name="check" size={12} color="#059669" />
                <Text style={[styles.stockAlertText, { color: "#059669" }]}>
                  Healthy Stock
                </Text>
              </View>
            )}
          </View>

          {/* Item Name */}
          <Text style={styles.itemName}>{item.itemName}</Text>

          {/* Key Metric Blocks */}
          <View style={styles.metricsRow}>
            <View style={styles.metricCard}>
              <Text style={styles.metricLabel}>Selling Rate</Text>
              <Text style={styles.metricValue}>
                {currencySymbol}
                {sRate.toFixed(2)}
                <Text style={styles.suffixText}> / {suffix}</Text>
              </Text>
            </View>
            <View style={styles.metricCard}>
              <Text style={styles.metricLabel}>Opening Stock</Text>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginTop: 4,
                  height: 24,
                }}
              >
                {isEditingOpeningStock ? (
                  <View style={{ flexDirection: "row", alignItems: "center", flex: 1, gap: 4 }}>
                    <TextInput
                      style={{
                        flex: 1,
                        fontSize: 15,
                        fontWeight: "700",
                        color: colors.text.primary,
                        padding: 0,
                        borderBottomWidth: 1.5,
                        borderBottomColor: colors.accent.primary,
                      }}
                      value={openingStockInput}
                      onChangeText={setOpeningStockInput}
                      keyboardType="numeric"
                      autoFocus
                      onBlur={handleSaveInlineOpeningStock}
                      onSubmitEditing={handleSaveInlineOpeningStock}
                    />
                    {savingInlineStock ? (
                      <ActivityIndicator size="small" color={colors.accent.primary} />
                    ) : (
                      <>
                        <Pressable onPress={handleSaveInlineOpeningStock} style={{ padding: 2 }}>
                          <MaterialIcons name="check" size={16} color={colors.accent.success} />
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setOpeningStockInput(String(currentStock));
                            setIsEditingOpeningStock(false);
                          }}
                          style={{ padding: 2 }}
                        >
                          <MaterialIcons name="close" size={16} color={colors.text.muted} />
                        </Pressable>
                      </>
                    )}
                  </View>
                ) : (
                  <Pressable
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 4,
                      flex: 1,
                      height: "100%",
                    }}
                    onPress={() => setIsEditingOpeningStock(true)}
                  >
                    <Text
                      style={[
                        styles.metricValue,
                        { fontSize: 16, marginTop: 0 },
                        isLowStock && styles.lowStockText,
                      ]}
                    >
                      {currentStock} units
                    </Text>
                    <MaterialIcons
                      name="edit"
                      size={14}
                      color={colors.text.muted}
                    />
                  </Pressable>
                )}
              </View>
            </View>
            {item.itemType !== "raw_material" && (
              <View style={styles.metricCard}>
                <Text style={styles.metricLabel}>Units per Bag</Text>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginTop: 4,
                    height: 24,
                  }}
                >
                  {isEditingUnits ? (
                    <TextInput
                      style={{
                        flex: 1,
                        fontSize: 16,
                        fontWeight: "700",
                        color: colors.text.primary,
                        padding: 0,
                        borderBottomWidth: 1.5,
                        borderBottomColor: colors.accent.primary,
                      }}
                      value={unitsInput}
                      onChangeText={setUnitsInput}
                      keyboardType="numeric"
                      autoFocus
                      onBlur={handleSaveUnits}
                      onSubmitEditing={handleSaveUnits}
                    />
                  ) : (
                    <Pressable
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        flex: 1,
                        height: "100%",
                      }}
                      onPress={() => setIsEditingUnits(true)}
                    >
                      <Text
                        style={{
                          fontSize: 16,
                          fontWeight: "700",
                          color: colors.text.primary,
                        }}
                      >
                        {item.unitsPerBag !== undefined ? item.unitsPerBag : 50}
                      </Text>
                      <MaterialIcons
                        name="edit"
                        size={14}
                        color={colors.text.muted}
                      />
                    </Pressable>
                  )}
                </View>
              </View>
            )}
          </View>

          {/* Opening Stock Slot-Wise Breakdown */}
          <View style={styles.sectionTitleRow}>
            <Text style={styles.sectionTitle}>Opening Stock & Slots</Text>
            <Pressable
              style={({ pressed }) => [styles.addLogBtn, pressed && { opacity: 0.6 }]}
              onPress={handleOpenSlotModal}
            >
              <MaterialIcons name="tune" size={14} color={colors.accent.primary} />
              <Text style={styles.addLogBtnText}>Manage Stock & Slots</Text>
            </Pressable>
          </View>

          {Array.isArray(item.openingStockSlots) && item.openingStockSlots.length > 0 ? (
            <View style={styles.slotsCardContainer}>
              {item.openingStockSlots.map((s, idx) => {
                const totalOpen = Number(currentStock) || 1;
                const slotQty = Number(s.quantity) || 0;
                const pct = totalOpen > 0 ? Math.min(100, Math.round((slotQty / totalOpen) * 100)) : 0;
                const totalSlots = item.openingStockSlots.length;
                const isFirst = idx === 0;
                const isLast = idx === totalSlots - 1 && totalSlots > 1;

                let badgeBg = "#f8fafc";
                let badgeBorder = "#cbd5e1";
                let badgeText = "#64748b";
                let badgeLabel = "o Neutral";

                if (isFirst) {
                  badgeBg = "#fef2f2";
                  badgeBorder = "#fecaca";
                  badgeText = "#dc2626";
                  badgeLabel = "- Bill (Dec)";
                } else if (isLast) {
                  badgeBg = "#ecfdf5";
                  badgeBorder = "#a7f3d0";
                  badgeText = "#059669";
                  badgeLabel = "+ Mfg (Inc)";
                }

                return (
                  <View key={s.id || idx} style={styles.slotCardRow}>
                    <View style={styles.slotCardHeader}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <MaterialIcons name="dns" size={16} color={colors.accent.primary} />
                        <Text style={styles.slotCardTitle}>{s.slotName || `Slot ${idx + 1}`}</Text>
                        <View
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 2,
                            borderRadius: 6,
                            backgroundColor: badgeBg,
                            borderWidth: 1,
                            borderColor: badgeBorder,
                          }}
                        >
                          <Text style={{ fontSize: 10, fontWeight: "700", color: badgeText }}>
                            {badgeLabel}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.slotCardQty}>
                        {slotQty} units <Text style={styles.slotCardPct}>({pct}%)</Text>
                      </Text>
                    </View>
                    <View style={styles.slotProgressBarTrack}>
                      <View style={[styles.slotProgressBarFill, { width: `${pct}%` }]} />
                    </View>
                  </View>
                );
              })}
            </View>
          ) : (
            <View style={styles.emptySlotCard}>
              <MaterialIcons name="inventory-2" size={24} color={colors.accent.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.emptySlotText, { fontWeight: "600", color: colors.text.primary }]}>
                  {Number(currentStock) === 0 ? "Opening Stock: 0 units" : `Single Slot (${currentStock} units)`}
                </Text>
                <Text style={{ fontSize: 11, color: colors.text.muted, marginTop: 2 }}>
                  {Number(currentStock) === 0 
                    ? "Set initial opening stock or configure slot allocation." 
                    : "Stock is recorded as a single total. Split across slots to track specific racks or roles."}
                </Text>
              </View>
              <Pressable style={styles.splitSlotBtn} onPress={handleOpenSlotModal}>
                <MaterialIcons name={Number(currentStock) === 0 ? "add-box" : "call-split"} size={14} color={colors.accent.primary} />
                <Text style={styles.splitSlotBtnText}>
                  {Number(currentStock) === 0 ? "Set Stock" : "Manage Slots"}
                </Text>
              </Pressable>
            </View>
          )}

          {/* Pricing Margin Analytics */}
          <Text style={styles.sectionTitle}>Markup & Profit Analytics</Text>
          <View style={styles.profitDashboard}>
            <View style={styles.dashRow}>
              <Text style={styles.dashLabel}>Unit Cost Price</Text>
              <Text style={styles.dashVal}>
                {currencySymbol}
                {cPrice.toFixed(2)}
              </Text>
            </View>
            <View style={styles.dashRow}>
              <Text style={styles.dashLabel}>Gross Profit (per {suffix})</Text>
              <Text
                style={[
                  styles.dashVal,
                  { color: profitColor, fontWeight: "700" },
                ]}
              >
                {unitProfit >= 0 ? "+" : ""}
                {currencySymbol}
                {unitProfit.toFixed(2)}
              </Text>
            </View>
            <View style={styles.dashRow}>
              <Text style={styles.dashLabel}>Profit Margin</Text>
              <Text
                style={[
                  styles.dashVal,
                  { color: profitColor, fontWeight: "700" },
                ]}
              >
                {marginPercent.toFixed(1)}%
              </Text>
            </View>
            <View style={styles.dashRow}>
              <Text style={styles.dashLabel}>Cost Markup Percentage</Text>
              <Text
                style={[
                  styles.dashVal,
                  { color: profitColor, fontWeight: "700" },
                ]}
              >
                {markupPercent.toFixed(1)}%
              </Text>
            </View>
          </View>

          {/* Description */}
          <Text style={styles.sectionTitle}>Description & Notes</Text>
          <Text style={styles.description}>
            {item.description ||
              "No description or notes recorded for this product."}
          </Text>

          {/* Special Customer Rates System */}
          <Text style={styles.sectionTitle}>Special Customer Rates</Text>
          {specialCustomers.length === 0 ? (
            <View style={styles.emptySpecialCard}>
              <MaterialIcons name="stars" size={24} color={colors.text.muted} />
              <Text style={styles.emptySpecialText}>
                No special customers registered. Mark customers as Special Customer in their profile to set custom rates.
              </Text>
            </View>
          ) : (
            <View style={styles.specialRatesContainer}>
              {specialCustomers.map((cust) => {
                const specialRate = item.specialRates?.[cust.id];
                const isEditing = editingCustomerId === cust.id;

                return (
                  <View key={cust.id} style={styles.specialRateRow}>
                    <View style={styles.specialCustomerInfo}>
                      <MaterialIcons name="stars" size={16} color="#D97706" style={{ flexShrink: 0 }} />
                      <Text style={styles.specialCustomerName} numberOfLines={1}>{cust.name}</Text>
                      {cust.badgeText && (
                        <View style={{
                          backgroundColor: `${cust.badgeColor || colors.accent.primary}18`,
                          borderColor: `${cust.badgeColor || colors.accent.primary}40`,
                          borderWidth: 1,
                          borderRadius: 6,
                          paddingHorizontal: 6,
                          paddingVertical: 1,
                          marginLeft: 4,
                          flexShrink: 0,
                        }}>
                          <Text style={{ fontSize: 9.5, fontWeight: "800", color: cust.badgeColor || colors.accent.primary }}>
                            {cust.badgeText}
                          </Text>
                        </View>
                      )}
                    </View>

                    <View style={styles.specialRateActions}>
                      {isEditing ? (
                        <View style={styles.specialRateInputRow}>
                          <Text style={styles.rateCurrencySymbol}>{currencySymbol}</Text>
                          <TextInput
                            style={styles.specialRateInput}
                            value={editingRateInput}
                            onChangeText={setEditingRateInput}
                            keyboardType="numeric"
                            placeholder="0.00"
                            placeholderTextColor={colors.text.muted}
                            autoFocus
                          />
                          <Pressable
                            style={styles.specialRateSaveBtn}
                            onPress={() => handleSaveSpecialRate(cust.id)}
                          >
                            <MaterialIcons name="check" size={16} color={colors.accent.success} />
                          </Pressable>
                          <Pressable
                            style={styles.specialRateCancelBtn}
                            onPress={() => setEditingCustomerId(null)}
                          >
                            <MaterialIcons name="close" size={16} color={colors.accent.danger} />
                          </Pressable>
                        </View>
                      ) : (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                          <Text style={styles.specialRateText}>
                            {specialRate !== undefined 
                              ? `${currencySymbol}${Number(specialRate).toFixed(2)}`
                              : "Default Rate"}
                          </Text>
                          <Pressable
                            style={styles.specialRateEditBtn}
                            onPress={() => {
                              setEditingCustomerId(cust.id);
                              setEditingRateInput(specialRate !== undefined ? String(specialRate) : "");
                            }}
                          >
                            <MaterialIcons name="edit" size={16} color={colors.accent.primary} />
                          </Pressable>
                          {specialRate !== undefined && (
                            <Pressable
                              style={styles.specialRateDeleteBtn}
                              onPress={() => handleRemoveSpecialRate(cust.id)}
                            >
                              <MaterialIcons name="delete-outline" size={16} color={colors.accent.danger} />
                            </Pressable>
                          )}
                        </View>
                      )}
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          {/* Status Selection (Option Button) */}
          <Text style={styles.sectionTitle}>Product Status</Text>
          <View style={styles.statusSegmentRow}>
            {["Active", "Inactive"].map((s) => {
              const isActive = (item.status || "Active") === s;
              const activeBg = s === "Active" ? "#ecfdf5" : "#fef2f2";
              const activeBorder =
                s === "Active" ? "#10b981" : colors.accent.danger;
              const activeText =
                s === "Active" ? "#059669" : colors.accent.danger;

              return (
                <Pressable
                  key={s}
                  style={[
                    styles.mediumStatusBtn,
                    isActive && {
                      backgroundColor: activeBg,
                      borderColor: activeBorder,
                    },
                  ]}
                  onPress={async () => {
                    if ((item.status || "Active") !== s) {
                      try {
                        if (item.itemType !== "raw_material") {
                          if (s === "Active") {
                            // Deactivate all other active finished products first
                            const activeProducts = items.filter(
                              (i) =>
                                i.itemType !== "raw_material" &&
                                (i.status || "Active") === "Active" &&
                                i.id !== item.id,
                            );
                            for (const actProd of activeProducts) {
                              await updateItem(actProd.id, {
                                status: "Inactive",
                              });
                            }
                          } else {
                            // User is trying to deactivate this product.
                            // Check if there are other active finished products.
                            const otherActiveProducts = items.filter(
                              (i) =>
                                i.itemType !== "raw_material" &&
                                (i.status || "Active") === "Active" &&
                                i.id !== item.id,
                            );
                            if (otherActiveProducts.length === 0) {
                              alert(
                                "At least one finished product must remain active.",
                              );
                              return;
                            }
                          }
                        }
                        await updateItem(item.id, { status: s });
                      } catch (e) {
                        alert("Failed to update status.");
                      }
                    }
                  }}
                >
                  <MaterialIcons
                    name={s === "Active" ? "check-circle" : "cancel"}
                    size={16}
                    color={isActive ? activeText : colors.text.muted}
                    style={{ marginRight: 6 }}
                  />
                  <Text
                    style={[
                      styles.mediumStatusBtnText,
                      isActive && { color: activeText, fontWeight: "700" },
                    ]}
                  >
                    {s}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Item Account Statement Section */}
          <View style={styles.sectionTitleRow}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
              <Text style={styles.sectionTitle}>
                {isRawMaterialItem ? "Raw Material Account Statement" : "Product Account Statement"}
              </Text>
              <View style={{ backgroundColor: colors.accent.primary + "20", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12 }}>
                <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }}>
                  {stmtSummary.entryCount}
                </Text>
              </View>
            </View>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <Pressable
                style={({ pressed }) => [styles.exportLogBtn, pressed && { opacity: 0.6 }]}
                onPress={handleOpenStatementExport}
              >
                <MaterialIcons name="receipt-long" size={14} color={colors.accent.primary} />
                <Text style={[styles.exportLogBtnText, { color: colors.accent.primary, fontWeight: "700" }]}>
                  Statement
                </Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.addLogBtn, pressed && { opacity: 0.6 }]}
                onPress={handleOpenAddLog}
              >
                <MaterialIcons name="add" size={14} color={colors.accent.primary} />
                <Text style={styles.addLogBtnText}>Add Log</Text>
              </Pressable>
            </View>
          </View>

          {/* Account Statement Summary Cards (2x2 Reconciled Grid) */}
          <View style={styles.stmtSummaryGrid}>
            <View style={styles.stmtSummaryCard}>
              <Text style={styles.stmtSummaryLabel}>OPENING STOCK</Text>
              <Text style={styles.stmtSummaryValue}>
                {stmtSummary.openingStock} <Text style={styles.stmtSummaryUnit}>{suffix}</Text>
              </Text>
              <Text style={styles.stmtSummarySub}>{statementPeriodLabel}</Text>
            </View>

            <View style={[styles.stmtSummaryCard, { backgroundColor: "#ecfdf5", borderColor: "#a7f3d0" }]}>
              <Text style={[styles.stmtSummaryLabel, { color: "#047857" }]}>STOCK IN (+)</Text>
              <Text style={[styles.stmtSummaryValue, { color: "#059669" }]}>
                +{stmtSummary.totalInQty} <Text style={styles.stmtSummaryUnit}>{suffix}</Text>
              </Text>
              <Text style={[styles.stmtSummarySub, { color: "#047857" }]}>
                {isRawMaterialItem
                  ? `${stmtSummary.totalProduction > 0 ? `+${stmtSummary.totalProduction} prod` : "Purchases & In"}`
                  : `Prod: +${stmtSummary.totalProduction}`}
              </Text>
            </View>

            <View style={[styles.stmtSummaryCard, { backgroundColor: "#fef2f2", borderColor: "#fecaca" }]}>
              <Text style={[styles.stmtSummaryLabel, { color: "#b91c1c" }]}>STOCK OUT (-)</Text>
              <Text style={[styles.stmtSummaryValue, { color: "#dc2626" }]}>
                -{stmtSummary.totalOutQty} <Text style={styles.stmtSummaryUnit}>{suffix}</Text>
              </Text>
              <Text style={[styles.stmtSummarySub, { color: "#b91c1c" }]}>
                {isRawMaterialItem
                  ? "Used & Deductions"
                  : `Sales: ${stmtSummary.totalSales} ${suffix}`}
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
              <Text style={[styles.stmtSummaryLabel, { color: colors.accent.primary }]}>
                CLOSING STOCK
              </Text>
              <Text style={[styles.stmtSummaryValue, { color: colors.accent.primary }]}>
                {stmtSummary.closingStock} <Text style={styles.stmtSummaryUnit}>{suffix}</Text>
              </Text>
              <Text style={[styles.stmtSummarySub, { color: colors.accent.primary }]}>
                Val: {currencySymbol}
                {Number(stmtSummary.closingStockValue || 0).toLocaleString("en-IN", {
                  maximumFractionDigits: 0,
                })}
              </Text>
            </View>
          </View>

          {/* Financial / Movement Breakdown Strip */}
          <View style={styles.stmtValueStrip}>
            {isRawMaterialItem ? (
              <>
                <View style={styles.stmtValueStripItem}>
                  <Text style={styles.stmtValueStripLabel}>Purchase Value</Text>
                  <Text style={styles.stmtValueStripVal}>
                    {currencySymbol}
                    {Number(stmtSummary.totalPurchaseCost || 0).toLocaleString("en-IN", {
                      maximumFractionDigits: 2,
                    })}
                  </Text>
                </View>
                <View style={styles.stmtValueStripItem}>
                  <Text style={styles.stmtValueStripLabel}>Paid</Text>
                  <Text style={[styles.stmtValueStripVal, { color: "#059669" }]}>
                    {currencySymbol}
                    {Number(stmtSummary.totalAmountPaid || 0).toLocaleString("en-IN", {
                      maximumFractionDigits: 2,
                    })}
                  </Text>
                </View>
                <View style={styles.stmtValueStripItem}>
                  <Text style={styles.stmtValueStripLabel}>Supplier Due</Text>
                  <Text
                    style={[
                      styles.stmtValueStripVal,
                      { color: stmtSummary.totalSupplierDue > 0 ? "#dc2626" : colors.text.primary },
                    ]}
                  >
                    {currencySymbol}
                    {Number(stmtSummary.totalSupplierDue || 0).toLocaleString("en-IN", {
                      maximumFractionDigits: 2,
                    })}
                  </Text>
                </View>
              </>
            ) : (
              <>
                <View style={styles.stmtValueStripItem}>
                  <Text style={styles.stmtValueStripLabel}>Production</Text>
                  <Text style={[styles.stmtValueStripVal, { color: "#059669" }]}>
                    +{stmtSummary.totalProduction} {suffix}
                  </Text>
                </View>
                <View style={styles.stmtValueStripItem}>
                  <Text style={styles.stmtValueStripLabel}>Billed Sales</Text>
                  <Text style={[styles.stmtValueStripVal, { color: "#2563eb" }]}>
                    {stmtSummary.totalSales} ({currencySymbol}
                    {Number(stmtSummary.estSalesValue || 0).toLocaleString("en-IN", {
                      maximumFractionDigits: 0,
                    })}
                    )
                  </Text>
                </View>
                <View style={styles.stmtValueStripItem}>
                  <Text style={styles.stmtValueStripLabel}>Net Period Change</Text>
                  <Text
                    style={[
                      styles.stmtValueStripVal,
                      { color: stmtSummary.netChange >= 0 ? "#059669" : "#dc2626" },
                    ]}
                  >
                    {stmtSummary.netChange >= 0 ? `+${stmtSummary.netChange}` : stmtSummary.netChange}{" "}
                    {suffix}
                  </Text>
                </View>
              </>
            )}
          </View>

          {/* Statement Search and Filter Controls */}
          <View style={styles.auditFilterContainer}>
            {/* Date Period Filter Pills Row */}
            <View style={{ marginBottom: 4 }}>
              <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.muted, marginBottom: 4, textTransform: "uppercase" }}>
                Statement Period
              </Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
                {[
                  { key: "all", label: "All Time" },
                  { key: "today", label: "Day (Today)" },
                  { key: "week", label: "This Week" },
                  { key: "month", label: "This Month" },
                  { key: "year", label: "This Year" },
                  { key: "custom", label: "Custom Range" },
                ].map((preset) => {
                  const isSel = logDatePreset === preset.key;
                  return (
                    <Pressable
                      key={preset.key}
                      style={[
                        styles.filterChip,
                        isSel && { backgroundColor: "#059669", borderColor: "#059669" },
                      ]}
                      onPress={() => {
                        setLogDatePreset(preset.key);
                        if (preset.key === "custom" && !logStartDate) {
                          setLogStartDate(new Date());
                        }
                      }}
                    >
                      <Text style={[styles.filterChipText, isSel && { color: "#ffffff", fontWeight: "700" }]}>
                        {preset.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Custom Date Pickers Bar */}
              {logDatePreset === "custom" && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8, backgroundColor: colors.bg.primary, padding: 8, borderRadius: 10, borderWidth: 1, borderColor: colors.border.subtle }}>
                  <Pressable
                    style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.bg.card, paddingHorizontal: 10, height: 36, borderRadius: 8, borderWidth: 1, borderColor: colors.border.medium }}
                    onPress={() => {
                      setLogCalendarMode("start");
                      setIsLogCalendarOpen(true);
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>
                      {logStartDate ? logStartDate.toLocaleDateString("en-IN") : "Start Date"}
                    </Text>
                    <MaterialIcons name="event" size={16} color={colors.text.muted} />
                  </Pressable>

                  <Text style={{ fontSize: 12, color: colors.text.muted, fontWeight: "600" }}>to</Text>

                  <Pressable
                    style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.bg.card, paddingHorizontal: 10, height: 36, borderRadius: 8, borderWidth: 1, borderColor: colors.border.medium }}
                    onPress={() => {
                      setLogCalendarMode("end");
                      setIsLogCalendarOpen(true);
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "600", color: colors.text.primary }}>
                      {logEndDate ? logEndDate.toLocaleDateString("en-IN") : "End Date"}
                    </Text>
                    <MaterialIcons name="event" size={16} color={colors.text.muted} />
                  </Pressable>

                  {(logStartDate || logEndDate) && (
                    <Pressable
                      onPress={() => {
                        setLogStartDate(null);
                        setLogEndDate(null);
                      }}
                      style={{ padding: 6 }}
                    >
                      <MaterialIcons name="cancel" size={18} color={colors.accent.danger} />
                    </Pressable>
                  )}
                </View>
              )}
            </View>

            {/* Search Input Bar */}
            <View style={styles.auditSearchBox}>
              <MaterialIcons name="search" size={16} color={colors.text.muted} />
              <TextInput
                style={styles.auditSearchInput}
                value={logSearchQuery}
                onChangeText={setLogSearchQuery}
                placeholder="Search particulars, supplier, notes, author..."
                placeholderTextColor={colors.text.muted}
              />
              {logSearchQuery.length > 0 && (
                <Pressable onPress={() => setLogSearchQuery("")} style={{ padding: 2 }}>
                  <MaterialIcons name="cancel" size={16} color={colors.text.muted} />
                </Pressable>
              )}
            </View>

            {/* Type Filter Pills Row */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 4 }}>
              {(isRawMaterialItem
                ? ["All", "purchase", "consumption", "sale", "adjustment", "production", "rollback"]
                : ["All", "production", "sale", "adjustment", "rollback"]
              ).map((typeKey) => {
                const isSelected = logTypeFilter === typeKey;
                const labelText = typeKey === "All" ? "All Types" : (LOG_TYPE_CONFIG[typeKey]?.label || typeKey);
                return (
                  <Pressable
                    key={typeKey}
                    style={[
                      styles.filterChip,
                      isSelected && { backgroundColor: colors.accent.primary, borderColor: colors.accent.primary }
                    ]}
                    onPress={() => setLogTypeFilter(typeKey)}
                  >
                    <Text style={[styles.filterChipText, isSelected && { color: "#ffffff", fontWeight: "700" }]}>
                      {labelText}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Sub-Filters: View Mode + Direction + Sorting */}
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
              {/* View Mode Switcher */}
              <View style={styles.stmtModeSwitcher}>
                <Pressable
                  style={[styles.stmtModeBtn, stmtViewMode === "all" && styles.stmtModeBtnActive]}
                  onPress={() => setStmtViewMode("all")}
                >
                  <Text
                    style={[
                      styles.stmtModeBtnText,
                      stmtViewMode === "all" && styles.stmtModeBtnTextActive,
                    ]}
                  >
                    All Entries
                  </Text>
                </Pressable>
                <Pressable
                  style={[styles.stmtModeBtn, stmtViewMode === "daily" && styles.stmtModeBtnActive]}
                  onPress={() => setStmtViewMode("daily")}
                >
                  <Text
                    style={[
                      styles.stmtModeBtnText,
                      stmtViewMode === "daily" && styles.stmtModeBtnTextActive,
                    ]}
                  >
                    Daily Summary
                  </Text>
                </Pressable>
              </View>

              <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
                {[
                  { value: "All", label: "All" },
                  { value: "inflow", label: "+ In" },
                  { value: "outflow", label: "- Out" },
                ].map((d) => {
                  const isSel = logDirectionFilter === d.value;
                  return (
                    <Pressable
                      key={d.value}
                      style={[
                        styles.dirChip,
                        isSel && d.value === "inflow" && { backgroundColor: "#ecfdf5", borderColor: "#059669" },
                        isSel && d.value === "outflow" && { backgroundColor: "#fef2f2", borderColor: "#dc2626" },
                        isSel && d.value === "All" && { backgroundColor: colors.accent.primary + "15", borderColor: colors.accent.primary },
                      ]}
                      onPress={() => setLogDirectionFilter(d.value)}
                    >
                      <Text
                        style={[
                          styles.dirChipText,
                          isSel && d.value === "inflow" && { color: "#059669", fontWeight: "700" },
                          isSel && d.value === "outflow" && { color: "#dc2626", fontWeight: "700" },
                          isSel && d.value === "All" && { color: colors.accent.primary, fontWeight: "700" },
                        ]}
                      >
                        {d.label}
                      </Text>
                    </Pressable>
                  );
                })}

                {/* Sort Toggle Button */}
                <Pressable
                  style={({ pressed }) => [styles.sortOrderBtn, pressed && { opacity: 0.6 }]}
                  onPress={() => setLogSortOrder((prev) => (prev === "newest" ? "oldest" : "newest"))}
                >
                  <MaterialIcons name="swap-vert" size={14} color={colors.text.secondary} />
                  <Text style={styles.sortOrderBtnText}>
                    {logSortOrder === "newest" ? "Newest" : "Oldest"}
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>

          {/* Columnar Account Statement Table */}
          {loadingStatement ? (
            <View style={{ paddingVertical: 30, alignItems: "center" }}>
              <ActivityIndicator size="small" color={colors.accent.primary} />
            </View>
          ) : (stmtViewMode === "all" ? displayedStatementEntries.length === 0 : displayedDailySummaries.length === 0) ? (
            <View style={styles.emptyAuditState}>
              <MaterialIcons name="receipt-long" size={32} color={colors.text.muted} />
              <Text style={styles.emptyAuditTitle}>No Statement Entries Found</Text>
              <Text style={styles.emptyAuditDesc}>
                {chronologicalStatement.length === 0
                  ? "No stock movement transactions recorded for this item yet."
                  : "No entries match your active filters or search parameters."}
              </Text>
              {(logSearchQuery !== "" || logTypeFilter !== "All" || logDirectionFilter !== "All" || logDatePreset !== "all") && (
                <Pressable
                  style={styles.resetFiltersBtn}
                  onPress={() => {
                    setLogSearchQuery("");
                    setLogTypeFilter("All");
                    setLogDirectionFilter("All");
                    setLogDatePreset("all");
                    setLogStartDate(null);
                    setLogEndDate(null);
                  }}
                >
                  <Text style={styles.resetFiltersBtnText}>Reset All Filters</Text>
                </Pressable>
              )}
            </View>
          ) : stmtViewMode === "all" ? (
            <View style={styles.stmtTableWrapper}>
              <View style={styles.stmtTableHeader}>
                <Text style={[styles.stmtTh, styles.stmtColDate]}>Date</Text>
                <Text style={[styles.stmtTh, styles.stmtColPart]}>Particulars</Text>
                <Text style={[styles.stmtTh, styles.stmtColQty, styles.stmtThRight]}>Qty</Text>
                <Text style={[styles.stmtTh, styles.stmtColVal, styles.stmtThRight]}>Value</Text>
                <Text style={[styles.stmtTh, styles.stmtColBal, styles.stmtThRight]}>Bal</Text>
              </View>

              {displayedStatementEntries.map((entry, idx) => {
                const dateDay = entry.date
                  ? entry.date.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })
                  : "-";
                const dateTime = entry.date
                  ? entry.date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                  : "";
                const isInitial = entry.type === "initial" || entry.type === "opening";
                const isIn = entry.stockDelta > 0;
                const isOut = entry.stockDelta < 0;
                const qtyDisplay = isInitial
                  ? `${entry.runningStock}`
                  : isIn
                    ? `+${entry.stockDelta}`
                    : `${entry.stockDelta}`;
                const qtyColor = isInitial
                  ? "#4f46e5"
                  : isIn
                    ? "#059669"
                    : isOut
                      ? "#dc2626"
                      : colors.text.secondary;

                const config = LOG_TYPE_CONFIG[entry.type] || {
                  label: entry.label || (entry.type || "ENTRY").toUpperCase(),
                  icon: "swap-vert",
                  color: colors.text.secondary,
                  bg: colors.bg.primary,
                };

                const valAmount =
                  entry.totalCost > 0
                    ? entry.totalCost
                    : entry.type === "sale" && entry.totalValue > 0
                      ? entry.totalValue
                      : entry.totalValue > 0
                        ? entry.totalValue
                        : 0;

                const canMutateEntry =
                  (entry.editable ||
                    (entry.source === "item_stock_logs" && entry.type !== "initial")) &&
                  Boolean(entry.originalLog);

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
                        <View style={[styles.stmtTypePill, { backgroundColor: config.bg }]}>
                          <View style={[styles.stmtTypePillDot, { backgroundColor: config.color }]} />
                          <Text style={[styles.stmtTypePillText, { color: config.color }]} numberOfLines={1}>
                            {config.label}
                          </Text>
                        </View>
                        {canMutateEntry && (
                          <View style={styles.stmtInlineActions}>
                            <Pressable
                              style={({ pressed }) => [styles.stmtInlineBtn, pressed && { opacity: 0.6 }]}
                              onPress={() => handleOpenEditLog(entry.originalLog)}
                              hitSlop={6}
                            >
                              <MaterialIcons name="edit" size={12} color={colors.text.secondary} />
                            </Pressable>
                            <Pressable
                              style={({ pressed }) => [styles.stmtInlineBtn, pressed && { opacity: 0.6 }]}
                              onPress={() => handleConfirmDeleteLog(entry.originalLog)}
                              hitSlop={6}
                            >
                              <MaterialIcons name="delete" size={12} color={colors.accent.danger} />
                            </Pressable>
                          </View>
                        )}
                      </View>

                      <Text style={styles.stmtPartMeta} numberOfLines={1}>
                        {isInitial
                          ? "Opening Stock Balance"
                          : `Prev ${entry.previousStock} ➔ ${entry.runningStock}`}
                        {entry.supplierName ? ` • ${entry.supplierName}` : ""}
                        {!entry.supplierName && entry.createdBy ? ` • ${entry.createdBy}` : ""}
                      </Text>

                      {entry.notes ? (
                        <Text style={styles.stmtPartNotes} numberOfLines={2}>
                          {entry.notes}
                        </Text>
                      ) : null}
                    </View>

                    {/* Qty */}
                    <View style={styles.stmtColQty}>
                      <Text style={[styles.stmtQtyText, { color: qtyColor }]}>{qtyDisplay}</Text>
                      <Text style={styles.stmtBalUnit}>{suffix}</Text>
                    </View>

                    {/* Value */}
                    <View style={styles.stmtColVal}>
                      <Text style={styles.stmtValText}>
                        {valAmount > 0
                          ? `${currencySymbol}${Number(valAmount).toLocaleString("en-IN", {
                              maximumFractionDigits: 0,
                            })}`
                          : "-"}
                      </Text>
                      {entry.remainingBalance > 0 && (
                        <View style={styles.stmtDueBadge}>
                          <Text style={styles.stmtDueBadgeText}>
                            Due {currencySymbol}
                            {Number(entry.remainingBalance).toLocaleString("en-IN", {
                              maximumFractionDigits: 0,
                            })}
                          </Text>
                        </View>
                      )}
                    </View>

                    {/* Balance */}
                    <View style={styles.stmtColBal}>
                      <Text style={styles.stmtBalText}>{entry.runningStock}</Text>
                      <Text style={styles.stmtBalUnit}>{suffix}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          ) : (
            <View style={styles.stmtTableWrapper}>
              <View style={styles.stmtTableHeader}>
                <Text style={[styles.stmtTh, styles.stmtColPart]}>Date</Text>
                <Text style={[styles.stmtTh, styles.stmtColDayIn, styles.stmtThRight]}>In (+)</Text>
                <Text style={[styles.stmtTh, styles.stmtColDayOut, styles.stmtThRight]}>Out (-)</Text>
                <Text style={[styles.stmtTh, styles.stmtColVal, styles.stmtThRight]}>Value</Text>
                <Text style={[styles.stmtTh, styles.stmtColBal, styles.stmtThRight]}>Closing</Text>
              </View>

              {displayedDailySummaries.map((row, idx) => (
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
                  <View style={styles.stmtColDayIn}>
                    <Text
                      style={[
                        styles.stmtQtyText,
                        { color: row.inQty > 0 ? "#059669" : colors.text.muted },
                      ]}
                    >
                      {row.inQty > 0 ? `+${row.inQty}` : "-"}
                    </Text>
                  </View>
                  <View style={styles.stmtColDayOut}>
                    <Text
                      style={[
                        styles.stmtQtyText,
                        { color: row.outQty > 0 ? "#dc2626" : colors.text.muted },
                      ]}
                    >
                      {row.outQty > 0 ? `-${row.outQty}` : "-"}
                    </Text>
                  </View>
                  <View style={styles.stmtColVal}>
                    <Text style={styles.stmtValText}>
                      {row.value > 0
                        ? `${currencySymbol}${Number(row.value).toLocaleString("en-IN", {
                            maximumFractionDigits: 0,
                          })}`
                        : "-"}
                    </Text>
                  </View>
                  <View style={styles.stmtColBal}>
                    <Text style={styles.stmtBalText}>{row.closingStock}</Text>
                    <Text style={styles.stmtBalUnit}>{suffix}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}

          {/* Metadata info */}
          <View style={styles.divider} />
          <View style={styles.metaInfo}>
            <Text style={styles.metaText}>
              Catalog Created:{" "}
              {item.createdAt
                ? new Date(item.createdAt).toLocaleDateString()
                : "N/A"}
            </Text>
            <Text style={styles.metaText}>
              Last Updated:{" "}
              {item.updatedAt
                ? new Date(item.updatedAt).toLocaleDateString()
                : "N/A"}
            </Text>
          </View>
        </View>
      </View>

      {/* Delete confirmation modal */}
      <Modal
        visible={deleteModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !deleting && setDeleteModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 24) }]}>
          <View style={styles.modalContent}>
            <View style={styles.modalIconWrapper}>
              <MaterialIcons
                name="warning"
                size={32}
                color={colors.accent.danger}
              />
            </View>
            <Text style={styles.modalTitle}>Delete Product?</Text>
            <Text style={styles.modalDesc}>
              This will permanently delete &quot;{item.itemName}&quot; from your
              database inventory catalog. This action is irreversible.
            </Text>

            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalBtn, styles.modalCancelBtn]}
                onPress={() => !deleting && setDeleteModalVisible(false)}
                disabled={deleting}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, styles.modalDeleteBtn]}
                onPress={handleDelete}
                disabled={deleting}
              >
                {deleting ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={styles.modalDeleteBtnText}>Yes, Delete</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Upgraded Add/Edit Log Modal */}
      <Modal
        visible={logModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => !savingLog && setLogModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 24) }]}>
          <View style={[styles.modalContent, { maxWidth: 440, alignItems: "stretch" }]}>
            <Text style={[styles.modalTitle, { alignSelf: "center", marginBottom: 12 }]}>
              {logModalMode === "add" ? "Add Stock Movement Log" : "Edit Stock Movement Log"}
            </Text>

            <ScrollView style={{ flexShrink: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {/* Direction Switch Tabs */}
            <Text style={styles.inputLabel}>Direction</Text>
            <View style={styles.directionTabs}>
              <Pressable
                style={[
                  styles.directionTabBtn,
                  logDirectionMode === "add" && { backgroundColor: "#ecfdf5", borderColor: "#059669" }
                ]}
                onPress={() => setLogDirectionMode("add")}
              >
                <MaterialIcons name="arrow-upward" size={16} color={logDirectionMode === "add" ? "#059669" : colors.text.muted} />
                <Text style={[styles.directionTabBtnText, logDirectionMode === "add" && { color: "#059669", fontWeight: "700" }]}>
                  + Add Stock (Inflow)
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.directionTabBtn,
                  logDirectionMode === "deduct" && { backgroundColor: "#fef2f2", borderColor: "#dc2626" }
                ]}
                onPress={() => setLogDirectionMode("deduct")}
              >
                <MaterialIcons name="arrow-downward" size={16} color={logDirectionMode === "deduct" ? "#dc2626" : colors.text.muted} />
                <Text style={[styles.directionTabBtnText, logDirectionMode === "deduct" && { color: "#dc2626", fontWeight: "700" }]}>
                  - Deduct Stock (Outflow)
                </Text>
              </Pressable>
            </View>
            
            {/* Movement Type Selection */}
            <Text style={styles.inputLabel}>Movement Reason / Type</Text>
            <View style={styles.typeGrid}>
              {[
                { value: "adjustment", label: "Adjustment", icon: "edit", defaultDir: "add" },
                { value: "sale", label: "Sale", icon: "shopping-cart", defaultDir: "deduct" },
                { value: "production", label: "Production", icon: "build", defaultDir: "add" },
                { value: "purchase", label: "Purchase", icon: "add-shopping-cart", defaultDir: "add" },
                { value: "consumption", label: "Consumption", icon: "trending-down", defaultDir: "deduct" },
                { value: "rollback", label: "Rollback", icon: "history", defaultDir: "add" },
              ].map((t) => {
                const isSelected = logType === t.value;
                return (
                  <Pressable
                    key={t.value}
                    style={[
                      styles.typeGridBtn,
                      isSelected && {
                        backgroundColor: colors.accent.primary + "15",
                        borderColor: colors.accent.primary,
                      },
                    ]}
                    onPress={() => {
                      setLogType(t.value);
                      setLogDirectionMode(t.defaultDir);
                    }}
                  >
                    <MaterialIcons
                      name={t.icon}
                      size={14}
                      color={isSelected ? colors.accent.primary : colors.text.secondary}
                    />
                    <Text
                      style={[
                        styles.typeGridBtnText,
                        isSelected && { color: colors.accent.primary, fontWeight: "700" },
                      ]}
                    >
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Quantity Input */}
            <Text style={styles.inputLabel}>
              Quantity ({logDirectionMode === "add" ? "+" : "-"}) [{RATE_TYPE_SUFFIX[item?.rateType] || "units"}]
            </Text>
            <TextInput
              style={styles.modalTextInput}
              value={logQuantity}
              onChangeText={(val) => setLogQuantity(val.replace(/[^0-9.]/g, ""))}
              placeholder="Enter quantity value..."
              keyboardType="numeric"
              placeholderTextColor={colors.text.muted}
            />

            {/* Quick Quantity Presets */}
            <View style={styles.presetRow}>
              {[5, 10, 50, 100, 250, 500].map((presetVal) => (
                <Pressable
                  key={presetVal}
                  style={styles.presetChip}
                  onPress={() => setLogQuantity(String(presetVal))}
                >
                  <Text style={styles.presetChipText}>
                    {logDirectionMode === "add" ? `+${presetVal}` : `-${presetVal}`}
                  </Text>
                </Pressable>
              ))}
            </View>

            {/* Live Stock Calculation Reconciliation Box */}
            {(() => {
              const curStk = Number(item?.openingStock !== undefined ? item?.openingStock : item?.stock || 0);
              const qVal = Math.abs(Number(logQuantity) || 0);
              const changeSigned = logDirectionMode === "deduct" ? -qVal : qVal;
              const resultStk = curStk + changeSigned;
              const isZeroChange = qVal === 0;

              return (
                <View style={styles.reconcileBox}>
                  <View style={styles.reconcileRow}>
                    <Text style={styles.reconcileLabel}>Current Stock:</Text>
                    <Text style={styles.reconcileVal}>{curStk}</Text>
                  </View>
                  <View style={styles.reconcileRow}>
                    <Text style={styles.reconcileLabel}>Adjustment:</Text>
                    <Text style={[styles.reconcileVal, { color: isZeroChange ? colors.text.muted : changeSigned >= 0 ? "#059669" : "#dc2626" }]}>
                      {changeSigned > 0 ? `+${changeSigned}` : changeSigned}
                    </Text>
                  </View>
                  <View style={[styles.reconcileRow, { borderTopWidth: 1, borderTopColor: colors.border.subtle, paddingTop: 4, marginTop: 4 }]}>
                    <Text style={[styles.reconcileLabel, { fontWeight: "700" }]}>Resulting Stock:</Text>
                    <Text style={[styles.reconcileVal, { fontWeight: "700", color: colors.accent.primary }]}>
                      {resultStk}
                    </Text>
                  </View>
                </View>
              );
            })()}

            {/* Quick Reason Chips */}
            <Text style={styles.inputLabel}>Quick Description Shortcut</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginBottom: 8 }}>
              {[
                "Physical Inventory Audit",
                "Damaged / Waste",
                "Supplier Shipment Intake",
                "Customer Order Return",
                "Internal Usage",
                "Manual Production Entry"
              ].map((reasonText) => (
                <Pressable
                  key={reasonText}
                  style={styles.reasonChip}
                  onPress={() => setLogNotes(reasonText)}
                >
                  <Text style={styles.reasonChipText}>{reasonText}</Text>
                </Pressable>
              ))}
            </ScrollView>

            {/* Notes Input */}
            <Text style={styles.inputLabel}>Additional Notes / Reason</Text>
            <TextInput
              style={[styles.modalTextInput, { height: 60, textAlignVertical: "top" }]}
              value={logNotes}
              onChangeText={setLogNotes}
              placeholder="Enter optional description or audit reference..."
              multiline
              placeholderTextColor={colors.text.muted}
            />

            <View style={[styles.modalActions, { marginTop: 12 }]}>
              <Pressable
                style={[styles.modalBtn, styles.modalCancelBtn]}
                onPress={() => !savingLog && setLogModalVisible(false)}
                disabled={savingLog}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, { backgroundColor: colors.accent.primary }]}
                onPress={handleSaveLog}
                disabled={savingLog}
              >
                {savingLog ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={{ color: colors.bg.card, fontWeight: "700" }}>Save Log</Text>
                )}
              </Pressable>
            </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Account Statement Export Modal */}
      <Modal
        visible={exportModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !exportingAction && setExportModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 24) }]}>
          <View style={[styles.modalContent, { maxWidth: 440, alignItems: "stretch" }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                <MaterialIcons name="receipt-long" size={22} color={colors.accent.primary} />
                <Text style={[styles.modalTitle, { marginBottom: 0, textAlign: "left" }]} numberOfLines={1}>
                  {isRawMaterialItem ? "Raw Material Statement" : "Product Statement"}
                </Text>
              </View>
              <Pressable onPress={() => !exportingAction && setExportModalVisible(false)} style={{ padding: 4 }}>
                <MaterialIcons name="close" size={20} color={colors.text.muted} />
              </Pressable>
            </View>

            <View style={styles.exportStmtSummaryBox}>
              <Text style={styles.exportStmtItemTitle}>
                {item?.itemName || "Item"} • {statementPeriodLabel}
              </Text>
              <View style={styles.exportStmtStatsRow}>
                <View style={styles.exportStmtStatCell}>
                  <Text style={styles.exportStmtStatLbl}>Opening</Text>
                  <Text style={styles.exportStmtStatVal}>{stmtSummary.openingStock} {suffix}</Text>
                </View>
                <View style={styles.exportStmtStatCell}>
                  <Text style={styles.exportStmtStatLbl}>In (+)</Text>
                  <Text style={[styles.exportStmtStatVal, { color: "#059669" }]}>+{stmtSummary.totalInQty}</Text>
                </View>
                <View style={styles.exportStmtStatCell}>
                  <Text style={styles.exportStmtStatLbl}>Out (-)</Text>
                  <Text style={[styles.exportStmtStatVal, { color: "#dc2626" }]}>-{stmtSummary.totalOutQty}</Text>
                </View>
                <View style={styles.exportStmtStatCell}>
                  <Text style={styles.exportStmtStatLbl}>Closing</Text>
                  <Text style={[styles.exportStmtStatVal, { color: colors.accent.primary }]}>
                    {stmtSummary.closingStock} {suffix}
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
                  <Text style={styles.exportOptionSub}>Formal A4 ledger with running stock & value</Text>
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
                  <Text style={styles.exportOptionSub}>Spreadsheet-ready columns & summary</Text>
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
                  <Text style={styles.exportOptionSub}>Send concise statement summary & entries</Text>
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
                <Text style={styles.modalCancelBtnText}>Close</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Delete Log Confirmation Modal */}
      <Modal
        visible={deleteLogModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => !deletingLog && setDeleteLogModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 24) }]}>
          <View style={styles.modalContent}>
            <View style={styles.modalIconWrapper}>
              <MaterialIcons
                name="warning"
                size={32}
                color={colors.accent.danger}
              />
            </View>
            <Text style={styles.modalTitle}>Delete Stock Log?</Text>
            <Text style={styles.modalDesc}>
              This will permanently delete this stock movement log. The item&apos;s stock will be adjusted back to reconcile the change.
            </Text>

            <View style={styles.modalActions}>
              <Pressable
                style={[styles.modalBtn, styles.modalCancelBtn]}
                onPress={() => !deletingLog && setDeleteLogModalVisible(false)}
                disabled={deletingLog}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, styles.modalDeleteBtn]}
                onPress={handleDeleteLog}
                disabled={deletingLog}
              >
                {deletingLog ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={styles.modalDeleteBtnText}>Yes, Delete</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Manage Opening Stock & Slots Modal */}
      <Modal
        visible={slotModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => !savingSlots && setSlotModalVisible(false)}
      >
        <KeyboardAvoidingView behavior={kavBehavior} style={[styles.modalBg, { paddingTop: Math.max(insets.top, 24) }]}>
          <View style={[styles.modalContent, { maxWidth: 460, alignItems: "stretch" }]}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
              <Text style={[styles.modalTitle, { marginBottom: 0 }]}>
                Opening Stock & Slots
              </Text>
              <Pressable onPress={() => !savingSlots && setSlotModalVisible(false)} style={{ padding: 4 }}>
                <MaterialIcons name="close" size={20} color={colors.text.muted} />
              </Pressable>
            </View>
            <Text style={{ fontSize: 12, color: colors.text.muted, marginBottom: 12 }}>
              Set opening stock and slot allocation for {item?.itemName}
            </Text>

            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ paddingBottom: 4 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >

            {/* Total Opening Stock Input Card */}
            <View
              style={{
                backgroundColor: colors.bg.primary,
                borderWidth: 1,
                borderColor: colors.border.subtle,
                borderRadius: 12,
                padding: 12,
                marginBottom: 12,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: colors.text.secondary, textTransform: "uppercase", marginBottom: 6 }}>
                Total Opening Stock (Units)
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <TextInput
                  style={[
                    styles.modalTextInput,
                    {
                      flex: 1,
                      fontSize: 16,
                      fontWeight: "700",
                      color: colors.text.primary,
                      backgroundColor: colors.bg.card,
                      borderColor: colors.accent.primary,
                    },
                  ]}
                  value={modalOpeningStock}
                  onChangeText={handleModalOpeningStockChange}
                  placeholder="0"
                  placeholderTextColor={colors.text.muted}
                  keyboardType="numeric"
                  editable={!savingSlots}
                />
                <Pressable
                  style={{
                    backgroundColor: colors.accent.primary + "15",
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: colors.accent.primary + "30",
                  }}
                  onPress={handleAutoBalanceSlots}
                >
                  <Text style={{ fontSize: 11, fontWeight: "700", color: colors.accent.primary }}>
                    Auto-Balance
                  </Text>
                </Pressable>
              </View>

              {/* Quick Helper Tools */}
              <View style={{ flexDirection: "row", gap: 6, marginTop: 8 }}>
                <Pressable
                  style={{
                    flex: 1,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: colors.bg.card,
                    borderWidth: 1,
                    borderColor: colors.border.subtle,
                  }}
                  onPress={handleDistributeEvenly}
                >
                  <MaterialIcons name="view-column" size={13} color={colors.text.secondary} />
                  <Text style={{ fontSize: 11, fontWeight: "600", color: colors.text.secondary }}>
                    Split Evenly
                  </Text>
                </Pressable>
                <Pressable
                  style={{
                    flex: 1,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: colors.bg.card,
                    borderWidth: 1,
                    borderColor: colors.border.subtle,
                  }}
                  onPress={handleResetToSingleSlot}
                >
                  <MaterialIcons name="crop-square" size={13} color={colors.text.secondary} />
                  <Text style={{ fontSize: 11, fontWeight: "600", color: colors.text.secondary }}>
                    Single Slot
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* Allocation Status Indicator */}
            {(() => {
              const targetStock = parseInt(modalOpeningStock, 10) || 0;
              const allocatedSum = editingSlots.reduce((acc, cur) => acc + (parseInt(cur.quantity, 10) || 0), 0);
              const diff = targetStock - allocatedSum;

              let badgeBg = "#ecfdf5";
              let badgeBorder = "#10b981";
              let badgeText = "#059669";
              let statusLabel = "Balanced";
              let iconName = "check-circle";

              if (diff > 0) {
                badgeBg = "#fffbeb";
                badgeBorder = "#f59e0b";
                badgeText = "#d97706";
                statusLabel = `${diff} units unallocated`;
                iconName = "info";
              } else if (diff < 0) {
                badgeBg = "#fef2f2";
                badgeBorder = "#ef4444";
                badgeText = "#dc2626";
                statusLabel = `${Math.abs(diff)} units over allocated`;
                iconName = "warning";
              }

              return (
                <View
                  style={{
                    backgroundColor: badgeBg,
                    borderWidth: 1,
                    borderColor: badgeBorder,
                    borderRadius: 10,
                    paddingVertical: 8,
                    paddingHorizontal: 12,
                    marginBottom: 10,
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                    <MaterialIcons name={iconName} size={15} color={badgeText} />
                    <Text style={{ fontSize: 12, fontWeight: "700", color: badgeText }}>
                      {statusLabel}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: colors.text.primary }}>
                    Slots: {allocatedSum} / {targetStock}
                  </Text>
                </View>
              );
            })()}

            {/* Slot List */}
            <View>
              {editingSlots.map((slot, index) => {
                const total = editingSlots.length;
                const isFirst = index === 0;
                const isLast = index === total - 1 && total > 1;

                let btnBg = "#f8fafc";
                let btnBorder = "#cbd5e1";
                let btnText = "#64748b";
                let btnLabel = "o Neutral";

                if (isFirst) {
                  btnBg = "#fef2f2";
                  btnBorder = "#ef4444";
                  btnText = "#dc2626";
                  btnLabel = "- Bill";
                } else if (isLast) {
                  btnBg = "#ecfdf5";
                  btnBorder = "#10b981";
                  btnText = "#059669";
                  btnLabel = "+ Mfg";
                }

                return (
                  <View key={slot.id} style={styles.slotRow}>
                    <View style={{ flex: 1.8 }}>
                      <Text style={styles.slotLabel}>Slot Name #{index + 1}</Text>
                      <TextInput
                        style={styles.modalTextInput}
                        value={slot.slotName}
                        onChangeText={(txt) => handleSlotNameChangeInModal(slot.id, txt)}
                        placeholder="e.g. Slot 1, Rack A"
                        placeholderTextColor={colors.text.muted}
                        editable={!savingSlots}
                      />
                    </View>
                    <View style={{ flex: 1.2, marginLeft: 6 }}>
                      <Text style={styles.slotLabel}>Quantity</Text>
                      <TextInput
                        style={styles.modalTextInput}
                        value={slot.quantity}
                        onChangeText={(txt) => handleSlotQtyChangeInModal(slot.id, txt)}
                        placeholder="Qty"
                        placeholderTextColor={colors.text.muted}
                        keyboardType="numeric"
                        editable={!savingSlots}
                      />
                    </View>
                    <View style={{ marginLeft: 6, justifyContent: "flex-end" }}>
                      <Text style={styles.slotLabel}>Role</Text>
                      <View
                        style={[
                          styles.slotRoleBtn,
                          { backgroundColor: btnBg, borderColor: btnBorder },
                        ]}
                      >
                        <Text style={[styles.slotRoleBtnText, { color: btnText }]}>
                          {btnLabel}
                        </Text>
                      </View>
                    </View>
                    {editingSlots.length > 1 && (
                      <Pressable
                        style={styles.removeSlotBtn}
                        onPress={() => handleRemoveSlotInModal(slot.id)}
                      >
                        <MaterialIcons name="remove-circle-outline" size={22} color={colors.accent.danger} />
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </View>

            <Pressable style={styles.addSlotBtn} onPress={handleAddSlotInModal}>
              <MaterialIcons name="add" size={16} color={colors.accent.primary} />
              <Text style={styles.addSlotBtnText}>Add Another Slot</Text>
            </Pressable>

            {/* Optional Change / Audit Note */}
            <View style={{ marginTop: 10 }}>
              <Text style={[styles.slotLabel, { marginBottom: 3 }]}>Change / Audit Note (Optional)</Text>
              <TextInput
                style={[styles.modalTextInput, { fontSize: 12, height: 36 }]}
                value={modalStockNotes}
                onChangeText={setModalStockNotes}
                placeholder="e.g. Physical inventory count, Initial stock setup"
                placeholderTextColor={colors.text.muted}
                editable={!savingSlots}
              />
            </View>

            <View style={[styles.modalActions, { marginTop: 14 }]}>
              <Pressable
                style={[styles.modalBtn, styles.modalCancelBtn]}
                onPress={() => !savingSlots && setSlotModalVisible(false)}
                disabled={savingSlots}
              >
                <Text style={styles.modalCancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.modalBtn, { backgroundColor: colors.accent.primary }]}
                onPress={handleSaveSlotModal}
                disabled={savingSlots}
              >
                {savingSlots ? (
                  <ActivityIndicator size="small" color={colors.bg.card} />
                ) : (
                  <Text style={{ color: colors.bg.card, fontWeight: "700" }}>Save Opening Stock</Text>
                )}
              </Pressable>
            </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Calendar Modal for Stock Movement Audit Log Date Filter */}
      <EasyCalendarModal
        visible={isLogCalendarOpen}
        date={logCalendarMode === "start" ? (logStartDate || new Date()) : (logEndDate || new Date())}
        onSelectDate={(selectedDate) => {
          if (logCalendarMode === "start") {
            setLogStartDate(selectedDate);
          } else {
            setLogEndDate(selectedDate);
          }
          setIsLogCalendarOpen(false);
        }}
        onClose={() => setIsLogCalendarOpen(false)}
        title={logCalendarMode === "start" ? "Select Start Date" : "Select End Date"}
      />
    </ScrollView>
  );
}

export default function ItemDetailsRoute() {
  return (
    <ProtectedRoute>
      <ItemDetailsScreen />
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
      backgroundColor: colors.bg.card,
      justifyContent: "center",
      alignItems: "center",
      padding: 24,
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
      marginBottom: 16,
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
      overflow: "hidden",
      shadowColor: colors.text.primary,
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.04,
      shadowRadius: 10,
      elevation: 2,
      marginBottom: 24,
    },
    contentBody: {
      padding: 20,
    },
    categoryRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 12,
    },
    categoryTag: {
      fontSize: 11,
      fontWeight: "700",
      textTransform: "uppercase",
      color: "#7c3aed",
      backgroundColor: "#f5f3ff",
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    stockAlertBadge: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    stockAlertText: {
      fontSize: 10,
      fontWeight: "700",
      marginLeft: 4,
    },
    itemName: {
      fontSize: 22,
      fontWeight: "700",
      color: colors.text.primary,
      marginBottom: 16,
    },
    metricsRow: {
      flexDirection: "row",
      gap: 12,
      marginBottom: 20,
    },
    metricCard: {
      flex: 1,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
    },
    metricLabel: {
      fontSize: 11,
      color: colors.text.muted,
      fontWeight: "600",
      marginBottom: 4,
    },
    metricValue: {
      fontSize: 18,
      fontWeight: "700",
      color: colors.text.primary,
    },
    suffixText: {
      fontSize: 12,
      fontWeight: "500",
      color: colors.text.muted,
    },
    lowStockText: {
      color: "#ea580c",
    },
    sectionTitle: {
      fontSize: 13,
      fontWeight: "700",
      textTransform: "uppercase",
      color: colors.text.muted,
      letterSpacing: 0.8,
      marginTop: 16,
      marginBottom: 8,
    },
    profitDashboard: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 6,
      marginBottom: 12,
    },
    dashRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    dashLabel: {
      fontSize: 13,
      color: colors.text.secondary,
      fontWeight: "500",
    },
    dashVal: {
      fontSize: 13,
      color: colors.text.primary,
      fontWeight: "600",
    },
    description: {
      fontSize: 14,
      color: colors.text.secondary,
      lineHeight: 22,
      marginBottom: 8,
    },
    divider: {
      height: 1,
      backgroundColor: colors.border.subtle,
      marginVertical: 16,
    },
    metaInfo: {
      gap: 4,
    },
    metaText: {
      fontSize: 11,
      color: colors.text.muted,
      fontWeight: "500",
    },
    modalBg: {
      flex: 1,
      backgroundColor: "rgba(0,0,0,0.55)",
      justifyContent: "center",
      alignItems: "center",
      padding: 24,
    },
    modalContent: {
      backgroundColor: colors.bg.card,
      borderRadius: 20,
      padding: 24,
      width: "92%",
      maxWidth: 420,
      maxHeight: "88%",
      alignItems: "center",
      shadowColor: "#000",
      shadowOpacity: 0.1,
      shadowRadius: 15,
      elevation: 5,
    },
    modalIconWrapper: {
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: "#fff5f5",
      justifyContent: "center",
      alignItems: "center",
      marginBottom: 16,
      borderWidth: 1,
      borderColor: "#fee2e2",
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: "700",
      color: colors.text.primary,
      marginBottom: 8,
    },
    modalDesc: {
      fontSize: 13,
      color: colors.text.muted,
      textAlign: "center",
      lineHeight: 20,
      marginBottom: 20,
    },
    modalActions: {
      flexDirection: "row",
      gap: 12,
      width: "100%",
    },
    modalBtn: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 12,
      alignItems: "center",
    },
    modalCancelBtn: {
      backgroundColor: colors.border.subtle,
      borderWidth: 1.5,
      borderColor: colors.border.medium,
    },
    modalCancelBtnText: {
      color: colors.text.secondary,
      fontWeight: "600",
      fontSize: 14,
    },
    modalDeleteBtn: {
      backgroundColor: colors.accent.danger,
    },
    modalDeleteBtnText: {
      color: colors.bg.card,
      fontWeight: "700",
      fontSize: 14,
    },
    statusSegmentRow: {
      flexDirection: "row",
      gap: 12,
      marginTop: 8,
      marginBottom: 16,
    },
    mediumStatusBtn: {
      flex: 1,
      height: 40,
      borderRadius: 10,
      borderWidth: 1.5,
      borderColor: colors.border.subtle,
      backgroundColor: colors.bg.primary,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
    },
    mediumStatusBtnText: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.text.muted,
    },
    emptyLogsText: {
      fontSize: 13,
      color: colors.text.muted,
      fontStyle: "italic",
      paddingVertical: 10,
    },
    logsList: {
      marginTop: 8,
      gap: 10,
    },
    logItem: {
      backgroundColor: colors.bg.primary,
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    logItemHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    logIconBg: {
      width: 28,
      height: 28,
      borderRadius: 6,
      backgroundColor: colors.border.subtle,
      justifyContent: "center",
      alignItems: "center",
    },
    logTypeText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.text.primary,
    },
    logTimeText: {
      fontSize: 10,
      color: colors.text.muted,
      marginTop: 2,
    },
    logQtyText: {
      fontSize: 14,
      fontWeight: "800",
    },
    logNotesText: {
      fontSize: 11,
      color: colors.text.secondary,
      marginTop: 6,
      paddingLeft: 4,
    },
    logBalancesRow: {
      flexDirection: "row",
      gap: 12,
      marginTop: 6,
      paddingLeft: 4,
      borderTopWidth: 1,
      borderTopColor: colors.border.subtle,
      paddingTop: 6,
    },
    logBalanceText: {
      fontSize: 10,
      color: colors.text.muted,
    },
    sectionTitleRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginTop: 16,
      marginBottom: 8,
    },
    addLogBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.accent.primary + "12",
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.accent.primary + "30",
    },
    addLogBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    logActions: {
      flexDirection: "row",
      gap: 6,
    },
    logActionBtn: {
      width: 24,
      height: 24,
      borderRadius: 12,
      justifyContent: "center",
      alignItems: "center",
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    inputLabel: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.text.secondary,
      marginTop: 10,
      marginBottom: 6,
    },
    modalTextInput: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1.5,
      borderColor: colors.border.medium,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      fontSize: 14,
      color: colors.text.primary,
      marginBottom: 10,
    },
    typeGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 10,
    },
    typeGridBtn: {
      flexBasis: "30%",
      flexGrow: 1,
      minWidth: 92,
      paddingVertical: 8,
      borderRadius: 8,
      borderWidth: 1.5,
      borderColor: colors.border.medium,
      alignItems: "center",
      backgroundColor: colors.bg.primary,
    },
    typeGridBtnText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    emptySpecialCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 14,
      marginTop: 6,
      marginBottom: 16,
    },
    emptySpecialText: {
      flex: 1,
      fontSize: 12,
      color: colors.text.muted,
      lineHeight: 16,
    },
    specialRatesContainer: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
      marginTop: 6,
      marginBottom: 16,
      gap: 8,
    },
    specialRateRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border.subtle,
    },
    specialCustomerInfo: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flex: 1,
      marginRight: 8,
    },
    specialCustomerName: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.primary,
      flexShrink: 1,
    },
    specialRateActions: {
      flexDirection: "row",
      alignItems: "center",
      flexShrink: 0,
    },
    specialRateText: {
      fontSize: 13,
      fontWeight: "700",
      color: "#D97706",
    },
    specialRateEditBtn: {
      padding: 6,
      backgroundColor: colors.accent.primary + "12",
      borderRadius: 6,
      marginLeft: 8,
    },
    specialRateDeleteBtn: {
      padding: 6,
      backgroundColor: colors.accent.danger + "12",
      borderRadius: 6,
      marginLeft: 4,
    },
    specialRateInputRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    rateCurrencySymbol: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.secondary,
    },
    specialRateInput: {
      width: 70,
      borderWidth: 1,
      borderColor: colors.border.medium,
      backgroundColor: colors.bg.card,
      borderRadius: 6,
      paddingVertical: 2,
      paddingHorizontal: 8,
      fontSize: 13,
      color: colors.text.primary,
      textAlign: "right",
    },
    specialRateSaveBtn: {
      padding: 6,
      backgroundColor: colors.accent.success + "12",
      borderRadius: 6,
      marginLeft: 4,
    },
    specialRateCancelBtn: {
      padding: 6,
      backgroundColor: colors.accent.danger + "12",
      borderRadius: 6,
      marginLeft: 4,
    },
    slotsCardContainer: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
      marginBottom: 16,
      gap: 12,
    },
    slotCardRow: {
      gap: 6,
    },
    slotCardHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    slotCardTitle: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.text.primary,
    },
    slotCardQty: {
      fontSize: 13,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    slotCardPct: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.muted,
    },
    slotProgressBarTrack: {
      height: 6,
      backgroundColor: colors.border.subtle,
      borderRadius: 3,
      overflow: "hidden",
    },
    slotProgressBarFill: {
      height: "100%",
      backgroundColor: colors.accent.primary,
      borderRadius: 3,
    },
    emptySlotCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
      marginBottom: 16,
      gap: 8,
    },
    emptySlotText: {
      fontSize: 12,
      color: colors.text.secondary,
      flex: 1,
    },
    splitSlotBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.accent.primary + "15",
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
    },
    splitSlotBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    slotRow: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 10,
    },
    slotLabel: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.muted,
      marginBottom: 4,
    },
    slotRoleBtn: {
      borderWidth: 1.5,
      borderRadius: 8,
      paddingHorizontal: 8,
      paddingVertical: 7,
      alignItems: "center",
      justifyContent: "center",
    },
    slotRoleBtnText: {
      fontSize: 11,
      fontWeight: "700",
    },
    removeSlotBtn: {
      marginLeft: 8,
      marginTop: 14,
      padding: 4,
    },
    addSlotBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: colors.accent.primary,
      marginTop: 4,
    },
    addSlotBtnText: {
      fontSize: 13,
      fontWeight: "600",
      color: colors.accent.primary,
      marginLeft: 4,
    },
    exportLogBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    exportLogBtnText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    auditMetricsRow: {
      flexDirection: "row",
      gap: 8,
      marginVertical: 10,
    },
    auditMetricCard: {
      flex: 1,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 10,
      padding: 8,
      gap: 2,
    },
    metricCardLabel: {
      fontSize: 10,
      fontWeight: "600",
      color: colors.text.muted,
    },
    metricCardValue: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.primary,
    },
    auditFilterContainer: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 10,
      marginBottom: 12,
      gap: 6,
    },
    auditSearchBox: {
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
    auditSearchInput: {
      flex: 1,
      fontSize: 12,
      color: colors.text.primary,
      paddingVertical: 0,
    },
    filterChip: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 14,
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    filterChipText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    dirChip: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    dirChipText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.muted,
    },
    sortOrderBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 6,
      paddingVertical: 4,
    },
    sortOrderBtnText: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    emptyAuditState: {
      alignItems: "center",
      justifyContent: "center",
      paddingVertical: 28,
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      marginBottom: 16,
    },
    emptyAuditTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: colors.text.primary,
      marginTop: 8,
    },
    emptyAuditDesc: {
      fontSize: 12,
      color: colors.text.muted,
      textAlign: "center",
      marginTop: 4,
      paddingHorizontal: 20,
    },
    resetFiltersBtn: {
      marginTop: 12,
      backgroundColor: colors.accent.primary + "15",
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 8,
    },
    resetFiltersBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: colors.accent.primary,
    },
    logItemCard: {
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      padding: 12,
      marginBottom: 10,
    },
    logTypeBadge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
    },
    logTypeBadgeText: {
      fontSize: 11,
      fontWeight: "700",
    },
    logFlowRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 8,
    },
    flowPill: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    flowPillText: {
      fontSize: 11,
      color: colors.text.secondary,
    },
    userTag: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    userTagText: {
      fontSize: 11,
      color: colors.text.muted,
    },
    logNotesBox: {
      marginTop: 8,
      backgroundColor: colors.bg.primary,
      padding: 8,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: colors.border.subtle,
    },
    directionTabs: {
      flexDirection: "row",
      gap: 8,
      marginBottom: 10,
    },
    directionTabBtn: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 8,
      backgroundColor: colors.bg.primary,
    },
    directionTabBtnText: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.secondary,
    },
    presetRow: {
      flexDirection: "row",
      gap: 6,
      flexWrap: "wrap",
      marginVertical: 6,
    },
    presetChip: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 6,
    },
    presetChipText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.secondary,
    },
    reconcileBox: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 10,
      padding: 10,
      marginVertical: 8,
      gap: 4,
    },
    reconcileRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    reconcileLabel: {
      fontSize: 12,
      color: colors.text.secondary,
    },
    reconcileVal: {
      fontSize: 12,
      fontWeight: "600",
      color: colors.text.primary,
    },
    reasonChip: {
      backgroundColor: colors.bg.primary,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 14,
    },
    reasonChipText: {
      fontSize: 11,
      color: colors.text.secondary,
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
    stmtSummaryUnit: {
      fontSize: 11,
      fontWeight: "600",
      color: colors.text.muted,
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
    stmtTableWrapper: {
      backgroundColor: colors.bg.card,
      borderWidth: 1,
      borderColor: colors.border.subtle,
      borderRadius: 12,
      overflow: "hidden",
      marginBottom: 16,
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
      width: 48,
      paddingRight: 4,
    },
    stmtColPart: {
      flex: 1,
      paddingRight: 6,
      gap: 2,
    },
    stmtColQty: {
      width: 50,
      alignItems: "flex-end",
      paddingRight: 4,
    },
    stmtColVal: {
      width: 56,
      alignItems: "flex-end",
      paddingRight: 4,
    },
    stmtColBal: {
      width: 48,
      alignItems: "flex-end",
    },
    stmtColDayIn: {
      width: 50,
      alignItems: "flex-end",
      paddingRight: 4,
    },
    stmtColDayOut: {
      width: 50,
      alignItems: "flex-end",
      paddingRight: 4,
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
      maxWidth: "75%",
    },
    stmtTypePillDot: {
      width: 5,
      height: 5,
      borderRadius: 3,
    },
    stmtTypePillText: {
      fontSize: 10,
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
    stmtPartMeta: {
      fontSize: 10,
      color: colors.text.secondary,
      marginTop: 1,
    },
    stmtPartNotes: {
      fontSize: 10,
      color: colors.text.muted,
      fontStyle: "italic",
    },
    stmtQtyText: {
      fontSize: 12,
      fontWeight: "800",
    },
    stmtValText: {
      fontSize: 11,
      fontWeight: "700",
      color: colors.text.primary,
    },
    stmtDueBadge: {
      backgroundColor: "#fef2f2",
      paddingHorizontal: 4,
      paddingVertical: 1,
      borderRadius: 4,
      marginTop: 2,
    },
    stmtDueBadgeText: {
      fontSize: 9,
      fontWeight: "700",
      color: "#dc2626",
    },
    stmtBalText: {
      fontSize: 12,
      fontWeight: "800",
      color: colors.text.primary,
    },
    stmtBalUnit: {
      fontSize: 9,
      color: colors.text.muted,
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